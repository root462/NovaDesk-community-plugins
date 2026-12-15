import assert from 'node:assert/strict';
import test from 'node:test';

import { createService, TOKEN_HEADER } from '../plugin/service.mjs';

function fakeHud(overrides = {}) {
  let settings = { width: 340, height: 150, opacity: 0.9, alwaysOnTop: true, clickThrough: false, windowHidden: false };
  return {
    status: () => ({
      running: true,
      pid: 4242,
      version: '0.2.0',
      heartbeatAgeMs: 1200,
      quitByUser: false,
      settings,
      exe: { path: 'E:\\hud\\NovaDesk HUD.exe', source: 'fallback' },
      controlSeq: 3,
    }),
    readSettings: () => settings,
    start: async () => ({ started: false, alreadyRunning: true }),
    stop: async () => ({ stopped: true }),
    restart: async () => ({ restarted: true }),
    window: async (action) => ({ ok: true, action }),
    configure: async (patch) => {
      settings = { ...settings, ...patch };
      return { ok: true, settings };
    },
    resetPosition: async () => ({ ok: true }),
    ...overrides,
  };
}

async function startService(t, options = {}) {
  const collector = {
    snapshot: {
      ts: 1000,
      online: true,
      stale: false,
      realtime: { total: 12.5, sampled: 2 },
      avg5m: 88.1,
      today: { tokens: 1234, cost: 0.5, unpriced: 1, cacheHit: 0.8 },
      cache7d: 0.7,
      concurrency: { running: 1, waiting: 0 },
    },
  };
  const service = createService({
    hud: options.hud ?? fakeHud(),
    collector,
    now: () => 2000,
  });
  const { port } = await service.listen(0);
  t.after(() => service.close());
  return { base: `http://127.0.0.1:${port}`, service, token: service.token };
}

test('服务页给出可被 NovaDesk 窗口嵌套的 CSP', async (t) => {
  const { base } = await startService(t);
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors[^;]*'self' wails: http:\/\/wails\.localhost/);
  assert.doesNotMatch(csp, /frame-ancestors[^;]*\*/);
  assert.match(csp, /connect-src 'self'/);
  const html = await res.text();
  assert.match(html, /NovaDesk HUD/);
});

test('NovaDesk web 的沙盒页拿到 CORS 放行', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/status', { headers: { Origin: 'null', [TOKEN_HEADER]: token } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'null');
  const preflight = await fetch(base + '/api/config', {
    method: 'OPTIONS',
    headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
  const evil = await fetch(base + '/api/status', {
    headers: { Origin: 'https://evil.example', [TOKEN_HEADER]: token },
  });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
});

test('Wails 窗口的 origin（wails.localhost）GET 与 POST 放行并回声 ACAO', async (t) => {
  const { base, token } = await startService(t);
  const origin = 'http://wails.localhost';
  const status = await fetch(base + '/api/status', { headers: { Origin: origin, [TOKEN_HEADER]: token } });
  assert.equal(status.status, 200);
  assert.equal(status.headers.get('access-control-allow-origin'), origin);
  assert.equal(status.headers.get('vary'), 'Origin');

  const action = await fetch(base + '/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, [TOKEN_HEADER]: token },
    body: JSON.stringify({ action: 'restart' }),
  });
  assert.equal(action.status, 200);
  assert.equal(action.headers.get('access-control-allow-origin'), origin);
  assert.equal((await action.json()).restarted, true);

  const config = await fetch(base + '/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://wails.localhost', [TOKEN_HEADER]: token },
    body: JSON.stringify({ patch: { opacity: 0.85 } }),
  });
  assert.equal(config.status, 200);
  assert.equal(config.headers.get('access-control-allow-origin'), 'https://wails.localhost');

  const preflight = await fetch(base + '/api/action', {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
});

test('Origin: null 的 POST 放行并回声 ACAO', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'null', [TOKEN_HEADER]: token },
    body: JSON.stringify({ action: 'toggle' }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'null');
  assert.equal(res.headers.get('vary'), 'Origin');
});

test('/api/status 返回 HUD 状态与快照', async (t) => {
  const { base, token } = await startService(t);
  const status = await (await fetch(base + '/api/status', { headers: { [TOKEN_HEADER]: token } })).json();
  assert.equal(status.running, true);
  assert.equal(status.pid, 4242);
  assert.equal(status.settings.width, 340);
  assert.equal(status.snapshot.avg5m, 88.1);
  assert.equal(status.ts, 2000);
});

test('/api/action 分发启停与窗口操作', async (t) => {
  const calls = [];
  const hud = fakeHud({
    start: async () => {
      calls.push('start');
      return { started: true };
    },
    window: async (action) => {
      calls.push(action);
      return { ok: true, action };
    },
  });
  const { base, token } = await startService(t, { hud });
  const post = (body) =>
    fetch(base + '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: token },
      body: JSON.stringify(body),
    });
  assert.equal((await (await post({ action: 'start' })).json()).started, true);
  assert.equal((await (await post({ action: 'toggle' })).json()).action, 'toggle');
  assert.deepEqual(calls, ['start', 'toggle']);
  assert.equal((await post({ action: 'nope' })).status, 400);
});

test('/api/config 接受 {patch} 与原样字段', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: token },
    body: JSON.stringify({ patch: { opacity: 0.5, width: 380 } }),
  });
  const body = await res.json();
  assert.equal(body.settings.opacity, 0.5);
  assert.equal(body.settings.width, 380);
});

test('未知路径返回 404 JSON', async (t) => {
  const { base } = await startService(t);
  const res = await fetch(base + '/nope');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'not found');
});

test('拒绝非 JSON 的 POST（防跨站表单）', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', [TOKEN_HEADER]: token },
    body: 'action=stop',
  });
  assert.equal(res.status, 415);
});

test('拒绝跨站 Origin 的 POST', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', [TOKEN_HEADER]: token },
    body: JSON.stringify({ action: 'start' }),
  });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal((await res.json()).error, 'cross-origin refused');
});
