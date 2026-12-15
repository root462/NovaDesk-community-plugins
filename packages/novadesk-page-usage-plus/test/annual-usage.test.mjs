import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createHandler } from "../lib/server.mjs";

const nativeFetch = globalThis.fetch;
const dir = fileURLToPath(new URL("./fixtures/no-config/", import.meta.url));
const DAY_MS = 86_400_000;

async function serve(t, now = new Date(2024, 2, 1, 0, 3), options = {}) {
  if (now) t.mock.timers.enable({ apis: ["Date"], now });
  const server = createServer(createHandler({ dir, ...options }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function gatewayPeriod(input) {
  const url = new URL(input);
  assert.equal(url.origin, "http://127.0.0.1:3425");
  assert.equal(url.pathname, "/v1/novadesk/usage");
  return url.searchParams.get("period");
}

function datesIn(period) {
  const [first, last] = period.split("..").map((date) => Date.parse(date + "T00:00:00Z"));
  return Array.from({ length: (last - first) / DAY_MS + 1 }, (_, i) => new Date(first + i * DAY_MS).toISOString().slice(0, 10));
}

function dailySummary(period) {
  return {
    period,
    bucket: "day",
    sessions: [{ name: "fixture note never forwarded" }],
    series: datesIn(period).map((date) => ({
      time: date + "T00:00:00+14:00",
      input: 0,
      output: 0,
      cache_read: 0,
    })),
  };
}

async function annualHeaders(base) {
  const html = await (await nativeFetch(base)).text();
  const token = html.match(/name="usage-plus-balance-token" content="([^"]+)"/)?.[1];
  assert.ok(token);
  return { Origin: "null", Authorization: `Bearer ${token}` };
}

test("年度路由独立读取宿主当前年的已过去日期，跨闰日并保留源日期和零值", async (t) => {
  const periods = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const period = gatewayPeriod(input);
    periods.push(period);
    const summary = dailySummary(period);
    for (const point of summary.series) {
      if (point.time.startsWith("2024-02-29")) {
        Object.assign(point, { input: 30, output: 12, cache_read: undefined, cache_write: 7, cache_unknown_calls: 3 });
      } else if (point.time.startsWith("2024-03-01")) {
        point.cache_unknown_calls = "9";
      }
    }
    return Response.json(summary);
  });
  const base = await serve(t);
  assert.equal((await nativeFetch(base)).status, 200);
  assert.deepEqual(periods, []);

  const endpoint = base + "/api/usage/annual";
  const headers = await annualHeaders(base);
  for (const year of ["2025", "bad", "0000", "999", "2024x"]) {
    assert.equal((await nativeFetch(endpoint + "?year=" + year, { headers })).status, 400);
  }
  assert.equal((await nativeFetch(endpoint, { method: "POST" })).status, 405);
  assert.equal((await nativeFetch(endpoint, { headers: { Origin: "https://unrelated.example" } })).status, 403);
  assert.deepEqual(periods, []);

  const response = await nativeFetch(endpoint, { headers });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(periods, ["2024-01-01..2024-02-28", "2024-02-29..2024-03-01"]);
  assert.deepEqual({ year: data.year, today: data.today, complete: data.complete }, { year: 2024, today: "2024-03-01", complete: true });
  assert.equal(data.days.length, 61);
  assert.deepEqual(data.days[0], { date: "2024-01-01", input: 0, output: 0, cacheRead: 0 });
  assert.deepEqual(data.days.at(-2), { date: "2024-02-29", input: 30, output: 12, cacheRead: null, cacheWrite: 7, cacheUnknownCalls: 3 });
  assert.deepEqual(data.days.at(-1), { date: "2024-03-01", input: 0, output: 0, cacheRead: 0 });
  assert.doesNotMatch(JSON.stringify(data), /fixture note/);
});

test("元旦单日用官方整段汇总，去年整年按日返回", async (t) => {
  const periods = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const period = gatewayPeriod(input);
    periods.push(period);
    if (period === "2025-01-01..2025-01-01") {
      return Response.json({
        period, since: "2025-01-01T00:00:00-08:00", bucket: "hour",
        input: 20, output: 10, cache_read: 40, series: [{ input: 3 }],
      });
    }
    return Response.json(dailySummary(period));
  });
  const base = await serve(t, new Date(2025, 0, 1, 0, 0));
  const headers = await annualHeaders(base);
  const current = await nativeFetch(base + "/api/usage/annual?year=2025", { headers });
  assert.deepEqual(await current.json(), {
    year: 2025, today: "2025-01-01", complete: true,
    days: [{ date: "2025-01-01", input: 20, output: 10, cacheRead: 40 }],
  });
  assert.deepEqual(periods.splice(0), ["2025-01-01..2025-01-01"]);

  const previous = await (await nativeFetch(base + "/api/usage/annual?year=2024", { headers })).json();
  assert.equal(previous.complete, true);
  assert.equal(previous.today, "2025-01-01");
  assert.equal(previous.days.length, 366);
  assert.equal(previous.days[0].date, "2024-01-01");
  assert.equal(previous.days.at(-1).date, "2024-12-31");
  assert.equal(periods.length, 7);
  assert.ok(periods.every((period) => datesIn(period).length <= 60));
});

test("年度缺段、错误桶、重复和无效值不补零，部分结果可重试", async (t) => {
  let attempt = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    const period = gatewayPeriod(input);
    const summary = dailySummary(period);
    if (attempt === 2) return Response.json({ error: "fixture upstream error" }, { status: 503 });
    if (attempt === 0 && period.startsWith("2024-01-01")) {
      // NovaDesk can return HTTP 200 with the preset's period after a fallback.
      summary.period = "30d";
    } else if (attempt === 0) {
      summary.series[0].input = "0";
      summary.series.push({ ...summary.series[1] });
    }
    if (attempt === 3 && period.startsWith("2024-01-01")) summary.bucket = "week";
    return Response.json(summary);
  });
  const base = await serve(t, new Date(2024, 2, 3));
  const endpoint = base + "/api/usage/annual?year=2024";
  const headers = await annualHeaders(base);
  const failedShape = await nativeFetch(endpoint, { headers });
  assert.equal(failedShape.status, 200);
  assert.deepEqual(await failedShape.json(), {
    year: 2024, today: "2024-03-03", complete: false,
    days: [{ date: "2024-03-03", input: 0, output: 0, cacheRead: 0 }],
  });

  attempt = 1;
  const retry = await (await nativeFetch(endpoint, { headers })).json();
  assert.equal(retry.complete, true);
  assert.equal(retry.days.length, 63);

  attempt = 2;
  const unavailable = await nativeFetch(endpoint, { headers });
  assert.equal(unavailable.status, 502);
  assert.deepEqual(await unavailable.json(), { error: "Annual usage unavailable" });

  attempt = 3;
  const weekly = await (await nativeFetch(endpoint, { headers })).json();
  assert.equal(weekly.complete, false);
  assert.deepEqual(weekly.days.map(({ date }) => date), ["2024-03-01", "2024-03-02", "2024-03-03"]);
});

test("年度请求同年合并，并发跨年查询最多两路", async (t) => {
  const requests = [];
  let active = 0;
  let peak = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    const period = gatewayPeriod(input);
    requests.push(period);
    active++;
    peak = Math.max(peak, active);
    await setTimeout(10);
    active--;
    return Response.json(dailySummary(period));
  });
  const base = await serve(t);
  const headers = await annualHeaders(base);
  const load = (year) => nativeFetch(`${base}/api/usage/annual?year=${year}`, { headers }).then((response) => response.json());
  const [a, b, c] = await Promise.all([load(2022), load(2022), load(2023)]);
  assert.equal(a.complete, true);
  assert.deepEqual(a, b);
  assert.equal(c.complete, true);
  assert.equal(requests.length, 14);
  assert.equal(peak, 2);
});

test("历史零值过期后重新读取，暂时失败时保留可用快照", async (t) => {
  const saved = new Map();
  const annualCache = {
    read: async () => [...saved.values()],
    write: async (year, namespace, days) => {
      for (const day of days) saved.set(day.date, day);
    },
  };
  const periods = [];
  let imported = false;
  let unavailable = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    const period = gatewayPeriod(input);
    periods.push(period);
    if (unavailable && period.startsWith("2024-01-01")) return Response.json(null, { status: 503 });
    const data = dailySummary(period);
    const first = data.series.find(({ time }) => time.startsWith("2024-01-01"));
    if (first && imported) first.cache_write = 700;
    return Response.json(data);
  });
  const now = new Date(2024, 0, 5, 10);
  const base = await serve(t, now, { annualCache });
  const headers = await annualHeaders(base);
  const read = async () => (await nativeFetch(base + "/api/usage/annual?year=2024", { headers })).json();

  const original = await read();
  assert.equal(original.days[0].input, 0);
  assert.equal(saved.get("2024-01-01").checkedAt, now.getTime());
  assert.ok(original.days.every((day) => !Object.hasOwn(day, "checkedAt")));
  assert.deepEqual(periods.splice(0), ["2024-01-01..2024-01-05"]);

  imported = true;
  t.mock.timers.setTime(now.getTime() + DAY_MS - 1);
  assert.equal((await read()).days[0].cacheWrite, undefined);
  assert.deepEqual(periods.splice(0), ["2024-01-04..2024-01-06"]);

  unavailable = true;
  t.mock.timers.setTime(now.getTime() + DAY_MS);
  const partial = await read();
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.days[0], original.days[0]);
  assert.deepEqual(periods.splice(0), ["2024-01-01..2024-01-03", "2024-01-05..2024-01-06"]);

  unavailable = false;
  const recovered = await read();
  assert.equal(recovered.complete, true);
  assert.equal(recovered.days[0].cacheWrite, 700);
  assert.equal(saved.get("2024-01-01").checkedAt, now.getTime() + DAY_MS);
});

test("年度接口要求页面令牌；本机会话走原生去重汇总，重开只查询最近两天", async (t) => {
  let settings = { sessionReads: { asked: true, all: false, agents: { codex: true } } };
  const readFile = fs.readFile;
  t.mock.method(fs, "readFile", async (path, ...args) => {
    if (path === join(dir, "settings.json")) return JSON.stringify(settings);
    return readFile(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  const reads = [];
  let updated = false;
  let revokeDuringRead = false;
  let upstreamDown = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    const period = url.searchParams.get("period");
    const combined = url.pathname.endsWith("/requests");
    if (combined) assert.equal(url.searchParams.get("limit"), "1");
    reads.push([combined ? "combined" : "gateway", period]);
    if (upstreamDown) return Response.json(null, { status: 503 });
    const summary = dailySummary(period);
    if (combined) {
      summary.rows = [{ transcript: "private fixture row" }];
      for (const point of summary.series) {
        if (point.time.startsWith("2024-01-01")) point.input = updated ? 40 : 30;
      }
      if (revokeDuringRead) settings = { sessionReads: { asked: true, all: false, agents: { codex: false } } };
    }
    return Response.json(summary);
  });
  const stored = new Map();
  const annualCache = {
    read: async (year, namespace) => stored.get(`${year}:${namespace}`) || [],
    write: async (year, namespace, rows) => {
      const key = `${year}:${namespace}`;
      const value = new Map((stored.get(key) || []).map((row) => [row.date, row]));
      for (const row of rows) value.set(row.date, row);
      stored.set(key, [...value.values()]);
    },
  };

  const base = await serve(t, new Date(2024, 0, 5), { annualCache });
  const annual = "/api/usage/annual?year=2024";
  const headers = await annualHeaders(base);
  const preflight = await nativeFetch(base + annual, { method: "OPTIONS", headers: { Origin: "null" } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-headers"), "Authorization");
  assert.equal((await nativeFetch(base + annual, { headers: { ...headers, Origin: "https://wrong.example" } })).status, 403);
  const withoutToken = await nativeFetch(base + annual, { headers: { Origin: "null" } });
  assert.equal(withoutToken.status, 403);
  assert.equal(withoutToken.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(reads, []);
  const raw = await (await nativeFetch(base + annual, { headers })).text();
  assert.doesNotMatch(raw, /private fixture row|transcript/);
  assert.equal(JSON.parse(raw).days[0].input, 30);
  assert.deepEqual(reads.splice(0), [["combined", "2024-01-01..2024-01-05"]]);
  assert.deepEqual([...stored.values()][0].map(({ date }) => date), ["2024-01-01", "2024-01-02", "2024-01-03"]);

  const restarted = await serve(t, null, { annualCache });
  const local = await annualHeaders(restarted);
  const warm = await (await nativeFetch(restarted + annual, { headers: local })).json();
  assert.equal(warm.days[0].input, 30);
  assert.deepEqual(reads.splice(0), [["combined", "2024-01-04..2024-01-05"]]);
  updated = true;
  const forced = await (await nativeFetch(restarted + annual + "&refresh=1", { headers: local })).json();
  assert.equal(forced.days[0].input, 40);
  assert.deepEqual(reads.splice(0), [["combined", "2024-01-01..2024-01-05"]]);

  const unauthorized = await (await nativeFetch(restarted + annual, { headers })).json();
  assert.equal(unauthorized.error, "forbidden");
  assert.deepEqual(reads, []);
  revokeDuringRead = true;
  const revoked = await (await nativeFetch(restarted + annual, { headers: local })).json();
  assert.equal(revoked.days[0].input, 0);
  assert.deepEqual(reads.splice(0), [["combined", "2024-01-04..2024-01-05"], ["gateway", "2024-01-01..2024-01-05"]]);
  assert.equal((await (await nativeFetch(restarted + annual, { headers: local })).json()).days[0].input, 0);
  assert.deepEqual(reads.splice(0), [["gateway", "2024-01-04..2024-01-05"]]);

  const past = restarted + "/api/usage/annual?year=2023";
  assert.equal((await (await nativeFetch(past, { headers: local })).json()).days.length, 365);
  assert.equal(reads.splice(0).length, 7);
  assert.equal((await (await nativeFetch(past, { headers: local })).json()).days.length, 365);
  assert.deepEqual(reads, []);

  settings.usageCleared = [{ at: 1704412800000 }];
  upstreamDown = true;
  assert.equal((await nativeFetch(restarted + annual, { headers: local })).status, 502);
  assert.deepEqual(reads, [["gateway", "2024-01-01..2024-01-05"]]);
});
