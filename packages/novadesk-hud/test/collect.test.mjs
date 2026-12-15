import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Collector } from '../src/collect.mjs';
import { resetInflight } from '../src/gateway.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(path.join(dir, 'fixtures', name), 'utf8'));
/** 现实量级基准时间，与 fixtures 里的时间戳对齐。 */
const T0 = Date.parse('2026-12-10T01:32:53.654Z');
const F = {
  trace: fixture('trace-initial.json'),
  usageToday: fixture('usage-today.json'),
  usage7d: fixture('usage-7d.json'),
  concurrency: fixture('concurrency.json'),
  requests: fixture('requests.json'),
};

function json(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function route(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/v1/novadesk/trace') return json(res, F.trace);
  if (url.pathname === '/v1/novadesk/usage') {
    return json(res, url.searchParams.get('period') === '7d' ? F.usage7d : F.usageToday);
  }
  if (url.pathname === '/v1/novadesk/usage/requests') return json(res, F.requests);
  if (url.pathname === '/v1/novadesk/concurrency') return json(res, F.concurrency);
  res.writeHead(404);
  res.end('not found');
}

async function withGateway(handler, fn) {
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

test('tick 汇总四类接口生成快照', async () => {
  await withGateway(
    (req, res) => route(req, res),
    async (base) => {
      const collector = new Collector({ base, now: () => T0 });
      await collector.tick(T0);
      assert.equal(collector.online, true);
      assert.equal(collector.stale, false);
      const snap = collector.snapshot;
      assert.equal(snap.concurrency.running, 2);
      assert.equal(snap.concurrency.waiting, 1);
      assert.equal(snap.today.tokens, 210000);
      assert.equal(snap.today.cost, 1.2345);
      assert.equal(snap.today.unpriced, 2);
      assert.equal(snap.cache7d, 0.3125);
      assert.equal(snap.trace.pid, 7);
      assert.equal(snap.trace.total, 3);
      assert.equal(snap.trace.active, 2);
      // 生成口径：(800 + 300) / ((3000-100) + (1500-400)) * 1000
      // 路由 b 的 firstReasoning=100 早于 ttft=1000，按更早起点算；
      // 请求行 e 的 ttft_ms=400。空闲时间不进分母。
      assert.equal(snap.avg5m, ((800 + 300) / 4000) * 1000);
    },
  );
});

test('单接口失败标记 stale 且不影响其他接口', async () => {
  await withGateway(
    (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/v1/novadesk/trace') {
        res.writeHead(500);
        res.end('boom');
        return;
      }
      route(req, res);
    },
    async (base) => {
      const collector = new Collector({ base, now: () => T0 });
      await collector.tick(T0);
      assert.equal(collector.stale, true);
      assert.match(collector.lastError.message, /HTTP 500/);
      assert.equal(collector.snapshot.concurrency.running, 2);
      assert.equal(collector.snapshot.online, true);
      assert.equal(collector.snapshot.trace.total, 0);
    },
  );
});

test('网关连续不可达超过 10s 后 offline', async () => {
  await withGateway(
    (req, res) => {
      res.writeHead(500);
      res.end('down');
    },
    async (base) => {
      let now = T0;
      const collector = new Collector({ base, now: () => now });
      await collector.tick(now);
      assert.equal(collector.online, true);
      now = T0 + 11000;
      await collector.tick(now);
      assert.equal(collector.online, false);
      assert.equal(collector.snapshot.online, false);
      assert.equal(collector.stale, true);
      assert.ok(collector.snapshot.lastError);
    },
  );
});

test('离线时降频到 5s，恢复响应后 online 复位', async () => {
  let down = true;
  await withGateway(
    (req, res) => {
      if (down) {
        res.writeHead(500);
        res.end('down');
        return;
      }
      route(req, res);
    },
    async (base) => {
      let now = T0;
      const collector = new Collector({ base, now: () => now });
      await collector.tick(now);
      now = T0 + 11000;
      await collector.tick(now);
      assert.equal(collector.online, false);
      now = T0 + 16000;
      await collector.tick(now);
      assert.equal(collector.nextAt.trace - now, 5000);
      down = false;
      now = T0 + 21000;
      await collector.tick(now);
      assert.equal(collector.online, true);
      assert.equal(collector.snapshot.online, true);
      assert.equal(collector.snapshot.stale, false);
    },
  );
});

test('start 与 stop 管理定时器', () => {
  const collector = new Collector({ base: 'http://127.0.0.1:1', now: () => 0 });
  collector.start();
  assert.ok(collector.timer);
  collector.stop();
  assert.equal(collector.timer, null);
});

test('pollTrace 后清理不在路由表中的采样残留', async () => {
  await withGateway(
    (req, res) => route(req, res),
    async (base) => {
      const collector = new Collector({ base, now: () => T0 });
      await collector.tick(T0);
      // 手工塞一个网关已丢弃的 routeId 采样
      collector.tracker.samples.set('ghost', [{ estTok: 10, contentAt: T0 - 100 }]);
      assert.equal(collector.tracker.samples.has('ghost'), true);
      await collector.tick(T0 + 500);
      assert.equal(collector.tracker.samples.has('ghost'), false);
      // 仍在路由表中的进行中路由，其采样必须保留
      assert.equal(collector.tracker.samples.has('a'), true);
      assert.equal(collector.tracker.samples.has('c'), true);
    },
  );
});

test('pollTrace 与 pollRequests 后调用 pruneCompletions 清掉窗口外完成条目', async () => {
  await withGateway(
    (req, res) => route(req, res),
    async (base) => {
      let now = T0;
      const collector = new Collector({ base, now: () => now });
      await collector.tick(now);
      // 注入一条远早于窗口的完成条目
      collector.tracker.completions.push({ routeId: 'old', out: 5000, at: 100, rate: null });
      now = T0 + 500;
      await collector.tick(now);
      assert.equal(
        collector.tracker.completions.some((entry) => entry.routeId === 'old'),
        false,
      );
    },
  );
});

test('requests 回补的 ISO 行进入 5 分钟平均', async () => {
  const isoRows = {
    ...F.requests,
    rows: [
      {
        ...F.requests.rows[0],
        route_id: 'iso-row',
        t: new Date(Date.now() - 60_000).toISOString(),
        out: 600,
      },
    ],
  };
  await withGateway(
    (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/v1/novadesk/usage/requests') return json(res, isoRows);
      return route(req, res);
    },
    async (base) => {
      const now = Date.now();
      const collector = new Collector({ base, now: () => now });
      await collector.tick(now);
      const entry = collector.tracker.completions.find((item) => item.routeId === 'iso-row');
      assert.ok(entry, 'ISO 行应进入完成缓冲');
      assert.equal(entry.out, 600);
      assert.ok(Math.abs(entry.at - now) <= 61_000);
    },
  );
});
