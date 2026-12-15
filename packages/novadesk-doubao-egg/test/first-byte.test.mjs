// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDoubaoClient} from '../native/doubao-client.mjs';

const s = {cookieHeader: 'sessionid=fixture-only'};
const msg = {model: 'fixture-model', messages: [{role: 'user', content: '你好'}]};
const frame = (event, v) => 'event: ' + event + '\r\ndata: ' + JSON.stringify(v) + '\r\n\r\n';
// 【实测 2026-12-12】现网模型目录来自 get_item_conf 的 data.item_list（key 为 item_id）。
const meta = {data: {item_list: {'fixture-model': {name: 'Fixture Model', action_bar_key: 'fixture'}}}};
const json = v => new Response(JSON.stringify(v), {headers: {'Content-Type': 'application/json'}});
const abortError = () => Object.assign(new Error('This operation was aborted'), {name: 'AbortError'});

// 夹具：catalog 三件套立即回；chat 按 chatFor(cookieHeader) 决定「悬挂」还是「立即吐流」。
function mock(chatFor, options = {}) {
  const seen = [];
  const client = createDoubaoClient({
    fetchImpl: async (raw, init) => {
      const u = new URL(raw);
      seen.push(u.pathname);
      switch (u.pathname) {
        case '/passport/account/info/v2/':
          return json({message: 'success', data: {user_id_str: '999999999999999999', name: '示例'}});
        case '/alice/user/launch':
          return json({data: {assistant_bot_id: 'fixture-bot', ug_campaign_info: {campaign_group_code: 'fixture'}}});
        case '/alice/slot/action_bar_v3/get_item_conf':
          return json(meta);
        case '/chat/completion':
          return chatFor(init.headers.Cookie, init.signal);
        default:
          throw Error('unexpected path ' + u.pathname);
      }
    },
    ...options
  });
  return {seen, client};
}

// 永不回头的 fetch：只有 abort 才 reject，模拟「上游迟迟不给响应头」。
const hang = signal => new Promise((_, reject) => {
  if (signal?.aborted) return reject(abortError());
  signal?.addEventListener('abort', () => reject(abortError()), {once: true});
});

const consume = async g => {
  const list = [];
  for await (const item of g) list.push(item);
  return list;
};

test('首包看门狗：chat 迟迟不回响应头时按瞬时失败报 504，可换号', async () => {
  const {client} = mock((cookie, signal) => hang(signal), {firstByteMs: 30});
  const err = await consume(client.chat(s, msg)).then(() => null, e => e);
  assert.ok(err, '必须抛错');
  assert.equal(err.status, 504);
  assert.equal(err.transient, true, '必须有 transient，才能进换号分支');
  assert.match(err.message, /首包/);
});

test('首包看门狗：响应头及时回来就不误杀，正文照常流出', async () => {
  const body = frame('CHUNK_DELTA', {text: '你好'}) + frame('SSE_REPLY_END', {});
  const {client} = mock(() => new Response(body, {headers: {'Content-Type': 'text/event-stream; charset=utf-8'}}), {firstByteMs: 30});
  const out = await consume(client.chat(s, msg));
  assert.equal(out.map(d => d.content).join(''), '你好');
});

test('首包看门狗：只看路由头段，正文流不因 firstByteMs 到期被掐断', async () => {
  // 响应头立刻给，但正文分两段、中间停 80ms（> firstByteMs=30）；整条流仍应完整走出。
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(frame('CHUNK_DELTA', {text: '前'})));
      setTimeout(() => {
        c.enqueue(enc.encode(frame('CHUNK_DELTA', {text: '后'}) + frame('SSE_REPLY_END', {})));
        c.close();
      }, 80);
    }
  });
  const {client} = mock(() => new Response(stream, {headers: {'Content-Type': 'text/event-stream'}}), {firstByteMs: 30});
  const out = await consume(client.chat(s, msg));
  assert.equal(out.map(d => d.content).join(''), '前后');
});

test('首包看门狗：调用方 signal 中断时不改判成 504', async () => {
  const {client} = mock((cookie, signal) => hang(signal), {firstByteMs: 5000});
  const ac = new AbortController();
  const p = consume(client.chat(s, msg, {signal: ac.signal}));
  setTimeout(() => ac.abort(), 20);
  const err = await p.then(() => null, e => e);
  assert.ok(err, '必须中断');
  assert.notEqual(err.status, 504, '调用方主动中断不能被包装成首包超时');
});
