import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import fs, { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const source = fileURLToPath(new URL('..', import.meta.url));
const native = process.platform === 'darwin' ? '.build/XIPU AI.app/Contents/MacOS/companion'
  : process.platform === 'win32' ? '.build/bin/companion.exe' : '.build/bin/companion';

// Stand in for the browser only. The provider, native companion and private IPC run unchanged.
const fakeBrowser = `#!/usr/bin/env node
(async () => {
  const args = process.argv.slice(2);
  if (args[0] !== 'serve' || args[2] !== 'modern') process.exit(2);
  if (process.env.XIPU_FIXTURE_STARTED) {
    const fs = await import('node:fs');
    fs.writeFileSync(process.env.XIPU_FIXTURE_STARTED, JSON.stringify({ pid: process.pid, profile: args[1] }));
    while (process.env.XIPU_FIXTURE_RELEASE && !fs.existsSync(process.env.XIPU_FIXTURE_RELEASE)) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  const write = value => process.stdout.write(JSON.stringify(value) + '\\n');
  const model = { id: 'fixture', name: 'Fixture', multimodal: true };
  write({ ready: true, models: [model] });
  const input = (await import('node:readline')).createInterface({ input: process.stdin });
  const timeout = setTimeout(() => process.exit(3), 30000);
  let held;
  for await (const line of input) {
    const { job, op, type, payload } = JSON.parse(line);
    const emit = fields => write({ type: 'evt', evt: { job, ...fields } });
    if (held) {
      if (type !== 'cancel' || job !== held) process.exit(5);
      held = undefined;
      continue;
    }
    if (type !== 'req') continue;
    if (op === 'models') emit({ kind: 'result', result: { code: 0, data: { models: [model] } } });
    else if (op === 'chat' && payload.model === model.id) emit({ kind: 'event', event: { code: 0, type: 'string', data: 'fixture reply' } });
    else process.exit(4);
    if (op === 'chat' && payload.text === 'hold') held = job;
    else emit({ kind: 'done' });
  }
  clearTimeout(timeout);
})();
`;

async function tryProvider(root) {
  const { default: plugin } = await import(pathToFileURL(join(root, 'index.mjs')));
  const { bridgeRequest, sessionSocket } = await import(pathToFileURL(join(root, 'transport.mjs')));
  const hooks = await plugin();
  const login = await hooks.auth.methods[0].authorize();
  const result = await login.callback(undefined, { signal: AbortSignal.timeout(10_000) });
  assert.equal(result.type, 'success', result.error);
  const auth = { ...result, type: 'api' };
  const profiles = new Set([auth.key]);
  try {
    assert.equal(JSON.parse(auth.metadata.catalog)[0].multimodal, true);
    const models = await hooks.provider.models({}, { auth });
    assert.equal(models[Symbol.for('novadesk.fellBack')], undefined, 'discovery must reach the live worker');
    assert.deepEqual(models.fixture.capabilities.input, { text: true, image: true, pdf: true });
    assert.equal(models.fixture.api.npm, '@ai-sdk/openai-compatible');
    assert.deepEqual(models.fixture.also, ['@ai-sdk/openai']);
    assert.equal(models.fixture.capabilities.toolcall, true);
    assert.equal(models.fixture.capabilities.attachment, true);
    const { fetch } = await hooks.auth.loader(() => auth);
    const reply = await fetch('https://xipu.invalid/v1/chat/completions', {
      method: 'post', body: JSON.stringify({ model: 'fixture', stream: true, messages: [{ role: 'user', content: 'fixture' }] })
    });
    assert.equal(reply.status, 200);
    const body = await reply.text();
    assert.match(body, /"content":"fixture reply"/);
    assert.match(body, /data: \[DONE\]/);

    const base = models.fixture.api.url;
    const catalog = await fetch(base + '/models');
    assert.equal((await catalog.json()).data[0].id, 'fixture');
    const responses = (input, extra = {}) => fetch(base + '/responses', {
      method: 'POST', body: JSON.stringify({ model: 'fixture', input, ...extra })
    });
    const invalid = await responses('fixture', { store: true });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, 'unsupported_parameter');
    const input = new Request(base + '/responses', {
      method: 'POST', body: JSON.stringify({ model: 'fixture', input: 'fixture' }),
      headers: { Authorization: 'Bearer gateway-only' }
    });
    const fromRequest = await fetch(input);
    assert.equal(fromRequest.status, 200);
    assert.equal((await fromRequest.json()).output[0].content[0].text, 'fixture reply');
    const bytes = new TextEncoder().encode(JSON.stringify({ model: 'fixture', input: 'fixture' }));
    const padded = Uint8Array.of(0, ...bytes, 0);
    for (const body of [bytes.buffer, new DataView(padded.buffer, 1, bytes.length), new Blob([bytes])]) {
      const response = await fetch(base + '/responses', { method: 'POST', body });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).output[0].content[0].text, 'fixture reply');
    }

    const complete = await responses('fixture', { stream: true });
    assert.match(complete.headers.get('content-type'), /text\/event-stream/);
    assert.match(await complete.text(), /event: response\.output_text\.delta[\s\S]*event: response\.completed/);

    const held = await responses('hold', { stream: true });
    const reader = held.body.getReader();
    assert.equal((await reader.read()).done, false);
    await reader.cancel();
    // Wait for socket closure to reach the bridge before asking the worker for another response.
    const deadline = AbortSignal.timeout(2000);
    while ((await (await fetch(new URL('/health', base), { signal: deadline })).json()).busy) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const json = await (await responses('fixture')).json();
    assert.equal(json.object, 'response');
    assert.equal(json.output[0].content[0].text, 'fixture reply');
    assert.equal(json.status, 'completed');
    await replacementChecks(root, auth.key, profiles, bridgeRequest, sessionSocket);
  } finally {
    for (const key of profiles) {
      try { await (await bridgeRequest(key, '/retire', { method: 'POST', signal: AbortSignal.timeout(2000) })).text(); }
      catch (error) { if (error.signIn !== 'expired') throw error; }
    }
  }
}

async function replacementChecks(root, first, profiles, bridgeRequest, sessionSocket) {
  const registry = join(homedir(), '.novadesk-xipu');
  if (process.platform !== 'win32') assert.equal((await lstat(registry)).mode & 0o777, 0o700);
  const health = async key => (await bridgeRequest(key, '/health', { signal: AbortSignal.timeout(1500) })).json();
  async function login(env = {}) {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), 'fixture-login', root], {
      env: { ...process.env, ...env }, windowsHide: true, timeout: 15000
    });
    const result = JSON.parse(stdout);
    if (result.type === 'success') profiles.add(result.key);
    return result;
  }

  assert.equal((await login({ XIPU_FIXTURE_REJECT: '1' })).type, 'failed');
  assert.equal((await health(first)).ok, true);
  // Kill the JS lock owner while the native helper is waiting on its stdin.
  const owner = spawn(process.execPath, [fileURLToPath(import.meta.url), 'fixture-lock', root], {
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
  });
  const exited = once(owner, 'exit');
  try {
    assert.equal(String((await once(owner.stdout, 'data', { signal: AbortSignal.timeout(5000) }))[0]).trim(), 'locked');
    assert.match((await login()).error, /in progress/);
    await writeFile(join(registry, '.pending-fixture'), '{');
  } finally {
    owner.kill('SIGKILL');
    await exited;
  }
  const { withSessionLock } = await import(pathToFileURL(join(root, 'transport.mjs')));
  for (let attempt = 0; ; attempt++) {
    try { await withSessionLock(() => {}); break; }
    catch (error) { if (attempt === 30 || !/in progress/.test(error.message)) throw error; }
    await delay(20);
  }
  const started = join(root, 'started'), release = join(root, 'release');
  const pending = login({ XIPU_FIXTURE_STARTED: started, XIPU_FIXTURE_RELEASE: release });
  let next;
  try {
    for (let i = 0; !existsSync(started) && i < 300; i++) await delay(20);
    assert.ok(existsSync(started));
    const overlap = await login();
    assert.equal(overlap.type, 'failed');
    assert.match(overlap.error, /sign-in is in progress/);
    assert.equal((await health(first)).ok, true);
  } finally {
    await writeFile(release, '');
    next = await pending;
  }
  assert.equal(next.type, 'success', next.error);
  await assert.rejects(health(first), { signIn: 'expired' });
  assert.equal((await health(next.key)).ok, true);

  // A pre-upgrade session has no local marker. The scoped NovaDesk account supplies its key.
  await rm(join(registry, next.key));
  const migrated = await login({ XIPU_FIXTURE_HOST_KEY: next.key,
    ...(process.platform === 'linux' && { XIPU_FIXTURE_NO_PROC: '1' }) });
  assert.equal(migrated.type, 'success', migrated.error);
  await assert.rejects(health(next.key), { signIn: 'expired' });

  const refusing = randomUUID();
  const server = http.createServer((req, res) => { res.writeHead(req.url === '/retire' ? 503 : 200); res.end(); });
  server.listen(sessionSocket(refusing));
  await once(server, 'listening');
  if (process.platform === 'linux') await chmod(sessionSocket(refusing), 0o600);
  try {
    const failed = await login({ XIPU_FIXTURE_HOST_KEY: refusing, XIPU_FIXTURE_STARTED: started });
    assert.equal(failed.type, 'failed');
    assert.match(failed.error, /retirement/);
    const candidate = JSON.parse(await readFile(started, 'utf8'));
    await assert.rejects(health(candidate.profile), { signIn: 'expired' });
    assert.throws(() => process.kill(candidate.pid, 0), { code: 'ESRCH' });
    assert.equal((await health(migrated.key)).ok, true);
    assert.deepEqual((await readdir(registry)).sort(), [migrated.key, 'login.lock', '.pending-fixture'].sort());

    // An interrupted login can leave an extra record alongside NovaDesk's working account.
    const extra = join(registry, refusing);
    await copyFile(join(registry, migrated.key), extra);
    try {
      const retry = await login({ XIPU_FIXTURE_HOST_KEY: migrated.key });
      assert.equal(retry.type, 'failed');
      assert.match(retry.error, /retirement/);
      assert.equal((await health(migrated.key)).ok, true);
    } finally {
      await rm(extra, { force: true });
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  // Lose the retire acknowledgement, then allow one health probe before the listener closes.
  // Abort after commit has started. The new companion must remain available.
  const controller = new AbortController();
  let probes = 0;
  const delayed = http.createServer((req, res) => {
    if (req.url === '/retire') {
      controller.abort();
      req.socket.destroy();
    } else {
      probes++;
      res.end('{}');
      delayed.close();
    }
  });
  delayed.listen(sessionSocket(refusing));
  await once(delayed, 'listening');
  if (process.platform === 'linux') await chmod(sessionSocket(refusing), 0o600);
  try {
    const { default: plugin } = await import(pathToFileURL(join(root, 'index.mjs')));
    const hooks = await plugin({ client: { auth: { lock(_opts, fn) { return fn({ type: 'api', key: refusing }); } } } });
    const attempt = await hooks.auth.methods[0].authorize();
    const result = await attempt.callback(undefined, { signal: controller.signal });
    assert.equal(result.type, 'success', result.error);
    profiles.add(result.key);
    assert.equal(probes, 1);
    assert.equal(controller.signal.aborted, true);
    assert.equal((await health(result.key)).ok, true);
    await assert.rejects(health(migrated.key), { signIn: 'expired' });
  } finally {
    if (delayed.listening) await new Promise(resolve => delayed.close(resolve));
  }

  if (process.platform === 'linux') {
    const cacheA = join(root, 'old cache a'), cacheB = join(root, 'cache-b'), cacheC = join(root, 'cache-c');
    const exact = (key, cache, retire = false) => bridgeRequest(key, retire ? '/retire' : '/health', {
      method: retire ? 'POST' : 'GET', signal: AbortSignal.timeout(1500)
    }, cache);
    const a = await login({ XDG_CACHE_HOME: cacheA });
    assert.equal(a.type, 'success', a.error);
    let decoyConnections = 0;
    const decoy = createServer(socket => { decoyConnections++; socket.destroy(); });
    let b, c;
    try {
      const socket = sessionSocket(a.key, 'linux', homedir(), { XDG_CACHE_HOME: cacheA });
      assert.notEqual(socket, sessionSocket(a.key, 'linux', homedir(), { XDG_CACHE_HOME: cacheB }));
      assert.equal((await exact(a.key, cacheA)).status, 200);
      const unrelated = join(root, 'other');
      await mkdir(unrelated, { mode: 0o700 });
      const decoyPath = join(unrelated, a.key + '.sock');
      decoy.listen(decoyPath);
      await once(decoy, 'listening');
      await chmod(decoyPath, 0o600);
      // Emulate the old plugin: a real live socket, a host key, no cache metadata or registry entry.
      await rm(join(registry, a.key));
      const migrate = { XDG_CACHE_HOME: cacheB, XIPU_FIXTURE_HOST_KEY: a.key };
      const blocked = await login({ ...migrate, XIPU_FIXTURE_NO_PROC: '1' });
      assert.equal(blocked.type, 'failed');
      assert.match(blocked.error, /previous Linux XIPU session/);
      assert.ok(!blocked.error.includes(a.key));
      assert.equal((await exact(a.key, cacheA)).status, 200);
      for (const [path, unsafeMode, privateMode] of [[socket, 0o666, 0o600], [dirname(socket), 0o755, 0o700]]) {
        await chmod(path, unsafeMode);
        try {
          const unsafe = await login(migrate);
          assert.equal(unsafe.type, 'failed');
          assert.match(unsafe.error, /private Linux XIPU session endpoint/);
          assert.ok(!unsafe.error.includes(a.key));
        } finally { await chmod(path, privateMode); }
        assert.equal((await exact(a.key, cacheA)).status, 200);
      }
      b = await login(migrate);
      assert.equal(b.type, 'success', b.error);
      assert.equal(decoyConnections, 0, 'migration must never connect to unrelated listeners');
      await assert.rejects(exact(a.key, cacheA), { signIn: 'expired' });
      assert.equal((await exact(b.key, cacheB)).status, 200);
      assert.equal(b.metadata.linuxCache, cacheB);
      // A fresh gateway with a third cache must use the scope returned by the CLI.
      const client = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), 'fixture-gateway', root], {
        env: { ...process.env, XDG_CACHE_HOME: cacheC, XIPU_FIXTURE_ACCOUNT: JSON.stringify(b) }, timeout: 5000
      });
      assert.equal(client.stdout.trim(), 'passed');
      c = await login({ XDG_CACHE_HOME: cacheC });
      assert.equal(c.type, 'success', c.error);
      await assert.rejects(exact(b.key, cacheB), { signIn: 'expired' });
    } finally {
      if (decoy.listening) await new Promise(resolve => decoy.close(resolve));
      for (const [key, cache] of [[a.key, cacheA], [b?.key, cacheB], [c?.key, cacheC]]) {
        if (key) await exact(key, cache, true).catch(error => { if (error.signIn !== 'expired') throw error; });
      }
    }
  }
}

if (process.argv[2] === 'fixture-client') {
  await tryProvider(process.argv[3]);
} else if (process.argv[2] === 'fixture-lock') {
  const { withSessionLock } = await import(pathToFileURL(join(process.argv[3], 'transport.mjs')));
  await withSessionLock(async () => { console.log('locked'); await new Promise(() => {}); });
} else if (process.argv[2] === 'fixture-login') {
  if (process.env.XIPU_FIXTURE_NO_PROC) {
    const read = fs.readFile;
    fs.readFile = (path, ...args) => path === '/proc/net/unix'
      ? Promise.reject(Object.assign(new Error('fixture'), { code: 'EACCES' })) : read(path, ...args);
    syncBuiltinESMExports();
  }
  const { default: plugin } = await import(pathToFileURL(join(process.argv[3], 'index.mjs')));
  const key = process.env.XIPU_FIXTURE_HOST_KEY;
  const hooks = await plugin(key ? { client: { auth: { lock(opts, fn) {
    assert.equal(opts.path.id, 'xipu-ai');
    return fn({ type: 'api', key });
  } } } } : {});
  const method = hooks.auth.methods[process.env.XIPU_FIXTURE_REJECT ? 1 : 0];
  console.log(JSON.stringify(await (await method.authorize()).callback(undefined, { signal: AbortSignal.timeout(10000) })));
} else if (process.argv[2] === 'fixture-gateway') {
  const { default: plugin } = await import(pathToFileURL(join(process.argv[3], 'index.mjs')));
  const auth = { ...JSON.parse(process.env.XIPU_FIXTURE_ACCOUNT), type: 'api' };
  const hooks = await plugin();
  const models = await hooks.provider.models({}, { auth });
  assert.ok(models.fixture);
  assert.equal(models[Symbol.for('novadesk.fellBack')], undefined);
  const { fetch } = await hooks.auth.loader(() => auth);
  const response = await fetch(models.fixture.api.url + '/responses', {
    method: 'POST', body: JSON.stringify({ model: 'fixture', input: 'fixture' })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).output[0].content[0].text, 'fixture reply');
  auth.metadata.linuxCache = 'relative';
  await assert.rejects(hooks.provider.models({}, { auth }), /Invalid Linux XIPU session cache/);
  console.log('passed');
} else {
  test('provider model discovery, chat and stateless Responses through native IPC', {
    skip: !existsSync(join(source, native)) && 'Build the companion with npm run build first.'
  }, async () => {
    const root = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'xi-'));
    try {
      const binary = join(root, native);
      await mkdir(dirname(binary), { recursive: true });
      await copyFile(join(source, native), binary);
      for (const file of ['index.mjs', 'transport.mjs', 'sessions.mjs']) await copyFile(join(source, file), join(root, file));
      await mkdir(join(root, 'browser'));
      const worker = process.platform === 'darwin' ? join(dirname(binary), 'Catalog') : join(root, 'browser/chromium.mjs');
      await writeFile(worker, fakeBrowser, { mode: 0o755 });
      await writeFile(join(dirname(binary), 'node-path.txt'), process.execPath);
      const home = process.platform === 'win32' ? root : join(root, '长'.repeat(34));
      const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'fixture-client', root], {
        timeout: 45_000, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: join(home, 'cache'),
          NOVADESK_XIPU_CONFIG_DIR: join(root, 'settings'), NOVADESK_XIPU_NODE: '' }
      });
      if (run.error) throw run.error;
      assert.equal(run.status, 0, run.stderr);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
    }
  });
}
