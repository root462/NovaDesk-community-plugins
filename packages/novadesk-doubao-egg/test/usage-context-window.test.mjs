// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// P3 回归：上游 context_window_usage -> OpenAI usage 的完整链路。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseContextUsage} from '../native/doubao-stream.mjs';

const RAW = '{"system_prompt":6257,"messages":12060,"skills":0,"tools":20808,"total_window_size":256000}';

test('parseContextUsage 解出提示侧布局与上下文窗口', () => {
  const u = parseContextUsage(RAW);
  assert.equal(u.prompt_tokens, 6257 + 12060 + 0 + 20808);
  assert.equal(u.context_window, 256000);
  assert.deepEqual(u.breakdown, {system_prompt: 6257, messages: 12060, skills: 0, tools: 20808});
});

test('parseContextUsage 对坏输入一律返回 null，不抛错', () => {
  for (const bad of [null, undefined, '', 'not json', '{}', '[]', 123, {}, {total_window_size: 1}]) {
    assert.equal(parseContextUsage(bad), null, 'input=' + JSON.stringify(bad));
  }
});

test('parseContextUsage 忽略负数与非法数值', () => {
  const u = parseContextUsage('{"system_prompt":-5,"messages":10,"skills":"x","tools":2.7,"total_window_size":100}');
  assert.equal(u.prompt_tokens, 12);
  assert.deepEqual(u.breakdown, {system_prompt: 0, messages: 10, skills: 0, tools: 2});
});

test('parseContextUsage 缺 total_window_size 时不造数', () => {
  const u = parseContextUsage('{"system_prompt":1,"messages":2,"skills":0,"tools":3}');
  assert.equal(u.prompt_tokens, 6);
  assert.equal(u.context_window, undefined);
});
