// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器代打路径的首字截止：无字到点必抛 504 + transient，供上层换号。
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
  for await (const _ of res.body) { /* 丢弃 */ }
}

test('浏览器路径：首字截止到点抛 504 且带 transient', async () => {
  // 永远没内容，firstByteMs 极短。
  const cb = make({firstByteMs: 30, pollMinMs: 5, pollMaxMs: 5}, () => ({len: 0, done: false, error: null, status: 0, patch: ''}));
  const res = await cb.chat(cookie, {q: 1});
  const err = await drain(res).then(() => null, e => e);
  assert.ok(err, '必须抛错');
  assert.equal(err.status, 504);
  assert.equal(err.transient, true);
  assert.match(err.message, /首字/);
});

test('浏览器路径：已出字之后不再受首字截止影响', async () => {
  // 第 2 拍出字，之后长停（超过 firstByteMs）才收尾；应正常完成，不得判 504。
  const cb = make({firstByteMs: 40, pollMinMs: 5, pollMaxMs: 5}, n => {
    if (n <= 2) return {len: n >= 2 ? 2 : 0, done: false, error: null, status: 0, patch: n >= 2 ? 'ab' : ''};
    if (n < 12) return {len: 2, done: false, error: null, status: 0, patch: ''};
    return {len: 2, done: true, error: null, status: 0, patch: ''};
  });
  // slice 恒返回空会让 offset 不前进；这里用真实两字符。
  cb.cdp.send = ((orig) => async (method, params = {}) => {
    const expr = String(params.expression || '');
    return orig(method, params);
  })(cb.cdp.send.bind(cb.cdp));

  const res = await cb.chat(cookie, {q: 1});
  const err = await drain(res).then(() => null, e => e);
  assert.equal(err, null, '不该报错：' + (err && err.message));
});

test('浏览器路径：firstByteMs=0 表示关闭该判定', async () => {
  const cb = make({firstByteMs: 0, pollMinMs: 5, pollMaxMs: 5}, n => {
    if (n < 6) return {len: 0, done: false, error: null, status: 0, patch: ''};
    return {len: 2, done: true, error: null, status: 0, patch: ''};
  });
  cb.cdp.send = ((orig) => async (method, params = {}) => {
    const expr = String(params.expression || '');
    return orig(method, params);
  })(cb.cdp.send.bind(cb.cdp));
  const res = await cb.chat(cookie, {q: 1});
  const err = await drain(res).then(() => null, e => e);
  assert.equal(err, null, '关闭判定后不应报错：' + (err && err.message));
});
