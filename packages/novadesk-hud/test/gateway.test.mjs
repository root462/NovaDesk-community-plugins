import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  resolveGateway,
  fetchJson,
  fetchTrace,
  fetchUsage,
  fetchRequests,
  fetchConcurrency,
  resetInflight,
} from '../src/gateway.mjs';

test('默认地址与无 key', () => {
  assert.deepEqual(resolveGateway({}), { base: 'http://127.0.0.1:3425', key: null });
});

test('NOVADESK_ADDR 的 0.0.0.0 前缀归一为 127.0.0.1', () => {
  assert.equal(resolveGateway({ NOVADESK_ADDR: '0.0.0.0:3425' }).base, 'http://127.0.0.1:3425');
});

test('NOVADESK_ADDR 的 [::] 前缀归一为 127.0.0.1', () => {
  assert.equal(resolveGateway({ NOVADESK_ADDR: '[::]:4000' }).base, 'http://127.0.0.1:4000');
});

test('NOVADESK_ADDR 无端口时仅归一主机', () => {
  assert.equal(resolveGateway({ NOVADESK_ADDR: '[::]' }).base, 'http://127.0.0.1');
});

test('NOVADESK_ADDR 保留普通主机', () => {
  assert.equal(resolveGateway({ NOVADESK_ADDR: '192.168.1.5:8080' }).base, 'http://192.168.1.5:8080');
});

test('NOVADESK_ADDR 优先于 NOVADESK_GATEWAY', () => {
  assert.equal(
    resolveGateway({ NOVADESK_ADDR: '127.0.0.1:1', NOVADESK_GATEWAY: 'http://127.0.0.1:2' }).base,
    'http://127.0.0.1:1',
  );
});

test('NOVADESK_GATEWAY 补 scheme 并去尾斜杠', () => {
  assert.equal(resolveGateway({ NOVADESK_GATEWAY: '127.0.0.1:9999/' }).base, 'http://127.0.0.1:9999');
});

test('NOVADESK_KEY 作为鉴权 key 返回', () => {
  assert.equal(resolveGateway({ NOVADESK_KEY: 'secret' }).key, 'secret');
});

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    resetInflight();
  }
}

test('同 dedupKey 并发请求只发一次', async () => {
  let calls = 0;
  await withServer(
    (req, res) => {
      calls += 1;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      }, 50);
    },
    async (base) => {
      const [a, b] = await Promise.all([
        fetchJson('dedup-test', `${base}/x`),
        fetchJson('dedup-test', `${base}/x`),
      ]);
      assert.deepEqual(a, { ok: true });
      assert.deepEqual(b, { ok: true });
      assert.equal(calls, 1);
    },
  );
});

test('失败后自动重试一次', async () => {
  let calls = 0;
  await withServer(
    (req, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(500);
        res.end('boom');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      }
    },
    async (base) => {
      const result = await fetchJson('retry-test', `${base}/x`);
      assert.deepEqual(result, { ok: true });
      assert.equal(calls, 2);
    },
  );
});

test('超时后拒绝', async () => {
  await withServer(
    () => {},
    async (base) => {
      await assert.rejects(
        () => fetchJson('timeout-test', `${base}/x`, { timeoutMs: 50 }),
        /超时/,
      );
    },
  );
});

test('非 JSON 响应被拒绝', async () => {
  await withServer(
    (req, res) => {
      res.writeHead(200);
      res.end('not json');
    },
    async (base) => {
      await assert.rejects(() => fetchJson('bad-json-test', `${base}/x`), /JSON/);
    },
  );
});

test('四类接口拼出正确路径并带鉴权头', async () => {
  const seen = [];
  await withServer(
    (req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    },
    async (base) => {
      resetInflight();
      await fetchTrace(base, 'k', 42);
      resetInflight();
      await fetchUsage(base, 'k', 'today');
      resetInflight();
      await fetchRequests(base, 'k', 'today', 50, 0);
      resetInflight();
      await fetchConcurrency(base, 'k');
    },
  );
  const urls = seen.map((entry) => entry.url);
  assert.ok(urls.includes('/v1/novadesk/trace?after=42'));
  assert.ok(urls.includes('/v1/novadesk/usage?period=today'));
  assert.ok(urls.includes('/v1/novadesk/usage/requests?period=today&limit=50&offset=0'));
  assert.ok(urls.includes('/v1/novadesk/concurrency'));
  assert.ok(seen.every((entry) => entry.auth === 'Bearer k'));
});
