import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldLaunch } from '../plugin/decide.mjs';

const NOW = 1_800_000_000_000;
const LOADED_AT = NOW - 10_000;
const STALE_SECONDS = 90;

test('心跳新鲜且 pid 存活：不拉起', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: NOW - 5_000, quitByUser: false },
    { now: NOW, alive: true, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'running');
});

test('心跳过期：拉起', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: NOW - 120_000, quitByUser: false },
    { now: NOW, alive: true, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'launch');
});

test('pid 已死：拉起', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: NOW - 5_000, quitByUser: false },
    { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'launch');
});

test('用户在本次加载后主动退出：不拉起', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: NOW - 1_000, quitByUser: true },
    { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'quit-by-user');
});

test('用户退出早于本次加载：重新拉起', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: LOADED_AT - 1_000, quitByUser: true },
    { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'launch');
});

test('心跳文件缺失：拉起', () => {
  const decision = shouldLaunch(null, { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS });
  assert.equal(decision, 'launch');
});

test('心跳内容损坏：拉起', () => {
  const broken = /** @type {any} */ ({ pid: 'x', ts: 'yesterday', quitByUser: false });
  const decision = shouldLaunch(broken, { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS });
  assert.equal(decision, 'launch');
});

test('心跳 ts 非有限数：按缺失处理', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: Number.NaN, quitByUser: false },
    { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'launch');
});

test('心跳新鲜但 pid 已死且用户退出早于加载：拉起', () => {
  const decision = shouldLaunch(
    { pid: 1234, ts: LOADED_AT - 5_000, quitByUser: true },
    { now: NOW, alive: false, loadedAt: LOADED_AT, staleSeconds: STALE_SECONDS },
  );
  assert.equal(decision, 'launch');
});
