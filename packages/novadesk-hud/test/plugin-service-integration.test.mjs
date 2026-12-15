// 真实 HTTP 探针：起真服务（真 ui.html + 假 hud/gateway），并用最小反代模拟
// novadesk web 的 _novadesk/service/ 转发，确认自定义令牌头能透传。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { createService, PLUGIN_BUILD, TOKEN_HEADER } from '../plugin/service.mjs';

function fakeHud() {
  let settings = { width: 340, height: 150, opacity: 0.9, alwaysOnTop: true, clickThrough: false };
  return {
    status: () => ({
      running: false,
      pid: null,
      version: '0.3.1',
      heartbeatAgeMs: null,
      settings,
      exe: { path: null, source: 'none' },
      controlSeq: 0,
    }),
    readSettings: () => settings,
    start: async () => ({ started: false, error: '未找到 HUD 可执行文件（已查 exePath、NOVADESK_HUD_EXE）' }),
    stop: async () => ({ stopped: true }),
    restart: async () => ({ restarted: false }),
    window: async (action) => ({ ok: true, action }),
    configure: async (patch) => {
      settings = { ...settings, ...patch };
      return { ok: true, settings };
    },
    resetPosition: async () => ({ ok: true }),
  };
}

async function startService(t) {
  const service = createService({
    hud: fakeHud(),
    collector: {
      snapshot: {
        ts: 1000,
        online: true,
        realtime: { total: 12.5, sampled: 2 },
        avg5m: 88.1,
        today: { tokens: 1234, cost: 0.5, unpriced: 1, cacheHit: 0.8 },
        cache7d: 0.7,
        concurrency: { running: 1, waiting: 0 },
      },
    },
    now: () => 2000,
  });
  const { port } = await service.listen(0);
  t.after(() => service.close());
  return { port, base: `http://127.0.0.1:${port}`, token: service.token };
}

/** 最小反代：模拟 NovaDesk 把 _novadesk/service/ 转发到插件服务。 */
async function startProxy(t, targetPort, { stripTokenHeader = false } = {}) {
  const server = http.createServer((req, res) => {
    const headers = { ...req.headers, host: `127.0.0.1:${targetPort}` };
    if (stripTokenHeader) delete headers[TOKEN_HEADER];
    const upstream = http.request(
      { host: '127.0.0.1', port: targetPort, path: req.url, method: req.method, headers },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on('error', () => {
      res.writeHead(502);
      res.end('bad gateway');
    });
    req.pipe(upstream);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port, base: `http://127.0.0.1:${port}` };
}

test('真实探针：页面拿到令牌后可以读写 API', async (t) => {
  const { base, token } = await startService(t);

  const page = await fetch(base + '/');
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.ok(html.includes(`content="${token}"`));
  assert.equal(page.headers.get('access-control-allow-origin'), null);

  const denied = await fetch(base + '/api/status');
  assert.equal(denied.status, 403);

  const status = await fetch(base + '/api/status', { headers: { [TOKEN_HEADER]: token } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).snapshot.avg5m, 88.1);

  const action = await fetch(base + '/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: token },
    body: JSON.stringify({ action: 'toggle' }),
  });
  assert.equal(action.status, 200);
  assert.equal((await action.json()).action, 'toggle');

  const config = await fetch(base + '/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: token },
    body: JSON.stringify({ patch: { opacity: 0.5 } }),
  });
  assert.equal(config.status, 200);
  assert.equal((await config.json()).settings.opacity, 0.5);
});

test('最小反代：自定义令牌头被透传后 API 仍可用', async (t) => {
  const { port, base, token } = await startService(t);
  const proxy = await startProxy(t, port);

  const page = await fetch(proxy.base + '/');
  const html = await page.text();
  assert.ok(html.includes(`content="${token}"`));

  const status = await fetch(proxy.base + '/api/status', {
    headers: { [TOKEN_HEADER]: token },
  });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).running, false);
});

test('最小反代：一旦剥掉令牌头就会 403（说明该头必须被转发）', async (t) => {
  const { port, token } = await startService(t);
  const proxy = await startProxy(t, port, { stripTokenHeader: true });
  const status = await fetch(proxy.base + '/api/status', {
    headers: { [TOKEN_HEADER]: token },
  });
  assert.equal(status.status, 403);
});

test('打包内容自检：ui.html 与令牌逻辑随包发布', () => {
  const pluginDir = path.join(import.meta.dirname, '..', 'plugin');
  const uiFile = path.join(pluginDir, 'ui.html');
  const html = fs.readFileSync(uiFile, 'utf8');
  assert.ok(html.includes('novadesk-hud-token'));
  assert.ok(html.includes('实时速率'));
  assert.ok(!html.includes('实时速率（估算）'));
  assert.equal((html.match(/data-view="/g) ?? []).length, 5);
  assert.ok(html.includes('id="avg-label"'));
  const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
  assert.equal(pkg.version, PLUGIN_BUILD);
  assert.ok(pkg.files.includes('ui.html'));
  assert.ok(pkg.files.includes('service.mjs'));
  assert.ok(fs.existsSync(path.join(pluginDir, 'service.mjs')));
});

test('ui.html 内联脚本：fetch 自动带上页面里的令牌', async () => {
  const pluginDir = path.join(import.meta.dirname, '..', 'plugin');
  const html = fs.readFileSync(path.join(pluginDir, 'ui.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 1);

  const token = 'a'.repeat(64);
  const elements = new Map();
  const element = () => ({
    textContent: '',
    className: '',
    value: '',
    checked: false,
    disabled: false,
    classList: { add() {}, remove() {} },
  });
  const calls = [];
  const sandbox = {
    document: {
      getElementById: (id) => {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
      },
      querySelector: (selector) =>
        selector.includes('novadesk-hud-token') ? { content: token } : null,
      querySelectorAll: () => [],
    },
    fetch: async (url, options = {}) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          running: false,
          pid: null,
          settings: { width: 340, height: 150, opacity: 0.9, alwaysOnTop: true, clickThrough: false },
          exe: { path: null, source: 'none' },
          snapshot: null,
        }),
      };
    },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    addEventListener: () => {},
    location: { reload: () => {} },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  await new Promise((resolve) => setImmediate(resolve));

  assert.ok(calls.length >= 1);
  const statusCall = calls.find((call) => call.url.includes('api/status'));
  assert.ok(statusCall);
  assert.equal(statusCall.options.headers[TOKEN_HEADER], token);
});

test('ui.html：403 时给出可读提示而不是静默失败', async () => {
  const pluginDir = path.join(import.meta.dirname, '..', 'plugin');
  const html = fs.readFileSync(path.join(pluginDir, 'ui.html'), 'utf8');
  assert.ok(html.includes('fatal'));
  assert.ok(/刷新页面|重启/.test(html));
});
