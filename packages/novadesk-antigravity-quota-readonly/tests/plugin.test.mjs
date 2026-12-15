import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import * as entry from "../index.mjs";
import { PROVIDER_ID, PROVIDER_NAME, readUsageForNovaDesk, resolveCacheFileFromAuth } from "../lib/usage.mjs";
import { APP_DIR_NAME } from "../lib/paths.mjs";
import { extractSnapshot, saveSnapshot, formatNovaDeskUsage, importManualJson } from "../lib/cache.mjs";
import { getStatusLineState, installStatusLine, uninstallStatusLine } from "../lib/statusline-setup.mjs";
import { readCompleteJson } from "../bin/statusline-tee.mjs";
import { getLanguage } from "../lib/i18n.mjs";
import { DESKTOP_KEY, readDesktopSnapshots } from "../lib/desktop.mjs";
import { parseCheckMinutes, parseWebDavConfig, prepareWebDavFolder, readHookWebDav, webDavAddressError, webDavConfigFromAuth, webDavCredentials, webDavSetupError, writeHookWebDav } from "../lib/webdav.mjs";
import { watchQuotaSync } from "../lib/quota-sync.mjs";
import { prepareCacheLocation, resolveCacheLocation } from "../lib/cache-location.mjs";
import { createQuotaSources } from "../lib/sources.mjs";

test("Language tags recognize Chinese regions and scripts, and fall back to English", () => {
  for (const tag of ["zh", "zh-SG", "zh-HK", "zh-TW", "ZH-Hant-HK", "zh_CN.UTF-8", " zh-Hans-SG "]) {
    assert.equal(getLanguage(tag), "zh", tag);
  }
  for (const tag of ["en-SG", "en-HK", "en-TW", "ja-JP", "C.UTF-8", "zhx", "", null]) {
    assert.equal(getLanguage(tag), "en", String(tag));
  }
});

function makeTempDir(t) {
  const projectRoot = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
  const fixtureRoot = path.join(projectRoot, ".venv");
  fs.mkdirSync(fixtureRoot, { recursive: true });
  assert.equal(fs.realpathSync(fixtureRoot), fixtureRoot, "Fixture root must stay inside the project");
  const dir = fs.mkdtempSync(path.join(fixtureRoot, "quota-test-"));
  t.after(() => {
    assert.equal(fs.realpathSync(dir), dir, "Fixture directory must stay inside the project");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test("PowerTools displays a single private snapshot and never replaces the CLI cache", async (t) => {
  const dir = makeTempDir(t);
  const powertoolsFile = path.join(dir, "quota-snapshots.json");
  const cliFile = path.join(dir, "quota-cache.json");
  const reset = "2099-01-01T00:00:00.000Z";
  const entry = {
    email: "private@example.test",
    observedAt: Date.now() - 60_000,
    groups: [{ displayName: "Gemini", buckets: [
      { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.75, resetTimeMs: Date.parse(reset) },
      { bucketId: "disabled", disabled: true, remainingFraction: 1 },
      { bucketId: "bad", remainingFraction: 3 },
    ] }],
  };
  const options = { cacheDir: dir, desktopOptions: { powertoolsFile }, locale: "en" };
  const desktop = () => readUsageForNovaDesk(async () => ({ key: DESKTOP_KEY }), options);
  const cli = () => readUsageForNovaDesk(async () => ({ key: cliFile }), options);
  saveSnapshot(extractSnapshot({ quota: { "gemini-weekly": { remaining_fraction: 0.5, reset_time: reset } } }), { cacheFile: cliFile });
  const original = fs.readFileSync(cliFile, "utf8");
  assert.equal((await desktop()).windows[0].used, 50);
  fs.writeFileSync(powertoolsFile, "{");
  assert.equal((await desktop()).windows[0].used, 50);
  assert.equal((await cli()).windows[0].used, 50);
  const raw = JSON.stringify({ [entry.email]: { ...entry, observedAt: Date.now() + 1000 } });
  fs.writeFileSync(powertoolsFile, raw);
  const usage = await desktop();
  assert.equal(usage.windows[0].used, 25);
  const desktopWindow = usage.windows.find(window => window.used === 25);
  assert.equal(desktopWindow.span, 604800);
  assert.equal(desktopWindow.resetsAt, reset);
  assert.ok(usage.windows.some(window => /Agy Powertools/.test(window.display)));
  assert.ok(fs.existsSync(path.join(dir, "desktop-quota-cache.json")));
  for (const auth of [null, { key: "local" }]) {
    const automatic = await readUsageForNovaDesk(() => auth, options);
    assert.deepEqual(automatic.windows.filter(window => window.used !== undefined).map(window => window.used), auth ? [25] : []);
  }
  assert.doesNotMatch(JSON.stringify(usage), /private@example/);
  assert.equal(fs.readFileSync(powertoolsFile, "utf8"), raw);
  fs.writeFileSync(powertoolsFile, JSON.stringify({ [entry.email]: entry, other: entry }));
  const ambiguous = await desktop();
  assert.equal(ambiguous.windows[0].used, 50);
  assert.ok(ambiguous.windows.some(window => /multiple or unidentified accounts/.test(window.display)));
  assert.equal((await cli()).windows[0].used, 50);
  assert.equal(fs.readFileSync(cliFile, "utf8"), original);
});

test("Desktop discovery reads agy-max checkpoints and Usage Monitor snapshots", (t) => {
  const home = makeTempDir(t);
  const options = { home, env: {} };
  const desktop = path.join(home, ".gemini", "antigravity");
  const max = path.join(desktop, "plugin_data", "agy-max");
  const monitor = path.join(desktop, "sidecar_data", "usage-monitor", "panel", "data");
  const email = "private@example.test";
  const now = Date.now();
  const reset = new Date(now + 3600000).toISOString();
  assert.equal(readDesktopSnapshots(options).status, "desktopMissing");
  fs.mkdirSync(max, { recursive: true });
  fs.writeFileSync(path.join(max, "quota-samples.json"), JSON.stringify([{
    id: `${email}::gemini-5h`, active: true, resetTimeMs: Date.parse(reset), lastAt: now + 1000,
    checkpoints: [{ atMs: now - 100, fraction: 0.8 }],
  }]));
  const first = readDesktopSnapshots(options).lastGood;
  assert.equal(first.desktopSource, "agy-max");
  assert.equal(first.updatedAt, new Date(now - 100).toISOString());
  assert.equal(first.buckets["gemini-5h"].remainingFraction, 0.8);
  fs.mkdirSync(monitor, { recursive: true });
  const writeMonitor = account => fs.writeFileSync(path.join(monitor, "account_quota_history.json"), JSON.stringify({
    schemaVersion: 1, accounts: { [account]: { latestSnapshot: {
      fetchedAt: now, pools: [{ poolKey: "Gemini", remainingPct: 20, weeklyRemainingPct: 0, resetTime: reset }],
    } } },
  }));
  writeMonitor(email);
  const latest = readDesktopSnapshots(options).lastGood;
  assert.equal(latest.desktopSource, "Antigravity Usage Monitor");
  assert.equal(latest.buckets["gemini-5h"].remainingFraction, 0.2);
  assert.equal(latest.buckets["gemini-5h"].resetTime, reset);
  assert.equal(latest.buckets["gemini-weekly"].remainingFraction, 0);
  assert.doesNotMatch(JSON.stringify(latest), /private@example/);
  writeMonitor("another@example.test");
  assert.equal(readDesktopSnapshots(options).status, "desktopAmbiguous");
});

test("Usage Monitor discovers local CLI and IDE quota files", (t) => {
  const home = makeTempDir(t);
  for (const host of ["antigravity-cli", "antigravity-ide"]) {
    const gemini = path.join(home, host, ".gemini");
    const dataDir = path.join(gemini, host, "sidecar_data", "usage-monitor", "panel", "data");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "account_quota_history.json"), JSON.stringify({
      schemaVersion: 1,
      accounts: { local: { latestSnapshot: {
        fetchedAt: Date.now(), pools: [{ poolKey: "Gemini", remainingPct: 42 }],
      } } },
    }));
    const { lastGood } = readDesktopSnapshots({ home, env: { ANTIGRAVITY_GEMINI_DIR: gemini } });
    assert.equal(lastGood.buckets["gemini-5h"].remainingFraction, 0.42, host);
  }
});

test("Context Viewer keeps the latest observed value per window and isolates accounts", (t) => {
  const home = makeTempDir(t);
  const options = { home, env: { AG_METER_STATE_DIR: home, USAGE_MONITOR_DATA_DIR: home } };
  const history = path.join(home, "task_quota_history_v1.json");
  const now = Date.now();
  const sample = (age, remainingFraction) => ({
    sampledAtMs: now - age, remainingFraction, source: "host_quota_summary",
  });
  const account = "acct_0123456789abcdef";
  const entry = (windows, accountScopeKey = account) => ({
    poolKey: "shared_gemini_main", accountScopeKey, windows,
  });
  const write = (...entries) => fs.writeFileSync(history, JSON.stringify({
    schemaVersion: 1, sessions: [{ entries }],
  }));
  const partial = entry({ "5h": { after: sample(100, 0.76) } });
  const older = entry({ "5h": { after: sample(200, 0.8) }, weekly: { after: sample(200, 0.91) } });
  const synthetic = entry({ weekly: {
    reconciledSegment: "post_reset", before: sample(50, 1),
  } });
  write(partial, older, synthetic);
  const result = readDesktopSnapshots(options).lastGood;
  assert.equal(result.desktopSource, "Antigravity Context Viewer");
  assert.equal(result.updatedAt, new Date(now - 100).toISOString());
  assert.equal(result.buckets["shared_gemini_main-5h"].remainingFraction, 0.76);
  assert.equal(result.buckets["shared_gemini_main-weekly"].remainingFraction, 0.91);
  assert.equal(result.buckets["shared_gemini_main-weekly"].capturedAt, new Date(now - 200).toISOString());
  assert.doesNotMatch(JSON.stringify(result), /acct_/);

  write(partial, entry(partial.windows, "acct_1111111111111111"));
  assert.equal(readDesktopSnapshots(options).status, "desktopAmbiguous");

  fs.writeFileSync(path.join(home, "account_quota_history.json"), JSON.stringify({
    schemaVersion: 1,
    accounts: { local: { latestSnapshot: {
      fetchedAt: now - 1000, pools: [{ poolKey: "Gemini", remainingPct: 80 }],
    } } },
  }));
  assert.equal(readDesktopSnapshots(options).lastGood.desktopSource, "Antigravity Usage Monitor");
});

test("WebDAV sync publishes CLI and desktop quota, preserves newer data and falls back offline", async (t) => {
  const dir = makeTempDir(t);
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ custom: "keep" }));
  const senderState = path.join(dir, "sender");
  const receiverState = path.join(dir, "receiver");
  const desktopState = path.join(dir, "desktop");
  const remoteOnly = { powertoolsFile: path.join(dir, "no-local-desktop.json") };
  const monitorData = path.join(dir, "monitor");
  fs.mkdirSync(monitorData);
  const reset = "2099-01-01T00:00:00.000Z";
  const mockUser = "dav";
  const mockPassword = "fake-pass";
  const expectedAuth = `Basic ${Buffer.from(`${mockUser}:${mockPassword}`).toString("base64")}`;
  let body = null;
  let version = 0;
  let offline = false;
  let conflict = false;
  let folderExists = false;
  let denyWrite = false;
  const server = createServer(async (req, res) => {
    if (offline || req.headers.authorization !== expectedAuth) {
      res.writeHead(offline ? 503 : 401).end();
    } else if (req.method === "PROPFIND" && req.url === "/usage/antigravity-quota/" && req.headers.depth === "0") {
      res.writeHead(folderExists ? 207 : 404).end();
    } else if (req.method === "MKCOL" && req.url === "/usage/antigravity-quota/") {
      folderExists = true;
      res.writeHead(201).end();
    } else if (req.url !== "/usage/antigravity-quota/novadesk-antigravity-quota.json") {
      res.writeHead(404).end();
    } else if (req.method === "GET") {
      res.writeHead(body ? 200 : 404, { etag: `"${version}"` }).end(body);
    } else if (req.method === "PUT" && denyWrite) {
      res.writeHead(403).end();
    } else if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (conflict) {
        conflict = false;
        const winner = JSON.parse(Buffer.concat(chunks).toString());
        winner.lastGood.updatedAt = new Date(Date.parse(winner.lastGood.updatedAt) + 1000).toISOString();
        winner.lastGood.buckets["gemini-5h"].remainingFraction = 0.25;
        body = JSON.stringify(winner);
        version++;
      }
      const expected = body ? req.headers["if-match"] === `"${version}"` : req.headers["if-none-match"] === "*";
      if (!expected) {
        res.writeHead(412).end();
      } else {
        body = Buffer.concat(chunks).toString();
        version++;
        res.writeHead(204).end();
      }
    } else {
      res.writeHead(405).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const config = { folder: `http://127.0.0.1:${server.address().port}/usage/antigravity-quota/`, username: mockUser, password: mockPassword };
  const receive = () => readUsageForNovaDesk(() => webDavCredentials(config), {
    locale: "en", cacheDir: receiverState, desktopOptions: remoteOnly,
  });
  assert.match((await receive()).windows.at(-1).display, /Waiting for the first/);

  const runSender = async (script) => {
    const child = spawn(process.execPath, ["--input-type=module", "-"], {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: {
        ...process.env, DAV_TEST_FOLDER: config.folder, USAGE_MONITOR_DATA_DIR: monitorData,
        USERPROFILE: dir, AG_METER_STATE_DIR: path.join(dir, "context"),
        ANTIGRAVITY_GEMINI_DIR: path.join(dir, ".gemini"),
        NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH: settings,
        NOVADESK_ANTIGRAVITY_QUOTA_READONLY_CACHE_DIR: senderState,
      },
      stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    let error = "";
    child.stderr.on("data", (chunk) => { error += chunk; });
    child.stdout.resume();
    child.stdin.end(script);
    const [code] = await once(child, "close");
    assert.equal(code, 0, error);
  };
  await runSender(`
    import assert from "node:assert/strict";
    import { spawnSync } from "node:child_process";
    import { NovaDeskAntigravityQuotaReadOnlyPlugin as plugin } from "./index.mjs";
    import { getHookDir } from "./lib/paths.mjs";
    import path from "node:path";
    const { auth } = await plugin({ novadesk: { cardActions: true } });
    const method = auth.methods.find(method => method.prompts?.some(prompt => prompt.key === "folder"));
    assert.deepEqual(method.prompts.map(prompt => prompt.key), ["folder", "transport", "username", "password", "checkMinutes"]);
    assert.equal(method.prompts.find(prompt => prompt.key === "password").type, "password");
    const inputs = { folder: new URL("../", process.env.DAV_TEST_FOLDER).href, username: "dav", password: "fake-pass" };
    assert.match((await method.authorize({ ...inputs, checkMinutes: "0" })).error, /minutes|分钟/);
    const saved = await method.authorize({ ...inputs, checkMinutes: "3" });
    assert.equal(saved.type, "success", saved.error);
    assert.equal(Object.hasOwn(saved.metadata, "webDavMode"), false);
    assert.equal(saved.metadata.webDavCheckMinutes, "3");
    assert.equal(saved.metadata.webDavFolder, process.env.DAV_TEST_FOLDER);
    assert.equal((await import("node:fs")).readFileSync(process.env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH, "utf8").includes("statusLine"), true);
    assert.equal(saved.metadata.quotaSourceMode, "cli");
    const tee = spawnSync(process.execPath, [path.join(getHookDir(), "bin", "statusline-tee.mjs"), "--managed"], {
      input: JSON.stringify({ email: "private@example.test", quota: {
        "gemini-5h": { remaining_fraction: 0.6, reset_time: "${reset}", label: "private@example.test" },
      } }), encoding: "utf8", timeout: 5000,
    });
    assert.equal(tee.status, 0, tee.stderr);
    assert.match(tee.stdout, /60%/);
  `);
  assert.equal(folderExists, true);
  assert.ok(fs.existsSync(path.join(senderState, "quota-cache.json")));
  assert.equal((await receive()).windows[0].used, 40);
  assert.doesNotMatch(body, /private@example|fake-pass/);

  const sourceFile = path.join(dir, "quota-snapshots.json");
  const desktopOptions = { powertoolsFile: sourceFile };
  const desktop = () => readUsageForNovaDesk(() => webDavCredentials(config), {
    locale: "en", cacheDir: desktopState, desktopOptions,
  });
  const waitFor = async (predicate) => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await delay(50);
    }
    assert.fail("Timed out waiting for background sync");
  };
  const observedAt = Date.parse(JSON.parse(body).lastGood.updatedAt);
  const writeDesktop = (timestamp) => {
    const temp = sourceFile + ".tmp";
    fs.writeFileSync(temp, JSON.stringify({
      account: { observedAt: timestamp, groups: [{ buckets: [
        { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.4, resetAt: reset },
      ] }] },
    }));
    fs.renameSync(temp, sourceFile);
  };
  writeDesktop(observedAt + 500);
  const waitingForUpload = await readUsageForNovaDesk(() => webDavCredentials(config), {
    locale: "en", cacheDir: path.join(dir, "before-upload"), desktopOptions,
  });
  assert.equal(waitingForUpload.windows[0].used, 60);
  assert.match(waitingForUpload.windows.at(-1).display, /local snapshot is newer/);
  assert.equal(version, 1);
  offline = true;
  const firstOffline = await readUsageForNovaDesk(() => webDavCredentials(config), {
    locale: "zh-TW", cacheDir: path.join(dir, "first-offline"), desktopOptions,
  });
  assert.equal(firstOffline.windows[0].used, 60);
  assert.match(firstOffline.windows.at(-1).display, /WebDAV 读取失败，当前显示本地快照/);
  offline = false;
  const stopDesktop = watchQuotaSync(config, { desktopOptions, cacheDir: desktopState });
  t.after(stopDesktop);
  writeDesktop(observedAt - 1000);
  await waitFor(() => fs.existsSync(desktopState) && fs.readdirSync(desktopState).some(file => file.endsWith("-desktop.json")));
  assert.equal((await desktop()).windows[0].used, 40);
  assert.equal(version, 1);
  writeDesktop(observedAt + 1000);
  await waitFor(() => version === 2);
  assert.equal((await receive()).windows[0].used, 60);
  conflict = true;
  writeDesktop(observedAt + 2000);
  await waitFor(() => version === 3);
  assert.equal((await desktop()).windows[0].used, 75);
  stopDesktop();

  denyWrite = true;
  writeDesktop(observedAt + 3500);
  const explicit = webDavCredentials(config);
  explicit.metadata.quotaSourceMode = "desktop";
  const unwritable = await readUsageForNovaDesk(() => explicit, {
    locale: "en", cacheDir: desktopState, desktopOptions,
  });
  assert.equal(unwritable.windows[0].used, 60);
  assert.match(unwritable.windows.at(-1).display, /readable.*could not be uploaded/);
  assert.equal(version, 3);
  denyWrite = false;

  // Existing sign-ins start a publisher from the host's config hook without opening Usage.
  fs.writeFileSync(path.join(monitorData, "account_quota_history.json"), JSON.stringify({
    schemaVersion: 1,
    accounts: { local: { latestSnapshot: {
      fetchedAt: observedAt + 4000, pools: [{ poolKey: "Gemini", remainingPct: 15, resetTime: reset }],
    } } },
  }));
  await runSender(`
    import { setTimeout as delay } from "node:timers/promises";
    import fs from "node:fs";
    import path from "node:path";
    import assert from "node:assert/strict";
    import { NovaDeskAntigravityQuotaReadOnlyPlugin as plugin } from "./index.mjs";
    import { webDavCacheFile, webDavCredentials } from "./lib/webdav.mjs";
    import { readCache } from "./lib/cache.mjs";
    const config = { folder: process.env.DAV_TEST_FOLDER, username: "dav", password: "fake-pass" };
    const stored = webDavCredentials(config);
    stored.metadata.webDavMode = "viewer"; // A v0.2.1 sign-in also becomes bidirectional.
    delete stored.metadata.webDavCheckMinutes;
    const hooks = await plugin({ client: { auth: { lock: async (_, fn) => fn(stored) } } });
    await hooks.config({});
    const file = path.join(process.env.USAGE_MONITOR_DATA_DIR, "account_quota_history.json");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const expected = new Date(data.accounts.local.latestSnapshot.fetchedAt).toISOString();
    const mirror = webDavCacheFile(config);
    for (let attempt = 0; attempt < 100 && readCache(mirror).lastGood?.updatedAt !== expected; attempt++) await delay(50);
    assert.equal(readCache(mirror).lastGood?.updatedAt, expected, "Background sync should publish without opening Usage");
    assert.equal((await hooks.auth.methods[0].authorize()).type, "success");
    data.accounts.local.latestSnapshot.fetchedAt += 1000;
    data.accounts.local.latestSnapshot.pools[0].remainingPct = 10;
    fs.writeFileSync(file, JSON.stringify(data));
    await delay(650);
  `);
  assert.equal(version, 4);
  assert.equal((await receive()).windows[0].used, 85);
  const lateFile = path.join(dir, "late-directory", "quota-snapshots.json");
  const stopLate = watchQuotaSync({ ...config, checkMinutes: 1 / 60 }, {
    desktopOptions: { powertoolsFile: lateFile }, cacheDir: path.join(dir, "late-state"),
  });
  t.after(stopLate);
  await delay(550); // The first scan has no directory to watch.
  fs.mkdirSync(path.dirname(lateFile));
  fs.writeFileSync(lateFile, JSON.stringify({
    account: { observedAt: observedAt + 6000, groups: [{ buckets: [
      { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.12, resetAt: reset },
    ] }] },
  }));
  await waitFor(() => version === 5);
  stopLate();
  assert.equal((await receive()).windows[0].used, 88);
  offline = true;
  const fallback = await receive();
  assert.equal(fallback.windows[0].used, 88);
  assert.match(fallback.windows.at(-1).display, /Showing a local snapshot/);
  await runSender(`
    import assert from "node:assert/strict";
    import { uninstallStatusLine } from "./lib/statusline-setup.mjs";
    const result = uninstallStatusLine();
    assert.equal(result.ok, true, result.error);
  `);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), { custom: "keep" });
  assert.equal(fs.existsSync(path.join(senderState, "hook", "webdav-upload.json")), false);

  offline = false;
  await runSender(`
    import assert from "node:assert/strict";
    import fs from "node:fs";
    import path from "node:path";
    import { setTimeout as delay } from "node:timers/promises";
    import { NovaDeskAntigravityQuotaReadOnlyPlugin as plugin } from "./index.mjs";
    import { getCacheDir, getHookDir } from "./lib/paths.mjs";
    import { readCache } from "./lib/cache.mjs";
    import { webDavCacheFile } from "./lib/webdav.mjs";
    const settings = process.env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH;
    const readSettings = () => JSON.parse(fs.readFileSync(settings, "utf8"));
    const monitor = path.join(process.env.USAGE_MONITOR_DATA_DIR, "account_quota_history.json");
    const data = JSON.parse(fs.readFileSync(monitor, "utf8"));
    const snapshot = data.accounts.local.latestSnapshot;
    const updateDesktop = () => {
      snapshot.fetchedAt += 4000;
      fs.writeFileSync(monitor, JSON.stringify(data));
      return new Date(snapshot.fetchedAt).toISOString();
    };
    const waitForCache = async (file, expected) => {
      for (let i = 0; i < 90 && readCache(file).lastGood?.updatedAt !== expected; i++) await delay(50);
      assert.equal(readCache(file).lastGood?.updatedAt, expected);
    };
    let stored = null;
    const { auth } = await plugin({ client: { auth: { lock: async (_, read) => read(stored) } },
      novadesk: { cardActions: true } });
    const select = async (button, inputs) => {
      const choice = await auth.methods[button].authorize(inputs);
      assert.equal(choice.type, "success", choice.error);
      stored = choice;
      return choice;
    };
    const config = { folder: process.env.DAV_TEST_FOLDER, username: "dav", password: "fake-pass" };
    const desktop = { desktopReady: "continue" };
    const dav = { ...config, ...desktop };
    const destination = path.join(getCacheDir(), "user-snapshots", "quota-cache.json");
    const uploadSettings = path.join(getHookDir(), "webdav-upload.json");
    const localSettings = readSettings();
    assert.equal(auth.methods.length, 8);
    assert.equal((await select(6, { path: path.dirname(destination) })).metadata.quotaSourceMode, "none");
    const localTime = updateDesktop();
    assert.equal((await select(2, desktop)).metadata.quotaSourceMode, "both");
    assert.ok(readSettings().statusLine);
    assert.equal(fs.existsSync(uploadSettings), false);
    await waitForCache(destination, localTime);
    const cancelled = await auth.methods[5].authorize({ desktopReady: "cancel" });
    assert.equal(cancelled.type, "failed");
    const badWebDav = await auth.methods[5].authorize({ ...dav, password: "wrong" });
    assert.equal(badWebDav.type, "failed");
    assert.equal(stored.metadata.quotaSourceMode, "both");
    assert.ok(readSettings().statusLine);

    assert.equal((await select(5, dav)).metadata.quotaSourceMode, "both");
    assert.equal(stored.metadata.quotaCacheFile, destination);
    assert.ok(fs.existsSync(uploadSettings));
    const mirror = webDavCacheFile(config);
    await waitForCache(mirror, updateDesktop());
    const syncedKey = stored.key;
    await select(7);
    assert.equal(stored.key, syncedKey);
    assert.equal(stored.metadata.quotaSourceMode, "both");
    assert.deepEqual(readSettings(), localSettings);
    assert.equal(fs.existsSync(uploadSettings), false);
    const afterRestore = await auth.usage(() => stored);
    assert.deepEqual(afterRestore.actions.map(({ id }) => id), ["enable"]);
    await waitForCache(mirror, updateDesktop());

    await select(5, dav);
    assert.ok(readSettings().statusLine);
    await auth.action(() => stored, null, { id: "restore" });
    assert.deepEqual(readSettings(), localSettings);
    assert.equal(fs.existsSync(uploadSettings), false);

    assert.equal((await select(4, dav)).metadata.quotaSourceMode, "desktop");
    assert.deepEqual(readSettings(), localSettings);
    assert.equal(fs.existsSync(uploadSettings), false);
    await waitForCache(mirror, updateDesktop());
    assert.equal((await select(0)).metadata.quotaSourceMode, "cli");
    const lastUpload = readCache(mirror).lastGood.updatedAt;
    updateDesktop();
    await delay(650);
    assert.equal(readCache(mirror).lastGood.updatedAt, lastUpload);
    assert.equal((await auth.usage(() => stored)).windows.some(window => window.used !== undefined), false);
    await select(7);
    assert.deepEqual(readSettings(), localSettings);
  `);
});


test("WebDAV private HTTP requires explicit approval and remembers it for CLI and NovaDesk", (t) => {
  const folder = "http://10.126.126.1:5244/dav/";
  const input = { folder, username: "fixture", password: "fixture" };
  assert.equal(webDavAddressError(folder, false), "webDavHttpApprovalRequired");
  assert.equal(parseWebDavConfig(input), null);
  const config = parseWebDavConfig({ ...input, allowPrivateHttp: true });
  assert.deepEqual(webDavConfigFromAuth(webDavCredentials(config)), config);
  const hookDir = makeTempDir(t);
  writeHookWebDav(config, hookDir);
  assert.equal(readHookWebDav(path.join(hookDir, "webdav-upload.json")).allowPrivateHttp, true);
  for (const outside of ["http://example.test/dav/", "http://172.32.0.1/dav/", "http://192.169.0.1/dav/"]) {
    assert.equal(webDavAddressError(outside, true), "webDavHttpPrivateOnly");
  }
  for (const local of ["http://172.16.0.1/dav/", "http://172.31.0.1/dav/", "http://192.168.0.1/dav/"]) {
    assert.equal(webDavAddressError(local, true), null);
  }
});

test("WebDAV setup reuses old folders and reports HTTP errors by cause", async (t) => {
  const requests = [];
  let probeStatus = 207;
  let createStatus = 201;
  let race = false;
  const server = createServer((req, res) => {
    requests.push([req.method, req.url]);
    if (req.method === "PROPFIND") res.writeHead(probeStatus).end();
    else if (req.method === "MKCOL") {
      if (race) probeStatus = 207;
      res.writeHead(createStatus).end();
    } else res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const folder = `http://127.0.0.1:${server.address().port}/dav/`;
  const config = parseWebDavConfig({ folder, username: "fixture", password: "fixture" });
  const explicit = { ...config, folder: folder + "antigravity-quota/" };
  assert.deepEqual(await prepareWebDavFolder(explicit), explicit);
  assert.deepEqual(await prepareWebDavFolder(config, { previous: config }), config);
  assert.deepEqual(requests.splice(0), [
    ["PROPFIND", "/dav/antigravity-quota/"], ["GET", "/dav/antigravity-quota/novadesk-antigravity-quota.json"],
    ["PROPFIND", "/dav/"], ["GET", "/dav/novadesk-antigravity-quota.json"],
  ]);
  for (const [status, key] of [[401, "webDavUnauthorized"], [403, "webDavForbidden"], [500, "webDavFolderFailed"]]) {
    probeStatus = status;
    await assert.rejects(prepareWebDavFolder(config), error => webDavSetupError(error) === key);
  }
  probeStatus = 404;
  createStatus = 409;
  await assert.rejects(prepareWebDavFolder(config), error => webDavSetupError(error) === "webDavParentMissing");
  createStatus = 507;
  await assert.rejects(prepareWebDavFolder(config), error => webDavSetupError(error) === "webDavCreateFailed");
  createStatus = 405;
  race = true;
  assert.deepEqual(await prepareWebDavFolder(config), explicit);
  assert.equal(webDavSetupError({ cause: { code: "ERR_SSL_WRONG_VERSION_NUMBER" } }), "webDavTlsFailed");
});

test("WebDAV check interval uses minutes and migrates older credentials", () => {
  for (const invalid of ["0", "-2", "0.001", "abc", "35792"]) assert.equal(parseCheckMinutes(invalid), null);
  assert.equal(parseCheckMinutes(""), 2);
  assert.equal(parseCheckMinutes("1.5"), 1.5);
  const credentials = webDavCredentials({
    folder: "https://example.test/dav/", username: "fixture", password: "fixture", checkMinutes: 3,
  });
  assert.equal(webDavConfigFromAuth(credentials).checkMinutes, 3);
  delete credentials.metadata.webDavCheckMinutes;
  assert.equal(webDavConfigFromAuth(credentials).checkMinutes, 2);
  credentials.metadata.webDavCheckSeconds = "90";
  assert.equal(webDavConfigFromAuth(credentials).checkMinutes, 2);
  credentials.metadata.webDavCheckSeconds = "45";
  assert.equal(webDavConfigFromAuth(credentials).checkMinutes, 0.75);
});

test("Linking a WebDAV folder only makes subsequent CLI snapshots eligible for upload", (t) => {
  const cacheDir = makeTempDir(t);
  const hookDir = path.join(cacheDir, "hook");
  const cacheFile = path.join(cacheDir, "quota-cache.json");
  const desktopOptions = { powertoolsFile: path.join(cacheDir, "missing.json") };
  fs.mkdirSync(hookDir);
  const config = { folder: "https://dav.example.test/quota/", username: "test", password: "fixture" };
  const snapshot = extractSnapshot({ quota: { "gemini-5h": { remaining_fraction: 0.5 } } });
  const before = new Date(Date.now() - 1000).toISOString();
  saveSnapshot({ ...snapshot, updatedAt: before }, { cacheFile });
  writeHookWebDav(config, hookDir);
  const sources = createQuotaSources({ cacheDir, desktopOptions });
  assert.equal(sources.cli(config).syncable, false);
  assert.equal(sources.cli(config).snapshot.updatedAt, before);
  const after = new Date(Date.now() + 1000).toISOString();
  saveSnapshot({ ...snapshot, updatedAt: after }, { cacheFile });
  assert.equal(sources.cli(config).syncable, true);
  assert.equal(sources.cli({ ...config, folder: "https://dav.example.test/other/" }).syncable, false);
});

test("01. Entrypoint exports ONLY one OpenCode v1 async plugin function & unified identifiers", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.name, "novadesk-antigravity-quota-readonly");
  assert.equal(PROVIDER_ID, "novadesk-antigravity-quota-readonly");
  assert.equal(APP_DIR_NAME, "novadesk-antigravity-quota-readonly");

  const exportedFns = Object.entries(entry).filter(([, v]) => typeof v === "function");
  assert.equal(exportedFns.length, 1, "index.mjs must export exactly ONE plugin function");
  assert.notEqual(PROVIDER_ID, "agy-cli");

  const [, pluginFn] = exportedFns[0];
  const hooks = await pluginFn();

  // config hook registers provider display name with empty models map
  const cfg = {};
  await hooks.config(cfg);
  assert.equal(cfg.provider[PROVIDER_ID].name, PROVIDER_NAME);
  assert.deepEqual(cfg.provider[PROVIDER_ID].models, {});

  // provider.models hook returns empty map
  assert.deepEqual(await hooks["provider.models"](), {});

  // auth contract: local api method, keepAlive false, loader blocks any inference fetch
  assert.equal(hooks.auth.provider, PROVIDER_ID);
  assert.equal(hooks.auth.keepAlive, false);
  assert.equal(hooks.auth.methods[0].type, "api");
  const loaded = await hooks.auth.loader();
  await assert.rejects(() => loaded.fetch(), /novadesk-antigravity-quota-readonly/i);
});

test("02. Maps local statusLine snapshot to NovaDesk native Usage windows & strips PII", async (t) => {
  const tmp = makeTempDir(t);
  const cacheFile = path.join(tmp, "quota-cache.json");

  const payload = {
    version: "1.5.22",
    plan_tier: "Google AI Pro",
    email: "private@example.com",
    session_id: "sess-secret",
    cwd: "/secret/project",
    quota: {
      "gemini-5h": { remaining_fraction: 0.6, reset_time: "2099-12-10T10:00:00Z" },
      "gemini-weekly": { remaining_fraction: 0.0000769, reset_time: "2099-12-15T08:00:00Z" },
      "3p-5h": { remaining_fraction: 1.0, reset_time: "1970-01-01T00:00:00Z" },
      "dirty": { remaining_fraction: 0.4, reset_time: "0001-01-01T00:00:00Z" },
    },
  };

  const snap = extractSnapshot(payload, "statusline");
  saveSnapshot(snap, { cacheFile });

  const diskRaw = fs.readFileSync(cacheFile, "utf8");
  assert.doesNotMatch(diskRaw, /private@example\.com|sess-secret|secret\/project/);

  const usage = await readUsageForNovaDesk(async () => ({ type: "api", key: cacheFile }), { locale: "zh-CN" });
  assert.equal(usage.plan, "Google AI Pro");
  assert.equal(usage.signIn, undefined);
  assert.equal(usage.windows.filter((window) => !window.aside).length, 3);

  const g5 = usage.windows.find((w) => w.name === "Gemini 5h");
  assert.equal(g5.used, 40);
  assert.equal(g5.span, 18000);
  assert.equal(g5.resetsAt, "2099-12-10T10:00:00.000Z");

  const gw = usage.windows.find((w) => w.name === "Gemini Weekly");
  assert.equal(gw.used, 99.99, "Tiny positive remainder must not round to 100%");
  assert.equal(gw.span, 604800);

  const tp5 = usage.windows.find((w) => w.name === "3P 5h");
  assert.equal(tp5.used, 0);
  assert.equal(tp5.resetsAt, undefined, "Sentinel timestamp must not set resetsAt");
  assert.equal(tp5.display, "未使用");
});

test("03. Option C manual JSON import handles UTF-8 BOM & leading log noise", (t) => {
  const tmp = makeTempDir(t);
  const cacheFile = path.join(tmp, "quota-cache.json");
  const sample = "\uFEFFinfo: reading usage...\n" + JSON.stringify({
    command: {
      data: {
        plan_name: "Google AI Ultra",
        groups: [
          { id: "gemini-5h", remaining_fraction: 0.85, reset_time: "2099-12-10T10:00:00Z" },
        ],
      },
    },
  });
  const res = importManualJson(sample, { cacheFile });
  assert.equal(res.ok, true);
  const formatted = formatNovaDeskUsage(res.state);
  assert.equal(formatted.plan, "Google AI Ultra");
  assert.equal(formatted.windows[0].used, 15);
});

test("04. statusline-tee handles non-closing stdin (#698) and nested guard", async () => {
  const pt = new PassThrough();
  const p = readCompleteJson(pt, 1500);
  pt.write('{"quota":{"gemini-5h":{"remaining_fraction":0.75}}}');
  const out = await p;
  assert.equal(JSON.parse(out).quota["gemini-5h"].remaining_fraction, 0.75);

  const teePath = fileURLToPath(new URL("../bin/statusline-tee.mjs", import.meta.url));
  const nested = spawnSync(process.execPath, [teePath], {
    env: { ...process.env, NOVADESK_ANTIGRAVITY_QUOTA_READONLY_NESTED: "1" },
    input: '{"quota":{}}',
    timeout: 2000,
  });
  assert.equal(nested.status, 0);
});

test("05. statusLine install/uninstall chains existing HUD and restores cleanly", (t) => {
  const tmp = makeTempDir(t);
  const settingsFile = path.join(tmp, "settings.json");
  const wrapperStateFile = path.join(tmp, "wrapper-state.json");
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({ statusLine: { type: "command", command: "agy-hud", enabled: true } })
  );

  const inst = installStatusLine({ settingsFile, wrapperStateFile, cacheDir: tmp });
  assert.equal(inst.ok, true);
  assert.equal(inst.chained, true);
  assert.ok(fs.existsSync(path.join(tmp, "hook", "wrapper-state.json")));

  const uninst = uninstallStatusLine({ settingsFile, wrapperStateFile });
  assert.equal(uninst.ok, true);
  assert.equal(uninst.restored, "previous");
  const restored = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.equal(restored.statusLine.command, "agy-hud");
});


test("06. A missing custom cache never falls back to the default snapshot", async (t) => {
  const cacheFile = path.join(makeTempDir(t), "missing.json");
  assert.equal(resolveCacheFileFromAuth({ key: cacheFile }), cacheFile);
  const usage = await readUsageForNovaDesk(async () => ({ type: "api", key: cacheFile }), { locale: "zh-CN" });
  assert.equal(usage.windows.length, 1);
  assert.match(usage.windows[0].display, /等待 agy.*状态栏快照/);
  if (process.platform === "win32") {
    const unc = await readUsageForNovaDesk(async () => ({ key: "\\\\quota-test\\share\\cache.json" }), { locale: "en-US" });
    assert.match(unc.error, /absolute local folder or JSON file path/);
  }
});

test("Custom destinations accept native folder and JSON paths, preserve existing data and publish the newest snapshot", async (t) => {
  assert.equal(resolveCacheLocation("D:/quota", "win32"), "D:\\quota");
  assert.equal(resolveCacheLocation("D:\\配额\\quota-cache.json", "win32"), "D:\\配额\\quota-cache.json");
  assert.equal(resolveCacheLocation("~/quota", "linux", "/home/user"), "/home/user/quota");
  assert.equal(resolveCacheLocation("/mnt/d/quota/cache.json", "linux"), "/mnt/d/quota/cache.json");
  assert.equal(resolveCacheLocation("D:/quota", "linux"), null);
  assert.equal(resolveCacheLocation("//remote/share", "win32"), null);

  const dir = makeTempDir(t);
  const folder = path.join(dir, "配额 snapshots");
  const destination = prepareCacheLocation(folder);
  assert.equal(destination, path.join(folder, "quota-cache.json"));
  assert.deepEqual(JSON.parse(fs.readFileSync(destination)), { schemaVersion: 1, lastGood: null });
  const unsafe = path.join(dir, "settings.json");
  const settings = JSON.stringify({ theme: "preserve" });
  fs.writeFileSync(unsafe, settings);
  assert.throws(() => prepareCacheLocation(unsafe), { code: "INVALID_QUOTA_CACHE" });
  assert.equal(fs.readFileSync(unsafe, "utf8"), settings);

  const cacheDir = path.join(dir, "internal");
  const hookDir = path.join(cacheDir, "hook");
  const options = {
    settingsFile: unsafe, cacheDir, hookDir, wrapperStateFile: path.join(cacheDir, "wrapper-state.json"),
  };
  const initial = installStatusLine(options);
  assert.equal(initial.ok, true, initial.error);
  const installedSettings = fs.readFileSync(unsafe, "utf8");
  assert.equal(installStatusLine({ ...options, cacheFile: unsafe }).ok, false);
  assert.equal(fs.readFileSync(unsafe, "utf8"), installedSettings);
  const relocated = installStatusLine({ ...options, cacheFile: destination });
  assert.equal(relocated.ok, true, relocated.error);
  assert.equal(fs.readFileSync(unsafe, "utf8"), installedSettings);
  const tee = path.join(hookDir, "bin", "statusline-tee.mjs");
  const invoke = () => spawnSync(process.execPath, [tee, "--managed"], {
    input: JSON.stringify({ quota: { "gemini-5h": { remaining_fraction: 0.7 } } }),
    encoding: "utf8", timeout: 5000, windowsHide: true,
  });
  assert.match(invoke().stdout, /70%/);
  const customBytes = fs.readFileSync(destination, "utf8");
  assert.equal(JSON.parse(customBytes).lastGood.buckets["gemini-5h"].remainingFraction, 0.7);
  assert.equal(prepareCacheLocation(destination), destination);
  assert.equal(fs.readFileSync(destination, "utf8"), customBytes);
  assert.equal(fs.existsSync(path.join(cacheDir, "quota-cache.json")), false);

  const powertoolsFile = path.join(dir, "quota-snapshots.json");
  fs.writeFileSync(powertoolsFile, JSON.stringify({ account: {
    observedAt: Date.now() + 1000, groups: [{ buckets: [{ bucketId: "3p-5h", remainingFraction: 0.2 }] }],
  } }));
  const usage = await readUsageForNovaDesk(() => ({ key: "local", metadata: { quotaCacheFile: destination } }), {
    locale: "en", cacheDir, desktopOptions: { powertoolsFile },
  });
  assert.deepEqual(usage.windows.filter(row => row.used !== undefined).map(row => row.used), [80]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(destination)).lastGood.buckets), ["3p-5h"]);
  assert.equal(uninstallStatusLine(options).ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(unsafe)), { theme: "preserve" });
  assert.ok(fs.existsSync(destination));
});

test("07. Relative reset times, amount-only quotas and disabled updates are shown correctly", (t) => {
  const cacheFile = path.join(makeTempDir(t), "quota-cache.json");
  const before = Date.now();
  saveSnapshot(extractSnapshot({ quota: {
    "gemini-5h": { remaining_fraction: 0.5, reset_in_seconds: 120 },
    "3p-weekly": { remaining_amount: 120 },
    "gemini-weekly": { remaining_fraction: 0.6 },
  } }), { cacheFile });
  const state = saveSnapshot(extractSnapshot({ quota: {
    "gemini-weekly": { disabled: true },
  } }), { cacheFile });
  const { windows } = formatNovaDeskUsage(state, { locale: "zh-CN" });
  assert.deepEqual(windows.map((win) => win.name), ["Gemini 5h", "3P Weekly", "本地快照"]);
  assert.ok(Date.parse(windows[0].resetsAt) >= before + 120000);
  assert.equal(windows[1].used, undefined);
  assert.match(windows[1].display, /120/);
  assert.deepEqual(formatNovaDeskUsage({ lastGood: { updatedAt: "invalid", buckets: { bad: null } } }).windows, []);

  for (const [plan_tier, id] of [["Pro", "gemini-5h"], ["Ultra", "gemini-weekly"]]) {
    saveSnapshot(extractSnapshot({ plan_tier, quota: { [id]: { remaining_fraction: 0.5 } } }), { cacheFile });
  }
  const latest = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  assert.deepEqual(Object.keys(latest.lastGood.buckets), ["gemini-weekly"]);
});

test("08. Reinstall preserves HUD settings and uninstall restores boolean, null and disabled settings", (t) => {
  const dir = makeTempDir(t);
  const settingsFile = path.join(dir, "settings.json");
  const wrapperStateFile = path.join(dir, "wrapper-state.json");
  const options = { settingsFile, wrapperStateFile, cacheDir: dir };
  for (const statusLine of [false, null,
    { command: "agy-hud", enabled: false, padding: 2 },
    { command: "agy-hud --label novadesk-antigravity-quota-readonly", padding: 2, stack_with_default: true },
  ]) {
    fs.writeFileSync(settingsFile, JSON.stringify({ statusLine, other: true }));
    const expectedChained = Boolean(statusLine?.command && statusLine.enabled !== false);
    assert.equal(installStatusLine(options).chained, expectedChained);
    const first = JSON.parse(fs.readFileSync(settingsFile, "utf8")).statusLine;
    if (expectedChained) assert.equal(first.padding, 2);
    assert.equal(installStatusLine(options).chained, expectedChained);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")).statusLine, first);
    assert.equal(uninstallStatusLine(options).restored, "previous");
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), { statusLine, other: true });
  }

  assert.equal(installStatusLine(options).ok, true);
  fs.unlinkSync(path.join(dir, "hook", "wrapper-state.json"));
  const installed = fs.readFileSync(settingsFile, "utf8");
  assert.equal(uninstallStatusLine(options).ok, false);
  assert.equal(fs.readFileSync(settingsFile, "utf8"), installed);
  fs.writeFileSync(settingsFile, "[]");
  assert.equal(installStatusLine(options).ok, false);
  assert.equal(fs.readFileSync(settingsFile, "utf8"), "[]");
});

test("09. Installed launcher and quoted HUD command work through the platform shell", (t) => {
  const parent = makeTempDir(t);
  const dir = path.join(parent, "本地 cache with spaces & (test) ^");
  fs.mkdirSync(dir);
  const settingsFile = path.join(dir, "settings.json");
  const wrapperStateFile = path.join(dir, "wrapper-state.json");
  const hud = path.join(dir, "fake hud.mjs");
  fs.writeFileSync(hud, 'import fs from "node:fs";\nimport path from "node:path";\nif (process.cwd() !== path.dirname(import.meta.filename ?? process.argv[1])) process.exit(1);\nconst input = JSON.parse(fs.readFileSync(0, "utf8"));\nconsole.log("HUD " + input.quota["gemini-5h"].remaining_fraction);\n');
  const isWin = process.platform === "win32";
  const quote = (value) => isWin ? '"' + value + '"' : "'" + value.replace(/'/g, "'\\''") + "'";
  fs.writeFileSync(settingsFile, JSON.stringify({ statusLine: { command: [process.execPath, hud].map(quote).join(" ") } }));
  const installed = installStatusLine({ settingsFile, wrapperStateFile, cacheDir: dir });
  assert.equal(installed.ok, true, installed.error);
  if (isWin) {
    assert.match(installed.command, /^pushd .*&&pushd .*&&\.\\statusline-tee\.cmd [\w.-]+\.exe$/i);
    assert.doesNotMatch(installed.command, /"|powershell|EncodedCommand/i);
  }
  const state = () => getStatusLineState({ settingsFile, wrapperStateFile, cacheDir: dir });
  assert.equal(state().capture, "notInvoked");
  assert.equal(fs.existsSync(path.join(dir, "quota-cache.json")), false);
  const opts = {
    cwd: dir,
    env: { ...process.env, NOVADESK_ANTIGRAVITY_QUOTA_READONLY_CACHE_DIR: dir,
      NOVADESK_ANTIGRAVITY_QUOTA_READONLY_NESTED: "0", AGY_HUD_NESTED: "1" },
    input: '{"quota":{"gemini-5h":{"remaining_fraction":0.6}}}',
    encoding: "utf8", timeout: 5000, windowsHide: true,
  };
  const launch = (input) => isWin
    ? spawnSync("cmd.exe", ["/d", "/c", installed.command], { ...opts, input })
    : spawnSync("/bin/sh", ["-c", installed.command], { ...opts, input });
  const withoutQuota = launch('{"product":"antigravity","quota":{}}');
  assert.equal(state().capture, "noQuota", withoutQuota.error?.message || withoutQuota.stderr);
  launch('{"incomplete":');
  assert.equal(state().capture, "invalidInput");
  const run = launch(opts.input);
  assert.equal(run.status, 0, run.error?.message || run.stderr);
  assert.equal(run.stdout.trim(), "HUD 0.6");
  assert.equal(state().capture, "saved");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "quota-cache.json"), "utf8")).lastGood.buckets["gemini-5h"].remainingFraction, 0.6);
});

test("A launcher that fails the local probe leaves agy settings untouched", (t) => {
  const dir = makeTempDir(t);
  const settingsFile = path.join(dir, "settings.json");
  const wrapperStateFile = path.join(dir, "wrapper-state.json");
  const original = '{"theme":"current","statusLine":{"command":"user-hud"}}\n';
  fs.writeFileSync(settingsFile, original);
  const result = installStatusLine({ settingsFile, wrapperStateFile, execPath: path.join(dir, "missing-runtime.exe") });
  assert.equal(result.ok, false);
  assert.equal(fs.readFileSync(settingsFile, "utf8"), original);
  assert.equal(fs.existsSync(path.join(dir, "hook", "wrapper-state.json")), false);
});

test("10. A fresh plugin installation restores settings while preserving later user edits", async (t) => {
  const dir = makeTempDir(t);
  const cacheDir = path.join(dir, "data");
  const settingsFile = path.join(dir, "settings.json");
  const first = path.join(dir, "first");
  const second = path.join(dir, "second");
  const entryFile = fileURLToPath(new URL("../index.mjs", import.meta.url));
  for (const copy of [first, second]) {
    fs.mkdirSync(copy);
    fs.copyFileSync(entryFile, path.join(copy, "index.mjs"));
    for (const name of ["bin", "lib"]) {
      fs.cpSync(new URL(`../${name}/`, import.meta.url), path.join(copy, name), { recursive: true });
    }
  }
  const original = { command: "existing-hud", type: "command", enabled: true, padding: 2 };
  fs.writeFileSync(settingsFile, JSON.stringify({ statusLine: original, theme: "before" }));
  const run = (dir, scenario, locale = "zh-SG") => {
    const source = `
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import { NovaDeskAntigravityQuotaReadOnlyPlugin } from "./index.mjs";
      Object.defineProperty(globalThis, "navigator", {
        configurable: true, value: { language: ${JSON.stringify(locale)} },
      });
      const { auth } = await NovaDeskAntigravityQuotaReadOnlyPlugin({ novadesk: { cardActions: true } });
      const usage = (key = "local") => auth.usage(async () => ({ type: "api", key }));
      const action = (id) => auth.action(null, null, { id });
      const settingsFile = process.env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH;
      ${scenario}
    `;
    const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
      cwd: dir,
      env: { ...process.env, LC_ALL: process.platform === "win32" ? "zh_CN.UTF-8" : locale,
        NOVADESK_ANTIGRAVITY_QUOTA_READONLY_CACHE_DIR: cacheDir,
        NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH: settingsFile,
        USERPROFILE: dir, HOME: dir, USAGE_MONITOR_DATA_DIR: "", ANTIGRAVITY_GEMINI_DIR: "",
        AG_METER_STATE_DIR: path.join(dir, "context") },
      input: source, encoding: "utf8", timeout: 5000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
  };
  run(first, `
    const untouched = fs.readFileSync(settingsFile, "utf8");
    assert.match((await auth.methods[1].authorize({ desktopReady: "continue" })).error, /未检测到/);
    const { join } = await import("node:path");
    const { homedir } = await import("node:os");
    assert.equal(homedir(), process.cwd());
    const desktop = join(homedir(), ".gemini", "antigravity", "plugin_data", "agy-powertools");
    fs.mkdirSync(desktop, { recursive: true });
    const desktopFile = join(desktop, "quota-snapshots.json");
    const reading = { observedAt: Date.now(), groups: [{ buckets: [{ bucketId: "gemini-5h", remainingFraction: 0.5 }] }] };
    fs.writeFileSync(desktopFile, JSON.stringify({ first: reading, second: reading }));
    const ambiguous = await auth.methods[1].authorize({ desktopReady: "continue" });
    assert.equal(ambiguous.type, "success");
    assert.match(JSON.stringify((await auth.usage(() => ambiguous)).windows), /多个账号/);
    fs.writeFileSync(desktopFile, JSON.stringify({ account: reading }));
    let stored = { type: "api", key: "custom.json" };
    let saves = 0;
    const client = { auth: {
      lock: async (_, fn) => fn(stored),
      set: async ({ body }) => { stored = body; saves++; },
    } };
    const auto = await NovaDeskAntigravityQuotaReadOnlyPlugin({ client, novadesk: { cardActions: true } });
    await auto.config({});
    assert.equal(saves, 0);
    stored = undefined;
    await auto.config({});
    await auto.config({});
    assert.equal(saves, 0);
    assert.equal(stored, undefined);
    assert.equal((await auto.auth.usage(async () => stored)).windows.some(window => window.used !== undefined), false);
    const selected = await auth.methods[1].authorize({ desktopReady: "continue" });
    assert.deepEqual(selected, { type: "success", key: "local", metadata: { quotaSourceMode: "desktop" } });
    assert.equal((await auto.auth.usage(async () => selected)).windows.find(window => window.used !== undefined)?.used, 50);
    assert.equal(fs.readFileSync(settingsFile, "utf8"), untouched);
    const card = await usage();
    const [button] = card.actions;
    assert.equal(button.label, "启用本地采集");
    assert.equal(button.labels.en, "Enable local collection");
    assert.equal(button.labels.ja, button.labels.en);
    assert.equal(button.labels.de, button.labels.en);
    assert.equal(button.labels.zh, "启用本地采集");
    assert.equal(button.confirm, undefined);
    assert.match(card.windows.at(-2).display, /statusLine.*移除.*恢复设置/);
    assert.match(card.windows.at(-1).display, /CLI.*桌面扩展/);
    const controller = new AbortController();
    controller.abort();
    const before = fs.readFileSync(settingsFile, "utf8");
    assert.equal((await auth.methods[0].authorize({}, { signal: controller.signal })).type, "failed");
    assert.equal(fs.readFileSync(settingsFile, "utf8"), before);
    assert.deepEqual(await auth.methods[0].authorize(), { type: "success", key: "local", metadata: { quotaSourceMode: "cli" } });
    assert.equal((await usage()).actions[0].id, "restore");
  `);
  const installed = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.ok(!installed.statusLine.command.includes("first"));
  fs.renameSync(first, path.join(dir, "first-uninstalled"));
  fs.writeFileSync(settingsFile, JSON.stringify({
    ...installed, theme: "after", statusLine: { ...installed.statusLine, padding: 5 },
  }));
  run(second, `
    const [button] = (await usage()).actions;
    assert.equal(button.label, "停用并恢复agy设置（移除此插件前点击此处）");
    assert.equal(button.labels.en, "Disable and restore agy settings (click before removing this plugin)");
    assert.equal(button.labels["zh-TW"], button.label);
    const before = fs.readFileSync(settingsFile, "utf8");
    assert.equal((await auth.methods[6].authorize({ path: "local" })).type, "success");
    assert.equal(fs.readFileSync(settingsFile, "utf8"), before);
    assert.match((await action("restore")).message, /已停止 CLI 采集和上传/);
  `);
  run(second, `
    assert.equal(auth.methods[0].label, "I mainly use CLI — activate the usage card");
    assert.equal(auth.methods[6].labels.zh, "我要指定快照保存路径");
    assert.equal(auth.options, undefined);
    const card = await usage();
    assert.deepEqual(card.actions, []);
    assert.doesNotMatch(JSON.stringify(card.windows), /\\p{Script=Han}/u);
    assert.match((await action("restore")).message, /CLI collection and uploads stopped/);
  `, "en-US");
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).statusLine.padding, 5);
  fs.writeFileSync(settingsFile, JSON.stringify({ ...installed, theme: "after" }));
  run(second, `
    assert.match((await action("restore")).message, /original agy status line was restored/);
    const [button] = (await usage()).actions;
    assert.equal(button.label, "Enable local collection");
    assert.equal(button.confirm, undefined);
    const older = await NovaDeskAntigravityQuotaReadOnlyPlugin();
    assert.deepEqual(await older.auth.methods[0].authorize(), { type: "success", key: "local", metadata: { quotaSourceMode: "cli" } });
    assert.equal((await usage()).actions[0].id, "restore");
    assert.equal((await auth.methods[6].authorize({ path: "local" })).type, "success");
    assert.equal((await usage("custom.json")).actions[0].id, "restore");
    await action("restore");
    assert.equal((await usage("custom.json")).actions[0].id, "enable");
  `, "en-US");
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), {
    statusLine: original, theme: "after",
  });
  assert.equal(fs.existsSync(path.join(cacheDir, "hook", "wrapper-state.json")), false);
});

test("11. A user's replacement HUD remains intact when local collection is stopped", (t) => {
  const dir = makeTempDir(t);
  const settingsFile = path.join(dir, "settings.json");
  const wrapperStateFile = path.join(dir, "wrapper-state.json");
  const options = { settingsFile, wrapperStateFile };
  assert.equal(installStatusLine(options).ok, true);
  const replacement = '{"statusLine":{"command":"new-user-hud"},"other":true}\n';
  fs.writeFileSync(settingsFile, replacement);
  assert.equal(getStatusLineState(options).canRestore, true);
  assert.equal(uninstallStatusLine(options).restored, "retained");
  assert.equal(fs.readFileSync(settingsFile, "utf8"), replacement);
  assert.equal(getStatusLineState(options).canCleanup, true);
  assert.equal(uninstallStatusLine({ ...options, cleanupRetained: true }).restored, "untouched");
  assert.equal(fs.readFileSync(settingsFile, "utf8"), replacement);
  assert.equal(getStatusLineState(options).canRestore, false);
});

test("Stopping collection keeps a launcher used indirectly by another HUD until explicit cleanup", (t) => {
  const dir = makeTempDir(t);
  const settingsFile = path.join(dir, "settings.json");
  const wrapperStateFile = path.join(dir, "wrapper-state.json");
  const hookDir = path.join(dir, "hook");
  const options = { settingsFile, wrapperStateFile, hookDir };
  const upstream = path.join(dir, "cli-statusline.mjs");
  const hooksFile = path.join(dir, "hooks.json");
  const quote = value => process.platform === "win32" ? `"${value}"` : `'${value.replaceAll("'", "'\\''")}'`;
  const originalCommand = [process.execPath, upstream].map(quote).join(" ");
  fs.writeFileSync(upstream, 'console.log("Usage Monitor HUD");\n');
  fs.writeFileSync(hooksFile, '{"PreInvocation":[{"name":"usage-monitor"}]}');
  fs.writeFileSync(settingsFile, JSON.stringify({ statusLine: { command: originalCommand } }));
  const installed = installStatusLine(options);
  assert.equal(installed.ok, true, installed.error);
  const tee = path.join(hookDir, "bin", "statusline-tee.mjs");
  const input = '{"quota":{"gemini-5h":{"remaining_fraction":0.4}}}';
  const invoke = file => spawnSync(process.execPath, file === tee ? [file, "--managed"] : [file], {
    input, encoding: "utf8", timeout: 5000, windowsHide: true,
    env: { ...process.env, NOVADESK_ANTIGRAVITY_QUOTA_READONLY_NESTED: "0" },
  });
  assert.match(invoke(tee).stdout, /Usage Monitor HUD/);
  const cache = path.join(dir, "quota-cache.json");
  const snapshot = fs.readFileSync(cache, "utf8");
  const configFile = path.join(hookDir, "webdav-upload.json");
  writeHookWebDav({ folder: "https://example.test/dav/", username: "fixture", password: "fixture" }, hookDir);
  assert.ok(readHookWebDav(configFile));
  const outer = path.join(dir, "other-hud.mjs");
  fs.writeFileSync(outer, `
import { spawnSync } from "node:child_process";
import fs from "node:fs";
const result = spawnSync(process.execPath, [${JSON.stringify(tee)}, "--managed"], {
  input: fs.readFileSync(0, "utf8"), encoding: "utf8",
});
if (result.status !== 0) process.exit(1);
process.stdout.write(result.stdout);
`);
  const foreign = JSON.stringify({ statusLine: { command: [process.execPath, outer].map(quote).join(" ") }, userEdit: true });
  fs.writeFileSync(settingsFile, foreign);
  const stopped = uninstallStatusLine(options);
  assert.deepEqual(stopped, { ok: true, restored: "retained" });
  assert.equal(fs.readFileSync(settingsFile, "utf8"), foreign);
  assert.equal(getStatusLineState(options).retained, true);
  assert.equal(readHookWebDav(configFile), null);
  assert.equal(installStatusLine({ ...options, existingOnly: true }).skipped, true);
  const chained = invoke(outer);
  assert.equal(chained.status, 0, chained.stderr);
  assert.equal(chained.stdout.trim(), "Usage Monitor HUD");
  assert.equal(fs.readFileSync(cache, "utf8"), snapshot);
  assert.equal(uninstallStatusLine(options).restored, "retained");
  assert.ok(fs.existsSync(tee));

  const direct = JSON.stringify({ statusLine: { command: [process.execPath, tee, "--managed"].map(quote).join(" ") } });
  fs.writeFileSync(settingsFile, direct);
  assert.equal(uninstallStatusLine({ ...options, cleanupRetained: true }).ok, false);
  fs.writeFileSync(settingsFile, JSON.stringify({ statusLine: { command: originalCommand }, userEdit: true }));
  assert.equal(uninstallStatusLine({ ...options, cleanupRetained: true }).ok, true);
  assert.equal(fs.existsSync(tee), false);
  assert.ok(fs.existsSync(upstream));
  assert.equal(fs.readFileSync(hooksFile, "utf8"), '{"PreInvocation":[{"name":"usage-monitor"}]}');
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile)), { statusLine: { command: originalCommand }, userEdit: true });
});

test("A settings file created by the hook is removed only if it has no other settings", (t) => {
  const dir = makeTempDir(t);
  const settingsFile = path.join(dir, "settings.json");
  const options = { settingsFile, wrapperStateFile: path.join(dir, "wrapper-state.json") };
  assert.equal(installStatusLine(options).ok, true);
  assert.equal(uninstallStatusLine(options).ok, true);
  assert.equal(fs.existsSync(settingsFile), false);
  assert.equal(installStatusLine(options).ok, true);
  const installed = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  fs.writeFileSync(settingsFile, JSON.stringify({ ...installed, other: true }));
  assert.equal(uninstallStatusLine(options).ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), { other: true });
});

test("A previous release's recovery record remains usable after the plugin moves", (t) => {
  const dir = makeTempDir(t);
  const settingsFile = path.join(dir, "settings.json");
  const wrapperStateFile = path.join(dir, "wrapper-state.json");
  const command = "old-install-directory/statusline-tee.cmd";
  const originalStatusLine = { command: "original-hud", stack_with_default: true, padding: 2 };
  fs.writeFileSync(wrapperStateFile, JSON.stringify({
    originalStatusLine, chainedCommand: "original-hud", hadStatusLine: true,
    settingsFile, installedCommand: command,
  }));
  fs.writeFileSync(settingsFile, JSON.stringify({
    statusLine: { type: "command", command, enabled: true, stack_with_default: true, padding: 2 },
    other: true,
  }));
  const options = { settingsFile, wrapperStateFile };
  assert.equal(getStatusLineState(options).canRestore, true);
  assert.equal(uninstallStatusLine(options).restored, "previous");
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), { statusLine: originalStatusLine, other: true });
});

test("Usage cards distinguish quota, expired snapshots and session-only metrics", (t) => {
  const cacheFile = path.join(makeTempDir(t), "quota-cache.json");
  const snapshot = extractSnapshot({
    email: "private@example.test",
    conversation_title: "private title",
    model: { display_name: "Gemini", effort: "high" },
    context_window: {
      context_window_size: 100000, used_percentage: 40, total_input_tokens: 11,
      total_output_tokens: 22, current_usage: { cache_read_input_tokens: 33 },
    },
    cost: { total_usd: 0.12, estimated: true },
    quota: {
      "gemini-weekly": { remaining_fraction: 0.9, remaining_amount: 42, reset_time: "2099-12-15T08:00:00Z" },
      "gemini-5h": { remaining_fraction: 0.1, reset_time: "2025-10-01T08:00:00Z" },
    },
  });
  const state = saveSnapshot(snapshot, { cacheFile });
  assert.equal(state.lastGood.session.contextSize, undefined);
  assert.equal(state.lastGood.session.cacheReadTokens, undefined);
  const usage = formatNovaDeskUsage(state, { locale: "zh-TW" });
  const english = formatNovaDeskUsage(state, { nowMs: Date.now() + 300000, locale: "fr-FR" });
  assert.equal(english.user, usage.user);
  assert.match(english.windows[0].display, /Remaining in snapshot 10%.*Reset time has passed/);
  assert.deepEqual(english.windows.slice(2).map((window) => window.name), ["Session cost", "Local snapshot"]);
  assert.match(english.windows.at(-1).display, / · Gemini$/);
  assert.equal(usage.windows[0].used, undefined);
  assert.match(usage.windows[0].display, /快照剩余 10%.*重置时间已过/);
  assert.equal(usage.windows[1].used, 10);
  assert.equal(usage.windows[1].resetsAt, "2099-12-15T08:00:00.000Z");
  assert.match(usage.windows[1].display, /42/);
  assert.equal(usage.user, "local");
  assert.match(usage.windows.at(-1).display, / · Gemini$/);
  assert.equal(usage.windows[2].aside, true);
  assert.match(usage.windows[2].display, /0.12.*估算/);
  assert.equal(usage.resets, undefined);
  assert.doesNotMatch(fs.readFileSync(cacheFile, "utf8"), /private/);
});
