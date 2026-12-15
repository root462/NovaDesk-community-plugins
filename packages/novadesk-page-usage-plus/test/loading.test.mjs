import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler } from "../lib/server.mjs";

const dir = fileURLToPath(new URL("./fixtures/no-config/", import.meta.url));
const nativeFetch = globalThis.fetch;

async function serve(t, options) {
  const server = createServer(createHandler({ dir, ...options }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("首屏只等摘要，类目计数只要一行，搜索和 MCP 明细仍按需分页", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin, "http://127.0.0.1:3425");
    const period = url.searchParams.get("period");
    const limit = url.searchParams.get("limit");
    const offset = url.searchParams.get("offset");
    const purpose = url.searchParams.get("purpose");
    calls.push([period, purpose, limit, offset]);
    if (url.pathname === "/v1/novadesk/usage") {
      return Response.json({
        calls: 502,
        models: [{ model: "test-model", calls: 502 }],
        series: [
          { label: "Dec 5", time: "2026-12-05T00:00:00+08:00", calls: 502, input: 420, output: 81, cache_read: 10000, cache_unknown_calls: 2 },
          { label: "Dec 6", input: 0, output: 0, cache_read: 0, cache_unknown_calls: 0 },
          { label: "Dec 7", input: "12", output: null, cache_read: false },
        ],
      });
    }
    assert.equal(url.pathname, "/v1/novadesk/usage/requests");
    const length = Math.min(Number(limit), 501 - Number(offset));
    return Response.json({ total: 501, rows: Array.from({ length }, () => ({ host: "test", req: "lookup" })) });
  });
  const base = await serve(t);
  const get = async (query) => {
    const response = await nativeFetch(`${base}/api/data?${query}`);
    assert.equal(response.status, 200);
    return response.json();
  };

  const overview = await get("period=7d&section=overview");
  assert.equal(overview.totals.calls, 502);
  assert.equal(overview.models[0].name, "test-model");
  assert.equal(overview.counts, undefined);
  assert.equal(overview.series[0].time, "2026-12-05T00:00:00+08:00");
  assert.deepEqual(overview.series.map(({ input, output, cacheRead, cacheUnknownCalls }) => [input, output, cacheRead, cacheUnknownCalls]), [
    [420, 81, 10000, 2],
    [0, 0, 0, 0],
    [null, null, null, null],
  ]);
  assert.deepEqual(calls.splice(0), [["7d", null, null, null]]);

  const counts = await get("period=7d&section=counts");
  assert.deepEqual(counts.counts, { search: 501, mcp: 501 });
  assert.deepEqual(calls.splice(0).sort(), [["7d", "kind:mcp", "1", "0"], ["7d", "kind:web_search", "1", "0"]]);

  const search = await get("period=7d&section=search");
  assert.equal(search.search.native.total, 501);
  assert.equal(search.search.tavily, undefined);
  assert.deepEqual(calls.splice(0), [["7d", "kind:web_search", "500", "0"], ["7d", "kind:web_search", "500", "500"]]);

  const mcp = await get("period=30d&section=mcp");
  assert.equal(mcp.mcp.total, 501);
  assert.deepEqual(calls.splice(0), [["30d", "kind:mcp", "500", "0"], ["30d", "kind:mcp", "500", "500"]]);
  assert.deepEqual(await get("period=30d&section=mcp"), mcp);
  assert.deepEqual(calls, []);
});

test("环比在首屏后读取紧邻的前一等长日期区间，沿用网关日历", async (t) => {
  const periods = new Map([
    ["today", { since: "2027-01-01T00:00:00+14:00", from: "2026-12-31", to: "2026-12-31" }],
    ["7d", { since: "2026-11-05T00:00:00-05:00", from: "2026-10-29", to: "2026-11-04" }],
    ["30d", { since: "2026-11-12T00:00:00+08:00", from: "2026-10-13", to: "2026-11-11" }],
  ]);
  const calls = [];
  let supportsRanges = true;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, "http://127.0.0.1:3425/v1/novadesk/usage");
    const period = url.searchParams.get("period");
    calls.push(period);
    if (periods.has(period)) return Response.json({ period, since: periods.get(period).since, calls: 110 });
    const expected = [...periods.values()].find(({ from, to }) => period === `${from}..${to}`);
    assert.ok(expected);
    return Response.json({
      period: supportsRanges ? period : "today",
      since: expected.from + "T00:00:00Z",
      calls: 100,
      input: 90,
      output: 10,
      cache_read: 999,
    });
  });
  const base = await serve(t, { billingCacheDir: dir });
  const get = (period, section) => nativeFetch(`${base}/api/data?period=${period}&section=${section}`).then((res) => {
    assert.equal(res.status, 200);
    return res.json();
  });
  for (const [period, { since, from, to }] of periods) {
    const overview = await get(period, "overview");
    assert.equal(overview.comparison, undefined);
    assert.deepEqual(calls.splice(0), [period]);
    assert.deepEqual((await get(period, "comparison")).comparison, { since, from, to, calls: 100, tokens: 100 });
    assert.deepEqual(calls.splice(0), [`${from}..${to}`]);
  }
  supportsRanges = false;
  const unsupported = await nativeFetch(`${base}/api/data?period=today&section=comparison&refresh=1`).then((res) => res.json());
  assert.deepEqual(unsupported, { comparison: null });
});

test("耗时按汇总的周期在首屏之外统计，排除重试、清除项和不可测速的结果", async (t) => {
  const config = await mkdtemp(join(tmpdir(), "usage-plus-timing-"));
  t.after(() => rm(config, { recursive: true, force: true }));
  const snapshot = "2020-01-03T02:00:00Z";
  const record = (fields) => ({ t: snapshot, provider: "fixture", model: "model", ...fields });
  const rows = [
    record({ t: "2020-01-02T23:59:59Z", ms: 99000, ttft_ms: 200, out: 22 }),
    record({ ms: 3000, ttft_ms: 1000, out: 300 }),
    record({ ms: 6000, ttft_ms: 1000, out: 100 }),
    record({ route_id: 7, ms: 500, status: 500 }),
    record({ route_id: 7, ms: 3000, ttft_ms: 1000, out: 100 }),
    record({ route_id: 8, ms: 1000, status: 500 }),
    record({ ms: 2000, ttft_ms: 500, out: 150, canceled: true }),
    record({ ms: 1000, ttft_ms: 500, out: 110, flow_ms: 50 }),
    record({ ms: 2000 }),
    record({ ms: 99000, handed_on: true }),
    record({ ms: 99000, source: "probe" }),
    record({ ms: 99000, model: "cleared" }),
    record({ t: "2999-01-03T02:00:00Z", ms: 99000 }),
  ];
  await Promise.all([
    writeFile(join(config, "settings.json"), JSON.stringify({
      usageCleared: [{ at: Date.parse(snapshot), provider: "fixture", model: "cleared" }],
    })),
    writeFile(join(config, "usage.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n{"),
  ]);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    calls.push(String(input));
    assert.equal(input, "http://127.0.0.1:3425/v1/novadesk/usage?period=today");
    return Response.json({ since: "2020-01-03T00:00:00Z", calls: 7, errors: 1, canceled: 1 });
  });
  const base = await serve(t, { dir: config, billingCacheDir: config });
  const get = (section) => nativeFetch(`${base}/api/data?section=${section}`).then((res) => res.json());
  const overview = await get("overview");
  assert.equal(overview.timing, undefined);
  assert.equal(overview.totals.canceled, 1);
  assert.deepEqual((await get("timing")).timing, { durationMs: 18_000, fastest: 150, slowest: 20, average: 500_000 / 9000 });
  assert.equal(calls.length, 1);
});

test("用量摘要读取 NovaDesk 计费设置和本机汇率，刷新后采用新设置", async (t) => {
  const config = await mkdtemp(join(tmpdir(), "usage-plus-billing-"));
  t.after(() => rm(config, { recursive: true, force: true }));
  const cache = join(config, "cache");
  await mkdir(cache);
  const settings = join(config, "settings.json");
  const privateMarker = ["private", "fixture", "value"].join("-");
  const vendor = [
    { id: "native", preset: "deepseek", chat: "https://api.deepseek.com/v1", key: privateMarker },
    { id: "relay", preset: "deepseek", chat: "https://api.relay.example/v1" },
    { id: "regional", chat: "https://api.example.cn/v1" },
    { id: "custom", catalog: "fixture-cn", chat: "https://api.example.test/v1" },
    { id: "unused", chat: "https://unused.example.cn/v1" },
  ];
  await Promise.all([
    writeFile(settings, JSON.stringify({ currency: "cny", fixture: privateMarker })),
    writeFile(join(cache, "fxrate.json"), JSON.stringify({ rate: 6.8 })),
    writeFile(join(cache, "models.json"), JSON.stringify({ "fixture-cn": { api: "https://api.example.test" } })),
    writeFile(join(config, "providers.json"), JSON.stringify({ providers: vendor })),
  ]);

  t.mock.method(globalThis, "fetch", async (input) => {
    assert.equal(input, "http://127.0.0.1:3425/v1/novadesk/usage?period=today");
    return Response.json({ cost: 2, providers: vendor.slice(0, -1).map(({ id }) => ({ id })) });
  });
  const base = await serve(t, { dir: config, billingCacheDir: cache });
  const get = () => nativeFetch(`${base}/api/data?section=overview&refresh=1`).then((res) => res.json());

  const cny = await get();
  assert.equal(cny.totals.cost, 2);
  assert.deepEqual(cny.billing, { currency: "cny", totalCurrency: "cny", rate: 6.8, yuanProviders: [] });
  assert.ok(!JSON.stringify(cny).includes(privateMarker));
  await writeFile(settings, JSON.stringify({ currency: "provider", totalCurrency: "usd" }));
  const provider = await get();
  assert.deepEqual(provider.billing, {
    currency: "provider", totalCurrency: "usd", rate: 6.8, yuanProviders: ["native", "regional", "custom"],
  });
  assert.equal(provider.totals.cost, 2);
  assert.ok(!JSON.stringify(provider).includes(privateMarker));
  await writeFile(settings, JSON.stringify({ currency: "usd" }));
  assert.deepEqual((await get()).billing, { currency: "usd" });
});

test("余额接口需要本地页面的令牌，且只读取 NovaDesk 快照", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin, "http://127.0.0.1:3425");
    calls.push(url.pathname + url.search);
    return Response.json({ data: [] });
  });
  const base = await serve(t);
  const path = `${base}/api/balances`;
  const origin = { Origin: "null" };
  const denied = await nativeFetch(path, { headers: origin });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(calls, []);

  const html = await nativeFetch(base, { headers: origin });
  assert.equal(html.headers.get("access-control-allow-origin"), null);
  assert.equal(html.headers.get("cache-control"), "no-store");
  const token = (await html.text()).match(/name="usage-plus-balance-token" content="([^"]+)"/)?.[1];
  assert.ok(token);
  const beforeGet = await nativeFetch(path, { method: "OPTIONS", headers: origin });
  assert.equal(beforeGet.status, 204);
  assert.equal(beforeGet.headers.get("access-control-allow-headers"), "Authorization");

  const headers = { ...origin, Authorization: `Bearer ${token}` };
  const otherSite = await nativeFetch(path, { headers: { ...headers, Origin: "https://example.test" } });
  assert.equal(otherSite.status, 403);
  const wrongHost = await new Promise((resolve, reject) => {
    request(base, { headers: { Host: "example.test" } }, (res) => {
      res.setEncoding("utf8");
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve(body));
    }).on("error", reject).end();
  });
  assert.doesNotMatch(wrongHost, /usage-plus-balance-token/);

  const authorized = await nativeFetch(path, { headers });
  assert.equal(authorized.status, 200);
  assert.deepEqual((await authorized.json()).items, []);
  assert.deepEqual(calls.sort(), ["/v1/novadesk/accounts", "/v1/novadesk/quotas?kept=1"]);
});

test("余额趋势在点击后按账号查询，复用余额页的权限和已读取的账号快照", async (t) => {
  const calls = [];
  const owner = "owner@example.invalid";
  const observedAt = new Date(Date.now() - 60_000).toISOString();
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin, "http://127.0.0.1:3425");
    calls.push(url.pathname);
    if (url.pathname === "/v1/novadesk/accounts") return Response.json({ data: [] });
    if (url.pathname === "/v1/novadesk/quotas") {
      assert.equal(url.searchParams.get("kept"), "1");
      return Response.json({ data: [
        { provider: "demo", kind: "subscription", user: owner, windows: [{ name: "Weekly", remaining: 80 }] },
      ] });
    }
    assert.equal(url.pathname, "/v1/novadesk/quotas/history");
    assert.equal(url.searchParams.get("provider"), "demo");
    assert.equal(url.searchParams.get("user"), owner);
    return Response.json({ data: [{ provider: "demo", user: owner, lines: [
      { name: "Weekly", points: [{ at: observedAt, left: 80 }] },
    ] }] });
  });
  const base = await serve(t);
  const trendURL = (id) => `${base}/api/balances/trend?id=${id}`;
  const denied = await nativeFetch(trendURL("0".repeat(32)), { headers: { Origin: "null" } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const html = await (await nativeFetch(base)).text();
  const token = html.match(/name="usage-plus-balance-token" content="([^"]+)"/)?.[1];
  const headers = { Origin: "null", Authorization: `Bearer ${token}` };
  assert.equal((await nativeFetch(trendURL(owner), { headers })).status, 400);
  assert.equal((await nativeFetch(trendURL("0".repeat(32)), { headers: { ...headers, Origin: "https://example.test" } })).status, 403);
  assert.deepEqual(calls, []);

  const data = await (await nativeFetch(base + "/api/balances", { headers })).json();
  assert.match(data.items[0].trendId, /^[a-f0-9]{32}$/);
  assert.equal(calls.length, 2);
  assert.equal((await nativeFetch(trendURL("0".repeat(32)), { headers })).status, 404);
  assert.equal(calls.length, 2);
  const read = await nativeFetch(trendURL(data.items[0].trendId), { headers });
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("cache-control"), "no-store");
  const trend = await read.json();
  assert.equal(trend.status, "available");
  assert.ok(trend.series[0].days.some((day) => day.value === 80));
  assert.doesNotMatch(JSON.stringify(trend), /example\.invalid/);
  assert.deepEqual(calls, ["/v1/novadesk/quotas", "/v1/novadesk/accounts", "/v1/novadesk/quotas/history"]);
});

test("页头使用安装包版本，桌面 GitHub 链接只允许持令牌的 POST", async (t) => {
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const calls = [];
  const base = await serve(t, { openProject: (...args) => { calls.push(args); } });
  const html = await (await nativeFetch(base)).text();
  assert.equal(html.match(/name="usage-plus-version" content="([^"]+)"/)?.[1], manifest.version);
  assert.equal(html.match(/name="usage-plus-repository" content="([^"]+)"/)?.[1], new URL(manifest.homepage).origin + new URL(manifest.homepage).pathname);
  const icon = await nativeFetch(`${base}/icon.png`);
  assert.equal(icon.headers.get("Content-Type"), "image/png");
  const iconFile = await readFile(new URL(`../${manifest.novadesk.page.icon}`, import.meta.url));
  assert.deepEqual(Buffer.from(await icon.arrayBuffer()), iconFile);
  assert.equal(manifest.novadesk.icon, `data:image/png;base64,${iconFile.toString("base64")}`);
  const token = html.match(/name="usage-plus-balance-token" content="([^"]+)"/)?.[1];
  assert.ok(token);
  const path = `${base}/api/repository?url=https://example.test`;
  const headers = { Authorization: `Bearer ${token}`, Origin: "null" };
  assert.equal((await nativeFetch(path, { headers })).status, 405);
  assert.equal((await nativeFetch(path, { method: "POST" })).status, 403);
  assert.equal((await nativeFetch(path, { method: "POST", headers: { ...headers, Origin: "https://example.test" } })).status, 403);
  assert.deepEqual(calls, []);
  const preflight = await nativeFetch(path, { method: "OPTIONS", headers: { Origin: "null" } });
  assert.equal(preflight.headers.get("access-control-allow-methods"), "POST");
  const res = await nativeFetch(path, { method: "POST", headers });
  assert.equal(res.status, 204);
  assert.deepEqual(calls, [[]]);
});
