import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cacheHitRate, todayTokens, buildSnapshot } from '../src/metrics.mjs';
import { createTraceState, mergeTrace } from '../src/trace.mjs';
import { createRateTracker } from '../src/rates.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(path.join(dir, 'fixtures', name), 'utf8'));

test('缓存命中率公式', () => {
  assert.equal(
    cacheHitRate({ input: 100, cache_read: 50, cache_write: 10, cache_unknown: 0 }),
    50 / 160,
  );
});

test('缓存命中率分母为 0 返回 null', () => {
  assert.equal(
    cacheHitRate({ input: 0, cache_read: 0, cache_write: 0, cache_unknown: 0 }),
    null,
  );
});

test('缓存命中率分母为负返回 null', () => {
  assert.equal(
    cacheHitRate({ input: 0, cache_read: 10, cache_write: 0, cache_unknown: 50 }),
    null,
  );
});

test('usage 为空时缓存命中率为 null', () => {
  assert.equal(cacheHitRate(null), null);
});

test('今日 Token 加总四项', () => {
  assert.equal(todayTokens({ input: 1, output: 2, cache_read: 3, cache_write: 4 }), 10);
  assert.equal(todayTokens(null), null);
});

test('cost 与 tokens 缺失时返回 null 而不是 0', () => {
  const snapshot = buildSnapshot({
    traceState: createTraceState(),
    tracker: createRateTracker(),
    usageToday: { input: 1, output: 2, cache_read: 3, cache_write: 4 },
    usage7d: null,
    concurrency: null,
    online: true,
    stale: false,
    lastError: null,
    now: 1,
  });
  assert.equal(snapshot.today.cost, null);
  assert.equal(snapshot.today.tokens, 10);

  const empty = buildSnapshot({
    traceState: createTraceState(),
    tracker: createRateTracker(),
    usageToday: null,
    usage7d: null,
    concurrency: null,
    online: true,
    stale: false,
    lastError: null,
    now: 1,
  });
  assert.equal(empty.today.cost, null);
  assert.equal(empty.today.tokens, null);
});

test('buildSnapshot 字段齐全且口径正确', () => {
  const traceState = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  const snapshot = buildSnapshot({
    traceState,
    tracker: createRateTracker(),
    usageToday: { input: 1, output: 2, cache_read: 3, cache_write: 4, cost: 0.5, unpriced: 1 },
    usage7d: { input: 1, output: 1, cache_read: 1, cache_write: 0, cache_unknown: 0 },
    concurrency: { requests: 3, waiting: 2 },
    online: true,
    stale: false,
    lastError: null,
    now: 2000,
  });
  assert.equal(snapshot.ts, 2000);
  assert.equal(snapshot.online, true);
  assert.equal(snapshot.stale, false);
  assert.equal(snapshot.lastError, null);
  assert.equal(snapshot.today.tokens, 10);
  assert.equal(snapshot.today.cost, 0.5);
  assert.equal(snapshot.today.unpriced, 1);
  assert.equal(snapshot.today.cacheHit, 3 / 8);
  assert.equal(snapshot.cache7d, 1 / 2);
  assert.deepEqual(snapshot.concurrency, { running: 3, waiting: 2 });
  assert.equal(snapshot.trace.active, 2);
  assert.equal(snapshot.trace.total, 3);
  assert.equal(typeof snapshot.realtime.total, 'number');
  assert.equal(snapshot.realtime.estimated, true);
  assert.equal(snapshot.realtime.sampled, 0);
  assert.equal(snapshot.avg5m, null);
  assert.equal(snapshot.rates.selected.key, '5req');
  assert.equal(snapshot.rates.selected.value, null);
  assert.deepEqual(Object.keys(snapshot.rates.views).sort(), [
    '10m',
    '10req',
    '5m',
    '5req',
    'today',
  ]);
  assert.equal(snapshot.rates.views.today.value, null);
});

test('usage 为空时快照仍可用', () => {
  const snapshot = buildSnapshot({
    traceState: createTraceState(),
    tracker: createRateTracker(),
    usageToday: null,
    usage7d: null,
    concurrency: null,
    online: false,
    stale: true,
    lastError: { message: 'down', at: 1 },
    now: 1,
  });
  assert.equal(snapshot.today.tokens, null);
  assert.equal(snapshot.today.cost, null);
  assert.equal(snapshot.today.cacheHit, null);
  assert.equal(snapshot.cache7d, null);
  assert.deepEqual(snapshot.concurrency, { running: 0, waiting: 0 });
});

test('rateView 选择 10req 时 rates.selected 跟随，avg5m 仍为 5 分钟口径', () => {
  const tracker = createRateTracker();
  const now = 1_000_000;
  tracker.completions.push({ routeId: 'old', out: 60, at: now - 400_000, genMs: 1000 });
  tracker.completions.push({ routeId: 'a', out: 100, at: now - 100_000, genMs: 1000 });
  tracker.completions.push({ routeId: 'b', out: 200, at: now - 50_000, genMs: 1000 });
  const snapshot = buildSnapshot({
    traceState: createTraceState(),
    tracker,
    usageToday: { decode_out: 40000, decode_ms: 2000, decode_n: 12 },
    usage7d: null,
    concurrency: null,
    online: true,
    stale: false,
    lastError: null,
    now,
    rateView: '10req',
  });
  assert.equal(snapshot.rates.selected.key, '10req');
  assert.equal(snapshot.rates.selected.value, 120); // (60+100+200) / 3s
  assert.equal(snapshot.rates.selected.samples, 3);
  assert.equal(snapshot.rates.views['5m'].value, 150); // (100+200) / 2s
  assert.equal(snapshot.rates.views['10m'].value, 120);
  assert.equal(snapshot.rates.views.today.value, 20000);
  assert.equal(snapshot.rates.views['5req'].value, 120); // 只有 3 条可用，近 5 轮退化为这 3 条
  assert.equal(snapshot.rates.views['10req'].value, 120);
  assert.equal(snapshot.avg5m, 150);
});
