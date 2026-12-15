import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { test } from "node:test";

const app = readFileSync(new URL("../page/app.js", import.meta.url), "utf8");
const controller = readFileSync(new URL("../page/requests.js", import.meta.url), "utf8");
const line = pattern => {
  const match = app.match(pattern);
  assert.ok(match, `missing source ${pattern}`);
  return match[0];
};
const fn = name => line(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, "m"));
const source = [
  line(/^const \$ = .*$/m), line(/^const names = .*$/m),
  line(/^let pending = .*$/m), line(/^let requestStatus,.*$/m), fn("receiptFor"),
  line(/^let syncPending,.*$/m), line(/^(?:let|const) build = .*$/m),
  line(/^let blocked = .*$/m), line(/^const waitingConfig = .*$/m),
  line(/^const sendOptions = .*$/m), fn("ask"),
  ...(/^function canReloadForUpgrade\(/m.test(app) ? [fn("canReloadForUpgrade")] : []), fn("reload")
].join("\n");
const A = "aaaaaaaaaaaa", B = "bbbbbbbbbbbb", C = "cccccccccccc";
const entry = "wails://localhost/page/index.html?_o=fixture#wb-tab=schedule";
function marked(build) { const url = new URL(entry); url.searchParams.set("wb-build", build); return url.href; }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
async function frame({ href = entry, initial = B, stored = {}, restore = true, get, set } = {}) {
  const nav = [], wakes = [], writes = [], phases = [], nodes = [], timers = new Map();
  const settings = { hidden: true }; let seq = 0, now = 1_000_000, painted = 0;
  class Clock extends Date { static now() { return now; } }
  const ctx = vm.createContext({
    URL, Date: Clock, WBPLUS: initial == null ? undefined : { build: initial },
    location: { href, replace(url) { nav.push(url); }, reload() { wakes.push(href); } },
    document: {
      getElementById: id => id === "settings" ? settings : null,
      createElement: () => ({ isConnected: false, remove() { this.isConnected = false; } }),
      head: { append(script) { script.isConnected = true; nodes.push(script); } }
    },
    setTimeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    history: { state: {}, replaceState(state) { this.state = state; } },
    getOptions: get || (async () => stored),
    setOptions: async opts => { writes.push(opts); if (set) await set(opts); stored = opts; },
    changed: phase => phases.push(phase.phase),
    // Isolate the rendering layer: real WBRequests receives acknowledgements;
    // emulate only paintView's pending/config receipt clearing, not full DOM.
    painted: () => { painted++; }, note() {}, renderRequest() {}
  });
  vm.runInContext(controller, ctx);
  vm.runInContext(source + `\nconst requests = WBRequests({
    options: { get: getOptions, set: setOptions }, receipt: receiptFor,
    history, wake: () => location.reload(), changed,
    restoreConfig: (id, at) => { configSave = { id, at }; },
    settingsSnapshotAt: () => Date.now()
  });
  function paint() {
    painted(); requests.receive();
    if (pending && receiptFor(pending)) pending = null;
    if (configSave && receiptFor(configSave.id)) configSave = undefined;
    if (syncPending && WBPLUS?.sync?.reply?.id === syncPending.id) syncPending = undefined;
  }`, ctx);
  const run = code => vm.runInContext(code, ctx);
  if (restore) await run("requests.restore()");
  function start(allow = true) { run(`reload(${allow})`); return nodes.at(-1); }
  function finish(node, build, extra = {}) { ctx.WBPLUS = { build, ...extra }; node.onload(); }
  function poll(build, extra = {}, allow = true) { finish(start(allow), build, extra); }
  return { ctx, run, nav, wakes, writes, phases, settings, poll, start, finish, timers,
    time: () => now, advance: ms => { now += ms; }, painted: () => painted };
}

test("first snapshot already newer than unmarked cached script: establish a document build", async () => {
  const f = await frame({ initial: B });
  f.poll(B);
  assert.deepEqual(f.nav, [marked(B)]);
  assert.equal(f.writes.length, 0);
  assert.equal(f.wakes.length, 0);
});

test("marked entry detects cached-new-snapshot mismatch; same build does not loop", async () => {
  const f = await frame({ href: marked(A), initial: B });
  f.poll(B);
  assert.deepEqual(f.nav, [marked(B)]);
  const next = await frame({ href: marked(B), initial: B });
  next.poll(B); next.poll(B);
  assert.deepEqual(next.nav, []);
  assert.equal(next.painted(), 2);
});

test("continuous upgrades preserve host query and tab, even if startup reads next snapshot", async () => {
  const f = await frame({ href: marked(A), initial: A });
  f.poll(B);
  assert.deepEqual(f.nav, [marked(B)]);
  const next = await frame({ href: f.nav[0], initial: C });
  next.poll(C);
  assert.deepEqual(next.nav, [marked(C)]);
  const last = await frame({ href: next.nav[0], initial: C });
  last.poll(C);
  assert.deepEqual(last.nav, []);
});

test("cold missing snapshot, failed load, no-op read, and manual inspection", async () => {
  const f = await frame({ initial: null });
  f.start().onerror();
  f.start().onload(); // The object was not replaced.
  f.poll(undefined);
  f.poll(B, {}, false);
  assert.deepEqual(f.nav, []);
  f.poll(B);
  assert.deepEqual(f.nav, [marked(B)]);
});

test("restore barrier: poll cannot navigate before durable options inspection", async () => {
  const gate = deferred();
  const f = await frame({ href: marked(A), initial: A, restore: false, get: () => gate.promise });
  const restore = f.run("requests.restore()");
  f.poll(B);
  assert.deepEqual(f.nav, []);
  gate.resolve({}); await restore;
  f.poll(B);
  assert.deepEqual(f.nav, [marked(B)]);
});

test("restored unresolved task is not replayed; wrong and uncertain receipts do not unlock", async () => {
  const request = { id: "job", action: "all", at: 1_000_000 };
  const f = await frame({ href: marked(A), initial: A, stored: { request } });
  f.poll(B, { request: { id: "different", ok: true } });
  f.poll(B, { request: { id: "job", ok: false, error: "uncertain" } });
  assert.deepEqual(f.nav, []);
  f.poll(B, { pageReceipts: [{ id: "job", ok: true }] });
  assert.deepEqual(f.nav, [], "paint must consume the receipt before a later upgrade");
  assert.equal(f.phases.at(-1), "accepted");
  f.poll(C, {}, false);
  assert.deepEqual(f.nav, []);
  f.poll(C);
  assert.deepEqual(f.nav, [marked(C)]);
  assert.equal(f.writes.length, 0); assert.equal(f.wakes.length, 0);
});

test("write begins during an in-flight poll: recheck after onload, then wait for task receipt", async () => {
  const gate = deferred(), entered = deferred();
  const f = await frame({ href: marked(A), initial: A, set: () => { entered.resolve(); return gate.promise; } });
  const node = f.start();
  const request = f.run('ask("all", {}, "job", Date.now())');
  await entered.promise;
  f.finish(node, B);
  assert.deepEqual(f.nav, []);
  assert.equal(f.writes.length, 1);
  gate.resolve(); await request;
  assert.equal(f.wakes.length, 1, "only the existing task wake may reload");
  f.poll(B); assert.deepEqual(f.nav, []);
  f.poll(B, { request: { id: "job", ok: false, beforeDispatch: true, error: "rejected" } });
  assert.equal(f.phases.at(-1), "rejected");
  f.poll(B); assert.deepEqual(f.nav, [marked(B)]);
  assert.equal(f.writes.length, 1);
});

test("settings draft or save-result screen defers upgrade until closed", async () => {
  const f = await frame({ href: marked(A), initial: A });
  f.settings.hidden = false;
  f.poll(B);
  assert.deepEqual(f.nav, []);
  f.settings.hidden = true;
  f.poll(B); assert.deepEqual(f.nav, [marked(B)]);
  assert.equal(f.writes.length, 0);
});

test("closed settings: sending, receipt wait and sync wait independently block upgrade", async () => {
  const f = await frame({ href: marked(A), initial: A });
  f.run("saving = true"); f.poll(B); assert.deepEqual(f.nav, []);
  f.run('saving = false; configSave = { id: "config", at: Date.now() }');
  f.poll(B); assert.deepEqual(f.nav, []);
  f.poll(B, { request: { id: "config", ok: true } }); assert.deepEqual(f.nav, []);
  f.run('syncPending = { id: "sync" }'); f.poll(B); assert.deepEqual(f.nav, []);
  f.poll(C, { sync: { reply: { id: "sync" } } }); assert.deepEqual(f.nav, []);
  f.poll(C); assert.deepEqual(f.nav, [marked(C)]);
  assert.equal(f.writes.length, 0);
});

test("normal settings submission uses the real controller; missing receipt blocks even after set resolves", async () => {
  const f = await frame({ href: marked(A), initial: A });
  await f.run('ask("config", { config: { spread: 13 } }, "cfg", Date.now())');
  assert.equal(f.writes.length, 1);
  assert.equal(f.run("requests.canUpgrade()"), true, "WBRequests alone does not track config receipts");
  f.poll(B); assert.deepEqual(f.nav, []);
  f.poll(B, { pageReceipts: [{ id: "cfg", ok: false, error: "fixture" }] });
  assert.deepEqual(f.nav, []);
  f.poll(B); assert.deepEqual(f.nav, [marked(B)]);
  assert.equal(f.writes.length, 1); assert.equal(f.wakes.length, 0);
});

test("non-job receipt expiry does not block upgrades forever", async () => {
  const f = await frame({ href: marked(A), initial: A });
  await f.run('ask("refresh", {}, "maintenance", Date.now())');
  f.advance(599_999); f.poll(B); assert.deepEqual(f.nav, []);
  f.advance(1); f.poll(B); assert.deepEqual(f.nav, [marked(B)]);
});

test("denied navigation still paints the snapshot", async () => {
  const f = await frame({ href: marked(A), initial: A });
  f.ctx.location.replace = () => { throw Object.assign(new Error("opaque"), { name: "SecurityError" }); };
  assert.doesNotThrow(() => f.poll(B));
  assert.equal(f.painted(), 1);
});
