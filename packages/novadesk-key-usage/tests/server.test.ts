import { mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { cleanPrefs, startServer, type ServerOptions } from "../src/server";
import { digestText, digestTime, payloadFor, platformOf, validWebhook } from "../src/digest";
import { resolveDisplay } from "../src/settings";
import { aggregate } from "../src/aggregate";
import type { Usage } from "../src/shared/types";
import { call } from "../src/source";
import { VERSION } from "../src/version";
import pkg from "../package.json";

const load = async () => ({
  calls: [
    call({ t: new Date(Date.now() - 60_000), agent: "a", provider: "p", model: "m", callerKeyId: "k1", callerKeyName: "team", input: 10, output: 5, cacheRead: 1000, cacheWrite: 85, cost: 0.1 }),
  ],
  source: { kind: "cli" as const, detail: "test" },
});
const settings = async () => ({ raw: { lang: "zh", chineseUnits: true, timeZone: "Asia/Tokyo", currency: "usd" }, from: "cli" as const });

async function serve(extra: Partial<ServerOptions> = {}) {
  const prefsFile = join(mkdtempSync(join(tmpdir(), "ku-")), "prefs.json");
  const s = await startServer({ port: 0, load, settings, prefsFile, ...extra });
  return { ...s, prefsFile, base: `http://127.0.0.1:${s.port}` };
}

async function tokenOf(base: string) {
  const html = await (await fetch(`${base}/?lang=zh&theme=dark`)).text();
  return { html, token: html.match(/name="key-usage-token" content="([^"]+)"/)![1] };
}

// fetch() can't set Host: ask as NovaDesk's proxy would, with node:http
function ask(port: number, path: string, headers: Record<string, string>) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path, headers }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body }));
      })
      .on("error", reject);
  });
}

describe("the service", () => {
  test("serves the built React page with a token, its assets, and guarded data", async () => {
    const s = await serve();
    try {
      expect((await (await fetch(`${s.base}/healthz`)).json()).name).toBe("novadesk-key-usage");
      const { html, token } = await tokenOf(s.base);
      expect(token.length).toBeGreaterThan(20);
      expect(html).toContain('class="dark"');
      expect(html).toContain('<script src="./bridge.js"></script>');
      expect(html).toMatch(/<script type="module" src="\.\/assets\/app\.js">/);
      expect((await fetch(`${s.base}/assets/app.js`)).headers.get("content-type")).toMatch(/javascript/);
      expect((await fetch(`${s.base}/assets/style.css`)).status).toBe(200);
      // the sandboxed frame loads the module script in CORS mode
      const mod = await fetch(`${s.base}/assets/app.js`, { headers: { Origin: "null" } });
      expect(mod.headers.get("access-control-allow-origin")).toBe("null");
      expect((await fetch(`${s.base}/bridge.js`)).status).toBe(200);
      expect((await fetch(`${s.base}/../package.json`)).status).toBe(404);
      expect((await fetch(`${s.base}/%2e%2e/package.json`)).status).toBe(404);

      expect((await fetch(`${s.base}/api/usage`)).status).toBe(401);
      const body = await (await fetch(`${s.base}/api/usage`, { headers: { "x-key-usage-token": token } })).json();
      // the total is every token: 10 + 5 + 1000 + 85
      const t = body.totals.today;
      expect(t.input + t.output + t.cacheRead + t.cacheWrite).toBe(1100);
      expect(body.dimensions.key[0].label).toBe("team");
      expect(body.display).toMatchObject({ chineseUnits: true, timeZone: "Asia/Tokyo", lang: "zh", currency: "usd" });
      expect(body.timeZone).toBe("Asia/Tokyo");
      expect(body.version).toBe(VERSION);
      expect((await fetch(`${s.base}/api/usage`, { headers: { "x-key-usage-token": token, Origin: "https://evil.example" } })).status).toBe(403);
    } finally {
      await s.close();
    }
  });

  test("the sandboxed frame: Origin null, preflighted", async () => {
    const s = await serve();
    try {
      const { token } = await tokenOf(s.base);
      const pre = await fetch(`${s.base}/api/usage`, { method: "OPTIONS", headers: { Origin: "null", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "x-key-usage-token" } });
      expect(pre.status).toBe(204);
      expect(pre.headers.get("access-control-allow-origin")).toBe("null");
      const r = await fetch(`${s.base}/api/usage`, { headers: { Origin: "null", "x-key-usage-token": token } });
      expect(r.status).toBe(200);
      expect(r.headers.get("access-control-allow-origin")).toBe("null");
    } finally {
      await s.close();
    }
  });

  test("prefs are kept by the service, cleaned", async () => {
    const s = await serve();
    try {
      const { token } = await tokenOf(s.base);
      const h = { "x-key-usage-token": token, "content-type": "application/json" };
      expect(await (await fetch(`${s.base}/api/prefs`, { headers: h })).json()).toEqual({});
      const put = await fetch(`${s.base}/api/prefs`, { method: "PUT", headers: h, body: JSON.stringify({ metric: "io", units: "en", dim: "bogus", budget: { tokens: "3e8", cost: -1 }, evil: 1 }) });
      expect(await put.json()).toEqual({ metric: "io", units: "en", budget: { tokens: 3e8 } });
      expect(JSON.parse(readFileSync(s.prefsFile, "utf8"))).toEqual({ metric: "io", units: "en", budget: { tokens: 3e8 } });
      expect((await fetch(`${s.base}/api/prefs`, { method: "PUT", body: "{}" })).status).toBe(401);
      expect((await fetch(`${s.base}/api/usage`, { method: "POST", headers: h })).status).toBe(405);
    } finally {
      await s.close();
    }
  });

  test("CSV export has the total and every part", async () => {
    const s = await serve();
    try {
      const { token } = await tokenOf(s.base);
      const csv = await (await fetch(`${s.base}/api/export.csv?dim=key&token=${encodeURIComponent(token)}`)).text();
      const lines = csv.replace(/^\uFEFF/, "").trim().split("\n");
      expect(lines[0]).toBe("window,level,id,name,parent,calls,errors,total_tokens,input,output,cache_read,cache_write,cost_usd,unpriced");
      expect(lines.some((l) => l.startsWith("today,key,k1,team,,1,0,1100,10,5,1000,85,"))).toBe(true);
      expect(lines.some((l) => /^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2},key,k1,/.test(l))).toBe(true);
      expect(lines.some((l) => l.startsWith("month,child,p/m,m,k1,"))).toBe(true);
    } finally {
      await s.close();
    }
  });

  test("behind novadesk web's proxy: a forwarded Host is served, a bare one is not", async () => {
    const s = await serve();
    try {
      const pub = { Host: "203.0.113.10:3430", "X-Forwarded-For": "203.0.113.9", "X-Forwarded-Host": "203.0.113.10:3430", "X-Forwarded-Proto": "http" };
      const root = await ask(s.port, "/?lang=zh", pub);
      expect(root.status).toBe(200);
      expect(root.headers["content-security-policy"]).toContain("http://203.0.113.10:3430");
      const token = root.body.match(/name="key-usage-token" content="([^"]+)"/)![1];
      expect((await ask(s.port, "/api/usage", { ...pub, Origin: "http://203.0.113.10:3430", "x-key-usage-token": token })).status).toBe(200);
      expect((await ask(s.port, "/", { Host: "evil.example:3517" })).status).toBe(403);
      expect((await ask(s.port, "/api/usage", { ...pub, Origin: "https://evil.example", "x-key-usage-token": token })).status).toBe(403);
    } finally {
      await s.close();
    }
    const strict = await serve({ trustProxy: false, allowHosts: "usage.example.com" });
    try {
      expect((await ask(strict.port, "/", { Host: "x.example", "X-Forwarded-For": "1.2.3.4" })).status).toBe(403);
      expect((await ask(strict.port, "/", { Host: "usage.example.com" })).status).toBe(200);
    } finally {
      await strict.close();
    }
  });

  test("each range is its own answer; a bad range reads today", async () => {
    const s = await serve();
    try {
      const { token } = await tokenOf(s.base);
      const get = async (q: string) => (await fetch(`${s.base}/api/usage?${q}`, { headers: { "x-key-usage-token": token } })).json();
      expect((await get("range=today")).range.preset).toBe("today");
      expect((await get("range=90d")).range.days).toBe(90);
      expect((await get("range=all")).range.prev).toBeNull();
      const c = await get("range=custom&from=2026-01-02&to=2026-01-01");
      expect(c.range).toMatchObject({ preset: "custom", fromDay: "2026-01-01", toDay: "2026-01-02" });
      expect((await get("range=14d")).range.days).toBe(14);
      expect((await get("range=bogus")).range.preset).toBe("today");
      expect((await get("range=custom&from=nope")).range.preset).toBe("today");
      // a key and a model: the printouts' filter
      expect((await get("range=today&key=k1")).totals.range.calls).toBe(1);
      expect((await get("range=today&key=other")).totals.range.calls).toBe(0);
      expect((await get("range=today&key=k1&model=p%2Fm")).filter).toEqual({ key: "k1", model: "p/m" });
      const y = await (await fetch(`${s.base}/api/year`, { headers: { "x-key-usage-token": token } })).json();
      expect(y.stats.calls).toBe(1);
      const l = await (await fetch(`${s.base}/api/live`, { headers: { "x-key-usage-token": token } })).json();
      expect(l.today.calls).toBe(1);
      expect(l.recent).toHaveLength(1);
      expect((await fetch(`${s.base}/api/year`)).status).toBe(401);
    } finally {
      await s.close();
    }
  });

  test("the bridge offers image.copy and image.save", async () => {
    const s = await serve();
    try {
      const js = await (await fetch(`${s.base}/bridge.js`)).text();
      expect(js).toContain('"image.copy"');
      expect(js).toContain('"image.save"');
    } finally {
      await s.close();
    }
  });

  test("the daily digest: status, a preview, and a test post to the webhook", async () => {
    const got: { body: string; type: string }[] = [];
    const hookServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        got.push({ body, type: String(req.headers["content-type"]) });
        res.end("ok");
      });
    });
    await new Promise<void>((r) => hookServer.listen(0, "127.0.0.1", () => r()));
    const hookPort = (hookServer.address() as { port: number }).port;
    const plain = await serve();
    const s = await serve({ digestWebhook: `http://127.0.0.1:${hookPort}/hook`, digestTime: "8:30" });
    try {
      const h = { "x-key-usage-token": (await tokenOf(plain.base)).token };
      expect(await (await fetch(`${plain.base}/api/digest`, { headers: h })).json()).toMatchObject({ configured: false, platform: "" });
      expect((await fetch(`${plain.base}/api/digest/test`, { method: "POST", headers: h })).status).toBe(400);
      const h2 = { "x-key-usage-token": (await tokenOf(s.base)).token };
      const st = await (await fetch(`${s.base}/api/digest`, { headers: h2 })).json();
      expect(st).toEqual({ configured: true, platform: "generic", time: "08:30", lastSent: "", lastError: "" });
      expect(JSON.stringify(st)).not.toContain(String(hookPort)); // the webhook stays on the server
      const pre = await (await fetch(`${s.base}/api/digest/preview`, { headers: h2 })).json();
      expect(pre.title).toMatch(/昨日摘要/);
      expect(await (await fetch(`${s.base}/api/digest/test`, { method: "POST", headers: h2 })).json()).toEqual({ ok: true });
      expect(got).toHaveLength(1);
      expect(got[0].type).toContain("application/json");
      expect(JSON.parse(got[0].body).title).toBe(pre.title);
    } finally {
      await plain.close();
      await s.close();
      hookServer.close();
    }
  });

  test("the digest's words, platforms and times", () => {
    expect(platformOf("https://open.feishu.cn/open-apis/bot/v2/hook/x")).toBe("feishu");
    expect(platformOf("https://hooks.slack.com/services/x")).toBe("slack");
    expect(platformOf("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x")).toBe("wecom");
    expect(platformOf("https://oapi.dingtalk.com/robot/send?access_token=x")).toBe("dingtalk");
    expect(platformOf("https://example.com/x")).toBe("generic");
    expect(validWebhook("http://example.com/x")).toBe(false);
    expect(validWebhook("https://example.com/x")).toBe(true);
    expect(digestTime("7:05")).toBe("07:05");
    expect(digestTime("25:00")).toBe("09:00");
    expect(payloadFor("feishu", "t", "x")).toEqual({ msg_type: "text", content: { text: "x" } });
    expect(payloadFor("wecom", "t", "x")).toEqual({ msgtype: "text", text: { content: "x" } });
    const now = Date.parse("2026-12-05T03:00:00Z");
    const mk = (h: number, key: string, input: number, failed = false) => call({ t: new Date(Date.parse("2026-12-04T00:00:00Z") + h * 3_600_000), agent: "a", provider: "p", model: "m", callerKeyId: key, callerKeyName: key, account: "acct", input, output: 0, cost: input / 1e6, failed });
    const calls = [mk(1, "alpha", 900_000), mk(2, "beta", 100_000), ...Array.from({ length: 5 }, () => mk(3, "beta", 10, true))];
    const display = resolveDisplay({ timeZone: "Asia/Tokyo", lang: "zh" }, {}, "cli");
    const u = { ...aggregate(calls, { now, timeZone: "Asia/Tokyo", range: { preset: "yesterday" } }), display } as Usage;
    const zh = digestText(u, display, { keyBudgets: { alpha: { tokens: 1_000_000 } }, keyExpiry: { beta: "2026-12-07", alpha: "2027-03-01" } }).text;
    expect(zh).toContain("beta 还有 2 天到期（2026-12-07）");
    expect(zh).not.toContain("alpha 还有");
    expect(zh).toContain("Key 用量 · 昨日摘要（2026-12-04）");
    expect(zh).toContain("1. alpha 900K（90%）");
    expect(zh).toContain("错误 5 次");
    expect(zh).toContain("alpha 本月预算已用 90%");
    const en = digestText(u, { ...display, lang: "en" }).text;
    expect(en).toContain("Top keys: 1. alpha 900K (90%)");
    expect(en).not.toContain("（");
  });

  test("cleanPrefs keeps only known, valid choices", () => {
    expect(cleanPrefs({ range: "90d", rangeFrom: "2026-01-01", rangeTo: "bad", trendBy: "parts", trendCum: true, sortWin: "range", units: "zh" })).toEqual({ range: "90d", rangeFrom: "2026-01-01", trendBy: "parts", trendCum: true, sortWin: "range", units: "zh" });
    expect(cleanPrefs({ range: "forever", sortWin: "x" })).toEqual({});
    expect(cleanPrefs(null)).toEqual({});
    expect(cleanPrefs({ budget: [] })).toEqual({});
    expect(cleanPrefs({ keyExpiry: { k1: "2027-01-31", k2: "soon", "": "2027-01-01" }, boardNoKey: true })).toEqual({ keyExpiry: { k1: "2027-01-31" }, boardNoKey: true });
    expect(cleanPrefs({ keyBudgets: { k1: { cost: "50", tokens: -1 }, k2: { cost: 0 }, "": { cost: 1 } }, live: true, boardBy: "cost", healthBy: "nope" })).toEqual({ keyBudgets: { k1: { cost: 50 } }, live: true, boardBy: "cost" });
  });

  test("the version in the code is the package's", () => {
    expect(VERSION).toBe(pkg.version);
  });
});
