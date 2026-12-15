import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readNovaDeskList } from "./balances.mjs";
import { novadeskConfigDir } from "./config.mjs";

const DAYS = 30;
const RESET_SLACK = 5 * 60 * 1000;
const EVENT_PRIORITY = { rise: 1, cycle: 2, reset: 3 };
const AMOUNT = /^(-?)\s*([A-Z]{3}|[$¥￥€£₩])?\s*(-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)$/;
const round = (number) => Number(number.toPrecision(12));
const userOf = (row) => typeof row?.user === "string" ? row.user.toLowerCase() : "";

function dayKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return date.getFullYear() + "-" + month + "-" + day;
}

function pointsOf(raw, mode, now) {
  const byTime = new Map();
  for (const point of Array.isArray(raw) ? raw : []) {
    const time = typeof point?.at === "string" ? Date.parse(point.at) : NaN;
    const value = mode === "amount" ? point?.amount : point?.left;
    if (!Number.isFinite(time) || time > now || !Number.isFinite(value)) continue;
    if (mode === "percent" && (value < 0 || value > 100)) continue;
    const limit = Number.isFinite(point.limit) && point.limit > 0 ? point.limit : null;
    byTime.set(time, { time, value, start: Date.parse(point.start), end: Date.parse(point.resetsAt), limit });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

// Follow NovaDesk's cycle boundaries while distinguishing a deadline from an observed refill.
function quotaBoundary(prior, point) {
  const priorReset = Number.isFinite(prior.end);
  const nextReset = Number.isFinite(point.end);
  const refilled = point.value > prior.value + 5;
  if (priorReset && prior.end <= point.time) return nextReset && point.end > prior.end ? "reset" : "cycle";
  if (prior.limit !== point.limit || priorReset !== nextReset) return "cycle";
  if (!priorReset) return refilled ? "rise" : null;
  const moved = point.end - prior.end;
  const elapsed = point.time - prior.time;
  const rolling = moved > 0 && Math.abs(moved - elapsed) <= RESET_SLACK;
  if (!rolling && Math.abs(moved) <= RESET_SLACK && refilled) return "rise";
  return moved > elapsed + RESET_SLACK || moved < -RESET_SLACK ? "cycle" : null;
}

function dailySeries(points, mode, now) {
  const byDay = new Map();
  for (let ago = DAYS; ago >= 0; ago--) {
    const date = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago));
    byDay.set(date, { date, at: null, firstValue: null, value: null, change: null, spend: null, reset: false, event: null });
  }

  let previous;
  let previousDay;
  for (const point of points) {
    const day = byDay.get(dayKey(new Date(point.time)));
    if (!day) continue;
    const boundary = previous && mode === "percent" ? quotaBoundary(previous, point) : null;
    const sameDay = previousDay === day;
    const event = boundary || (sameDay && point.value > previous.value ? "rise" : null);
    if (event && (!day.event || EVENT_PRIORITY[event] > EVENT_PRIORITY[day.event])) day.event = event;
    if (boundary) day.reset = true;
    // A drop between snapshots on different calendar dates cannot be assigned to either date.
    if (sameDay && !boundary) day.spend = (day.spend ?? 0) + Math.max(0, previous.value - point.value);
    day.at = new Date(point.time).toISOString();
    day.firstValue ??= point.value;
    day.value = point.value;
    previous = point;
    previousDay = day;
  }

  const days = [...byDay.values()];
  for (let index = 1; index < days.length; index++) {
    const prior = days[index - 1];
    const day = days[index];
    if (day.value !== null && prior.value !== null && !day.reset) {
      day.change = round(day.value - prior.value);
      if (!day.event && day.firstValue > prior.value) day.event = "rise";
    }
    if (day.spend !== null) day.spend = round(day.spend);
  }
  return days.slice(1);
}

function windowLength(points, name) {
  let span = 0;
  for (const point of points) {
    if (Number.isFinite(point.start) && Number.isFinite(point.end)) span = Math.max(span, point.end - point.start);
  }
  if (span > 0) return span;
  const text = name.toLowerCase();
  const match = /(\d+)\s*-?\s*(m(?:in(?:ute)?s?)?|h(?:ours?|rs?)?|d(?:ays?)?|w(?:eeks?)?)\b/.exec(text);
  if (match) return Number(match[1]) * ({ m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 })[match[2][0]];
  if (text.includes("monthly")) return 2_592_000_000;
  if (text.includes("weekly")) return 604_800_000;
  return text.includes("daily") ? 86_400_000 : 0;
}

function sameAccount(row, target) {
  return row?.provider === target.quota.provider && userOf(row) === target.user && !row.from;
}

async function quotaSeries(target, now, fetchImpl) {
  const query = new URLSearchParams({ days: String(DAYS + 2), provider: target.quota.provider, user: target.user });
  const reply = await readNovaDeskList(target.base, "/v1/novadesk/quotas/history?" + query, fetchImpl);
  const accounts = reply.rows.filter((row) => sameAccount(row, target));
  if (accounts.length !== 1 || !Array.isArray(accounts[0].lines)) return { status: reply.status, series: [] };

  const current = new Map((Array.isArray(target.quota.windows) ? target.quota.windows : [])
    .filter((window) => typeof window?.name === "string").map((window) => [window.name, window]));
  const series = [];
  for (const line of accounts[0].lines) {
    if (typeof line?.name !== "string" || !line.name.trim()) continue;
    const window = current.get(line.name);
    if (window?.text || window?.unlimited || Number.isFinite(window?.balance)) continue;
    const points = pointsOf(line.points, "percent", now);
    const days = dailySeries(points, "percent", now);
    if (!days.some((day) => day.at)) continue;
    const priority = window ? (window.aside ? 2 : 0) : 1;
    series.push({ name: line.name, days, priority, span: windowLength(points, line.name) });
  }
  series.sort((a, b) => a.priority - b.priority || b.span - a.span);
  return { status: reply.status, series: series.map(({ name, days }) => ({ name, unit: "%", days })) };
}

function amountTags(balance) {
  if (typeof balance !== "string") return [];
  const parts = balance.split(" · ");
  const parsed = [];
  for (const part of parts) {
    const match = AMOUNT.exec(part.trim());
    if (!match) return [];
    const [, prefix, unit = "", number] = match;
    if (prefix && number.startsWith("-")) return [];
    const amount = Number(prefix + number.replaceAll(",", ""));
    if (!Number.isFinite(amount) || (parts.length > 1 && !unit) || parsed.some((p) => p.unit === unit)) return [];
    parsed.push({ unit, amount });
  }
  return parsed;
}

async function amountSeries(dir, target, now, fetchImpl, readFileImpl) {
  const { quota, user } = target;
  const tags = amountTags(quota.balance);
  if (!tags.length) return { status: "available", series: [] };

  let stored;
  try {
    stored = JSON.parse(await readFileImpl(join(dir, "balance-history.json"), "utf8"));
  } catch {
    // Some NovaDesk versions only make the recent trend available with their kept cards.
  }
  const key = quota.provider + "|" + user;
  const readings = tags.map(({ unit, amount }) => {
    const historyKey = tags.length > 1 ? key + "|" + unit : key;
    const saved = stored && Object.hasOwn(stored, historyKey) && Array.isArray(stored[historyKey]) ? stored[historyKey] : [];
    const points = pointsOf(saved, "amount", now);
    if (points.length && !quota.error && !quota.readError && !quota.asOf && quota.readAt) {
      return { unit, points: pointsOf([...saved, { at: quota.readAt, amount }], "amount", now) };
    }
    return { unit, points };
  });
  const series = readings.map(({ unit, points }) => ({ name: unit, unit, days: dailySeries(points, "amount", now) }));
  if (series.every((line) => line.days.some((day) => day.at))) return { status: "available", series };

  const reply = await readNovaDeskList(target.base, "/v1/novadesk/quotas/cards", fetchImpl);
  const cards = reply.rows.filter((row) => sameAccount(row, target) && row.kind === quota.kind && row.balanceTrend && !row.estimate);
  if (cards.length === 1) {
    const card = cards[0];
    const trend = card.balanceTrend;
    const balance = amountTags(card.balance);
    const unit = typeof trend.currency === "string" && trend.currency.trim()
      ? trend.currency.trim() : balance.length === 1 ? balance[0].unit : null;
    const line = series.find((entry) => entry.unit === unit);
    if (line && !line.days.some((day) => day.at)) line.days = dailySeries(pointsOf(trend.points, "amount", now), "amount", now);
  }
  return { status: reply.status, series: series.filter((line) => line.days.some((day) => day.at)) };
}

export async function buildBalanceTrend({ dir = novadeskConfigDir(), target, now = new Date(), fetchImpl = fetch, readFileImpl = readFile }) {
  const { status, series } = target.mode === "amount"
    ? await amountSeries(dir, target, now, fetchImpl, readFileImpl)
    : await quotaSeries(target, now, fetchImpl);
  return {
    status: series.length ? "available" : status === "available" ? "empty" : status,
    mode: target.mode,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    series,
  };
}
