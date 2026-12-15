// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatBrowser} from '../native/chat-browser.mjs';

// 假 CDP：按方法名分发，记录每次调用，便于断言「不再硬睡固定秒数」。
function fakeCdp(handlers) {
  const calls = [];
  return {
    calls,
    ws: {readyState: 1},
    async send(method, params = {}) {
      calls.push({method, params});
      const h = handlers[method];
      return typeof h === 'function' ? h(params) : {};
    }
  };
}

// 已就绪的 ChatBrowser：绕过 ensure()，直接挂假 cdp。
function ready(handlers, opts = {}) {
  const cb = createChatBrowser({chromium: '/bin/true', ...opts});
  cb.ready = true;
  cb.cdp = fakeCdp(handlers);
  return cb;
}

// 合并保真：页面现在一次调用返回 {len,done,error,status,patch}。
// 假 CDP 只需给出正文片段，这里补上 patch 字段（长度即 len 的一致性由调用点自己保证）。
const withPatch = (v, text = '') => ({...v, patch: text});

const cookie = {cookieHeader: 'sessionid=fixture-only'};
const frameText = s => s;

async function drain(stream) {
  const out = [];
  for await (const c of stream) out.push(new TextDecoder().decode(c));
  return out.join('');
}

test('waitReady：readyState 一到就返回，不等满上限', async () => {
  const cb = ready({'Runtime.evaluate': () => ({result: {value: 1}})});
  const t0 = Date.now();
  await cb.waitReady(6000);
  const cost = Date.now() - t0;
  assert.ok(cost < 200, '就绪应立即返回，实际等待 ' + cost + 'ms');
  assert.equal(cb.cdp.calls.filter(c => c.method === 'Runtime.evaluate').length, 1);
});

test('waitReady：探不到就等满上限，不报错', async () => {
  const cb = ready({'Runtime.evaluate': () => ({result: {value: 0}})});
  const t0 = Date.now();
  await cb.waitReady(120);
  const cost = Date.now() - t0;
  assert.ok(cost >= 100 && cost < 600, '应贴近上限退出，实际 ' + cost + 'ms');
});

test('waitReady：上限为 0 时立即返回，不发探测', async () => {
  const cb = ready({'Runtime.evaluate': () => ({result: {value: 1}})});
  await cb.waitReady(0);
  assert.equal(cb.cdp.calls.length, 0);
});

test('会话首次进入：导航后走就绪探测，不再 sleep(5000)', async () => {
  // 页面任务面：首次探测返回 len=0 未完成，第二次返回已完成的正文。
  let polls = 0;
  const cb = ready({
    'Network.setCookie': () => ({}),
    'Page.navigate': () => ({}),
    'Runtime.evaluate': p => {
      const expr = String(p.expression || '');
      if (expr.includes('readyState')) return {result: {value: 1}};
      if (expr.includes('__dwChats[') && expr.includes('len:')) {
        polls++;
        return {result: {value: {len: polls > 1 ? 3 : 0, done: polls > 1, error: null, status: 0, patch: polls > 1 ? 'abc' : ''}}};
      }
      return {result: {value: true}};
    }
  }, {navWaitMs: 5000, pollMinMs: 5, pollMaxMs: 5});

  const t0 = Date.now();
  const response = await cb.chat(cookie, {q: 1});
  const text = await drain(response.body);
  const cost = Date.now() - t0;

  assert.equal(text, 'abc');
  assert.ok(cost < 1000, '不应出现 5s 级硬睡，实际 ' + cost + 'ms');
  const nav = cb.cdp.calls.findIndex(c => c.method === 'Page.navigate');
  const probe = cb.cdp.calls.findIndex(c => c.method === 'Runtime.evaluate' && String(c.params.expression).includes('readyState'));
  assert.ok(nav >= 0 && probe > nav, '导航之后必须有一次就绪探测');
});

test('计时探针：首字与流结束各回调一次，字段可用', async () => {
  const events = [];
  let polls = 0;
  const cb = ready({
    'Network.setCookie': () => ({}),
    'Page.navigate': () => ({}),
    'Runtime.evaluate': p => {
      const expr = String(p.expression || '');
      if (expr.includes('readyState')) return {result: {value: 1}};
      if (expr.includes('len:')) {
        polls++;
        return {result: {value: {len: polls > 1 ? 2 : 0, done: polls > 1, error: null, status: 0, patch: polls > 1 ? 'hi' : ''}}};
      }
      return {result: {value: true}};
    }
  }, {onTiming: e => events.push(e), pollMinMs: 5, pollMaxMs: 5});

  const response = await cb.chat(cookie, {q: 1});
  await drain(response.body);

  const first = events.find(e => e.phase === 'first-chunk');
  const done = events.find(e => e.phase === 'stream-done');
  assert.ok(first, '必须有 first-chunk 计时');
  assert.ok(done, '必须有 stream-done 计时');
  assert.equal(typeof first.ms, 'number');
  assert.ok(done.ms >= first.ms, '结束不早于首字');
  // polls 是闭包计数，随轮询递增；这里只要求字段可用（真实浏览器下会明显大于 1）。
  assert.equal(typeof done.polls, 'number');  assert.ok(done.polls >= 0);
});

test('计时探针抛错不影响主流程', async () => {
  let polls = 0;
  const cb = ready({
    'Network.setCookie': () => ({}),
    'Page.navigate': () => ({}),
    'Runtime.evaluate': p => {
      const expr = String(p.expression || '');
      if (expr.includes('readyState')) return {result: {value: 1}};
      if (expr.includes('len:')) {
        polls++;
        return {result: {value: {len: polls > 1 ? 1 : 0, done: polls > 1, error: null, status: 0, patch: polls > 1 ? 'z' : ''}}};
      }
      return {result: {value: true}};
    }
  }, {onTiming: () => { throw new Error('探针炸了'); }, pollMinMs: 5, pollMaxMs: 5});

  const response = await cb.chat(cookie, {q: 1});
  assert.equal(await drain(response.body), 'z');
});

test('自适应轮询：无新字时退避，有正文时回到 pollMinMs', async () => {
  // 前 3 拍无内容，第 4 拍起吐字。用 polls 计数与总耗时夹逼，验证退避确实存在。
  let polls = 0;
  const cb = ready({
    'Network.setCookie': () => ({}),
    'Page.navigate': () => ({}),
    'Runtime.evaluate': p => {
      const expr = String(p.expression || '');
      if (expr.includes('readyState')) return {result: {value: 1}};
      if (expr.includes('len:')) {
        polls++;
        const ready = polls >= 4;
        return {result: {value: {len: ready ? 2 : 0, done: ready, error: null, status: 0, patch: ready ? 'ok' : ''}}};
      }
      return {result: {value: true}};
    }
  }, {pollMinMs: 10, pollMaxMs: 40});

  const t0 = Date.now();
  const response = await cb.chat(cookie, {q: 1});
  assert.equal(await drain(response.body), 'ok');
  const cost = Date.now() - t0;
  // 三次退化：10 + 20 + 40 = 70ms 左右；恒定间隔会显著偏离。
  assert.ok(cost >= 60, '应能看到退避累积，实际 ' + cost + 'ms');
  assert.ok(cost < 400, '退避应有上限，实际 ' + cost + 'ms');
});
