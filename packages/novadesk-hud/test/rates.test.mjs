import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRateTracker,
  addSample,
  routeRate,
  realtimeRate,
  completionRate,
  recordCompletion,
  addRequestRows,
  avg5m,
  pruneCompletions,
  parseTimestamp,
  genMsOf,
  isRated,
} from '../src/rates.mjs';

test('采样不足两个时无速率', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  assert.equal(routeRate(tracker, 'a', 1000), null);
});

test('完成路由或缺少估算字段的路由不采样', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', done: true, estTok: 10, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'b', contentAt: 1000 }, 1000);
  assert.equal(tracker.samples.size, 0);
});

test('两个采样计算实时速率', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 250, contentAt: 1500 }, 1500);
  assert.equal(routeRate(tracker, 'a', 1500), 300);
});

test('contentAt 重复时不新增采样，实时速率不断流', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 150, contentAt: 1500 }, 1500);
  addSample(tracker, { id: 'a', estTok: 150, contentAt: 1500 }, 1600);
  assert.equal(tracker.samples.get('a').length, 2);
  assert.equal(routeRate(tracker, 'a', 1600), 100);
});

test('contentAt 相同但 estTok 变化时替换上一条', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 150, contentAt: 1500 }, 1500);
  addSample(tracker, { id: 'a', estTok: 200, contentAt: 1500 }, 1600);
  const samples = tracker.samples.get('a');
  assert.equal(samples.length, 2);
  assert.equal(samples[1].estTok, 200);
  assert.equal(routeRate(tracker, 'a', 1600), 200);
});

test('estTok 回退时速率为 0 而不是负数', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 300, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 120, contentAt: 1500 }, 1500);
  assert.equal(routeRate(tracker, 'a', 1500), 0);
});

test('采样间隔超过 5s 丢弃历史', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 200, contentAt: 7001 }, 7001);
  assert.equal(routeRate(tracker, 'a', 7001), null);
  addSample(tracker, { id: 'a', estTok: 300, contentAt: 7501 }, 7501);
  assert.equal(routeRate(tracker, 'a', 7501), 200);
});

test('只保留最近 3 秒采样', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 200, contentAt: 1500 }, 1500);
  addSample(tracker, { id: 'a', estTok: 300, contentAt: 4500 }, 4500);
  const samples = tracker.samples.get('a');
  assert.equal(samples.length, 2);
  assert.equal(samples[0].contentAt, 1500);
});

test('采样过期后速率为 null', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 200, contentAt: 1500 }, 1500);
  assert.equal(routeRate(tracker, 'a', 5000), null);
});

test('完成速率 = out / (ms - ttft)', () => {
  assert.equal(completionRate({ out: 900, ms: 4000, ttft: 1000 }), 300);
});

test('genMs 起点取最早的思考/首字字段（含思考段）', () => {
  assert.equal(genMsOf({ ms: 5000, ttft_ms: 3000, first_reasoning_ms: 1000, first_text_ms: 4000 }), 4000);
  assert.equal(genMsOf({ ms: 5000, ttft: 3000, firstReasoning: 1000, firstText: 4000 }), 4000);
  assert.equal(genMsOf({ ms: 5000, ttft_ms: 3000 }), 2000);
  assert.equal(genMsOf({ ms: 5000 }), null);
  assert.equal(genMsOf({ ms: 5000, ttft_ms: 0, first_reasoning_ms: -5 }), null);
});

test('first_reasoning_ms 早于 ttft_ms 时用更早起点算完成速率', () => {
  const rate = completionRate({ out: 900, ms: 5000, ttft_ms: 3000, first_reasoning_ms: 1000 });
  assert.equal(rate, 225);
});

test('可评分边界：200ms 计入，199ms 与 3600s 不计入', () => {
  assert.equal(isRated(10, 200), true);
  assert.equal(isRated(10, 199), false);
  assert.equal(isRated(10, 3_599_999), true);
  assert.equal(isRated(10, 3_600_000), false);
  assert.equal(isRated(0, 1000), false);
  assert.equal(isRated(10, null), false);
});

test('ms - ttft <= 0 时完成速率不参与', () => {
  assert.equal(completionRate({ out: 900, ms: 1000, ttft: 1000 }), null);
  assert.equal(completionRate({ out: 900, ms: 500, ttft: 1000 }), null);
});

test('完成路由按 route_id 去重', () => {
  const tracker = createRateTracker();
  const rate = recordCompletion(
    tracker,
    { id: 'b', done: true, out: 800, ms: 3000, ttft: 1000, contentAt: 900 },
    900,
  );
  assert.equal(rate, 400);
  assert.equal(
    recordCompletion(tracker, { id: 'b', done: true, out: 800, ms: 3000, ttft: 1000 }, 950),
    null,
  );
  assert.equal(tracker.completions.length, 1);
});

test('requests 行按 route_id 去重并入完成缓冲', () => {
  const tracker = createRateTracker();
  const now = Date.parse('2026-12-10T01:32:53.654Z');
  recordCompletion(
    tracker,
    { id: 'b', done: true, out: 800, ms: 3000, ttft: 1000, contentAt: now - 3000 },
    now - 3000,
  );
  const added = addRequestRows(
    tracker,
    [
      { route_id: 'b', out: 800, t: new Date(now - 3000).toISOString() },
      { route_id: 'e', out: 300, t: new Date(now - 1000).toISOString() },
    ],
    now,
  );
  assert.equal(added.length, 1);
  assert.equal(added[0].routeId, 'e');
  assert.equal(added[0].at, now - 1000);
  assert.equal(tracker.completions.length, 2);
});

test('parseTimestamp 解析 ISO 字符串（含时区偏移）', () => {
  const iso = '2026-12-10T09:40:06.534827+08:00';
  assert.equal(parseTimestamp(iso), Date.parse(iso));
});

test('parseTimestamp 解析数字毫秒', () => {
  assert.equal(parseTimestamp(1796866373654), 1796866373654);
});

test('parseTimestamp 解析数字秒', () => {
  assert.equal(parseTimestamp(1796866373), 1796866373000);
});

test('parseTimestamp 对非法输入返回 null', () => {
  assert.equal(parseTimestamp('not-a-date'), null);
  assert.equal(parseTimestamp(''), null);
  assert.equal(parseTimestamp(null), null);
  assert.equal(parseTimestamp(undefined), null);
  assert.equal(parseTimestamp(Number.NaN), null);
});

test('ISO 字符串时间戳的行按真实时刻并入缓冲', () => {
  const tracker = createRateTracker();
  const now = Date.parse('2026-12-10T09:40:06.534827+08:00');
  const added = addRequestRows(
    tracker,
    [{ route_id: 'iso-1', out: 500, t: '2026-12-10T09:40:06.534827+08:00' }],
    now,
  );
  assert.equal(added.length, 1);
  assert.equal(added[0].at, now);
});

test('时间戳无法解析的行被丢弃而不是兜底为 now', () => {
  const tracker = createRateTracker();
  const added = addRequestRows(tracker, [{ route_id: 'bad', out: 500, t: '????' }], 1_000_000);
  assert.equal(added.length, 0);
  assert.equal(tracker.completions.length, 0);
  assert.equal(tracker.seenCompletionIds.has('bad'), false);
});

test('缺少 t 字段的行被丢弃', () => {
  const tracker = createRateTracker();
  assert.equal(addRequestRows(tracker, [{ route_id: 'x', out: 100 }], 1_000_000).length, 0);
});

test('窗口外的行被跳过不进缓冲', () => {
  const tracker = createRateTracker();
  const now = Date.parse('2026-12-10T01:32:53.654Z');
  const added = addRequestRows(
    tracker,
    [
      { route_id: 'old', out: 999, t: now - 3_600_001 },
      { route_id: 'edge', out: 100, t: now - 3_599_000 },
      { route_id: 'future', out: 100, t: now + 60_000 },
    ],
    now,
  );
  assert.deepEqual(
    added.map((entry) => entry.routeId),
    ['edge'],
  );
  assert.equal(tracker.completions.length, 1);
});

test('回补行按 route_id 去重', () => {
  const tracker = createRateTracker();
  const now = Date.parse('2026-12-10T01:32:53.654Z');
  const rows = [{ route_id: 'dup', out: 100, t: now - 1000 }];
  assert.equal(addRequestRows(tracker, rows, now).length, 1);
  assert.equal(addRequestRows(tracker, rows, now).length, 0);
  assert.equal(tracker.completions.length, 1);
});

test('同一 route_id 的重试行取 out 最大的成功行', () => {
  const tracker = createRateTracker();
  const now = Date.parse('2026-12-10T01:32:53.654Z');
  const added = addRequestRows(
    tracker,
    [
      // 429 失败行 out=0（较新）
      { route_id: 'retry-1', out: 0, status: 429, t: new Date(now - 500).toISOString() },
      // 200 成功行 out=151（较旧）
      {
        route_id: 'retry-1',
        out: 151,
        status: 200,
        ms: 2200,
        ttft_ms: 200,
        t: new Date(now - 2000).toISOString(),
      },
    ],
    now,
  );
  assert.equal(added.length, 1);
  assert.equal(added[0].out, 151);
  assert.equal(added[0].at, now - 2000);
  assert.equal(added[0].genMs, 2000);
  assert.equal(tracker.completions.length, 1);
});

test('近 5 分钟 = Σout / ΣgenMs 加权，空闲时间不计入', () => {
  const tracker = createRateTracker();
  // 两条各 100 tok/s、生成窗口合计 1.5s；窗口内空闲 298.5s 不应拉低结果。
  tracker.completions.push({ routeId: 'x', out: 100, at: 1000, genMs: 1000 });
  tracker.completions.push({ routeId: 'y', out: 50, at: 2000, genMs: 500 });
  assert.equal(avg5m(tracker, 10_000), 100);
});

test('近 5 分钟只统计 rated 行，无 rated 返回 null', () => {
  const tracker = createRateTracker();
  tracker.completions.push({ routeId: 'zero', out: 0, at: 1000, genMs: 1000 });
  tracker.completions.push({ routeId: 'fast', out: 10, at: 2000, genMs: 199 });
  tracker.completions.push({ routeId: 'slow', out: 10, at: 3000, genMs: 3_600_000 });
  tracker.completions.push({ routeId: 'noStart', out: 10, at: 4000, genMs: null });
  assert.equal(avg5m(tracker, 10_000), null);
});

test('近 5 分钟边界：genMs=200 计入，199 不计入', () => {
  const tracker = createRateTracker();
  tracker.completions.push({ routeId: 'rated', out: 10, at: 1000, genMs: 200 });
  tracker.completions.push({ routeId: 'unrated', out: 999, at: 2000, genMs: 199 });
  assert.equal(avg5m(tracker, 10_000), 50);
});

test('实时速率为所有进行中路由之和', () => {
  const tracker = createRateTracker();
  addSample(tracker, { id: 'a', estTok: 100, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'a', estTok: 200, contentAt: 1500 }, 1500);
  addSample(tracker, { id: 'c', estTok: 50, contentAt: 1000 }, 1000);
  addSample(tracker, { id: 'c', estTok: 150, contentAt: 1500 }, 1500);
  const result = realtimeRate(tracker, [{ id: 'a' }, { id: 'c' }], 1500);
  assert.equal(result.total, 400);
  assert.equal(result.sampled, 2);
  assert.deepEqual(result.byRoute, { a: 200, c: 200 });
});

test('pruneCompletions 丢弃窗口外条目', () => {
  const tracker = createRateTracker();
  tracker.completions.push({ routeId: 'x', out: 100, at: 1000 });
  tracker.completions.push({ routeId: 'y', out: 200, at: 6_000_000 });
  pruneCompletions(tracker, 7_200_000);
  assert.equal(tracker.completions.length, 1);
  assert.equal(tracker.completions[0].routeId, 'y');
});

test('pruneCompletions 同步重建 seenCompletionIds', () => {
  const tracker = createRateTracker();
  tracker.completions.push({ routeId: 'keep', out: 100, at: 6_000_000, genMs: 1000 });
  tracker.completions.push({ routeId: 'drop', out: 100, at: 1000, genMs: 1000 });
  tracker.seenCompletionIds.add('keep');
  tracker.seenCompletionIds.add('drop');
  tracker.seenCompletionIds.add('leaked');
  pruneCompletions(tracker, 7_200_000);
  assert.deepEqual([...tracker.seenCompletionIds], ['keep']);
});
