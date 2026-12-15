import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('./chromium.mjs', import.meta.url));
const fixture = new URL('./fixtures/chromium-offline.mjs', import.meta.url).href;
const uuid = 'daa539a6-2a88-4ef9-a46d-deadbeef1234';
const native = { skip: !process.env.XIPU_CHROMIUM_EXECUTABLE_PATH && 'Set XIPU_CHROMIUM_EXECUTABLE_PATH to run native browser acceptance.', timeout: 25_000 };

async function start(t, frontend, env = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'xipu-chromium-test-'));
  const child = spawn(process.execPath, ['--import', fixture, worker, 'serve', uuid, frontend], {
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, ...env, TMPDIR: scratch, TMP: scratch, TEMP: scratch, SELENIUM_REMOTE_URL: 'http://127.0.0.1:9' }
  });
  const exit = once(child, 'exit');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = '', seq = 0;
  child.stderr.on('data', chunk => {
    stderr = (stderr + chunk).slice(-4000);
    if (process.env.DEBUG?.includes('pw:')) process.stderr.write(chunk);
  });
  t.signal.addEventListener('abort', () => child.stdin.end(), { once: true });
  const waiting = new Map(), candidates = [];
  child.on('message', message => {
    if (message.candidate) candidates.push(message.candidate);
    const reply = waiting.get(message.id);
    if (reply) {
      waiting.delete(message.id);
      if (message.error) reply.reject(new Error(message.error));
      else reply.resolve(message.result);
    }
  });
  exit.then(() => {
    for (const reply of waiting.values()) reply.reject(new Error('Worker exited before fixture reply. ' + stderr));
    waiting.clear();
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.stdin.end();
    await exit;
    await rm(scratch, { recursive: true, force: true });
  });
  async function next() {
    const line = await lines.next();
    assert.equal(line.done, false, 'Worker exited. ' + stderr);
    assert.ok(!line.value.includes('fixture-token'));
    return JSON.parse(line.value);
  }
  function rpc(action, value) {
    const id = ++seq, reply = Promise.withResolvers();
    waiting.set(id, reply);
    child.send({ id, action, value });
    return reply.promise;
  }
  function req(job, op = 'models') {
    return { type: 'req', job, op, payload: op === 'chat'
      ? { model: 'fixture-model', text: 'fixture', session_name: 'XIPU AI (NovaDesk)' } : {} };
  }
  function send(...commands) { child.stdin.write(commands.map(command => JSON.stringify(command) + '\n').join('')); }
  async function ready() {
    await rpc('login');
    assert.deepEqual(await next(), { ready: true, models: [
      { id: 'fixture-model', name: 'Fixture', multimodal: true }, { id: 'text', name: 'text' }
    ] });
    const state = await rpc('snapshot');
    assert.deepEqual(state.launches, [{ headless: false, sandbox: true }]);
    assert.equal(state.checkedWindow, frontend !== 'v3' || env.XIPU_LEGACY_WEB_SESSION !== '1');
    assert.ok(existsSync(state.profile));
    return state;
  }
  return { child, exit, next, rpc, send, req, ready, candidates };
}

test('CLI rejects invalid arguments before browser launch', async () => {
  const child = spawn(process.execPath, [worker, 'serve', uuid, '../chat']);
  const closed = once(child, 'close');
  let output = '';
  for await (const chunk of child.stdout) output += chunk;
  assert.deepEqual(await closed, [2, null]);
  assert.match(JSON.parse(output).error, /serve <uuid>/);
});

test('missing explicit browser returns an actionable launch code', async t => {
  const w = await start(t, 'v3', { XIPU_CHROMIUM_EXECUTABLE_PATH: join(dirname(worker), 'missing-fixture-browser') });
  assert.deepEqual(await w.next(), { error: 'Could not launch the browser at XIPU_CHROMIUM_EXECUTABLE_PATH.', code: 'browser_unavailable' });
});

test('automatic discovery tries Chrome then Edge and reports when no browser starts', async t => {
  const w = await start(t, 'modern', { XIPU_CHROMIUM_EXECUTABLE_PATH: '' });
  assert.equal((await w.next()).code, 'browser_unavailable');
  await w.exit;
  assert.deepEqual(w.candidates.slice(0, 2), ['chrome', 'msedge']);
});

test('sign-in timeout returns its own pre-ready code', native, async t => {
  const w = await start(t, 'modern');
  await w.rpc('loginTimeout');
  assert.deepEqual(await w.next(), { error: 'School sign-in timed out.', code: 'login_timeout' });
});

test('visible v3 login adopts its popup and preserves request, cancellation and retry order', native, async t => {
  const w = await start(t, 'v3');
  const initial = await w.ready();
  assert.equal(initial.requests.length, 2);
  t.diagnostic('Chromium window state after sign-in was ' + (initial.windowState || 'unavailable') + '.');
  assert.deepEqual(initial.visits.slice(-2), ['https://xipuai.xjtlu.edu.cn/chat', 'https://xipuai.xjtlu.edu.cn/v3/chat']);
  await w.rpc('forge');
  const state = await w.rpc('popup');
  assert.equal(state.pages, 1);
  await delay(1600);
  assert.deepEqual((await w.rpc('snapshot')).requests, initial.requests);

  await w.rpc('mode', 'retry');
  const line = JSON.stringify(w.req('list')) + '\n';
  w.child.stdin.write(line.slice(0, 7));
  w.child.stdin.write(line.slice(7));
  const result = (await w.next()).evt;
  assert.equal(result.job, 'list');
  assert.equal(result.kind, 'result');
  assert.equal(result.result.data.models[0].value, 'fixture-model');
  assert.equal((await w.next()).evt.kind, 'done');
  assert.equal((await w.rpc('snapshot')).requests.length, 4);

  w.send(w.req('stream', 'chat'));
  const stream = [];
  for (let i = 0; i < 4; i++) stream.push((await w.next()).evt);
  assert.deepEqual(stream.map(item => item.kind), ['lifecycle', 'event', 'event', 'done']);
  assert.deepEqual(stream.slice(1, 3).map(item => item.event.data), ['one', 'two']);
  await w.rpc('mode', 'hold');
  w.send(w.req('cancelled', 'chat'));
  assert.equal((await w.next()).evt.kind, 'lifecycle');
  w.send({ type: 'cancel', job: 'cancelled' }, w.req('successor'));
  const cancelled = (await w.next()).evt;
  assert.equal(cancelled.job, 'cancelled');
  assert.match(cancelled.message, /cancel/i);
  assert.equal((await w.next()).evt.job, 'successor');
  assert.equal((await w.next()).evt.kind, 'done');

  await w.rpc('mode', 'unavailable');
  w.send(w.req('failed', 'chat'));
  assert.equal((await w.next()).evt.kind, 'lifecycle');
  const failed = (await w.next()).evt;
  assert.equal(failed.http_status, 503);
  assert.equal(failed.kind, 'done');
  const calls = (await w.rpc('snapshot')).requests;
  assert.deepEqual(calls.filter(([method]) => method === 'POST').map(([, path]) => path),
    ['/api/chat/saveSession', ...Array(3).fill('/api/chat/completions')]);
  w.send(w.req('failed', 'chat'));
  assert.match((await w.next()).error, /Duplicate/);
  await w.exit;
  assert.equal(existsSync(initial.profile), false);
});

test('opted-in v3 keeps the signed-in page available and streams an actual composer invocation', native, async t => {
  const w = await start(t, 'v3', { XIPU_LEGACY_WEB_SESSION: '1' });
  await w.ready();
  const command = w.req('visible', 'chat');
  command.payload.debug_web_session = true;
  w.send({ ...command, job: 'setup' });
  const setup = (await w.next()).evt;
  assert.equal(setup.code, 'debug_web_session_unavailable');
  await w.rpc('composer', /"(XIPU AI \(NovaDesk v3\) [0-9a-f-]{36})"/.exec(setup.message)[1]);
  w.send(command);
  for (const kind of ['lifecycle', 'event', 'event', 'done']) assert.equal((await w.next()).evt.kind, kind);
  assert.match(await w.rpc('visibleReply'), /"data":"two"/);
  assert.deepEqual((await w.rpc('snapshot')).requests.filter(([method]) => method === 'POST'), [['POST', '/api/chat/completions']]);
});

test('modern same-window login reports the job before session expiry', native, async t => {
  const w = await start(t, 'modern');
  const initial = await w.ready();
  assert.deepEqual(initial.requests.map(([, path]) => path), Array(2).fill('/api/v2/chat/configV3'));
  w.send(w.req('modern', 'chat'));
  for (const kind of ['lifecycle', 'event', 'event', 'done']) assert.equal((await w.next()).evt.kind, kind);
  assert.deepEqual((await w.rpc('snapshot')).requests.at(-1), ['POST', '/api/v2/chat/response']);
  await w.rpc('mode', 'unauthorized');
  w.send(w.req('expired'));
  const event = (await w.next()).evt;
  assert.equal(event.job, 'expired');
  assert.equal(event.code, 'school_auth_required');
  assert.deepEqual(await w.next(), { expired: true });
  await w.exit;
  assert.equal(existsSync(initial.profile), false);
});

test('duplicate catalog IDs cannot sign in', native, async t => {
  const w = await start(t, 'modern');
  await w.rpc('mode', 'duplicate');
  await w.rpc('login');
  assert.match((await w.next()).error, /invalid model catalog/);
});

test('a sign-in popup returning to the wrong frontend twice stops before catalog discovery', native, async t => {
  const w = await start(t, 'v3');
  await w.rpc('mode', 'loop');
  await w.rpc('login');
  assert.match((await w.next()).error, /selected XIPU AI frontend/);
});

for (const reason of ['loginHash', 'signInPopup', 'reload', 'deadline', 'EOF', 'SIGTERM']) {
  test('private browser retires on ' + reason, { ...native, skip: native.skip || (reason === 'SIGTERM' && process.platform === 'win32') }, async t => {
    const w = await start(t, 'modern');
    const { profile } = await w.ready();
    if (reason === 'EOF') w.child.stdin.end();
    else if (reason === 'SIGTERM') w.child.kill('SIGTERM');
    else await w.rpc(reason);
    const terminal = await w.next();
    if (['loginHash', 'signInPopup', 'deadline'].includes(reason)) assert.deepEqual(terminal, { expired: true });
    else assert.ok(terminal.error);
    await w.exit;
    assert.equal(existsSync(profile), false);
  });
}
