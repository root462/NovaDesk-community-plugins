import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLifecycle } from '../src/lifecycle.mjs';

function fixture(overrides = {}) {
  let time = 10_000;
  let reads = 0;
  let recoveries = 0;
  let native = { supported: true, processRunning: true, cdpReady: true, watcherRunning: false,
    applied: false, historicalEnabled: true };
  const timers = new Map();
  let timerId = 0;
  const lifecycle = createLifecycle({
    supported: true, recoveryAllowed: true,
    readNative: async () => { reads++; return native; },
    recover: async () => { recoveries++; },
    serialize: operation => operation(), saveSettings: async () => {}, now: () => time,
    schedule: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    cancel: id => timers.delete(id),
    ...overrides,
  });
  return { lifecycle, timers, get reads() { return reads; }, get recoveries() { return recoveries; },
    setNative(value) { native = { ...native, ...value }; }, advance(ms) { time += ms; },
    async cycle() { const [id, task] = timers.entries().next().value; timers.delete(id); await task.fn(); },
  };
}

test('connection distinguishes verified CDP from a rendered skin, and caches concurrent reads', async () => {
  const f = fixture();
  const [first, second] = await Promise.all([f.lifecycle.connection(), f.lifecycle.connection()]);
  assert.equal(f.reads, 1);
  assert.equal(first.phase, 'connecting');
  assert.equal(second.enabled, true);
  f.setNative({ applied: true, watcherRunning: true });
  assert.equal((await f.lifecycle.connection()).phase, 'connecting');
  f.advance(2000);
  const applied = await f.lifecycle.connection();
  assert.equal(applied.phase, 'applied');
  assert.equal(applied.watcherRunning, true);
});

test('ordinary running Codex needs restart immediately, and stopped Codex is never auto-opened', async () => {
  const f = fixture();
  f.setNative({ cdpReady: false });
  const current = await f.lifecycle.connection();
  assert.equal(current.phase, 'restart-required');
  assert.equal(current.restartRequired, true);
  f.lifecycle.startRecovery();
  await f.cycle();
  assert.equal(f.recoveries, 0);
  f.setNative({ processRunning: false });
  await f.cycle();
  assert.equal(f.recoveries, 0);
  assert.equal((await f.lifecycle.connection()).phase, 'stopped');
  f.lifecycle.stopRecovery();
});

test('unsupported and fixture roots never schedule recovery', () => {
  const f = fixture({ supported: false, recoveryAllowed: false });
  f.lifecycle.startRecovery();
  assert.equal(f.timers.size, 0);
});

test('recovery starts only with historical opt-in and a dead watcher, with visible retry backoff', async () => {
  let recoveries = 0;
  const f = fixture({ recover: async () => { recoveries++; throw new Error('renderer verification failed'); } });
  f.setNative({ historicalEnabled: false });
  f.lifecycle.startRecovery();
  await f.cycle();
  assert.equal(recoveries, 0);
  f.setNative({ historicalEnabled: true });
  await f.cycle();
  assert.equal(recoveries, 1);
  const failed = await f.lifecycle.connection();
  assert.equal(failed.phase, 'error');
  assert.equal(failed.autoRestore.lastError, 'renderer verification failed');
  assert.equal(failed.autoRestore.nextAttemptAt, 70_000);
  f.advance(30_000);
  await f.cycle();
  assert.equal(recoveries, 1);
  f.advance(30_000);
  await f.cycle();
  assert.equal(recoveries, 2);
  assert.equal((await f.lifecycle.connection()).autoRestore.nextAttemptAt, 190_000);
  f.setNative({ watcherRunning: true, applied: true });
  const restored = await f.lifecycle.connection({ fresh: true });
  assert.equal(restored.phase, 'applied');
  assert.equal(restored.autoRestore.lastError, null);
  assert.equal(restored.autoRestore.nextAttemptAt, null);
  f.lifecycle.stopRecovery();
  assert.equal(f.timers.size, 0);
});

test('queued recovery rechecks Codex after a user mutation and does not reapply to a closed app', async () => {
  let runQueued;
  let release;
  let queued;
  const queuedPromise = new Promise(resolve => { queued = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const f = fixture({ serialize: async operation => { runQueued = operation; queued(); await blocked; } });
  f.lifecycle.startRecovery();
  const cycle = f.cycle();
  await queuedPromise;
  f.setNative({ processRunning: false, cdpReady: false });
  await runQueued();
  release();
  await cycle;
  assert.equal(f.recoveries, 0);
  f.lifecycle.stopRecovery();
});

test('monitor stop/start during an in-flight read never overlaps recovery cycles', async () => {
  let release;
  let reads = 0;
  let recoveries = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const f = fixture({ readNative: async () => { reads++; await gate; return { supported: true,
    processRunning: true, cdpReady: true, historicalEnabled: true }; },
    recover: async () => { recoveries++; } });
  f.lifecycle.startRecovery();
  const old = f.cycle();
  f.lifecycle.stopRecovery();
  f.lifecycle.startRecovery();
  const current = f.cycle();
  release();
  await Promise.all([old, current]);
  assert.equal(recoveries, 1);
  assert.equal(f.timers.size, 1);
  assert.ok(reads >= 2);
  f.lifecycle.stopRecovery();
});

test('enabled preference is written only by successful enable, with explicit false overriding historical state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dreamskin-lifecycle-'));
  try {
    const settingsFile = join(directory, 'skin-settings.json');
    const f = fixture({ settingsRoot: directory, saveSettings: settings => writeFile(settingsFile, JSON.stringify(settings)) });
    assert.equal((await f.lifecycle.connection()).enabled, true);
    await assert.rejects(readFile(settingsFile), { code: 'ENOENT' });
    await writeFile(settingsFile, JSON.stringify({ schemaVersion: 1, enabled: false }));
    f.lifecycle.invalidate();
    assert.equal((await f.lifecycle.connection()).enabled, false);
    await f.lifecycle.markEnabled();
    assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')), { schemaVersion: 1, enabled: true });
    assert.equal((await f.lifecycle.connection()).enabled, true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
