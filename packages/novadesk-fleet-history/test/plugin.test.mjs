import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { mockFeed, mockGitHub, row, tmpDir } from "./mocks.mjs";
import { redact, normalizeOptions, resolveIdentity, readToken, writeToken, recordRole, adoptToken, VERSION } from "../src/config.mjs";
import { createGitHub, gitBlobSha } from "../src/github.mjs";
import { openReporterDb, runReporter, dayPath, MAX_FILES_PER_COMMIT } from "../src/reporter.mjs";
import { openStore, queryMeta, queryView } from "../src/store.mjs";
import { runAggregator } from "../src/aggregator.mjs";
import { machineHealth, renderPage, parseQuery, rangeBounds, zonedMidnight, foldHeatDays, foldHours, pageLang, earlyPaint, foldTable, FOLD_AT, flowMap, withoutTokenError, tokFormat } from "../src/render.mjs";
import { pickLang } from "../src/i18n.mjs";
import { createEngine } from "../src/engine.mjs";
import { handle, serveWithRetry } from "../src/http.mjs";
import { NAV_HASH, NAV_JS } from "../src/nav.mjs";

// The page carries exactly one script: the inline navigation helper, pinned by hash in the CSP. It may not fetch, store or touch history.
function onlyNavScript(body) {
  expect((body.match(/<script/gi) || []).length).toBe(1);
  expect(body).toContain(`<script>${NAV_JS}</script>`);
  for (const bad of ["fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "history.", "import(", "eval(", "innerHTML=t", "src="]) expect(NAV_JS).not.toContain(bad);
}
import { withLock, procIdentity } from "../src/lock.mjs";

const SELF = "aaaaaaaaaaaaaaaa";
const OTHER = "bbbbbbbbbbbbbbbb";
const day = (d, h = 12) => new Date(Date.UTC(2026, 5, d, h)).toISOString();

let feed, gh, dir;
// Windows keeps SQLite files locked until the handle is garbage-collected; a leftover
// temp dir there is harmless, so only real errors fail the run.
function rmTmp(d) {
  try { fs.rmSync(d, { recursive: true, force: true }); }
  catch (e) { if (!(process.platform === "win32" && ["EBUSY", "EPERM"].includes(e.code))) throw e; }
}

beforeEach(() => {
  feed = mockFeed();
  gh = mockGitHub();
  dir = tmpDir();
});
afterEach(() => {
  feed.stop();
  gh.stop();
  rmTmp(dir);
});

const client = () => createGitHub({ repo: gh.repo, branch: gh.branch, token: gh.token, apiBase: gh.apiBase, retryBaseMs: 5 });
const identity = { id: SELF, name: "box-a", source: "novadesk" };

async function report(db) {
  return runReporter({ db, base: feed.base, gh: client(), prefix: "archive", identity });
}

describe("reporter", () => {
  test("backfills own rows into per-day files and is incremental", async () => {
    feed.add(row({ t: day(1) }), row({ t: day(1, 20) }), row({ t: day(2) }), row({ t: day(3), computer: OTHER }));
    const db = openReporterDb(dir);
    const r1 = await report(db);
    expect(r1.collected).toBe(3);
    const files = gh.files();
    expect(files.get(dayPath("archive", SELF, "2026-06-01")).trim().split("\n").length).toBe(2);
    expect(files.has(dayPath("archive", SELF, "2026-06-02"))).toBe(true);
    expect([...files.keys()].some((p) => p.includes(OTHER))).toBe(false);
    expect(JSON.parse(files.get(`archive/${SELF}/meta.json`)).computerId).toBe(SELF);
    // raw fields kept
    expect(files.get(dayPath("archive", SELF, "2026-06-02"))).toContain("extra_field_kept");

    const commitsBefore = gh.commitCount();
    const callsBefore = feed.calls;
    const r2 = await report(db);
    expect(r2.collected).toBe(0);
    expect(gh.commitCount()).toBe(commitsBefore); // nothing changed, meta not due
    expect(feed.calls - callsBefore).toBe(1);

    feed.add(row({ t: day(2, 15) }));
    const r3 = await report(db);
    expect(r3.files).toBe(1);
  });

  test("upsert by seq and deleted ids rewrite the day file", async () => {
    const a = row({ id: "u_a", seq: 5, t: day(4), cost: 1 });
    feed.add(a, row({ id: "u_b", seq: 6, t: day(4) }));
    const db = openReporterDb(dir);
    await report(db);
    feed.add({ ...a, seq: 3, cost: 99 }); // older version: ignored
    feed.add({ ...a, seq: 9, cost: 2 }); // newer: wins
    feed.del("u_b");
    await report(db);
    const lines = gh.files().get(dayPath("archive", SELF, "2026-06-04")).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(1);
    expect(lines[0].cost).toBe(2);
  });

  test("batches large backfills into several commits", async () => {
    for (let i = 0; i < MAX_FILES_PER_COMMIT + 30; i++) feed.add(row({ t: new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString() }));
    const db = openReporterDb(dir);
    const r = await report(db);
    expect(r.files).toBe(MAX_FILES_PER_COMMIT + 30);
    expect(r.commits).toBe(2);
  });

  test("retries when the branch moved (non fast-forward)", async () => {
    feed.add(row({ t: day(5) }));
    gh.failRefUpdates(2);
    const db = openReporterDb(dir);
    await report(db);
    expect(gh.files().has(dayPath("archive", SELF, "2026-06-05"))).toBe(true);
  });

  test("a failed push keeps days dirty and pushes them next run", async () => {
    feed.add(row({ t: day(6) }));
    const db = openReporterDb(dir);
    const bad = createGitHub({ repo: gh.repo, token: "wrong", apiBase: gh.apiBase, retryBaseMs: 1 });
    await expect(runReporter({ db, base: feed.base, gh: bad, prefix: "archive", identity })).rejects.toThrow();
    await report(db);
    expect(gh.files().has(dayPath("archive", SELF, "2026-06-06"))).toBe(true);
  });
});

describe("aggregator", () => {
  test("imports only changed blobs and dedupes by response_id incl. via copies", async () => {
    // OTHER reported its own rows via the archive.
    const o1 = row({ t: day(7), response_id: "msg_1", cost: 1 });
    const o2 = row({ t: day(7, 13), response_id: "msg_2", cost: 2 });
    gh.put(`archive/${OTHER}/2026/2026-06-07.jsonl`, [o1, o2].map((r) => JSON.stringify(r)).join("\n") + "\n");
    gh.put(`archive/${OTHER}/meta.json`, JSON.stringify({ deviceName: "box-b", lastPushAt: new Date().toISOString() }));
    // Local feed: synced copy of o1 (new id), a forwarded copy of o2 (via), and one own call.
    feed.add(
      row({ t: day(7), response_id: "msg_1", cost: 1, computer: OTHER, computerName: "box-b" }),
      row({ t: day(7, 13), response_id: "msg_2", cost: 2, via: "box-b" }),
      row({ t: day(7, 14), response_id: "msg_3", cost: 4 }),
      row({ t: day(7, 15), response_id: "", via: "box-b" }), // forwarded copy with no key: not counted
    );
    const db = openStore(dir);
    const r = await runAggregator({ db, gh: client(), prefix: "archive", base: feed.base, identity });
    expect(r.errors).toEqual([]);
    expect(r.archive.files).toBe(1);
    const v = queryView(db, {});
    expect(v.totals.calls).toBe(3);
    expect(v.totals.cost).toBeCloseTo(7);
    const by = Object.fromEntries(v.byComputer.map((x) => [x.computer, x.calls]));
    expect(by[OTHER]).toBe(2);
    expect(by[SELF]).toBe(1);

    gh.resetCounts();
    const r2 = await runAggregator({ db, gh: client(), prefix: "archive", base: feed.base, identity });
    expect(r2.archive.files).toBe(0);
    expect(gh.counts.getBlob || 0).toBe(0);

    gh.put(`archive/${OTHER}/2026/2026-06-08.jsonl`, JSON.stringify(row({ t: day(8), response_id: "msg_9" })) + "\n");
    const r3 = await runAggregator({ db, gh: client(), prefix: "archive", base: feed.base, identity });
    expect(r3.archive.files).toBe(1);
    expect(queryView(db, {}).totals.calls).toBe(4);
  });

  test("forwarded calls: hostAliases map a host to a device, unknown hosts stay colleagues", async () => {
    gh.put(`archive/${OTHER}/meta.json`, JSON.stringify({ deviceName: "box-b", lastPushAt: new Date().toISOString() }));
    gh.put(`archive/${OTHER}/2026/2026-06-07.jsonl`, JSON.stringify(row({ t: day(7), response_id: "msg_1" })) + "\n");
    feed.add(
      row({ t: day(7, 13), response_id: "msg_2", via: "BOX-B-HOSTNAME" }),
      row({ t: day(7, 14), response_id: "msg_3", via: "someone-pc" }),
    );
    const db = openStore(dir);
    await runAggregator({ db, gh: client(), prefix: "archive", base: feed.base, identity });
    let by = Object.fromEntries(queryView(db, {}).byComputer.map((x) => [x.computer, x.calls]));
    expect(by["via:BOX-B-HOSTNAME"]).toBe(1);
    // Changing aliases alone rebuilds the view.
    const hostAliases = normalizeOptions({ hostAliases: { "box-b-hostname": "box-b", bad: 3 } }).hostAliases;
    expect(hostAliases).toEqual({ "box-b-hostname": "box-b" });
    await runAggregator({ db, gh: client(), prefix: "archive", base: feed.base, identity, hostAliases });
    by = Object.fromEntries(queryView(db, {}).byComputer.map((x) => [x.computer, x.calls]));
    expect(by[OTHER]).toBe(2);
    expect(by["via:someone-pc"]).toBe(1);
    expect(by["via:BOX-B-HOSTNAME"]).toBeUndefined();
  });

  test("forwarded calls match a reporter's published host name and this machine's own host", async () => {
    gh.put(`archive/${OTHER}/meta.json`, JSON.stringify({ deviceName: "box-b", hostName: "Box-B-Host.local", lastPushAt: new Date().toISOString() }));
    gh.put(`archive/${OTHER}/2026/2026-06-07.jsonl`, JSON.stringify(row({ t: day(7), response_id: "msg_1" })) + "\n");
    feed.add(
      row({ t: day(7, 13), response_id: "msg_2", via: "BOX-B-HOST" }),
      row({ t: day(7, 14), response_id: "msg_3", via: "gw-host.local" }),
      row({ t: day(7, 15), response_id: "msg_4", via: "someone-pc" }),
    );
    const db = openStore(dir);
    await runAggregator({ db, gh: client(), prefix: "archive", base: feed.base, identity, hostName: "GW-Host" });
    const by = Object.fromEntries(queryView(db, {}).byComputer.map((x) => [x.computer, x.calls]));
    expect(by[OTHER]).toBe(2);
    expect(by[SELF]).toBe(1);
    expect(by["via:someone-pc"]).toBe(1);
  });

  test("works without a repo (feed only) and survives an archive error", async () => {
    feed.add(row({ t: day(9) }));
    const db = openStore(dir);
    const bad = createGitHub({ repo: gh.repo, token: "wrong", apiBase: gh.apiBase, retryBaseMs: 1 });
    const r = await runAggregator({ db, gh: bad, prefix: "archive", base: feed.base, identity });
    expect(r.errors.length).toBe(1);
    expect(queryView(db, {}).totals.calls).toBe(1);
  });

  test("stale detection from meta.lastPushAt", () => {
    const now = Date.now();
    const meta = {
      devices: [
        { computer: SELF, name: "a", meta: { lastPushAt: new Date(now - 3600e3).toISOString() } },
        { computer: OTHER, name: "b", meta: { lastPushAt: new Date(now - 10 * 3600e3).toISOString() } },
        { computer: "cccccccccccccccc", name: "c", meta: null },
      ],
      lastSeen: [],
    };
    const h = Object.fromEntries(machineHealth(meta, { staleHours: 6, now, selfId: SELF }).map((x) => [x.computer, x]));
    expect(h[SELF].stale).toBe(false);
    expect(h[OTHER].stale).toBe(true);
    expect(h.cccccccccccccccc.reporting).toBe(false);
    expect(h.cccccccccccccccc.stale).toBe(false);
  });
});

describe("page", () => {
  test("served HTML has no fetch, no module scripts, and works with filters", async () => {
    feed.add(row({ t: new Date().toISOString(), model: "m-<x>" }));
    const engine = createEngine({ options: { role: "aggregator", port: 18795, dataDir: dir }, configDir: dir, env: {}, fetchImpl: fetch, startDelayMs: 1e9 });
    // point the engine at the mock feed
    engine.base; // resolved from settings; override below
    const e2 = { ...engine, base: feed.base };
    await runAggregator({ db: engine.store(), gh: null, prefix: "archive", base: feed.base, identity: engine.identity });
    for (const qs of ["", "?range=all", "?range=7d&model=m-%3Cx%3E", `?m=${engine.identity.id}&theme=dark`]) {
      const res = handle(e2, new Request(`http://127.0.0.1:18795/${qs}`, { headers: { host: "127.0.0.1:18795" } }), 18795);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).not.toContain('type="module"');
      onlyNavScript(body);
      expect(res.headers.get("content-security-policy")).toContain(`script-src ${NAV_HASH};`);
      expect(body).toContain('<main id="mfh-main">');
      expect(body).toContain('<path id="bird"');
      expect(body).not.toContain('data-bird="off"');
      expect(body).not.toContain("m-<x>");
      expect(body).toContain("Fleet Usage History");
      // Dropdowns are one exclusive group (opening one closes the others); filter menus open rightward from the button's left edge.
      expect(body).not.toMatch(/<details class="menu/);
      expect((body.match(/<details name="mfh-menu" class="menu/g) || []).length).toBeGreaterThanOrEqual(3);
      expect(body).toContain(".filters details.menu .pop{left:0;right:auto}");
    }
    const forbidden = handle(e2, new Request("http://127.0.0.1:18795/", { headers: { host: "evil.example:18795" } }), 18795);
    expect(forbidden.status).toBe(403);
    const sync = handle(e2, new Request("http://127.0.0.1:18795/?sync=1&range=7d", { headers: { host: "127.0.0.1:18795" } }), 18795);
    expect(sync.status).toBe(303);
    expect(sync.headers.get("location")).toBe("?range=7d");
    // novadesk's "no bird" / "reduce motion" settings reach the page.
    writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ noBird: true, reduceMotion: true }));
    const quiet = await handle(e2, new Request("http://127.0.0.1:18795/?range=90d", { headers: { host: "127.0.0.1:18795" } }), 18795).text();
    expect(quiet).toContain('data-bird="off" data-motion="reduce"');
    expect(quiet).not.toContain('<path id="bird"');
    fs.rmSync(path.join(dir, "settings.json"));
    engine.stop();
  });

  test("launcher page uses only classic scripts and no fetch", () => {
    const root = path.join(import.meta.dir, "..");
    const html = fs.readFileSync(path.join(root, "page/index.html"), "utf8");
    const boot = fs.readFileSync(path.join(root, "page/boot.js"), "utf8");
    // Sandboxed without allow-forms: Chromium (novadesk for Windows) drops form submissions
    // before "submit" fires, so Save must not depend on submitting the form.
    expect(html).not.toMatch(/type="submit"/);
    expect(boot).toMatch(/\$\("save"\)\.onclick = save;/);
    // Reporters stop on a home screen (View details / Settings) instead of auto-opening.
    expect(html).toContain('id="home"');
    expect(html).toContain('id="toDetails"');
    expect(boot).toMatch(/else showHome\(\);/);
    expect(html).not.toContain('type="module"');
    expect(boot).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|\bimport\b/);
    expect(boot).toContain("location.replace");
    // The opening screen is novadesk's bird over skeleton bars, not text; the text stays as the status label.
    expect(html).toContain('<path id="bird"');
    expect(html).toMatch(/<div id="status" role="status" aria-label="[^"]+"><div class="ld" aria-hidden="true">/);
    expect(html).not.toContain('data-t="opening"');
    expect(html).toContain("prefers-reduced-motion:reduce");
    expect(boot).not.toMatch(/\$\("status"\)\.textContent/);
    // The token: a password field, never pre-filled, taken back out of the options after the plugin has it.
    expect(html).toMatch(/<input type="password" id="githubToken"/);
    expect(boot).toContain('$("githubToken").value = "";');
    expect(boot).toMatch(/next\.githubToken = "";/);
    expect(boot).toMatch(/needToken\(\)/);
  });

  test("parseQuery rejects junk", () => {
    const q = parseQuery(new URLSearchParams("range=bad&m=<x>&theme=pink&n=7"));
    expect(q).toEqual({ view: "overview", range: "today", from: "", to: "", computer: "", model: "", agent: "", search: "", page: 0, sort: "tokens", size: 0, hm: "tokens", cache: null, units: null, theme: "", tk: "", back: "", lang: "" });
    // Theme tokens: only known keys with hex colours survive, so nothing else reaches the CSS.
    const t = parseQuery(new URLSearchParams("tk=" + encodeURIComponent("bg:1a1a1e,fg:EDEDF1,accent:red;}x,evil:000,line:333339")));
    expect(t.tk).toBe("bg:1a1a1e,fg:ededf1,line:333339");
    expect(parseQuery(new URLSearchParams("n=50")).size).toBe(50);
  });

  test("long short-lists show FOLD_AT rows and unfold the rest in place, without a link", () => {
    const T = (k, v) => (k === "showAll" ? `all ${v.n}` : k);
    const rows = Array.from({ length: 12 }, (_, i) => `<tr><td>r${i}</td></tr>`);
    const out = foldTable("models", "<thead></thead>", rows, "<tr><td>none</td></tr>", T);
    const [shown, rest] = out.split('<tbody class="more">');
    expect(shown.match(/<tr>/g).length).toBe(FOLD_AT);
    expect(rest.match(/<tr>/g).length).toBe(12 - FOLD_AT);
    expect(out).toContain('<input type="checkbox" class="mor" id="more-models">');
    expect(out).toContain('<label class="morel" for="more-models">');
    expect(out).toContain("all 12");
    expect(out).not.toContain("href=");
    const few = foldTable("x", "<thead></thead>", rows.slice(0, 3), "", T);
    expect(few).not.toContain("more");
    expect(foldTable("x", "<thead></thead>", [], "<tr><td>none</td></tr>", T)).toContain("none");
  });

  test("upload map: computers → Git repo → this archive; recent wires flow with a flying novadesk, older keep a still line", () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    const t = (k, v) => k + (v ? JSON.stringify(v) : "");
    const T = t;
    const h = (id, minAgo, extra = {}) => ({ computer: id, name: id, lastPush: minAgo == null ? null : now - minAgo * 60000, reporting: minAgo != null, ...extra });
    const health = [h("a", 3), h("b", 40), h("via:x", 1), h("c", null, { self: true, lastCall: now - 60000 })];
    const base = { byComputer: [{ computer: "a", calls: 12 }], now, t, T, label: (id) => id, windowMs: 15 * 60000, repo: "o/usage-archive", pulledAt: now - 120000 };
    const out = flowMap({ health, ...base });
    expect(out.match(/<path class="live"/g).length).toBe(2); // a, and repo → this archive
    expect(out.match(/<path class="kept"/g).length).toBe(1); // b: its last line stays, still
    expect(out.match(/<path class="none"/g).length).toBe(1); // c never pushed
    expect(out.match(/class="fl-fly"/g).length).toBe(2); // a flying novadesk on each live wire
    expect(out).toContain('class="fl-perch"'); // and one perched on the repo
    expect(out).toContain("flowHub");
    expect(out).toContain("usage-archive");
    expect(out).not.toContain("via:x");
    expect(out).toContain('flowActive{"a":1,"n":3}');
    expect(out).not.toMatch(/<script|on[a-z]+=/);
    const quiet = flowMap({ health: [h("b", 40)], ...base });
    expect(quiet).not.toContain('class="fl-fly"');
    expect(quiet).not.toContain('class="live"');
    expect(quiet.match(/<path class="kept"/g).length).toBe(2);
    const many = Array.from({ length: 11 }, (_, i) => h("m" + i, 100));
    const big = flowMap({ health: many, ...base });
    expect(big.match(/class="fl-src[ "]/g).length).toBe(FOLD_AT + 1);
    expect(big).toContain('flowMore{"n":3}');
    expect(flowMap({ health: [], ...base })).toBe("");
    expect(flowMap({ health, ...base, repo: "" })).toBe(""); // no repo, nothing travels
  });

  test("the page's color and scheme come first, so the moment between pages isn't white", async () => {
    expect(earlyPaint("dark", {})).toBe('<meta name="color-scheme" content="dark"><style>html{background:#1a1a1e}</style>');
    expect(earlyPaint("light", {})).toContain('content="light"');
    expect(earlyPaint("", {})).toContain("@media (prefers-color-scheme:dark){html{background:#1a1a1e}}");
    expect(earlyPaint("dark", { bg: "#101014" })).toContain("html{background:#101014}");
    const e = createEngine({ options: { role: "aggregator", port: 18795, dataDir: dir }, configDir: dir, env: {}, fetchImpl: fetch, startDelayMs: 1e9 });
    const page = await handle(e, new Request("http://127.0.0.1:18795/?theme=dark&tk=bg:202024", { headers: { host: "127.0.0.1:18795" } }), 18795).text();
    const early = page.indexOf("html{background:#202024}");
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(400);
    expect(early).toBeLessThan(page.indexOf(":root{color-scheme:light dark"));
    e.stop();
  });

  test("back link to the setup screen: only an http(s) index.html passes, and it survives links and sync", async () => {
    const ok = "http://127.0.0.1:3425/p/tok123/page/index.html";
    expect(parseQuery(new URLSearchParams("back=" + encodeURIComponent(ok + "?x=1#y"))).back).toBe(ok);
    const app = "wails://localhost/_novadesk/plugin/tok123/index.html";
    expect(parseQuery(new URLSearchParams("back=" + encodeURIComponent(app))).back).toBe(app);
    for (const bad of ["javascript:alert(1)//index.html", "data:text/html,/index.html", "file:///x/index.html", "http://u:p@h/index.html", "http://h/other.html", "x".repeat(1200)]) {
      expect(parseQuery(new URLSearchParams("back=" + encodeURIComponent(bad))).back).toBe("");
    }
    const mk = (role) => createEngine({ options: { role, port: 18795, dataDir: dir }, configDir: dir, env: {}, fetchImpl: fetch, startDelayMs: 1e9 });
    const get = (e, qs) => handle(e, new Request(`http://127.0.0.1:18795/${qs}`, { headers: { host: "127.0.0.1:18795" } }), 18795);
    const qs = "?back=" + encodeURIComponent(ok);
    const e1 = mk("aggregator");
    const page = await get(e1, qs).text();
    expect(page).toContain(`href="${ok}?setup=1"`);
    expect(page).toMatch(/href="\?[^"]*back=/);
    onlyNavScript(page);
    const zhPage = await get(e1, "?lang=zh-CN&range=today").text();
    expect(zhPage).toContain('<html lang="zh"');
    expect(zhPage).toContain("今天");
    expect(zhPage).toContain("每小时费用");
    expect(await get(e1, "?range=custom&from=2026-01-01&to=2026-01-31").text()).toContain("2026-01-01 → 2026-01-31");
    // Tabs: overview has the heatmap; requests and sessions render their tables, each with only the navigation script.
    expect(zhPage).toContain('class="heat-grid"');
    // Heatmap cells and chart bars carry their details for hover, tap and long press; no title tooltips.
    expect(zhPage).toMatch(/<i class="ht\d hn\d hc\d" style="grid-area:\d+\/\d+" tabindex="-1" data-tip="[^"]+"><\/i>/);
    // Heatmap metric switches in place (radio + CSS), not by reloading the page, so the page doesn't jump to the top.
    expect(zhPage).toContain('<input type="radio" class="hmr" name="hm" id="hm-tokens" checked>');
    expect(zhPage).toContain('<label for="hm-calls">');
    expect(zhPage).not.toMatch(/href="[^"]*hm=/);
    expect(zhPage).toContain("#hm-cost:checked~.heat-scroll .hc4");
    expect(zhPage).toContain('<div class="chart" role="img"');
    expect(zhPage).not.toMatch(/<i [^>]*title=/);
    // A repeat request is served from the page cache.
    expect(await get(e1, "?lang=zh-CN&range=today").text()).toBe(zhPage);
    expect(zhPage).toContain("用量热力图");
    expect(zhPage).toContain("请求");
    const req = await get(e1, "?v=requests&range=all&lang=zh").text();
    expect(req).toContain("平均耗时");
    onlyNavScript(req);
    expect(await get(e1, "?v=requests&range=all&st=fail&s=%25_x").text()).toContain("Requests");
    const ses = await get(e1, "?v=sessions&range=all&ss=cost&p=3").text();
    expect(ses).toContain("Sessions");
    onlyNavScript(ses);
    const sync = get(e1, qs + "&sync=1");
    expect(sync.headers.get("location")).toContain("back=");
    e1.stop();
    const e2 = mk("reporter");
    const rep = await get(e2, qs).text();
    expect(rep).toContain(`href="${ok}?setup=1"`);
    expect(rep).toContain("GitHub token");
    // novadesk's Windows window: the launcher on wails.localhost can't be linked to from 127.0.0.1.
    const win = "http://wails.localhost/_novadesk/plugin/tok123/index.html";
    expect(parseQuery(new URLSearchParams("back=" + encodeURIComponent(win))).back).toBe(win);
    const wq = "?lang=zh&theme=dark&back=" + encodeURIComponent(win);
    const repWin = await get(e2, wq).text();
    expect(repWin).not.toContain(`${win}?setup=1`);
    expect(repWin).toMatch(/href="settings\?[^"]*back=/);
    const help = await get(e2, "settings" + wq).text();
    expect(help).toContain("Windows 版 novadesk");
    expect(help).toContain("扩展 → 插件");
    expect(help).toContain("&quot;role&quot;: &quot;reporter&quot;");
    expect(help).not.toMatch(/dataDir/);
    // How to give the token there, but never a token itself: the options shown leave it out.
    expect(help).toContain("githubToken");
    expect(help.split("<pre>")[1].split("</pre>")[0]).not.toContain("githubToken");
    expect(help).toContain("首页上有「⚙ 设置」");
    expect(help).toMatch(/href="\.\/\?[^"]*back=/);
    expect(help).not.toMatch(/<script/i);
    expect(rep).toContain("credentials.json");
    expect(await get(e2, "").text()).not.toContain("⚙");
    e2.stop();
  });
});

describe("setup", () => {
  test("setupDone is only true when set, and is kept by normalizeOptions", () => {
    expect(normalizeOptions({}).setupDone).toBe(false);
    expect(normalizeOptions({ setupDone: "yes" }).setupDone).toBe(false);
    expect(normalizeOptions({ setupDone: true }).setupDone).toBe(true);
  });

  test("role changes are recorded in role.json and logged once", () => {
    const lines = [];
    const log = (m) => lines.push(m);
    let t = 0;
    const now = () => new Date(Date.UTC(2026, 0, 1) + (t += 1000));
    expect(recordRole(dir, "reporter", log, now).role).toBe("reporter");
    recordRole(dir, "reporter", log, now);
    const r = recordRole(dir, "both", log, now);
    expect(lines).toEqual(["role set to reporter", "role reporter -> both"]);
    expect(r.history.map((h) => h.to)).toEqual(["reporter", "both"]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "role.json"), "utf8")).role).toBe("both");
    for (let i = 0; i < 30; i++) recordRole(dir, i % 2 ? "both" : "aggregator", log, now);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "role.json"), "utf8")).history.length).toBe(20);
  });
});

describe("config and safety", () => {
  test("page server retries until a busy port frees up", async () => {
    const blocker = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("old") });
    const port = blocker.port;
    const logs = [];
    const s = serveWithRetry({}, port, { every: 50, log: (m) => logs.push(m) });
    expect(s.server).toBe(null);
    blocker.stop(true);
    for (let i = 0; i < 40 && !s.server; i++) await Bun.sleep(25);
    expect(s.server).not.toBe(null);
    expect(logs[0]).toContain(`port ${port} busy`);
    expect(logs.at(-1)).toContain(`page on port ${port}`);
    s.stop();
  });

  test("version comes from package.json and has changelog entries", () => {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    for (const f of ["CHANGELOG.md", "CHANGELOG.zh-CN.md"]) {
      expect(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).toContain(`## [${VERSION}]`);
    }
  });

  test("token redaction in text and in errors", async () => {
    const pat = "github_pat_" + "FAKE_test_only_" + "x".repeat(40);
    const classic = "ghp_" + "a".repeat(36);
    expect(redact(`x ${pat} y ${classic}`)).toBe("x *** y ***");
    const g = createGitHub({ repo: "o/r", token: pat, apiBase: "http://127.0.0.1:1", retryBaseMs: 1, maxRetries: 0 });
    const err = await g.head().catch((e) => e);
    expect(String(err.message)).not.toContain(pat);
  });

  test("credentials file is owner-only and token never comes from options", () => {
    writeToken(dir, "tok123");
    expect(readToken(dir, {})).toBe("tok123");
    if (process.platform !== "win32") expect(fs.statSync(path.join(dir, "credentials.json")).mode & 0o777).toBe(0o600);
    expect(normalizeOptions({ token: "x", githubToken: "y" })).not.toHaveProperty("token");
    expect(normalizeOptions({ githubToken: "y" })).not.toHaveProperty("githubToken");
  });

  test("a token pasted on the setup screen moves into credentials.json and never into the engine's options", () => {
    const pat = "github_pat_" + "A".repeat(30);
    expect(adoptToken(dir, {})).toBe("");
    expect(adoptToken(dir, { githubToken: "  " })).toBe("");
    expect(adoptToken(dir, { githubToken: "has space in it but long enough" })).toBe("invalid");
    expect(readToken(dir, {})).toBe("");
    const e = createEngine({ options: { role: "reporter", repo: "o/r", githubToken: ` ${pat} `, dataDir: dir }, configDir: dir, startDelayMs: 1e9 });
    expect(readToken(dir, {})).toBe(pat);
    if (process.platform !== "win32") expect(fs.statSync(path.join(dir, "credentials.json")).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(e.options)).not.toContain(pat);
    expect(e.credentials()).toMatchObject({ present: true, adopted: "saved" });
    expect(fs.readFileSync(path.join(dir, "plugin.log"), "utf8")).not.toContain(pat);
    e.stop();
    // Saved again without it (the setup screen empties the field): the file stays.
    const e2 = createEngine({ options: { role: "reporter", repo: "o/r", githubToken: "", dataDir: dir }, configDir: dir, startDelayMs: 1e9 });
    expect(e2.credentials()).toMatchObject({ present: true, adopted: "" });
    e2.stop();
  });

  test("token counts are shortened by novadesk's rule", () => {
    const en = tokFormat("zh", false), zh = tokFormat("zh", true), tw = tokFormat("zh-TW", true);
    expect([999, 1500, 99900, 681000, 1500000, 13300000, 133000000, 1330000000].map(en)).toEqual(["999", "1.5K", "99.9K", "681K", "1.5M", "13M", "133M", "1.33B"]);
    expect([9999, 10000, 681000, 13300000, 133000000, 1330000000].map(zh)).toEqual(["9999", "1 万", "68.1 万", "1330 万", "1.33 亿", "13.3 亿"]);
    expect([681000, 133000000].map(tw)).toEqual(["68.1 萬", "1.33 億"]);
    expect(tokFormat("en", true)(133000000)).toBe("133M");
  });

  test("token units follow novadesk's setting until the other one is picked, and that is remembered", async () => {
    const look = (chineseUnits) => fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ chineseUnits }));
    const saved = () => JSON.parse(fs.readFileSync(path.join(dir, "page.json"), "utf8"));
    look(true);
    const opts = { options: { role: "aggregator", dataDir: dir }, configDir: dir, env: {}, startDelayMs: 1e9 };
    const e = createEngine(opts);
    const now = Date.now();
    e.store().exec(`INSERT INTO calls(key,computer,ts,provider,model,agent,status,in_tok,out_tok,cache_read,cache_write,cost,copies,source,session,agent_name,ms,ttft,kind)
      VALUES ('k1','m1',${now - 60000},'p','mdl','a1','200',130000000,3000000,70000,3000,0.1,1,'feed','s1','A',100,10,'gw')`);
    const get = (qs, eng = e) => handle(eng, new Request("http://127.0.0.1:18795/" + qs, { headers: { host: "127.0.0.1:18795" } }), 18795, now, false).text();
    for (const v of ["", "&v=sessions", "&v=requests"]) {
      const page = await get("?lang=zh&range=24h" + v);
      expect(page).toContain("<b>1.33 亿</b>");
      expect(page).not.toMatch(/\d[MK]\b/);
      expect(page).toContain("中文（万 / 亿）");
    }
    expect(await get("?lang=zh-TW&range=24h")).toContain("<b>1.33 億</b>");
    // English has no 万: no switch, always K / M / B.
    const eng = await get("?lang=en&range=24h");
    expect(eng).toContain("<b>133M</b>");
    expect(eng).not.toContain("Number units");
    // Pick English units: saved, and no other link repeats the parameter.
    const link = (await get("?lang=zh&range=24h&v=requests")).match(/href="([^"]*[?;]u=en[^"]*)"/);
    expect(link[1]).toContain("v=requests");
    const picked = await get(link[1].replace(/&amp;/g, "&"));
    expect(picked).toContain("<b>133M</b>");
    expect(picked.match(/[?;]u=/g).length).toBe(2);
    expect(await get("?lang=zh&range=24h")).toContain("<b>133M</b>");
    expect(saved().units).toBe("en");
    const e2 = createEngine(opts);
    expect(await get("?lang=zh&range=24h", e2)).toContain("<b>133M</b>");
    e2.stop();
    // Back to what novadesk uses: follows novadesk again, cached pages included.
    expect(await get("?lang=zh&range=24h&u=zh")).toContain("<b>1.33 亿</b>");
    expect(saved().units).toBeUndefined();
    expect(await get("?lang=zh&range=24h")).toContain("<b>1.33 亿</b>");
    look(false);
    expect(await get("?lang=zh&range=24h")).toContain("<b>133M</b>");
    e.stop();
  });

  test("the token card counts cache in or out, and the switch carries through every link", async () => {
    const e = createEngine({ options: { role: "aggregator", dataDir: dir }, configDir: dir, env: {}, startDelayMs: 1e9 });
    const db = e.store();
    const now = Date.now();
    db.exec(`INSERT INTO calls(key,computer,ts,provider,model,agent,status,in_tok,out_tok,cache_read,cache_write,cost,copies,source,session,agent_name,ms,ttft,kind)
      VALUES ('k1','m1',${now - 60000},'p','mdl','a1','200',1000,500,70000,3000,0.1,1,'feed','s1','A',100,10,'gw')`);
    const get = (qs) => handle(e, new Request("http://127.0.0.1:18795/" + qs, { headers: { host: "127.0.0.1:18795" } }), 18795, now, false).text();
    for (const v of ["", "&v=sessions", "&v=requests"]) {
      const off = await get("?lang=zh&range=24h&tc=0" + v);
      expect(off).toContain("<b>1.5K</b>");
      expect(off).toContain("不含缓存");
      const on = await get("?lang=zh&range=24h&tc=1" + v);
      expect(on).toContain("<b>74.5K</b>");
      expect(on).not.toContain("<b>1.5K</b>");
      expect(on).toContain("缓存 73.0K");
      // Other links keep the choice.
      expect(on).toMatch(/href="\?[^"]*range=7d[^"]*tc=1/);
    }
    // The choice is remembered: a page opened without ?tc uses the last one picked.
    expect(await get("?lang=zh&range=24h")).toContain("<b>74.5K</b>");
    expect(JSON.parse(fs.readFileSync(path.join(dir, "page.json"), "utf8"))).toEqual({ tokenCache: true });
    const offPage = await get("?lang=zh&range=24h");
    const offLink = offPage.match(/href="([^"]*tc=0[^"]*)"/);
    expect(offLink).toBeTruthy();
    expect(await get(offLink[1].replace(/&amp;/g, "&"))).toContain("<b>1.5K</b>");
    expect(await get("?lang=zh&range=24h")).toContain("<b>1.5K</b>");
    const e3 = createEngine({ options: { role: "aggregator", dataDir: dir }, configDir: dir, env: {}, startDelayMs: 1e9 });
    expect(e3.prefs()).toEqual({ tokenCache: false });
    e3.stop();
    e.stop();
  });

  test("a missing token says how to fix it instead of the raw error", async () => {
    const offline = async () => { throw new Error("offline"); };
    const e = createEngine({ options: { role: "aggregator", repo: "o/r", dataDir: dir }, configDir: dir, env: {}, fetchImpl: offline, startDelayMs: 1e9 });
    await e.run("test");
    expect(e.status().lastError).toContain("no GitHub token");
    const get = (qs) => handle(e, new Request("http://127.0.0.1:18795/" + qs, { headers: { host: "127.0.0.1:18795" } }), 18795, Date.now(), false);
    const back = "wails://wails/_novadesk/plugin/tok/index.html";
    const page = await get("?lang=zh&back=" + encodeURIComponent(back)).text();
    expect(page).toContain("本机还没有 GitHub 令牌");
    expect(page).toContain(`href="${back}?setup=1"`);
    expect(page).not.toContain("repo is set but no GitHub token");
    expect(withoutTokenError("repo is set but no GitHub token: x; aggregator: boom")).toBe("aggregator: boom");
    expect(withoutTokenError("repo is set but no GitHub token: x")).toBe(null);
    e.stop();
  });

  test("identity from usage-computer.json, else a persisted fallback", () => {
    fs.writeFileSync(path.join(dir, "usage-computer.json"), JSON.stringify({ id: "0123456789abcdef", name: "host-x" }));
    expect(resolveIdentity({ configDir: dir, dataDir: dir })).toMatchObject({ id: "0123456789abcdef", name: "host-x", source: "novadesk" });
    const empty = tmpDir();
    const a = resolveIdentity({ configDir: empty, dataDir: empty });
    const b = resolveIdentity({ configDir: empty, dataDir: empty });
    expect(a.source).toBe("fallback");
    expect(a.id).toBe(b.id);
    rmTmp(empty);
  });

  test("lock skips a concurrent run", async () => {
    let release;
    const first = withLock(dir, "sync", () => new Promise((r) => (release = r)));
    const second = await withLock(dir, "sync", async () => "ran");
    expect(second.skipped).toBe(true);
    release("done");
    expect(await first).toBe("done");
    expect(await withLock(dir, "sync", async () => "ran")).toBe("ran");
  });

  test("lock left by a dead process or a previous host with our pid is taken over", async () => {
    const f = `${dir}/sync.lock`;
    writeFileSync(f, JSON.stringify({ pid: 2 ** 22 + 12345, at: new Date().toISOString() }));
    expect(await withLock(dir, "sync", async () => "ran")).toBe("ran");
    writeFileSync(f, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    expect(await withLock(dir, "sync", async () => "ran")).toBe("ran");
  });

  test("lock whose pid came back as another process's thread, or a reused pid, is taken over (Linux /proc)", async () => {
    const f = `${dir}/sync.lock`, proc = `${dir}/proc`, pid = process.ppid; // a live pid, so kill(0) says "alive"
    const fake = (tgid, start) => {
      mkdirSync(`${proc}/${pid}`, { recursive: true });
      writeFileSync(`${proc}/${pid}/status`, `Name:\tnovadesk\nTgid:\t${tgid}\nPid:\t${pid}\n`);
      writeFileSync(`${proc}/${pid}/stat`, `${pid} (a b) S 1 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${start} 0 0`);
    };
    const lock = (extra = {}) => writeFileSync(f, JSON.stringify({ pid, at: new Date().toISOString(), ...extra }));
    fake(1, "777"); // pid is a thread of process 1 (the restarted container's novadesk)
    expect(procIdentity(pid, proc)).toEqual({ tgid: 1, start: "777" });
    lock();
    expect(await withLock(dir, "sync", async () => "ran", { procRoot: proc })).toBe("ran");
    fake(pid, "999"); // a real process, but started after the lock was taken
    lock({ start: "777" });
    expect(await withLock(dir, "sync", async () => "ran", { procRoot: proc })).toBe("ran");
    lock({ start: "999" }); // the very owner, still running
    expect((await withLock(dir, "sync", async () => "ran", { procRoot: proc })).skipped).toBe(true);
    rmSync(f, { force: true });
    expect(procIdentity(pid, `${dir}/no-proc`)).toBe(null); // macOS/Windows: unchanged kill(0) check
  });

  test("blob sha matches git", () => {
    expect(gitBlobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

describe("heatmap", () => {
  test("folds UTC hours into local days", () => {
    // 2026-12-02T03:00Z is still Dec 1 in New York; 15:00Z is Dec 2.
    const h = (iso) => Date.parse(iso) / 3600000;
    const d = foldHeatDays([{ h: h("2026-12-02T03:00:00Z"), calls: 2, cost: 1, tokens: 10 }, { h: h("2026-12-02T15:00:00Z"), calls: 3, cost: 0.5, tokens: 5 }], "America/New_York");
    expect(d.get("2026-12-01")).toEqual({ calls: 2, cost: 1, tokens: 10 });
    expect(d.get("2026-12-02")).toEqual({ calls: 3, cost: 0.5, tokens: 5 });
  });
});

describe("ranges and language", () => {
  const NY = "America/New_York";
  test("today starts at local midnight, also across DST", () => {
    const now = Date.parse("2026-12-02T15:00:00Z"); // 10:00 in New York (UTC-5)
    expect(rangeBounds({ range: "today" }, NY, now)).toEqual({ since: Date.parse("2026-12-02T05:00:00Z"), until: null });
    expect(zonedMidnight("2026-07-01", NY)).toBe(Date.parse("2026-07-01T04:00:00Z"));
    expect(zonedMidnight("2026-03-08", NY)).toBe(Date.parse("2026-03-08T05:00:00Z"));
    expect(zonedMidnight("2026-12-02", "Asia/Shanghai")).toBe(Date.parse("2026-12-01T16:00:00Z"));
    expect(rangeBounds({ range: "24h" }, NY, now).since).toBe(now - 86400000);
    expect(rangeBounds({ range: "all" }, NY, now)).toEqual({ since: null, until: null });
  });

  test("custom range: dates validated, swapped when reversed, end day included", () => {
    const q = parseQuery(new URLSearchParams("range=custom&from=2026-11-30&to=2026-11-01"));
    expect([q.range, q.from, q.to]).toEqual(["custom", "2026-11-01", "2026-11-30"]);
    expect(rangeBounds(q, NY)).toEqual({ since: Date.parse("2026-11-01T04:00:00Z"), until: Date.parse("2026-12-01T05:00:00Z") });
    expect(parseQuery(new URLSearchParams("range=custom&from=2026-02-30")).range).toBe("today");
    expect(parseQuery(new URLSearchParams("range=7d&from=2026-01-01")).from).toBe("");
  });

  test("until filters the store", () => {
    const db = openStore(dir);
    const n = queryView(db, { since: 0, until: 1 }).totals.calls;
    expect(n).toBe(0);
    db.close();
  });

  test("hourly slots for today", () => {
    const since = Date.parse("2026-12-02T05:00:00Z"), now = Date.parse("2026-12-02T07:30:00Z");
    const s = foldHours([{ b: Math.floor(Date.parse("2026-12-02T06:20:00Z") / 900000), calls: 2, cost: 1.5 }], since, now, "America/New_York");
    expect(s.map((x) => x.label)).toEqual(["00:00", "01:00", "02:00"]);
    expect(s[1]).toMatchObject({ calls: 2, cost: 1.5 });
  });

  test("language: option wins, then novadesk's, then English", () => {
    expect(pickLang("zh-CN")).toBe("zh");
    expect(pickLang("zh-Hant-TW")).toBe("zh-TW");
    expect(pickLang("fr")).toBe("");
    const q = parseQuery(new URLSearchParams("lang=zh-CN"));
    expect(pageLang(q, {})).toBe("zh");
    expect(pageLang(q, { language: "en" })).toBe("en");
    expect(pageLang(parseQuery(new URLSearchParams("")), {})).toBe("en");
    expect(normalizeOptions({ language: "xx" }).language).toBe("");
    expect(normalizeOptions({ language: "zh-TW" }).language).toBe("zh-TW");
  });
});
