// 控制服务的安全边界（对应市场 PR #2388 的评审意见）：
// 每进程令牌 + 来源收紧，避免任意网页用 sandboxed iframe 读取用量/费用并调用控制接口。

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import {
  createService,
  generateToken,
  isAcceptedOrigin,
  isAllowedOrigin,
  tokenMatches,
  TOKEN_HEADER,
} from '../plugin/service.mjs';

function fakeHud() {
  return {
    status: () => ({
      running: true,
      pid: 4242,
      version: '0.3.1',
      heartbeatAgeMs: 1200,
      settings: { width: 340, height: 150, opacity: 0.9 },
      exe: { path: null, source: 'none' },
      controlSeq: 1,
    }),
    readSettings: () => ({ width: 340, height: 150, opacity: 0.9 }),
    start: async () => ({ started: false, error: '未找到 HUD 可执行文件' }),
    stop: async () => ({ stopped: true }),
    restart: async () => ({ restarted: true }),
    window: async (action) => ({ ok: true, action }),
    configure: async (patch) => ({ ok: true, settings: patch }),
    resetPosition: async () => ({ ok: true }),
  };
}

async function startService(t) {
  const service = createService({
    hud: fakeHud(),
    collector: { snapshot: { ts: 1000, online: true } },
    now: () => 2000,
  });
  const { port } = await service.listen(0);
  t.after(() => service.close());
  return { base: `http://127.0.0.1:${port}`, port, token: service.token };
}

test('没有令牌的 /api/status 返回 403 JSON 且不回显 CORS', async (t) => {
  const { base } = await startService(t);
  const res = await fetch(base + '/api/status', { headers: { Origin: 'null' } });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal((await res.json()).error, 'missing or invalid token');
});

test('带令牌的 /api/status 返回 200', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/status', { headers: { [TOKEN_HEADER]: token } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.running, true);
  assert.equal(body.pid, 4242);
});

test('错误令牌同样被拒', async (t) => {
  const { base } = await startService(t);
  const res = await fetch(base + '/api/status', { headers: { [TOKEN_HEADER]: 'deadbeef' } });
  assert.equal(res.status, 403);
});

test('首页 HTML 内联令牌且不带任何 CORS 头', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal(res.headers.get('access-control-allow-methods'), null);
  assert.equal(res.headers.get('access-control-allow-headers'), null);
  const html = await res.text();
  assert.ok(html.includes('name="novadesk-hud-token"'));
  assert.ok(html.includes(`content="${token}"`));

  const ui = await fetch(base + '/ui.html');
  assert.ok((await ui.text()).includes(`content="${token}"`));
});

test('Origin: null 无令牌被拒，有令牌可用并回声 ACAO', async (t) => {
  const { base, token } = await startService(t);
  const denied = await fetch(base + '/api/status', { headers: { Origin: 'null' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);

  const allowed = await fetch(base + '/api/status', {
    headers: { Origin: 'null', [TOKEN_HEADER]: token },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'null');
});

test('外来 origin 不下发 ACAO，跨站请求即便带令牌也被拒', async (t) => {
  const { base, token } = await startService(t);
  const res = await fetch(base + '/api/status', {
    headers: { Origin: 'https://evil.example', [TOKEN_HEADER]: token },
  });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal((await res.json()).error, 'cross-origin refused');
});

test('只有服务自身精确 origin 拿到 ACAO，其它本机端口即便带令牌也被拒', async (t) => {
  const { base, port, token } = await startService(t);
  const own = await fetch(base + '/api/status', {
    headers: { Origin: `http://127.0.0.1:${port}`, [TOKEN_HEADER]: token },
  });
  assert.equal(own.headers.get('access-control-allow-origin'), `http://127.0.0.1:${port}`);

  const other = await fetch(base + '/api/status', {
    headers: { Origin: `http://127.0.0.1:${port + 1}`, [TOKEN_HEADER]: token },
  });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  assert.equal(other.status, 403);
  assert.equal((await other.json()).error, 'cross-origin refused');

  const otherHost = await fetch(base + '/api/status', {
    headers: { Origin: `http://localhost:${port + 1}`, [TOKEN_HEADER]: token },
  });
  assert.equal(otherHost.status, 403);
});

test('frame-ancestors 只允许 self、wails 与 wails.localhost', async (t) => {
  const { base } = await startService(t);
  const csp = (await fetch(base + '/')).headers.get('content-security-policy');
  const frameAncestors = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('frame-ancestors'));
  assert.ok(frameAncestors);
  const sources = frameAncestors.split(' ').slice(1).map((source) => source.replace(/'/g, ''));
  assert.deepEqual(sources.sort(), ['http://wails.localhost', 'self', 'wails:'].sort());
});

test('预检只对允许的 origin 回应，并放行令牌头', async (t) => {
  const { base } = await startService(t);
  const allowed = await fetch(base + '/api/action', {
    method: 'OPTIONS',
    headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(allowed.status, 204);
  const allowHeaders = allowed.headers.get('access-control-allow-headers');
  assert.ok(allowHeaders.includes('content-type'));
  assert.ok(allowHeaders.includes(TOKEN_HEADER));

  const denied = await fetch(base + '/api/action', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('Host 不是回环地址时拒绝（防 DNS rebinding）', async (t) => {
  const { base, token } = await startService(t);
  const { port } = new URL(base);
  const body = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: Number(port), path: '/api/status', headers: { Host: 'evil.example', [TOKEN_HEADER]: token } },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(body.status, 403);
  assert.equal(JSON.parse(body.text).error, 'bad host');
});

test('tokenMatches：长度不同、内容不同都判否，相同才通过', () => {
  const token = generateToken();
  assert.equal(tokenMatches(token, token), true);
  assert.equal(tokenMatches(token, token.slice(0, -1)), false);
  assert.equal(tokenMatches(token, token.slice(0, -1) + 'f'), false);
  assert.equal(tokenMatches(token, 'f'.repeat(token.length)), false);
  assert.equal(tokenMatches(token, undefined), false);
  assert.equal(tokenMatches(token, ''), false);
});

test('每个服务进程的令牌不同且足够长', async (t) => {
  const a = await startService(t);
  const b = await startService(t);
  assert.notEqual(a.token, b.token);
  assert.equal(a.token.length, 64);
});

test('origin 判定：白名单与本服务精确 origin 准入', () => {
  assert.equal(isAllowedOrigin('null', 3500), true);
  assert.equal(isAllowedOrigin('http://wails.localhost', 3500), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:3500', 3500), true);
  assert.equal(isAllowedOrigin('http://localhost:3500', 3500), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:3501', 3500), false);
  assert.equal(isAllowedOrigin('http://192.168.0.5:3500', 3500), false);
  assert.equal(isAllowedOrigin('https://evil.example', 3500), false);
  assert.equal(isAllowedOrigin('', 3500), false);

  // novadesk web 反代只在 Origin 缺失或 null 时转发，其它本机端口不放行。
  assert.equal(isAcceptedOrigin('http://127.0.0.1:3425', 3500), false);
  assert.equal(isAcceptedOrigin('http://localhost:3425', 3500), false);
  assert.equal(isAcceptedOrigin('http://127.0.0.1:3500', 3500), true);
  assert.equal(isAcceptedOrigin('http://localhost:3500', 3500), true);
  assert.equal(isAcceptedOrigin('null', 3500), true);
  assert.equal(isAcceptedOrigin('http://wails.localhost', 3500), true);
  assert.equal(isAcceptedOrigin('https://wails.localhost', 3500), true);
  assert.equal(isAcceptedOrigin('https://evil.example', 3500), false);
  assert.equal(isAcceptedOrigin('', 3500), true);
});
