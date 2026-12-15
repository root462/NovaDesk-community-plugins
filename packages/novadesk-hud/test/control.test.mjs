import assert from 'node:assert/strict';
import test from 'node:test';

import { parseControl, readControl, shouldApply } from '../src/control.mjs';

test('parseControl：接受已知动作', () => {
  assert.deepEqual(parseControl({ seq: 3, action: 'quit' }), { seq: 3, action: 'quit' });
  assert.deepEqual(parseControl({ seq: 4, action: 'apply-settings', patch: { width: 400 } }), {
    seq: 4,
    action: 'apply-settings',
    patch: { width: 400 },
  });
});

test('parseControl：拒绝坏内容与未知动作', () => {
  assert.equal(parseControl(null), null);
  assert.equal(parseControl({ seq: 0, action: 'quit' }), null);
  assert.equal(parseControl({ seq: 1.5, action: 'quit' }), null);
  assert.equal(parseControl({ seq: 2, action: 'rm -rf' }), null);
});

test('shouldApply：只执行更大的 seq', () => {
  assert.equal(shouldApply(3, { seq: 4, action: 'quit' }), true);
  assert.equal(shouldApply(4, { seq: 4, action: 'quit' }), false);
  assert.equal(shouldApply(5, { seq: 4, action: 'quit' }), false);
  assert.equal(shouldApply(0, null), false);
});

test('readControl：坏 JSON 返回 null', () => {
  assert.equal(readControl('x', () => '{oops'), null);
  assert.deepEqual(readControl('x', () => '{"seq":1,"action":"show"}'), { seq: 1, action: 'show' });
});
