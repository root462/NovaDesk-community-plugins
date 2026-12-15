// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 对照测量：同一组假 CDP 场景，比较不同轮询策略的首字耗时与 CDP 往返次数。
// 用法：node scripts/bench-first-chunk.mjs
// 不做真实网络请求，只用假 CDP 模拟「第 N 拍开始有字」。
import {createChatBrowser} from '../native/chat-browser.mjs';

const cookie = {cookieHeader: 'sessionid=bench'};

function makeCdp({readyAtPoll}) {
  let polls = 0;
  return {
    ws: {readyState: 1},
    calls: [],
    async send(method, params = {}) {
      this.calls.push(method);
      if (method === 'Network.setCookie' || method === 'Page.navigate') return {};
      const expr = String(params.expression || '');
      if (expr.includes('readyState')) return {result: {value: 1}};
      if (expr.includes('len:')) {
        polls++;
        const on = polls >= readyAtPoll;
        return {result: {value: {len: on ? 8 : 0, done: on, error: null, status: 0, patch: on ? 'benchmark' : ''}}};
      }
      return {result: {value: true}};
    }
  };
}

async function run(opts, readyAtPoll) {
  const events = [];
  const cb = createChatBrowser({chromium: '/bin/true', ...opts, onTiming: e => events.push(e)});
  cb.ready = true;
  cb.cdp = makeCdp({readyAtPoll});
  const t0 = Date.now();
  const res = await cb.chat(cookie, {q: 1});
  for await (const _ of res.body) { /* drain */ }
  const total = Date.now() - t0;
  const first = events.find(e => e.phase === 'first-chunk');
  // CDP 往返：只算轮询用的 Runtime.evaluate（含 readyState 探测与切片取字）。
  const evals = cb.cdp.calls.filter(m => m === 'Runtime.evaluate').length;
  return {total, firstChunk: first ? first.ms : null, evals};
}

const strategies = [
  ['旧：恒定 250ms', {pollMinMs: 250, pollMaxMs: 250}],
  ['新：25→250 退避', {pollMinMs: 25, pollMaxMs: 250}],
  ['备选：25→100 退避', {pollMinMs: 25, pollMaxMs: 100}],
];

const cases = [
  ['第2拍出字（快响应）', 2],
  ['第5拍出字', 5],
  ['第10拍出字', 10],
  ['第40拍出字（长空转）', 40],
];

console.log('场景                            | 策略                | 首字ms | 总ms  | CDP往返');
console.log('--------------------------------|--------------------|-------|-------|--------');
for (const [name, n] of cases) {
  for (const [label, opts] of strategies) {
    const r = await run(opts, n);
    console.log(
      name.padEnd(30) + ' | ' + label.padEnd(18) + ' | ' +
      String(r.firstChunk).padStart(5) + ' | ' + String(r.total).padStart(5) + ' | ' +
      String(r.evals).padStart(6)
    );
  }
  console.log('--------------------------------|--------------------|-------|-------|--------');
}
