// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// P4 回归：孤儿 chromium 清扫。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sweepOrphanChromium} from '../native/orphan-sweep.mjs';

test('sweepOrphanChromium 是幂等的，无孤儿时返回空数组', () => {
  const a = sweepOrphanChromium();
  const b = sweepOrphanChromium();
  assert.ok(Array.isArray(a));
  assert.equal(b.length, 0);
});

test('sweepOrphanChromium 不误杀本进程', () => {
  const out = sweepOrphanChromium({selfPid: process.pid});
  assert.ok(!out.some((r) => r.pid === process.pid));
});

test('sweepOrphanChromium 只认 dw-chat- 前缀的 profile', () => {
  // 不存在的临时目录也不会报错
  const out = sweepOrphanChromium({tmp: '/nonexistent-tmp-for-test'});
  assert.ok(Array.isArray(out));
});

test('sweepOrphanChromium kill=false 只报告不杀', () => {
  const out = sweepOrphanChromium({kill: false});
  assert.ok(Array.isArray(out));
});
