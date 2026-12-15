import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as service from './service.js';
import { superviseService } from './plugin.js';

const cleanups = [];
const tokens = new Map();
const fetch = (url, options = {}) => globalThis.fetch(url, {
  ...options, headers: { 'x-audit-token': tokens.get(new URL(url).origin) || '', ...options.headers },
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function withEnv(key, value, action) {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key]; else process.env[key] = value;
  try { return await action(); }
  finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; }
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'model-audit-test-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'data'));
  const legacyRoot = join(root, 'legacy');
  await mkdir(legacyRoot);
  return { root, legacyRoot };
}

async function start(options = {}) {
  const paths = options.root ? { root: options.root } : await fixture();
  const server = await service.startService({ root: paths.root, port: 0, ...options });
  cleanups.push(() => server.stop(true));
  const url = `http://127.0.0.1:${server.port}`;
  const html = await (await globalThis.fetch(url)).text();
  const match = html.match(/window\.__AUDIT_TOKEN__=("[a-f0-9]+")/);
  if (match) tokens.set(url, JSON.parse(match[1]));
  cleanups.push(() => tokens.delete(url));
  return { ...paths, server, url };
}

describe('settings contract', () => {
  test('fills Python defaults while preserving valid boundaries', () => {
    expect(service.validateSettings({})).toEqual({
      intervalHours: 24, jitterMinutes: 60, dailyRequestLimit: 4000,
      alpha: 0.01, autoDisable: false, consecutiveRequired: 2,
      gatewayUrl: 'http://127.0.0.1:3425/v1', novadeskCli: 'novadesk', usageFile: '',
      modelPairs: [],
      sampling: { temperature: 1, topP: 1, maxTokens: 96, reasoningEffort: 'low', thinking: true },
      notifications: { type: 'none', url: '', secretEnv: '' },
    });
    expect(service.validateSettings({ intervalHours: 1, jitterMinutes: 0, dailyRequestLimit: 0, alpha: 0.001, consecutiveRequired: 2, autoDisable: true }).autoDisable).toBe(true);
    expect(service.validateSettings({ intervalHours: 168, jitterMinutes: 240, dailyRequestLimit: 4000, alpha: 0.1, consecutiveRequired: 10 }).dailyRequestLimit).toBe(4000);
  });

  test('accepts the Python sampling boundaries', () => {
    for (const [topP, maxTokens, reasoningEffort] of [
      [0.000001, 1, 'none'], [1, 8192, 'high'], [1, 96, 'low'], [1, 96, 'medium'],
    ]) {
      const sampling = { topP, maxTokens, reasoningEffort };
      expect(service.validateSettings({ sampling }).sampling).toMatchObject(sampling);
    }
  });

  test.each([
    ['intervalHours', 0], ['intervalHours', 169], ['intervalHours', '24'],
    ['jitterMinutes', -1], ['jitterMinutes', 241], ['jitterMinutes', 0.5],
    ['dailyRequestLimit', -1], ['dailyRequestLimit', 4001], ['dailyRequestLimit', 1.5],
    ['alpha', 0], ['alpha', 0.101], ['alpha', NaN],
    ['consecutiveRequired', 1], ['consecutiveRequired', 11], ['consecutiveRequired', 2.5],
    ['autoDisable', 'false'], ['autoDisable', 0], ['intervalHours', null],
    ['unknownSetting', 1], ['gatewayUrl', 'ftp://example.test'],
    ['gatewayUrl', 'http://user:fake@localhost/v1'], ['novadeskCli', ''], ['usageFile', 0],
    ['modelPairs', {}], ['modelPairs', [{ model: '-flag/fake', reference: 'fake/base' }]],
    ['modelPairs', [{ model: 'fake/test' }]], ['sampling', null], ['sampling', { temperature: 2.1 }],
    ['sampling', { topP: -0.1 }], ['sampling', { topP: 0 }], ['sampling', { topP: 1.01 }],
    ['sampling', { maxTokens: 0 }], ['sampling', { maxTokens: 8193 }], ['sampling', { maxTokens: 1.5 }],
    ['sampling', { thinking: 1 }], ['sampling', { reasoningEffort: 'minimal' }],
    ['sampling', { reasoningEffort: 'xhigh' }], ['sampling', { reasoningEffort: 'unknown' }], ['notifications', { type: 'email' }],
    ['notifications', { type: 'bark', url: 'https://example.test/push' }],
    ['notifications', { type: 'webhook' }], ['notifications', { secretEnv: 'fake-secret-value' }],
    ['notifications', { secret: 'input' }], ['notifications', { url: 'https://example.test/?token=fake' }],
  ])('rejects %s = %p', (key, value) => {
    expect(() => service.validateSettings({ [key]: value })).toThrow();
  });
  for (const value of [null, [], 'settings']) {
    test(`rejects non-object settings ${JSON.stringify(value)}`, () => {
      expect(() => service.validateSettings(value)).toThrow();
    });
  }
});

test('GET reads files, preserves arbitrary history fields, counts requests and reads legacy without writing it', async () => {
  const { root, legacyRoot } = await fixture();
  const { url } = await withEnv('NOVADESK_MODEL_AUDIT_LEGACY_DIR', legacyRoot, () => start({ root }));
  const day = new Date().toISOString();
  const history = { ts: day, model: 'target/model', reference: 'reference/model', equality: { p_value: 0.002 }, future: { nested: ['retained'] } };
  await writeFile(join(root, 'data/state.json'), JSON.stringify({ running: true, nextRun: day, lastError: null }));
  await writeFile(join(root, 'data/history.jsonl'), JSON.stringify(history) + '\n{partial');
  await writeFile(join(root, 'data/settings.json'), '{"alpha":0.02}');
  await writeFile(join(root, 'data/requests.jsonl'), [
    { event: 'sent', ts: day, model: 'target/model', runId: 'current' },
    { event: 'response', ts: day, requested: 'target/model', response_model: 'claimed/model', runId: 'current', status: 200, prompt_tokens: 12, completion_tokens: 4 },
    { event: 'sent', ts: '2000-01-01T00:00:00Z', model: 'old/model', runId: 'old' },
    { event: 'response', ts: '2000-01-01T00:00:00Z', requested: 'old/model', runId: 'old', status: 200, prompt_tokens: 5, completion_tokens: 3 },
  ].map(JSON.stringify).join('\n') + '\n');
  const legacy = '{"provider_disabled":false}';
  await writeFile(join(legacyRoot, 'state.json'), legacy);
  await writeFile(join(legacyRoot, 'log.jsonl'), '{"verdict":"ok","probe_index":3}\n');
  const response = await fetch(url + '/api/state');
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.state).toMatchObject({ running: true, nextRun: day, lastError: null });
  expect(body.settings.alpha).toBe(0.02);
  expect(body.history).toEqual([history]);
  expect(body.requests.total).toMatchObject({ requests: 2, inputTokens: 17, outputTokens: 7, tokens: 24 });
  expect(body.requests.today).toMatchObject({ requests: 1, tokens: 16 });
  expect(body.requests.routes[0]).toMatchObject({ model: 'target/model', requests: 1, tokens: 16 });
  expect(body.requests.total.responses).toBe(2);
  expect(body.warnings.length).toBe(1);
  expect(body.legacy.state).toEqual({ provider_disabled: false });
  expect(body.legacy.history[0].probe_index).toBe(3);
  expect(await readFile(join(legacyRoot, 'state.json'), 'utf8')).toBe(legacy);
});

test('GET with missing files is empty and does not create data', async () => {
  const { root, legacyRoot, url } = await withEnv('NOVADESK_MODEL_AUDIT_LEGACY_DIR', undefined, () => start());
  await writeFile(join(legacyRoot, 'state.json'), '{invalid');
  const result = await (await fetch(url + '/api/state')).json();
  expect(result.history).toEqual([]);
  expect(result.legacy).toEqual({ enabled: false, state: {}, history: [] });
  expect(result.state.running).toBe(false);
  expect(result.settings.dailyRequestLimit).toBe(4000);
  expect(result.requests.total.requests).toBe(0);
  expect(await readdir(join(root, 'data'))).toEqual([]);
});

test('settings POST validates before atomically replacing settings and preserves unspecified values', async () => {
  const { root, url } = await start();
  await writeFile(join(root, 'data/settings.json'), '{"alpha":0.02,"autoDisable":true}');
  const post = body => fetch(url + '/api/settings', { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body });
  expect((await post('{"intervalHours":0}')).status).toBe(400);
  expect(await readFile(join(root, 'data/settings.json'), 'utf8')).toBe('{"alpha":0.02,"autoDisable":true}');
  expect((await post('{broken')).status).toBe(400);
  const malformed = await post('{"sampling":{"UNTRUSTED_PAYLOAD":"fake"}');
  expect(malformed.status).toBe(400);
  expect(await malformed.text()).not.toContain('UNTRUSTED_PAYLOAD');
  const saved = await post(JSON.stringify({
    intervalHours: 48, modelPairs: [{ model: 'fake/test', reference: 'other/org/base' }],
    sampling: { topP: 0.5 }, notifications: { type: 'webhook', url: 'https://example.test/hook', secretEnv: 'AUDIT_TEST_SECRET' },
  }));
  expect(saved.status).toBe(200);
  expect(JSON.parse(await readFile(join(root, 'data/settings.json'), 'utf8'))).toMatchObject({ intervalHours: 48, alpha: 0.02, autoDisable: true });
  const updated = await post('{"sampling":{"maxTokens":128}}');
  expect((await updated.json()).settings).toMatchObject({
    modelPairs: [{ model: 'fake/test', reference: 'other/org/base' }],
    sampling: { topP: 0.5, maxTokens: 128, temperature: 1, thinking: true },
    notifications: { type: 'webhook', url: 'https://example.test/hook', secretEnv: 'AUDIT_TEST_SECRET' },
  });
  expect(await readdir(join(root, 'data'))).toEqual(['settings.json']);
});

test('sent events without responses still consume budget; response events only count their token usage', () => {
  const now = new Date().toISOString();
  expect(service.requestStats([
    { event: 'sent', ts: now, model: 'a' },
    { event: 'sent', ts: now, model: 'a' },
    { event: 'response', ts: now, requested: 'a', status: 500, prompt_tokens: 0, completion_tokens: 0 },
  ]).total).toMatchObject({ requests: 2, responses: 1, tokens: 0, failed: 1 });
});

test('daily request counts roll over at system-local midnight', async () => {
  await withEnv('TZ', 'America/Los_Angeles', () => {
    const clock = spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-11T09:00:00Z'));
    try {
      const stats = service.requestStats([
        { event: 'sent', ts: '2026-12-11T07:59:59Z', model: 'fake/test' },
        { event: 'sent', ts: '2026-12-11T08:00:00Z', model: 'fake/test' },
      ]);
      expect(stats.day).toBe('2026-12-11');
      expect(stats.today.requests).toBe(1);
      expect(stats.total.requests).toBe(2);
    } finally { clock.mockRestore(); }
  });
});

test('saving settings leaves Python running state and model streaks untouched', async () => {
  const { root, url } = await start();
  const original = '{"running":true,"nextRun":"2030-01-01T00:00:00+08:00","models":{"a":{"streak":2}}}';
  await writeFile(join(root, 'data/state.json'), original);
  const response = await fetch(url + '/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"intervalHours":12}' });
  expect(response.status).toBe(200);
  expect(await readFile(join(root, 'data/state.json'), 'utf8')).toBe(original);
});

test('host and origin guards reject cross-site reads and writes without wildcard CORS', async () => {
  const { url, server } = await start();
  for (const headers of [{ host: 'attacker.test' }, { origin: 'https://attacker.test' }, { origin: 'http://localhost:1' }]) {
    const response = await fetch(url + '/api/settings', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  }
  for (const origin of ['null', url, `http://localhost:${server.port}`]) {
    const response = await fetch(url + '/api/state', { headers: { origin } });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
  }
  expect((await fetch(url + '/api/state')).headers.get('access-control-allow-origin')).toBeNull();
});

test('all API reads and writes require the token, even from opaque sandbox origins', async () => {
  const { url, root } = await start();
  for (const method of ['GET', 'POST']) {
    for (const origin of ['null', 'https://attacker.test']) {
      const response = await globalThis.fetch(url + (method === 'GET' ? '/api/state' : '/api/settings'), {
        method, headers: { origin, 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}),
      });
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain(tokens.get(url));
    }
  }
  expect((await fetch(url + '/api/state', { headers: { 'x-audit-token': 'wrong', origin: 'null' } })).status).toBe(401);
  expect((await fetch(url + '/api/settings', { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: '{"alpha":0.03}' })).status).toBe(200);
  expect(JSON.parse(await readFile(join(root, 'data/settings.json'), 'utf8')).alpha).toBe(0.03);
  const html = await globalThis.fetch(url + '/', { headers: { origin: 'null' } });
  expect(html.headers.get('access-control-allow-origin')).toBeNull();
  expect((await html.text()).includes('window.__AUDIT_TOKEN__=')).toBe(true);
  const preflight = await globalThis.fetch(url + '/api/state', { method: 'OPTIONS', headers: { origin: 'null', 'access-control-request-headers': 'x-audit-token' } });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-headers').toLowerCase()).toContain('x-audit-token');
});

test('ephemeral port never launches scheduler; run returns 202 and refuses another local run', async () => {
  const { EventEmitter } = await import('node:events');
  const launches = [];
  const child = new EventEmitter();
  child.kill = () => {};
  const { url } = await start({ launch: async (...args) => { launches.push(args); return child; } });
  expect(launches).toEqual([]);
  expect((await fetch(url + '/api/run', { method: 'POST' })).status).toBe(202);
  expect(launches[0][0]).toBe('run');
  expect((await fetch(url + '/api/run', { method: 'POST' })).status).toBe(409);
  expect((await (await fetch(url + '/api/state')).json()).state.running).toBe(true);
  child.emit('exit', 0, null);
  expect((await (await fetch(url + '/api/state')).json()).state.running).toBe(false);
});

test('failed Python launch reports failure rather than accepting a nonexistent run', async () => {
  const { url } = await start({ launch: async () => { throw new Error('Python unavailable'); } });
  expect((await fetch(url + '/api/run', { method: 'POST' })).status).toBe(503);
  expect((await (await fetch(url + '/api/state')).json()).state.lastError).toContain('Python');
  expect((await (await fetch(url + '/api/state')).text())).not.toContain('Python unavailable');
});

test('stopping service terminates its child process without calling Python', async () => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  let child;
  const { server, url } = await start({ launch: async () => {
    child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
    await once(child, 'spawn');
    return child;
  } });
  expect((await fetch(url + '/api/run', { method: 'POST' })).status).toBe(202);
  const exited = once(child, 'exit');
  server.stop(true);
  await exited;
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
});

test('malformed saved settings is visible, never silently reset', async () => {
  const { root, url } = await start();
  await writeFile(join(root, 'data/settings.json'), '{broken');
  expect((await fetch(url + '/api/state')).status).toBe(500);
  expect((await fetch(url + '/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(500);
  expect(await readFile(join(root, 'data/settings.json'), 'utf8')).toBe('{broken');
});

test('serves dashboard and rejects unknown routes', async () => {
  const { url } = await start();
  const response = await fetch(url + '/');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/html');
  expect((await response.text()).includes('模型一致性巡检')).toBe(true);
  expect((await fetch(url + '/not-found')).status).toBe(404);
});

test('a fixed options port only starts the scheduler when it matches the production environment port', async () => {
  const { EventEmitter } = await import('node:events');
  const { root, server } = await start();
  const port = server.port;
  server.stop(true);
  expect(port).not.toBe(service.PORT);
  const launches = [];
  const launch = async mode => {
    launches.push(mode);
    const child = new EventEmitter();
    child.kill = () => {};
    return child;
  };

  await withEnv('NOVADESK_MODEL_AUDIT_MODE', undefined, async () => {
    await withEnv('NOVADESK_MODEL_AUDIT_PORT', undefined, async () => {
      const temporary = await service.startService({ root, port, launch });
      temporary.stop();
      expect(launches).toEqual([]);
    });
    await withEnv('NOVADESK_MODEL_AUDIT_PORT', String(port), async () => {
      const production = await service.startService({ root, port, launch });
      production.stop();
      expect(launches).toEqual(['daemon']);
    });
  });
});

test('replacement host takes over after the attached service exits', async () => {
  const { root, legacyRoot, server, url } = await start();
  let launches = 0;
  const supervisor = await withEnv('NOVADESK_MODEL_AUDIT_PORT', String(server.port), () =>
    superviseService({ mode: 'no-scheduler',
      root, legacyRoot, launch: () => { launches++; throw new Error('scheduler must not start'); },
    }, 25));
  cleanups.push(() => supervisor.close());
  server.stop(true);
  const deadline = Date.now() + 2000;
  let recovered = false;
  while (Date.now() < deadline && !recovered) {
    await Bun.sleep(25);
    recovered = await globalThis.fetch(url + '/health').then(r => r.ok).catch(() => false);
  }
  expect(recovered).toBe(true);
  expect(launches).toBe(0);
});
