import { test } from "bun:test";
import assert from "node:assert/strict";
import { fetchFreeTokens } from "../src/aihot.js";

// 站点新契约：机器可读入口是 free-tokens.md。
// 旧的 /free-tokens.data 是网页私有端点，现对程序请求一律 403 use_open_interfaces；
// UA 含 novadesk-free-tokens 会被站点级 567 拦截，所以 UA 只能声明宿主本身。
const MD = [
  "## 每天都能领（1 个）",
  "",
  "### 某厂商每日签到领 100 积分",
  "",
  "- 提供方：DeepSeek",
  "- 能领多少：≈¥0.5（每天 · 100 积分，按官方单独充值 10 元买 2000 积分）",
  "- 怎么领：网页签到。",
  "- 核实：2026-11-28 22:04（北京时间）；官方页面",
  "- 去领：https://example.com/daily",
].join("\n");

test("requests the documented free-tokens.md with an honest, non-blocked UA", async () => {
  let seen = null;
  const fake = async (url, init) => { seen = { url, init }; return { ok: true, status: 200, text: async () => MD }; };
  const d = await fetchFreeTokens(fake);
  assert.equal(seen.url, "https://aihot.news/free-tokens.md");
  assert.doesNotMatch(seen.init.headers["User-Agent"], /novadesk-free-tokens/i);
  assert.equal(seen.init.headers.Accept, "text/markdown");
  assert.ok(seen.init.signal, "request must stay cancellable via timeout signal");
  assert.equal(d.deals.length, 1);
  assert.equal(d.deals[0].provider, "DeepSeek");
});
test("403 use_open_interfaces surfaces the site reason", async () => {
  const fake = async () => ({ ok: false, status: 403, statusText: "Forbidden", text: async () => JSON.stringify({ error: "use_open_interfaces", message: "请改用开放入口：https://aihot.news/free-tokens.md" }) });
  await assert.rejects(() => fetchFreeTokens(fake), (e) => /AIHOT 403/.test(e.message) && /use_open_interfaces/.test(e.message));
});
test("blocked (567) surfaces the error code instead of empty data", async () => {
  const fake = async () => ({ ok: false, status: 567, text: async () => JSON.stringify({ error: "blocked", code: 567 }) });
  await assert.rejects(() => fetchFreeTokens(fake), (e) => /AIHOT 567/.test(e.message) && /blocked/.test(e.message));
});
test("non-ok without a body still reports the status", async () => {
  const fake = async () => ({ ok: false, status: 500, statusText: "Server Error" });
  await assert.rejects(() => fetchFreeTokens(fake), /AIHOT 500/);
});
test("non-ok with a non-JSON body surfaces the raw body", async () => {
  const fake = async () => ({ ok: false, status: 403, statusText: "Forbidden", text: async () => "<html>Forbidden</html>" });
  await assert.rejects(() => fetchFreeTokens(fake), /AIHOT 403 Forbidden：<html>Forbidden<\/html>/);
});
test("timeout is reported, not swallowed", async () => {
  const fake = async () => { const e = new Error("The operation timed out"); e.name = "TimeoutError"; throw e; };
  await assert.rejects(() => fetchFreeTokens(fake), /AIHOT 请求超时（15s）/);
});
test("unparseable page throws instead of caching an empty dataset", async () => {
  const html = async () => ({ ok: true, status: 200, text: async () => "<html><body>maintenance</body></html>" });
  await assert.rejects(() => fetchFreeTokens(html), /未解析到任何羊毛条目/);
  const empty = async () => ({ ok: true, status: 200, text: async () => "" });
  await assert.rejects(() => fetchFreeTokens(empty), /未解析到任何羊毛条目/);
});
