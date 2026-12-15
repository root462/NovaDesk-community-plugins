// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 停滞上限：首字已出但长时间无新内容时，应在 stallMs 级报错，而不是等满 timeoutMs。
import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatBrowser} from '../native/chat-browser.mjs';

function fakeCdp(onPoll) {
  let polls = 0;
  return {
    ws: {readyState: 1},
    calls: [],
    async send(method, params = {}) {
      this.calls.push(method);
      if (method === 'Network.setCookie' || method === 'Page.navigate') return {};
      const expr = String(params.expression || '');
      if (expr.includes('readyState')) return {result: {value: 1}};
      if (expr.includes('len:')) return {result: {value: onPoll(++polls)}};
      return {result: {value: true}};
    }
  };
}

function make(opts, onPoll) {
  const cb = createChatBrowser({chromium: '/bin/true', ...opts});
  cb.ready = true;
  cb.cdp = fakeCdp(onPoll);
  return cb;
}

const cookie = {cookieHeader: 'sessionid=fixture'};

async function drain(res) {
  const out = [];
  for await (const c of res.body) out.push(new TextDecoder().decode(c));
  return out.join('');
}

test('停滞上限：出字后长时间无新内容，stallMs 级报错而非等满 timeoutMs', async () => {
  const cb = make(
    {pollMinMs: 5, pollMaxMs: 5, firstByteMs: 60000, stallMs: 60, timeoutMs: 600000},
    n => (n === 1
      ? {len: 2, done: false, error: null, status: 0, patch: 'ab'}
      : {len: 2, done: false, error: null, status: 0, patch: ''})
  );
  const t0 = Date.now();
  const res = await cb.chat(cookie, {q: 1});
  const err = await drain(res).then(() => null, e => e);
  const cost = Date.now() - t0;

  assert.ok(err, '必须抛错');
  assert.equal(err.status, 504);
  assert.equal(err.transient, true);
  assert.match(err.message, /没有输出新内容/);
  assert.ok(cost < 2000, '应在 stallMs 量级收口，实测 ' + cost + 'ms');
});

test('持续出字不被停滞上限误杀', async () => {
  // 每拍都出新字，总时长超过 stallMs 也应正常完成。
  const cb = make({pollMinMs: 5, pollMaxMs: 5, stallMs: 80}, n => {
    if (n >= 10) return {len: 20, done: true, error: null, status: 0, patch: ''};
    const len = n * 2;
    return {len, done: false, error: null, status: 0, patch: 'xx'};
  });
  const res = await cb.chat(cookie, {q: 1});
  const text = await drain(res);
  assert.ok(text.length > 0, '应正常完成并输出正文');
});

test('stallMs=0 关闭停滞判定', async () => {
  const cb = make({pollMinMs: 5, pollMaxMs: 5, stallMs: 0}, n => {
    if (n === 1) return {len: 2, done: false, error: null, status: 0, patch: 'ab'};
    if (n < 25) return {len: 2, done: false, error: null, status: 0, patch: ''};
    return {len: 2, done: true, error: null, status: 0, patch: ''};
  });
  const res = await cb.chat(cookie, {q: 1});
  const err = await drain(res).then(() => null, e => e);
  assert.equal(err, null, '关闭后不应报停滞：' + (err && err.message));
});
