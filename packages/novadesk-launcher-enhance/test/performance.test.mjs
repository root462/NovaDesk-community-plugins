import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createDiscovery } from '../src/discovery.mjs';
import { desktopSession, desktopRunning, processInventory, command, powershell } from '../src/system.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function catalogFixture(overrides = {}) {
  let time = 0;
  const calls = { apps: 0, processes: 0, agents: 0, ls: 0 };
  const options = {
    now: () => time, catalogTtl: 60, processTtl: 2,
    getApps: async () => { calls.apps++; return { links: [], codex: [] }; },
    getProcesses: async () => { calls.processes++; return []; },
    runNovaDesk: async ([name]) => { calls[name]++; return '  Custom Agent  provider/model  ~/.custom'; },
    ...overrides
  };
  return { calls, options, clock: value => { time = value; }, discover: createDiscovery(options) };
}

test('concurrent cold discovery and frequent process refresh share commands, with detached consumer data', async () => {
  const gate = deferred();
  const f = catalogFixture({ getApps: async () => { f.calls.apps++; return gate.promise; } });
  const first = f.discover(), second = f.discover();
  await settle();
  assert.deepEqual(f.calls, { apps: 1, processes: 1, agents: 1, ls: 1 });
  gate.resolve({ links: [], codex: [] });
  const [a, b] = await Promise.all([first, second]);
  a.rows[0].name = 'mutated'; a.processes.push({ ProcessId: 99 });
  assert.notEqual(b.rows[0].name, 'mutated');
  assert.deepEqual((await f.discover()).processes, []);
  f.clock(2);
  await Promise.all([f.discover(), f.discover()]);
  assert.deepEqual(f.calls, { apps: 1, processes: 2, agents: 1, ls: 1 });
});

test('expired catalog refresh never blocks fresh process status; failures retain catalog and can retry', async () => {
  let refresh = deferred();
  const f = catalogFixture({ getApps: async () => { f.calls.apps++; return f.calls.apps === 1 ? { links: [], codex: [] } : refresh.promise; } });
  const original = await f.discover();
  f.clock(60);
  const current = await f.discover();
  assert.deepEqual(current.rows, original.rows);
  await f.discover();
  assert.equal(f.calls.apps, 2);
  assert.equal(f.calls.processes, 2);
  refresh.reject(new Error('temporary installation scan failure'));
  await settle();
  refresh = deferred();
  await f.discover();
  assert.equal(f.calls.apps, 3);
  refresh.resolve({ links: [], codex: [] });
  await settle();
  f.clock(119);
  await f.discover();
  assert.equal(f.calls.apps, 3);
  f.clock(120);
  await f.discover();
  assert.equal(f.calls.apps, 4);
});

test('cold catalog and process failures do not poison pending promises or cache failure as a snapshot', async () => {
  let failApps = true, failProcesses = true;
  const f = catalogFixture({
    getApps: async () => { if (failApps) throw new Error('apps unavailable'); return { links: [], codex: [] }; },
    getProcesses: async () => { f.calls.processes++; if (failProcesses) throw new Error('snapshot unavailable'); return []; }
  });
  await assert.rejects(f.discover());
  failApps = false; failProcesses = false;
  await f.discover();
  f.clock(2); failProcesses = true;
  await assert.rejects(f.discover(), /snapshot unavailable/);
  failProcesses = false;
  assert.deepEqual((await f.discover()).processes, []);
  assert.equal(f.calls.processes, 4);
});

test('GUI ancestry retains PID/start time identity and never adopts CLI or unrelated GUI sessions', () => {
  const rows = [
    { ProcessId: 10, ParentProcessId: 0, Name: 'novadesk.exe', CommandLine: '"C:\\NovaDesk\\novadesk.exe" gui', Started: '2026-12-13T00:00:00.1234567Z' },
    { ProcessId: 11, ParentProcessId: 10, Name: 'novadesk-bun.exe' },
    { ProcessId: 12, ParentProcessId: 11, Name: 'node.exe' },
    { ProcessId: 20, ParentProcessId: 0, Name: 'novadesk.com', CommandLine: 'novadesk.com plugin list --json', Started: 'cli' },
    { ProcessId: 21, ParentProcessId: 20, Name: 'novadesk-bun.exe' }
  ];
  assert.equal(desktopSession(rows, 12).pid, 10);
  assert.equal(desktopSession(rows, 12).startedAt, rows[0].Started);
  assert.equal(desktopSession(rows, 21), null);
  assert.equal(desktopSession(rows, 99), null);
  assert.notEqual(desktopSession(rows, 12).id, desktopSession(rows.map(p => p.ProcessId === 10 ? { ...p, Started: 'new-process' } : p), 12).id);
  assert.equal(desktopSession(rows.map(p => p.ProcessId === 10 ? { ...p, Started: null } : p), 12), null);
  const desktop = { kind: 'desktop', launch: { file: 'C:\\Apps\\Client.exe', args: [] } };
  assert.equal(desktopRunning(desktop, [{ ExecutablePath: 'C:\\Apps\\Client.exe', CommandLine: 'Client.exe --type=renderer' }]), false);
  assert.equal(desktopRunning(desktop, [{ ExecutablePath: 'C:\\Elsewhere\\Client.exe', CommandLine: 'Client.exe' }]), false);
  assert.equal(desktopRunning(desktop, [{ ExecutablePath: 'C:\\Apps\\Client.exe', CommandLine: null }]), false);
  assert.equal(desktopRunning(desktop, [{ ExecutablePath: 'c:\\apps\\client.exe', CommandLine: '"C:\\Apps\\Client.exe"' }]), true);
  const cli = { kind: 'cli', launch: { file: 'C:\\node.exe', args: ['C:\\agent\\cli.js'] } };
  assert.equal(desktopRunning(cli, [{ ExecutablePath: 'C:\\node.exe', CommandLine: 'node C:\\other\\cli.js' }]), false);
  assert.equal(desktopRunning(cli, [{ ExecutablePath: 'C:\\node.exe', CommandLine: 'node C:\\agent\\cli.js' }]), true);
});

const status = () => ({ rows: [], settings: { autostart: ['saved'] }, skin: { availability: 'absent' }, startup: { message: 'ready' } });
async function pageHarness(fetcher) {
  const elements = new Map(), timers = new Map(); let timerId = 0;
  const element = () => ({ hidden: true, disabled: false, textContent: '', className: '', addEventListener(name, fn) { (this.events ||= {})[name] = fn; }, replaceChildren() {}, insertRow() { return { insertCell: element }; } });
  const context = vm.createContext({
    URL, AbortController, console, location: { pathname: '/_launcher/' + 'a'.repeat(64) + '/', href: 'http://127.0.0.1:47824/_launcher/' + 'a'.repeat(64) + '/' },
    document: { hidden: false, getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); } },
    fetch: fetcher,
    setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval() {}
  });
  vm.runInContext(await readFile(new URL('../page/app.js', import.meta.url), 'utf8') + '\n globalThis.harness = { state, api, refresh, markDirty };', context);
  await settle();
  return { ...context.harness, get: id => context.document.getElementById(id), expire: ms => { for (const [id, timer] of timers) if (timer.ms === ms) { timers.delete(id); timer.fn(); } } };
}
const response = data => ({ ok: true, json: async () => data });

test('hung status/body requests release loading, retain data and dirty choices, and clear error after retry', async () => {
  let mode = 'ok';
  const page = await pageHarness(async () => mode === 'hang' ? { ok: true, json: () => new Promise(() => {}) } : response(status()));
  assert.equal(page.state.loading, false);
  page.state.selected = new Set(['unsaved']); page.markDirty();
  mode = 'hang'; const refresh = page.refresh();
  page.expire(12000); await refresh;
  assert.equal(page.state.loading, false);
  assert.equal(page.get('refresh').disabled, false);
  assert.equal(page.state.data.startup.message, 'ready');
  assert.match(page.get('feedback').textContent, /超时/);
  assert.deepEqual([...page.state.selected], ['unsaved']);
  mode = 'ok'; await page.refresh();
  assert.equal(page.get('feedback').hidden, true);
  assert.deepEqual([...page.state.selected], ['unsaved']);
});

test('action deadlines recover even if fetch ignores abort and saving cannot erase newer checkbox edits', async () => {
  const save = deferred(); let hang = false;
  const page = await pageHarness(async (_url, options) => options.method === 'POST' ? hang ? new Promise(() => {}) : save.promise : response(status()));
  page.state.selected = new Set(['first']); page.markDirty();
  const saving = page.get('save').events.click();
  page.state.selected.add('second'); page.markDirty();
  save.resolve(response({ autostart: ['first'] })); await saving;
  assert.equal(page.state.dirty, true);
  assert.equal(page.get('save').disabled, false);
  assert.deepEqual([...page.state.selected], ['first', 'second']);
  hang = true;
  const action = page.api('shortcut', {});
  const rejected = assert.rejects(action, /操作可能仍在执行/);
  page.expire(60000); await rejected;
});

test('a status response started before a save cannot replace newly saved selections', async () => {
  const oldStatus = deferred(); let requests = 0;
  const page = await pageHarness(async (_url, options) => {
    if (options.method === 'POST') return response({ autostart: ['new-choice'] });
    return ++requests === 1 ? response(status()) : oldStatus.promise;
  });
  const refreshing = page.refresh();
  page.state.selected = new Set(['new-choice']); page.markDirty();
  await page.get('save').events.click();
  assert.equal(page.state.dirty, false);
  oldStatus.resolve(response(status())); await refreshing;
  assert.deepEqual([...page.state.selected], ['new-choice']);
});

test('restart confirmation buttons close the dialog explicitly without form submission', async () => {
  const page = await pageHarness(async () => response(status()));
  let choice;
  page.get('restart-dialog').close = value => { choice = value; };
  page.get('cancel-restart').events.click();
  assert.equal(choice, 'cancel');
  page.get('confirm-restart').events.click();
  assert.equal(choice, 'restart');
});

test('native Windows inventory preserves current image, parent, command line and receipt-compatible creation timestamp', { skip: process.platform !== 'win32' }, async () => {
  const rows = await processInventory();
  const own = rows.find(row => row.ProcessId === process.pid);
  assert.ok(own);
  assert.equal(own.ParentProcessId, process.ppid);
  assert.equal(own.ExecutablePath.toLowerCase(), process.execPath.toLowerCase());
  assert.match(own.CommandLine, /node/i);
  assert.match(own.Started, /^\d{4}-\d{2}-\d{2}T.*\.\d{7}Z$/);
  const receiptStarted = await command(powershell, ['-NoProfile', '-NonInteractive', '-Command', '[Console]::Write((Get-Process -Id $env:LAUNCHER_TEST_PID).StartTime.ToUniversalTime().ToString("o"))'], { env: { ...process.env, LAUNCHER_TEST_PID: String(process.pid) }, timeout: 4000 });
  assert.equal(own.Started, receiptStarted);
  const again = await processInventory();
  assert.equal(again.find(row => row.ProcessId === process.pid).Started, own.Started);
});
