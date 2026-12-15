import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createTraceState, mergeTrace, activeRoutes } from '../src/trace.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(path.join(dir, 'fixtures', name), 'utf8'));

test('首次合并建立路由表', () => {
  const state = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  assert.equal(state.pid, 7);
  assert.equal(state.seq, 10);
  assert.deepEqual([...state.routes.keys()], ['a', 'b', 'c']);
});

test('增量合并按 id 覆盖并删除 ids 之外条目', () => {
  const first = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  const state = mergeTrace(first, fixture('trace-delta.json'));
  assert.equal(state.seq, 11);
  assert.deepEqual([...state.routes.keys()].sort(), ['a', 'b', 'd']);
  assert.equal(state.routes.get('a').estTok, 200);
  assert.equal(state.routes.get('b').out, 800);
});

test('pid 变化时清空重建', () => {
  const first = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  const state = mergeTrace(first, fixture('trace-reset.json'));
  assert.equal(state.pid, 8);
  assert.deepEqual([...state.routes.keys()], ['x']);
});

test('seq 变小时清空重建', () => {
  const first = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  const stale = { pid: 7, seq: 5, ids: ['z'], routes: [{ id: 'z', seq: 5 }] };
  const state = mergeTrace(first, stale);
  assert.equal(state.seq, 5);
  assert.deepEqual([...state.routes.keys()], ['z']);
});

test('合并不修改入参状态', () => {
  const first = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  const before = [...first.routes.keys()];
  mergeTrace(first, fixture('trace-delta.json'));
  assert.deepEqual([...first.routes.keys()], before);
  assert.equal(first.seq, 10);
});

test('activeRoutes 只返回未完成路由', () => {
  const state = mergeTrace(createTraceState(), fixture('trace-initial.json'));
  assert.deepEqual(
    activeRoutes(state)
      .map((route) => route.id)
      .sort(),
    ['a', 'c'],
  );
});

test('忽略无 id 的路由并容忍空响应', () => {
  const state = mergeTrace(createTraceState(), {
    pid: 1,
    seq: 1,
    ids: ['a'],
    routes: [null, { estTok: 1 }, { id: 'a' }],
  });
  assert.deepEqual([...state.routes.keys()], ['a']);
  const empty = mergeTrace(state, { pid: 1, seq: 2, ids: ['a'] });
  assert.deepEqual([...empty.routes.keys()], ['a']);
});
