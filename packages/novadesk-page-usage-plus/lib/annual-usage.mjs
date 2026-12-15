import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gatewayBase } from "./config.mjs";
import { usageRequestSeries, usageSummary } from "./gateway.mjs";

const DAY_MS = 86_400_000;
const MAX_DAYS = 60;
const pad = (value) => String(value).padStart(2, "0");
const count = (value) => Number.isSafeInteger(value) && value >= 0;

export function annualWindow(requestedYear, now = new Date()) {
  const currentYear = now.getFullYear();
  if (requestedYear !== null && !/^\d{4}$/.test(requestedYear)) return null;
  const year = requestedYear === null ? currentYear : Number(requestedYear);
  if (year < 1 || year > currentYear) return null;
  const today = `${String(currentYear).padStart(4, "0")}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { year, today };
}

function annualDates({ year, today }) {
  const prefix = String(year).padStart(4, "0");
  // Calendar arithmetic uses UTC day numbers. The gateway interprets the
  // resulting date strings in its own local zone, including DST boundaries.
  const first = Date.parse(`${prefix}-01-01T00:00:00Z`);
  const end = Date.parse(`${today.startsWith(prefix + "-") ? today : prefix + "-12-31"}T00:00:00Z`);
  const dates = [];
  for (let date = first; date <= end; date += DAY_MS) {
    dates.push(new Date(date).toISOString().slice(0, 10));
  }
  return dates;
}

function missingRanges(dates, hasReading) {
  const runs = [];
  let run = [];
  for (const date of dates) {
    if (hasReading(date)) {
      run = [];
      continue;
    }
    if (!run.length) runs.push(run);
    run.push(date);
  }

  return runs.flatMap((run) => {
    const ranges = [];
    for (let offset = 0; offset < run.length;) {
      const remaining = run.length - offset;
      const length = remaining === MAX_DAYS + 1 ? MAX_DAYS - 1 : Math.min(remaining, MAX_DAYS);
      ranges.push(run.slice(offset, offset + length));
      offset += length;
    }
    return ranges;
  });
}

async function usageSettings(dir) {
  try {
    const settings = JSON.parse(await readFile(join(dir, "settings.json"), "utf8"));
    const reads = settings?.sessionReads;
    let permission = "";
    if (reads?.asked === true && settings.gatewayMode !== "on") {
      const agents = Object.entries(reads.agents || {}).filter(([, enabled]) => typeof enabled === "boolean").sort();
      if (reads.all === true || agents.some(([, enabled]) => enabled)) permission = JSON.stringify([reads.all === true, agents]);
    }
    // Native "clear usage" records cutoffs without rewriting usage.jsonl.
    const cleared = Array.isArray(settings?.usageCleared) ? settings.usageCleared
      .filter((mark) => Number.isFinite(mark?.at))
      .map(({ provider, model, at }) => JSON.stringify([provider || "", model || "", at])).sort() : [];
    return { permission, cleared: cleared.join("\n") };
  } catch (error) {
    return { permission: "", cleared: error?.code === "ENOENT" ? "" : null };
  }
}

function sourceDate(time) {
  if (typeof time !== "string" || !/^\d{4}-\d\d-\d\dT/.test(time) || !Number.isFinite(Date.parse(time))) return "";
  return time.slice(0, 10);
}

function dailyTotals(date, point) {
  const { input, output, cache_read: cacheRead, cache_write: cacheWrite, cache_unknown_calls: cacheUnknownCalls } = point;
  if (!count(input) || !count(output)) return null;
  return {
    date, input, output, cacheRead: count(cacheRead) ? cacheRead : null,
    ...(count(cacheWrite) ? { cacheWrite } : {}),
    ...(cacheUnknownCalls > 0 && count(cacheUnknownCalls) ? { cacheUnknownCalls } : {}),
  };
}

async function readRange(read, dates, combined) {
  const period = `${dates[0]}..${dates.at(-1)}`;
  try {
    const summary = await read(period);
    // Older or incompatible gateways may answer a default period with 200.
    if (summary?.period !== period) return [];
    if (dates.length === 1 && summary.bucket !== "day") {
      const hourly = summary.bucket === "hour" && Array.isArray(summary.series) && summary.series.length > 0 &&
        summary.series.every((point) => sourceDate(point?.time) === dates[0]);
      const onDate = combined ? hourly : sourceDate(summary.since) === dates[0];
      const total = onDate && dailyTotals(dates[0], summary);
      return total ? [total] : [];
    }
    if (summary.bucket !== "day" || !Array.isArray(summary.series)) return [];
    const expected = new Set(dates);
    const points = new Map();
    for (const point of summary.series) {
      const date = sourceDate(point?.time);
      if (!expected.has(date)) continue;
      points.set(date, points.has(date) ? null : dailyTotals(date, point));
    }
    return dates.map((date) => points.get(date)).filter(Boolean);
  } catch {
    return [];
  }
}

export function createAnnualUsageReader(dir, cache) {
  // Bound concurrency across years as well, including during quick switching.
  const lanes = [Promise.resolve(), Promise.resolve()];
  const inflight = new Map();
  let nextLane = 0;

  async function load(window, gateway, settings, refresh, recheck = true) {
    const { today, year } = window;
    const checkedAt = Date.now();
    const stableBefore = new Date(Date.parse(today + "T00:00:00Z") - DAY_MS).toISOString().slice(0, 10);
    const { permission, cleared } = settings;
    const combined = Boolean(permission);
    const read = combined ? usageRequestSeries : usageSummary;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const namespace = JSON.stringify([dir, gateway, zone, permission, cleared]);
    const store = cleared === null ? undefined : cache;
    const cached = new Map((await store?.read(year, namespace) || [])
      .filter(({ date }) => date < stableBefore).map((point) => [point.date, point]));
    const dates = annualDates(window);
    const ranges = missingRanges(dates, (date) => {
      const previousCheck = cached.get(date)?.checkedAt;
      // New imports and adapter updates can revise even old zero readings.
      return !refresh && count(previousCheck) && previousCheck <= checkedAt && checkedAt - previousCheck < DAY_MS;
    });
    const parts = await Promise.all(ranges.map((range) => readRange((period) => {
      const lane = nextLane;
      nextLane = (nextLane + 1) % lanes.length;
      const request = lanes[lane].then(() => read(gateway, period));
      // Keep only completion in the lane, not the full NovaDesk summary.
      lanes[lane] = request.then(() => {}, () => {});
      return request;
    }, range, combined)));
    const fresh = parts.flat();
    const complete = parts.every((part, index) => part.length === ranges[index].length);
    const after = await usageSettings(dir);
    if (after.permission !== permission || after.cleared !== cleared) {
      if (recheck) return load(window, gateway, after, refresh, false);
      return { ...window, complete: false, days: [] };
    }

    const stable = fresh.filter(({ date }) => date < stableBefore).map((point) => ({ ...point, checkedAt }));
    if (stable.length) await store?.write(year, namespace, stable);
    for (const point of fresh) cached.set(point.date, point);
    const days = dates.map((date) => cached.get(date)).filter(Boolean)
      .map(({ checkedAt: _, ...point }) => point);
    return { ...window, complete, days };
  }

  return async function readAnnualUsage(window, { refresh = false } = {}) {
    const [gateway, settings] = await Promise.all([gatewayBase(dir), usageSettings(dir)]);
    const key = JSON.stringify([window.year, window.today, gateway, settings, refresh]);
    if (inflight.has(key)) return inflight.get(key);
    const request = load(window, gateway, settings, refresh).finally(() => inflight.delete(key));
    inflight.set(key, request);
    return request;
  };
}
