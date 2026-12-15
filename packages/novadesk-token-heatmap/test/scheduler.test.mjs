import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { getStorePaths, loadConfig, saveConfig } from "../src/config.mjs";
import { createScheduler } from "../src/scheduler.mjs";
import { startServiceServer } from "../src/server.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("scheduler deduplicates unchanged data hashes and supports daily vs manual mode", async () => {
  const dir = makeTempDir("novadesk-hm-sched-");
  let publishCount = 0;
  let tokens = 1000;
  let clockMs = Date.parse("2026-12-07T02:00:00Z");

  const scheduler = createScheduler({
    novadeskConfigDir: dir,
    stateDir: path.join(dir, "token-heatmap"),
    now: () => new Date(clockMs),
    collectUsage: async (add) => {
      add({ time: "2026-12-07T01:00:00Z", input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
      return { sourceMode: "novadesk-cli", totalRows: 1, skippedRows: 0, acceptedRows: 1, cliError: null };
    },
    publishBundle: async (_cfg, files) => {
      publishCount++;
      return {
        commitSha: `sha_${publishCount}abcdef`,
        branchCreated: publishCount === 1,
        mode: "orphan",
        authSource: "gh",
        files: [...files.keys()],
      };
    },
  });

  try {
    scheduler.updateConfig({ repo: "alice/alice", branch: "novadesk-heatmap", timezone: "UTC", syncMode: "daily" });
    assert.equal(scheduler.isDailySyncDue(), true);

    const r1 = await scheduler.sync({ reason: "daily", force: false });
    assert.equal(r1.ok, true);
    assert.equal(r1.status, "synced");
    assert.equal(publishCount, 1);

    // Same calendar day -> not due again (zero repeated scans across restarts!)
    clockMs += 5 * 3600_000;
    assert.equal(scheduler.isDailySyncDue(), false);

    // Unchanged hash -> skipped
    const r2 = await scheduler.sync({ reason: "test-2", force: false });
    assert.equal(r2.ok, true);
    assert.equal(r2.skipped, true);
    assert.equal(r2.status, "unchanged");
    assert.equal(publishCount, 1);

    // Next calendar day -> due again in daily mode, never due in manual mode
    clockMs = Date.parse("2026-12-08T01:00:00Z");
    assert.equal(scheduler.isDailySyncDue(), true);
    scheduler.updateConfig({ syncMode: "manual" });
    assert.equal(scheduler.isDailySyncDue(), false);

    // Force push bypasses hash dedup
    const r3 = await scheduler.sync({ reason: "manual", force: true });
    assert.equal(r3.ok, true);
    assert.equal(r3.status, "synced");
    assert.equal(publishCount, 2);

    // New tokens trigger real push
    tokens = 2500;
    const r4 = await scheduler.sync({ reason: "test-4", force: false });
    assert.equal(r4.ok, true);
    assert.equal(r4.status, "synced");
    assert.equal(publishCount, 3);
  } finally {
    scheduler.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduler coalesces concurrent preview requests and reuses disk cache across restarts", async () => {
  const dir = makeTempDir("novadesk-hm-cache-");
  let collectCalls = 0;
  let release;
  const gate = new Promise((r) => {
    release = r;
  });

  const makeSched = (gated) =>
    createScheduler({
      novadeskConfigDir: dir,
      stateDir: path.join(dir, "token-heatmap"),
      collectUsage: async (add) => {
        collectCalls++;
        if (gated) await gate;
        add({ time: "2026-12-07T01:00:00Z", input: 42_000, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
        return { sourceMode: "novadesk-cli", totalRows: 1, skippedRows: 0, acceptedRows: 1, cliError: null };
      },
    });

  const s1 = makeSched(true);
  try {
    // Fire dark + light previews simultaneously -> must spawn collectUsage ONLY ONCE
    const pDark = s1.renderPreviewSvg({ theme: "dark", preset: "bento" });
    const pLight = s1.renderPreviewSvg({ theme: "light", preset: "bento" });
    release();
    const [dark, light] = await Promise.all([pDark, pLight]);
    assert.equal(collectCalls, 1);
    assert.ok(dark.svg.includes("42K"));
    assert.ok(light.svg.includes("42K"));
  } finally {
    s1.stop();
  }

  // Brand-new scheduler instance (simulating NovaDesk restart) loads instantly from disk cache
  const s2 = makeSched(false);
  try {
    const cachedRes = await s2.renderPreviewSvg({ theme: "dark", preset: "novadesk", lang: "en" });
    assert.equal(collectCalls, 1);
    assert.equal(cachedRes.cached, true);
    assert.ok(cachedRes.svg.includes("42K"));
    assert.ok(cachedRes.svg.includes("Usage Heatmap"));
  } finally {
    s2.stop();
  }

  // Legacy v1 disk cache (without topModels7d) must be bypassed and upgraded to v2
  const cachePath = path.join(dir, "token-heatmap", "heatmap-cache.json");
  const curCache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  assert.equal(curCache.v, 2);
  delete curCache.heatmap.topModels7d;
  curCache.v = 1;
  fs.writeFileSync(cachePath, JSON.stringify(curCache), "utf8");

  const s3 = makeSched(false);
  try {
    const upgraded = await s3.renderPreviewSvg({ theme: "dark", showTopModels: true });
    assert.equal(collectCalls, 2);
    assert.equal(upgraded.cached, false);
    const rewritten = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    assert.equal(rewritten.v, 2);
    assert.ok(Array.isArray(rewritten.heatmap.topModels7d.models));
  } finally {
    s3.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("config recovers from corrupted config.json via .bak and auto-heals empty repo from hostOptions", () => {
  const dir = makeTempDir("novadesk-hm-cfg-");
  const paths = getStorePaths({ novadeskConfigDir: dir, stateDir: path.join(dir, "token-heatmap") });

  try {
    saveConfig(paths, { repo: "alice/alice", branch: "custom-br", preset: "novadesk", syncMode: "manual" });
    // Second save creates config.json.bak
    saveConfig(paths, { repo: "alice/alice", branch: "custom-br", preset: "novadesk", syncMode: "manual" });
    assert.ok(fs.existsSync(`${paths.configPath}.bak`));

    // Corrupt primary config.json -> recovers cleanly from .bak
    fs.writeFileSync(paths.configPath, "{broken", "utf8");
    const recovered = loadConfig(paths, null);
    assert.equal(recovered.repo, "alice/alice");
    assert.equal(recovered.branch, "custom-br");
    assert.equal(recovered.syncMode, "manual");

    // Empty hostOptions.repo must never overwrite configured repo
    const kept = loadConfig(paths, { repo: "", branch: "custom-br" });
    assert.equal(kept.repo, "alice/alice");

    // If config.json had repo wiped to "", hostOptions.repo auto-heals even with matching optionsHash
    saveConfig(paths, { repo: "", branch: "novadesk-heatmap" });
    const healed = loadConfig(paths, { repo: "alice/healed", branch: "novadesk-heatmap" });
    assert.equal(healed.repo, "alice/healed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduler blocks degraded jsonl-fallback publish unless explicitly allowed", async () => {
  const dir = makeTempDir("novadesk-hm-fb-");
  let publishCount = 0;

  const scheduler = createScheduler({
    novadeskConfigDir: dir,
    stateDir: path.join(dir, "token-heatmap"),
    collectUsage: async (add) => {
      add({ time: "2026-12-07T01:00:00Z", input: 500, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
      return {
        sourceMode: "jsonl-fallback",
        totalRows: 1,
        skippedRows: 0,
        acceptedRows: 1,
        cliError: "spawn ENOENT",
      };
    },
    publishBundle: async (_cfg, files) => {
      publishCount++;
      return {
        commitSha: "fb_sha_1234567",
        branchCreated: false,
        mode: "orphan",
        authSource: "env",
        files: [...files.keys()],
      };
    },
  });

  try {
    scheduler.updateConfig({ repo: "alice/alice", branch: "novadesk-heatmap", allowFallbackPublish: false });

    const blocked = await scheduler.sync({ reason: "auto", force: false });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, "degraded-skipped");
    assert.equal(publishCount, 0);
    assert.ok(fs.existsSync(path.join(dir, "token-heatmap", "out", "heatmap-dark.svg")));

    const allowed = await scheduler.sync({ reason: "manual", force: true, allowFallback: true });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.status, "synced");
    assert.equal(publishCount, 1);
  } finally {
    scheduler.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduler enforces single-flight sync lock", async () => {
  const dir = makeTempDir("novadesk-hm-lock-");
  let releaseFirst;
  const firstGate = new Promise((r) => {
    releaseFirst = r;
  });
  let collectCalls = 0;

  const scheduler = createScheduler({
    novadeskConfigDir: dir,
    stateDir: path.join(dir, "token-heatmap"),
    collectUsage: async (add) => {
      collectCalls++;
      if (collectCalls === 1) await firstGate;
      add({ time: "2026-12-07T01:00:00Z", input: 100 * collectCalls, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
      return { sourceMode: "novadesk-cli", totalRows: 1, skippedRows: 0, acceptedRows: 1, cliError: null };
    },
    publishBundle: async (_cfg, files) => ({
      commitSha: `lock_sha_${collectCalls}`,
      branchCreated: false,
      mode: "orphan",
      authSource: "gh",
      files: [...files.keys()],
    }),
  });

  try {
    scheduler.updateConfig({ repo: "alice/alice", branch: "novadesk-heatmap" });
    const p1 = scheduler.sync({ reason: "first", force: true });
    const p2 = scheduler.sync({ reason: "second", force: false });
    assert.equal(p1, p2);
    releaseFirst();
    await p1;
    assert.equal(collectCalls, 1);
  } finally {
    scheduler.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("server embeds initial state, persists CSRF across restarts, prevents blank repo wipe, and masks PAT", async () => {
  const dir = makeTempDir("novadesk-hm-srv-");
  const makeSched = () =>
    createScheduler({
      novadeskConfigDir: dir,
      stateDir: path.join(dir, "token-heatmap"),
      collectUsage: async (add) => {
        add({ time: "2026-12-07T01:00:00Z", model: "gemini-4-neon", input: 12345, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
        return { sourceMode: "novadesk-cli", totalRows: 1, skippedRows: 0, acceptedRows: 1, cliError: null };
      },
      ghTokenFn: async () => "",
      gitTokenFn: async () => "",
      env: {},
    });

  const s1 = makeSched();
  const srv1 = await startServiceServer(s1, { port: 0, retries: 0 });
  const base1 = `http://127.0.0.1:${srv1.port}`;
  let csrf = "";

  try {
    // GET / embeds CSRF meta + #hm-init JSON and omits ACAO header
    const pageRes = await fetch(`${base1}/`);
    assert.equal(pageRes.status, 200);
    assert.equal(pageRes.headers.get("access-control-allow-origin"), null);
    assert.ok(pageRes.headers.get("content-security-policy")?.includes("connect-src 'self'"));
    const html = await pageRes.text();
    const m = html.match(/name="hm-csrf" content="([^"]+)"/);
    assert.ok(m && m[1].length > 10);
    csrf = m[1];

    const initMatch = html.match(/id="hm-init">([\s\S]*?)<\/script>/);
    assert.ok(initMatch);
    const initJson = JSON.parse(initMatch[1]);
    assert.equal(initJson.config.syncMode, "daily");

    // POST without CSRF -> 403
    const badPost = await fetch(`${base1}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ repo: "evil/repo" }),
    });
    assert.equal(badPost.status, 403);

    // POST with evil Origin -> 403
    const evilOrigin = await fetch(`${base1}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "https://evil.example" },
      body: JSON.stringify({ _csrf: csrf, repo: "evil/repo" }),
    });
    assert.equal(evilOrigin.status, 403);

    // Valid POST from sandboxed opaque Origin: null saves repo + syncMode
    const okPost = await fetch(`${base1}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "null" },
      body: JSON.stringify({ _csrf: csrf, repo: "alice/alice", preset: "novadesk", syncMode: "manual" }),
    });
    assert.equal(okPost.status, 200);
    assert.equal(okPost.headers.get("access-control-allow-origin"), "null");
    const cfgData = await okPost.json();
    assert.equal(cfgData.config.repo, "alice/alice");
    assert.equal(cfgData.config.syncMode, "manual");

    // Accidental blank repo POST without _allowClearRepo preserves saved repo
    const accidentalBlank = await fetch(`${base1}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "null" },
      body: JSON.stringify({ _csrf: csrf, repo: "" }),
    });
    assert.equal(accidentalBlank.status, 200);
    assert.equal((await accidentalBlank.json()).config.repo, "alice/alice");

    // Explicit _allowClearRepo allows clearing
    const explicitClear = await fetch(`${base1}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "null" },
      body: JSON.stringify({ _csrf: csrf, repo: "", _allowClearRepo: true }),
    });
    assert.equal(explicitClear.status, 200);
    assert.equal((await explicitClear.json()).config.repo, "");

    // Restore repo & verify PAT masking on /api/token
    const tokSecret = "github_pat_super_secret_token_9876";
    const tokRes = await fetch(`${base1}/api/token`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "null" },
      body: JSON.stringify({ _csrf: csrf, action: "set", token: tokSecret }),
    });
    assert.equal(tokRes.status, 200);
    assert.ok(!(await tokRes.text()).includes(tokSecret));

    // Preview SVG returns valid image/svg+xml and toggles showTopModels via query param
    const svgRes = await fetch(`${base1}/api/preview?theme=dark&preset=bento&metric=tokens&showTopModels=0`);
    assert.equal(svgRes.status, 200);
    assert.ok(svgRes.headers.get("content-type")?.includes("image/svg+xml"));
    const svgOff = await svgRes.text();
    assert.ok(svgOff.includes("12.3K"));
    assert.ok(!svgOff.includes("gemini-4-neon"));

    const svgOnRes = await fetch(`${base1}/api/preview?theme=dark&preset=bento&metric=tokens&showTopModels=1`);
    assert.equal(svgOnRes.status, 200);
    const svgOn = await svgOnRes.text();
    assert.ok(svgOn.includes("gemini-4-neon"));

    // Save showTopModels=true and confirm persistence across server restart
    const tmSave = await fetch(`${base1}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "null" },
      body: JSON.stringify({ _csrf: csrf, showTopModels: true }),
    });
    assert.equal(tmSave.status, 200);
    assert.equal((await tmSave.json()).config.showTopModels, true);
  } finally {
    s1.stop();
    await srv1.close();
  }

  // Restart server (simulating NovaDesk restarting novadesk-bun) -> previous CSRF token & showTopModels persist!
  const s2 = makeSched();
  const srv2 = await startServiceServer(s2, { port: 0, retries: 0 });
  try {
    const html2 = await (await fetch(`http://127.0.0.1:${srv2.port}/`)).text();
    const init2 = JSON.parse(html2.match(/id="hm-init">([\s\S]*?)<\/script>/)[1]);
    assert.equal(init2.config.showTopModels, true);

    const afterRestart = await fetch(`http://127.0.0.1:${srv2.port}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "null" },
      body: JSON.stringify({ _csrf: csrf, repo: "bob/bob" }),
    });
    assert.equal(afterRestart.status, 200);
    assert.equal((await afterRestart.json()).config.repo, "bob/bob");
  } finally {
    s2.stop();
    await srv2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
