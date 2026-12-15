import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';
import Plugin from '../index.mjs';
import { ModelRunner } from '../models.mjs';

const server = new URL('./server.mjs', import.meta.url).pathname;
const model = id => ({ id, args: [], limit: { context: 4096 } });

test('runner reports resident model, idle deadline and releases on demand', async () => {
  const runner = new ModelRunner({ command: server, idleMs: 60000 });
  try {
    assert.equal(runner.status().state, 'stopped');
    const response = await runner.request(model('a'), '/chat/completions', {});
    const pid = Number(response.headers.get('x-pid'));
    assert.deepEqual({ ...runner.status(), idleAt: undefined }, { model: 'a', state: 'running', active: 1, queued: 0, idleAt: undefined });
    assert.equal(runner.isRunning('a'), true);
    assert.equal(runner.isRunning('b'), false);
    await response.text();
    assert.ok(runner.status().idleAt > Date.now());
    await runner.release();
    await delay(100);
    assert.throws(() => process.kill(pid, 0));
    assert.equal(runner.status().state, 'stopped');
    assert.equal(runner.isRunning('a'), false);
  } finally { await runner.runtime?.close(); }
});

test('managed usage card shows status and offers actions only when supported', async () => {
  const plain = await Plugin({}, { modelsDir: '/nonexistent' });
  const usage = await plain.auth.usage(async () => undefined);
  assert.equal(usage.windows.length, 2);
  assert.ok(usage.windows.every(w => w.aside && typeof w.display === 'string' && w.used === undefined));
  assert.equal(usage.actions, undefined);

  const plugin = await Plugin({ novadesk: { cardActions: true } }, { modelsDir: '/nonexistent' });
  assert.deepEqual((await plugin.auth.usage(async () => undefined)).actions.map(a => a.id), ['rescan']);
  assert.match((await plugin.auth.action(null, null, { id: 'rescan' })).message, /0/);
  assert.ok((await plugin.auth.action(null, null, { id: 'release' })).message);
  await assert.rejects(plugin.auth.action(null, null, { id: 'nope' }), /Unknown/);
});

test('external usage card probes the service', async () => {
  const plugin = await Plugin({}, { baseURL: 'http://127.0.0.1:9/v1', model: 'm' });
  const usage = await plugin.auth.usage(async () => ({ type: 'api', key: 'k' }));
  assert.equal(usage.windows[1].display, 'm');
  assert.match(usage.windows[0].display, /127\.0\.0\.1:9/);
});

test('null and empty options fall back to defaults', async () => {
  const plugin = await Plugin({}, { modelsDir: '/nonexistent', context: null, idleMs: null, baseURL: '', args: null });
  assert.equal(plugin.auth.methods[0].keyless, true);
});

async function panelOptions() {
  const context = { URL };
  vm.createContext(context);
  vm.runInContext(await readFile(new URL('../panel/options.js', import.meta.url), 'utf8'), context);
  return context.SplashOptions;
}

test('panel form round-trips options and clears fields with null', async () => {
  const { toForm, fromForm } = await panelOptions();
  const options = { context: 131072, idleMs: 90000, args: ['--max-memory=28G'], command: '/opt/homebrew/bin/splash', apiKey: 'secret', extra: 1 };
  const form = toForm(options);
  assert.equal(form.mode, 'managed');
  assert.equal(form.idleMinutes, '1.5');
  const { options: saved } = fromForm(form, options);
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), { ...options, modelsDir: null, startupMs: null, baseURL: null });
  const cleared = fromForm({ ...form, context: '', command: '', args: '' }, options).options;
  assert.equal(cleared.context, null);
  assert.equal(cleared.command, null);
  assert.equal(cleared.args, null);
  assert.equal(cleared.apiKey, 'secret');
});

test('panel form validates input', async () => {
  const { toForm, fromForm } = await panelOptions();
  const base = toForm({});
  assert.equal(fromForm({ ...base, context: '512' }).errors.context, 'context');
  assert.equal(fromForm({ ...base, idleMinutes: '0' }).errors.idleMinutes, 'positive');
  assert.equal(fromForm({ ...base, args: '--port=1' }).errors.args, 'reserved:--port');
  assert.equal(fromForm({ ...base, args: '--max-memory 28G' }).errors.args, 'line');
  const external = fromForm({ ...base, mode: 'external', baseURL: 'ftp://x', model: '' }).errors;
  assert.deepEqual({ ...external }, { baseURL: 'url', model: 'required' });
  const ok = fromForm({ ...base, mode: 'external', baseURL: 'http://127.0.0.1:8000/v1', model: 'm', vision: true }).options;
  assert.equal(ok.baseURL, 'http://127.0.0.1:8000/v1');
  assert.equal(ok.vision, true);
  const hidden = fromForm({ ...base, mode: 'external', baseURL: 'http://x/v1', model: 'm', args: '--port=1' }, { args: ['--keep'] }).options;
  assert.deepEqual([...hidden.args], ['--keep']);
});
