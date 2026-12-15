// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 协议层：5xx 语义不能一概拍成 502，否则超时与连接失败混在一起无法排障。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeProviderError} from '../native/protocol.mjs';

const mk = (httpStatus, raw = {}) => normalizeProviderError(raw, {httpStatus});

test('504 透传状态码且可重试，消息指向首字预算', () => {
  const e = mk(504);
  assert.equal(e.status, 504);
  assert.equal(e.type, 'upstream_error');
  assert.equal(e.retryable, true);
  assert.match(e.message, /首字预算/);
});

test('502 / 503 保留原码，不静默改成 502', () => {
  assert.equal(mk(502).status, 502);
  assert.equal(mk(503).status, 503);
  assert.equal(mk(503).retryable, true);
});

test('5xx 之外的未知状态仍归 502', () => {
  assert.equal(mk(418).status, 502, '418 不应原样透出');
  assert.equal(mk(0).status, 502);
  assert.equal(mk(undefined).status, 502);
});

test('验证码与登录失效优先级高于 5xx 透传', () => {
  const v = mk(500, {error_code: 710022004});
  assert.equal(v.status, 429);
  assert.equal(v.state, 'needs_verification');
  assert.equal(v.retryable, false);
  const l = mk(401);
  assert.equal(l.status, 401);
  assert.equal(l.state, 'needs_login');
  assert.equal(l.retryable, false);
});
