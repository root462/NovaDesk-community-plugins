import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const image = "ghcr.io/yetone/novadesk@sha256:d4d808722985d20deb0d08f8aa5c9b226ab260b1886930f6d63663129970ffa6";
const bunDigest = "04778f1f42399a69d086853e9c7af4acf574b2f21a43d0dc673853d8b84a2923";
const linuxCiBunDigest = "f05d28a3862f4b84395c7fa32480b835dd47482e80b7e7a49a115227f0c06083";

function forward(port) {
  const socket = connect({ host: "127.0.0.1", port });
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
  socket.on("error", () => { process.exitCode = 1; process.stdin.destroy(); });
  socket.on("close", () => process.stdin.destroy());
}

const pollingRoot = "/tmp/wbplus-polling";
const switchFile = "/tmp/config/novadesk/logins.json";
const authFile = "/tmp/config/novadesk/plugin-auth.json";
const pollingPaths = { balance: "/billing/meter/get-user-resource", plan: "/billing/meter/get-user-resource-summary" };
function replaceFixture(file, value) {
  const temp = file + "." + process.pid + ".tmp";
  writeFileSync(temp, value, { mode: 0o600 });
  renameSync(temp, file);
}
function switches(on) {
  return JSON.stringify([
    { agent: "plugin:workbuddy", home: "workbuddy#fixture", first: true },
    { agent: "plugin:workbuddy", home: "workbuddy#other", on }
  ]);
}
async function pollUntil(read, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(125);
  } while (Date.now() < deadline);
  throw new Error("Timed out: " + label);
}
function pollFixture(action) {
  const flag = join(pollingRoot, "arm"), entered = join(pollingRoot, "entered"), release = join(pollingRoot, "release");
  switch (action) {
    case "balance":
    case "plan":
      for (const file of [entered, release]) rmSync(file, { force: true });
      replaceFixture(flag, pollingPaths[action]);
      break;
    case "entered": process.stdout.write(existsSync(entered) ? "yes" : "no"); break;
    case "release": writeFileSync(release, "yes"); break;
    case "off": replaceFixture(switchFile, switches(false)); break;
    case "on": replaceFixture(switchFile, switches(true)); break;
    case "broken": replaceFixture(switchFile, "{"); break;
    case "expire-models": {
      // A different (still valid) expiry forces a fresh model read without sleeping.
      const saved = JSON.parse(readFileSync(authFile, "utf8"));
      saved["workbuddy#fixture"].expires += 10_001;
      replaceFixture(authFile, JSON.stringify(saved));
      break;
    }
    case "reads": process.stdout.write(readFileSync(join(pollingRoot, "reads"), "utf8")); break;
    default: throw new Error("unknown polling fixture action");
  }
}

function synthetic() {
  const localFetch = globalThis.fetch, polling = existsSync(pollingRoot);
  const flag = join(pollingRoot, "arm"), entered = join(pollingRoot, "entered"), release = join(pollingRoot, "release");
  globalThis.fetch = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "127.0.0.1" || hostname === "localhost") return localFetch(url, init);
    if (/\/(report|accept|claim|redeem|open|depart|draw|checkin)$/.test(pathname) && init?.method === "POST") {
      throw new Error("unexpected upstream write in sidebar fixture");
    }
    if (polling) {
      const uid = new Headers(init?.headers).get("x-user-id");
      assert.ok(uid === "fixture" || uid === "other", "unexpected account in polling fixture");
      appendFileSync(join(pollingRoot, "reads"), JSON.stringify([uid, pathname]) + "\n");
      if (uid === "fixture" && existsSync(flag) && readFileSync(flag, "utf8") === pathname) {
        rmSync(flag);
        writeFileSync(entered, "yes");
        await pollUntil(() => existsSync(release), "release of mock request barrier", 20_000);
      }
    }
    const data = pathname.endsWith("/growth/tasks") ? { tasks: [] } :
      pathname.endsWith("/v3/config") ? { agents: [], models: [] } :
      /get-user-(daily-usage|request-usage)$/.test(pathname) ? { data: [] } : {};
    return Response.json({ code: 0, data });
  };
}

function textCommand(bin, args, options = {}) {
  return execFileSync(bin, args, { encoding: "utf8", timeout: 60_000, ...options }).trim();
}

async function tunnel(args, port, servers, children) {
  const server = createServer(socket => {
    const child = spawn("docker", [...args, "/tmp/bun", "/tmp/sidebar-fixture.mjs", "--forward", String(port)],
      { stdio: ["pipe", "pipe", "ignore"] });
    children.add(child);
    socket.pipe(child.stdin);
    child.stdout.pipe(socket);
    child.stdin.on("error", () => socket.destroy());
    child.on("error", () => socket.destroy());
    child.once("close", () => { children.delete(child); socket.end(); });
    socket.once("close", () => child.kill());
    socket.on("error", () => child.kill());
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  servers.push(server);
  return "http://127.0.0.1:" + server.address().port;
}

async function visit(chromium, chrome, web, panel, key, upgrade) {
  const browser = await chromium.launch({ executablePath: chrome, args: ["--disable-background-networking"] });
  try {
    const ctx = await browser.newContext();
    await ctx.route("**/*", r => [web, panel].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
    const page = await ctx.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(web + "/?k=" + key, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.getByText("WorkBuddy Plus", { exact: true }).first().click({ timeout: 15_000 });
    const iframe = page.locator("iframe.plugin-frame").first(), frame = iframe.contentFrame();
    await frame.locator(".wb-realm-kpis").first().waitFor({ timeout: 30_000 });
    assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
    assert.equal(await frame.locator("body").evaluate(() => {
      try { void localStorage; return false; } catch (e) { return e.name === "SecurityError"; }
    }), true);
    await frame.locator("#open-settings").click();
    await frame.locator('input[name=spread]').fill("13");
    await frame.locator("#save-settings").click();
    await frame.getByText("已保存设置。", { exact: true }).waitFor({ timeout: 25_000 });
    assert.equal(await frame.locator("#settings").isVisible(), true);
    assert.equal(await frame.locator('input[name=spread]').inputValue(), "13");
    const status = async () => (await ctx.request.get(panel + "/api/status")).json();
    assert.equal((await status()).config.spread, 13);

    await frame.locator("#close-settings").click();
    await frame.locator(".wb-top-nav [data-tab=tasks]").click();
    await frame.locator("body").evaluate(() => { globalThis.testFrameBeforeRequest = true; });
    await frame.locator(".wb-task-sweep").click();
    await frame.locator("#request-status[data-phase=accepted]").waitFor({ timeout: 25_000 });
    assert.equal(await frame.locator("body").getAttribute("data-wb-tab"), "tasks");
    assert.equal(await frame.locator("body").evaluate(() => globalThis.testFrameBeforeRequest), undefined);
    assert.equal((await status()).jobs.filter(j => j.actions.includes("sweep")).length, 1);

    // Check actual script and computed CSS in the host, not just its snapshot.
    const body = frame.locator("body");
    const marker = () => body.evaluate(() => new URL(location.href).searchParams.get("wb-build"));
    const current = await pollUntil(marker, "initial build URL", 35_000);
    // The URL changes before the new document has bound its Settings button.
    await frame.locator("body[data-wb-tab=tasks]").waitFor({ timeout: 25_000 });
    const loaded = () => body.evaluate(() => ({
      script: globalThis.wbUpgradeFixture,
      bootstrap: globalThis.wbBootstrapFixture,
      dependency: globalThis.wbExtraFixture,
      dependencyBeforeApp: globalThis.wbExtraBeforeApp,
      css: getComputedStyle(document.body).getPropertyValue("--wb-upgrade-fixture").trim(),
      build: new URL(location.href).searchParams.get("wb-build")
    }));
    await frame.locator("#open-settings").click();
    await frame.locator('input[name=spread]').fill("14");
    const next = upgrade("fixture-b");
    assert.notEqual(next, current);
    await pollUntil(() => body.evaluate((_, build) => globalThis.WBPLUS?.build === build, next), "new snapshot while editing", 35_000);
    assert.equal(await marker(), current);
    assert.equal(await frame.locator('input[name=spread]').inputValue(), "14");
    await frame.locator("#save-settings").click();
    await frame.getByText("已保存设置。", { exact: true }).waitFor({ timeout: 25_000 });
    assert.equal(await frame.locator("#settings").isVisible(), true);
    assert.equal(await marker(), current);
    assert.equal((await status()).config.spread, 14);
    await frame.locator("#close-settings").click();
    const checkUpgrade = async (build, mark) => {
      await pollUntil(async () => {
        try {
          const value = await loaded();
          return value.build === build && value.script === mark && value.css === mark;
        } catch (e) {
          // The expected navigation may destroy the old evaluation context.
          if (!/execution context was destroyed|cannot find context/i.test(e.message)) throw e;
          return false;
        }
      }, "actual JS/CSS " + mark, 35_000);
      assert.equal(await body.getAttribute("data-wb-tab"), "tasks");
    };
    await checkUpgrade(next, "fixture-b");
    const last = upgrade("fixture-c");
    assert.notEqual(last, next);
    await checkUpgrade(last, "fixture-c");

    // The next two releases leave app.js and CSS untouched. A fresh build
    // marker alone is not evidence that the new entry script ran.
    const checkBootstrap = async (build, mark, extra) => {
      await pollUntil(async () => {
        try {
          const value = await loaded();
          return value.build === build && value.bootstrap === mark
            && value.script === "fixture-c" && value.css === "fixture-c"
            && value.dependency === extra && (extra === undefined || value.dependencyBeforeApp === true);
        } catch (e) {
          if (!/execution context was destroyed|cannot find context/i.test(e.message)) throw e;
          return false;
        }
      }, "actual bootstrap/dependency " + mark, 35_000);
      await frame.locator("body[data-wb-tab=tasks]").waitFor({ timeout: 25_000 });
      assert.equal(await body.getAttribute("data-wb-tab"), "tasks");
    };
    const bootOnly = upgrade("fixture-d");
    assert.notEqual(bootOnly, last);
    await checkBootstrap(bootOnly, "fixture-d", undefined);
    const withDependency = upgrade("fixture-e");
    assert.notEqual(withDependency, bootOnly);
    await checkBootstrap(withDependency, "fixture-e", "fixture-e");
    assert.equal((await status()).config.spread, 14);
    assert.equal((await status()).jobs.filter(j => j.actions.includes("sweep")).length, 1);

    const standalone = await ctx.newPage();
    await standalone.goto(panel, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await standalone.locator(".wb-top-nav [data-tab=tasks]").click({ timeout: 15_000 });
    await standalone.reload({ waitUntil: "domcontentloaded" });
    await standalone.locator("body[data-wb-tab=tasks]").waitFor({ timeout: 20_000 });
    assert.deepEqual(errors, []);
    return ["save-in-settings", "task-reload", "standalone-tab", "settings-during-upgrade", "two-asset-upgrades", "bootstrap-only-upgrade", "bootstrap-new-dependency"];
  } finally {
    await browser.close();
  }
}

async function visitPolling(chromium, chrome, web, panel, key, control, logs) {
  const browser = await chromium.launch({ executablePath: chrome, args: ["--disable-background-networking"] });
  try {
    const ctx = await browser.newContext();
    await ctx.route("**/*", r => [web, panel].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
    const host = await ctx.newPage(), standalone = await ctx.newPage(), errors = [];
    for (const page of [host, standalone]) page.on("pageerror", e => errors.push(e.message));
    const state = async () => {
      const r = await ctx.request.get(panel + "/api/board");
      assert.equal(r.status(), 200);
      return r.json();
    };
    const board = (count, after = 0) => pollUntil(async () => {
      const current = await state();
      return !current.refreshing && current.accounts.length === count && current.at > after && current;
    }, "board with " + count + " account(s)");
    const reads = () => control("reads").split("\n").filter(Boolean).map(line => JSON.parse(line));
    const visible = async (page, label) => page.getByText(label, { exact: true }).first().isVisible();
    const checkSurfaces = async other => {
      for (const [name, page] of [["NovaDesk sidebar", frame], ["standalone", standalone]]) {
        await pollUntil(async () => await visible(page, "Fixture") && await visible(page, "Fixture Beta") === other, name + " account visibility");
      }
    };
    await host.goto(web + "/?k=" + key, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await host.getByText("WorkBuddy Plus", { exact: true }).first().click({ timeout: 15_000 });
    const frame = host.locator("iframe.plugin-frame").first().contentFrame();
    await standalone.goto(panel, { waitUntil: "domcontentloaded", timeout: 20_000 });
    const old = await board(2);
    await checkSurfaces(true);

    control("balance");
    let beforeOff;
    await standalone.locator("#board-refresh").click();
    try {
      await pollUntil(() => control("entered") === "yes", "mock request to reach barrier");
      beforeOff = reads().length;
      control("off");
    } finally { control("release"); }
    await board(1, old.at);
    assert.deepEqual(reads().slice(beforeOff).filter(([id]) => id === "other"), [],
      "the disabled queued account must not start any request");
    await checkSurfaces(false);

    control("expire-models");
    control("plan");
    const response = await ctx.request.post(panel + "/api/board", { headers: { "X-WorkBuddy-Plus": "1" }, data: {} });
    assert.equal(response.status(), 202);
    let stoppedAt, previous;
    try {
      await pollUntil(() => control("entered") === "yes", "mock request to reach barrier");
      previous = await state();
      assert.equal(previous.refreshing, true, "read the live snapshot while the mock request is blocked");
      control("broken");
      stoppedAt = reads().length;
    } finally { control("release"); }
    const stale = await pollUntil(async () => {
      const current = await state();
      return !current.refreshing && current;
    }, "settled refresh after switch read failure");
    assert.equal(stale.at, previous.at, "preserve the old snapshot timestamp");
    assert.deepEqual(stale.accounts.map(a => a.id), previous.accounts.map(a => a.id));
    assert.equal(reads().length, stoppedAt, "no new reads after the switch becomes unreadable");
    assert.doesNotMatch(logs(), /无法读取 NovaDesk 账号开关|NovaDesk 账号开关格式无效/);
    await checkSurfaces(false);

    control("on");
    await standalone.locator("#board-refresh").click();
    await board(2, stale.at);
    assert.ok(reads().slice(stoppedAt).some(([id]) => id === "other"), "re-enabled account starts reading again");
    await checkSurfaces(true);
    assert.deepEqual(errors, []);
    return ["queued-account-disabled", "unreadable-switch-keeps-old-board", "re-enabled-account-recovers"];
  } finally { await browser.close(); }
}

async function main([source, dir, mode]) {
  assert.ok(mode === undefined || mode === "--linux-ci", "unknown fixture mode");
  const linuxCi = mode === "--linux-ci";
  if (linuxCi) assert.ok(process.platform === "linux" && process.arch === "x64",
    "Linux CI fixture requires a Linux x64 host");
  const { WBPLUS_MAINTENANCE_BUN: bun, WBPLUS_MAINTENANCE_PLAYWRIGHT: playwright,
    WBPLUS_MAINTENANCE_CHROME: chrome, WBPLUS_MAINTENANCE_DOCKER_CONTEXT: context } = process.env;
  assert.ok(source && dir && bun && playwright && chrome, "isolated NovaDesk fixture prerequisites are missing");
  const binary = readFileSync(bun), stagedBun = join(dir, "fixture-bun");
  assert.equal(createHash("sha256").update(binary).digest("hex"), linuxCi ? linuxCiBunDigest : bunDigest, "unexpected fixture Bun executable");
  writeFileSync(stagedBun, binary);
  chmodSync(stagedBun, 0o755);
  const { chromium } = createRequire(import.meta.url)(playwright);
  const [pkg] = JSON.parse(textCommand("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", dir], { cwd: source }));
  const name = "wbplus-sidebar-fixture-" + randomBytes(6).toString("hex"), key = randomBytes(16).toString("hex");
  const dockerArgs = context ? ["--context", context] : [];
  const docker = (...args) => textCommand("docker", [...dockerArgs, ...args]);
  const exec = (...args) => docker("exec", name, ...args);
  const servers = [], children = new Set();
  docker("run", "--detach", "--rm", "--pull=never", "--network", "none",
    ...(linuxCi ? ["--platform", "linux/amd64", "--cap-drop=ALL", "--security-opt=no-new-privileges:true"] : []),
    "--name", name, "--entrypoint", "/bin/sh",
    "-e", "HOME=/tmp/home", "-e", "XDG_CONFIG_HOME=/tmp/config", "-e", "XDG_CACHE_HOME=/tmp/cache",
    "-e", "XDG_STATE_HOME=/tmp/state", "-e", "XDG_DATA_HOME=/tmp/data", "-e", "NOVADESK_ADDR=127.0.0.1:3425",
    "-e", "NOVADESK_WEB_KEY=" + key, "-e", "WORKBUDDY_PLUS_DIR=/tmp/wbdata", "-e", "WORKBUDDY_PLUS_PORT=4389",
    "-e", "WORKBUDDY_PLUS_NOVADESK_DIR=/tmp/config/novadesk",
    "-e", "PATH=/tmp:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", image, "-c", "sleep 240");
  try {
    docker("cp", join(dir, pkg.filename), name + ":/tmp/plugin.tgz");
    docker("cp", stagedBun, name + ":/tmp/bun");
    docker("cp", fileURLToPath(import.meta.url), name + ":/tmp/sidebar-fixture.mjs");
    exec("/tmp/bun", "/tmp/sidebar-fixture.mjs", "--seed", ...(linuxCi ? ["--polling"] : []));
    exec("tar", "-xzf", "/tmp/plugin.tgz", "--strip-components=1", "-C", "/tmp/novadesk-workbuddy-plus");
    docker("exec", "-d", name, "sh", "-c", "exec /tmp/bun --preload /tmp/sidebar-fixture.mjs /tmp/novadesk-workbuddy-plus/server.mjs > /tmp/plus.log 2>&1");
    exec("/novadesk", "plugin", "add", "/tmp/novadesk-workbuddy-plus");
    exec("/novadesk", "plugin", "options", "novadesk-workbuddy-plus", '{"port":4389}');
    docker("exec", "-d", name, "sh", "-c", "exec /novadesk serve --web=127.0.0.1:3430 > /tmp/web.log 2>&1");
    const web = await tunnel([...dockerArgs, "exec", "-i", name], 3430, servers, children);
    const panel = await tunnel([...dockerArgs, "exec", "-i", name], 4389, servers, children);
    let ready = false, failure = null;
    for (let i = 0; i < 25 && !ready; i++) {
      try {
        const response = await fetch(web, { signal: AbortSignal.timeout(1500), redirect: "manual" });
        ready = true;
        await response.body?.cancel();
      } catch (e) { failure = e.cause?.code ?? e.name; }
      if (!ready) await delay(400);
    }
    if (!ready) {
      console.error("Fixture loopback:", failure, exec("tail", "-12", "/tmp/web.log").replaceAll(key, "[fixture key]"));
      throw new Error("isolated NovaDesk web host did not start");
    }
    const scenarios = [];
    // Add diagnostics to the advisory Linux job without changing the formal fixture.
    if (linuxCi) scenarios.push(...await visitPolling(chromium, chrome, web, panel, key,
      action => exec("/tmp/bun", "/tmp/sidebar-fixture.mjs", "--poll", action),
      () => exec("cat", "/tmp/plus.log")));
    scenarios.push(...await visit(chromium, chrome, web, panel, key,
      mark => exec("/tmp/bun", "/tmp/sidebar-fixture.mjs", "--upgrade", mark).trim()));
    console.log(JSON.stringify(scenarios));
  } finally {
    for (const server of servers) server.close();
    for (const child of children) child.kill();
    docker("stop", "-t", "2", name);
  }
}

// Only invoked inside the isolated NovaDesk fixture, with synthetic state.
async function upgradeFixture(mark) {
  assert.match(mark, /^fixture-[bcde]$/);
  const root = "/tmp/novadesk-workbuddy-plus/page";
  const file = join(root, "data.js");
  const { writePage, pageBuild } = await import("/tmp/novadesk-workbuddy-plus/board.mjs");
  const view = JSON.parse(readFileSync(file, "utf8").match(/^globalThis\.WBPLUS = (.*);$/m)[1]);
  if (mark === "fixture-b" || mark === "fixture-c") {
    const app = join(root, "app.js"), css = join(root, "style.css");
    replaceFixture(app, readFileSync(app, "utf8") + `\nglobalThis.wbUpgradeFixture = ${JSON.stringify(mark)};\n`);
    replaceFixture(css, readFileSync(css, "utf8") + `\nbody { --wb-upgrade-fixture: ${mark}; }\n`);
  } else {
    const index = join(root, "index.html"), document = readFileSync(index, "utf8");
    const match = document.match(/<script src="(bootstrap-[a-f0-9]{12}\.js)" defer><\/script>/);
    assert.ok(match, "missing versioned bootstrap");
    const old = match[1];
    let loader = readFileSync(join(root, old), "utf8").replace(/^globalThis\.wbBootstrapFixture = .*;\n/m, "");
    loader = `globalThis.wbBootstrapFixture = ${JSON.stringify(mark)};\n` + loader;
    if (mark === "fixture-e") {
      const before = '"requests.js", "app.js"';
      assert.ok(loader.includes(before));
      loader = loader.replace(before, '"requests.js", "fixture-extra.js", "app.js"');
      replaceFixture(join(root, "fixture-extra.js"), `globalThis.wbExtraFixture = ${JSON.stringify(mark)};\nglobalThis.wbExtraBeforeApp = globalThis.wbUpgradeFixture === undefined;\n`);
    }
    const name = `bootstrap-${createHash("sha256").update(loader).digest("hex").slice(0, 12)}.js`;
    assert.notEqual(name, old);
    replaceFixture(join(root, name), loader);
    replaceFixture(index, document.replace(`src="${old}"`, `src="${name}"`));
  }
  writePage(file, view);
  process.stdout.write(pageBuild(root, "data.js"));
}

async function seed(polling) {
  const { mkdirSync, symlinkSync, writeFileSync } = await import("node:fs");
  const root = "/tmp/config/novadesk";
  for (const p of ["/tmp/home", "/tmp/novadesk-workbuddy-plus", "/tmp/wbdata"]) mkdirSync(p, { recursive: true });
  for (const version of ["1.4.2", "1.4.5"]) {
    const dir = root + "/runtimes/bun/" + version;
    mkdirSync(dir, { recursive: true });
    symlinkSync("/tmp/bun", dir + "/novadesk-bun");
  }
  const first = { type: "oauth", uid: "fixture", accountId: "Fixture", access: "fake-fixture-only", expires: Date.now() + 8640000 };
  const auth = { "workbuddy#fixture": first };
  if (polling) {
    mkdirSync(pollingRoot);
    auth["workbuddy#other"] = { ...first, uid: "other", accountId: "Fixture Beta", access: "fake-fixture-beta" };
    replaceFixture(switchFile, switches(true));
  }
  writeFileSync(authFile, JSON.stringify(auth));
  writeFileSync("/tmp/wbdata/config.json", JSON.stringify({ enabled: false, intlEnabled: false, timezone: "Asia/Shanghai", novadeskDir: root, ...(polling ? { concurrency: 1 } : {}) }));
}

const entry = fileURLToPath(import.meta.url);
if (process.argv[1] === entry) {
  if (process.argv[2] === "--forward") forward(Number(process.argv[3]));
  else if (process.argv[2] === "--seed") await seed(process.argv[3] === "--polling");
  else if (process.argv[2] === "--poll") pollFixture(process.argv[3]);
  else if (process.argv[2] === "--upgrade") await upgradeFixture(process.argv[3]);
  else await main(process.argv.slice(2));
} else if (entry === "/tmp/sidebar-fixture.mjs") synthetic();
