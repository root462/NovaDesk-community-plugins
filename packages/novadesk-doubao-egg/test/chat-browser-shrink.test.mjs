// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 上游把已输出正文改短时必须立刻报错，不能空转到总超时。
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

test('正文被改短：立刻报错，不空转到总超时', async () => {
  // 第 1 拍给出 4 字，第 2 拍变成 2 字（缩短）。
  const cb = make({pollMinMs: 5, pollMaxMs: 5, firstByteMs: 60000, timeoutMs: 600000}, n => {
    if (n === 1) return {len: 4, done: false, error: null, status: 0, patch: 'abcd'};
    return {len: 2, done: false, error: null, status: 0, patch: ''};
  });

  const t0 = Date.now();
  const res = await cb.chat(cookie, {q: 1});
  const err = await drain(res).then(() => null, e => e);
  const cost = Date.now() - t0;

  assert.ok(err, '必须抛错');
  assert.match(err.message, /修订了已输出/);
  assert.ok(cost < 2000, '必须在缩小时立即报错，实测 ' + cost + 'ms');
});

test('正文正常增长不受影响', async () => {
  const cb = make({pollMinMs: 5, pollMaxMs: 5}, n => {
    if (n === 1) return {len: 2, done: false, error: null, status: 0, patch: 'ab'};
    if (n === 2) return {len: 4, done: false, error: null, status: 0, patch: 'cd'};
    return {len: 4, done: true, error: null, status: 0, patch: ''};
  });
  const res = await cb.chat(cookie, {q: 1});
  assert.equal(await drain(res), 'abcd', '正文应完整');
});

test('长度不变且未完成：继续等待，不误判为缩短', async () => {
  const cb = make({pollMinMs: 5, pollMaxMs: 5}, n => {
    if (n === 1) return {len: 2, done: false, error: null, status: 0, patch: 'ab'};
    if (n < 4) return {len: 2, done: false, error: null, status: 0, patch: ''};
    return {len: 2, done: true, error: null, status: 0, patch: ''};
  });
  const res = await cb.chat(cookie, {q: 1});
  assert.equal(await drain(res), 'ab');
});
