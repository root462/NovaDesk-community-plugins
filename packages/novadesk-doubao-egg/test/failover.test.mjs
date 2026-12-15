// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startNative} from '../native/gateway.mjs';
import {estimateMessages} from '../native/model-api.mjs';

const boot = async (t, chat, extra = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'dw-fo-'));
  const app = await startNative({dir: root, modelPort: 0, panelPort: 0, timer: false,
    client: {identity: async s => ({identity: 'id:' + s.cookieHeader, name: 'n'}), models: async () => ['fixture'], chat, ...extra}});
  t.after(async () => {await app.stop(); await rm(root, {recursive: true, force: true});});
  return app;
};
const ask = async (app, body = {model: 'fixture', messages: [{role: 'user', content: 'hi'}]}) => {
  const out = [];
  for await (const d of app.services.chat(body, {requestId: 'REQ'})) out.push(d);
  return out;
};

test('瞬时失败换号：第一个账号空响应，第二个账号正常回文', async t => {
  const seen = [];
  const app = await boot(t, async function* (s) { seen.push(s.cookieHeader); if (seen.length === 1) return; yield {content: '第二个号'}; });
  for (const c of ['sessionid=A', 'sessionid=B']) await app.services.importCookies({cookieHeader: c});
  const out = await ask(app);
  assert.equal(seen.length, 2, '应换号重发一次：' + JSON.stringify(seen));
  assert.ok(out.some(d => d.content === '第二个号'));
});

test('换号有上限：所有账号都空响应时最终报错而不是无限重试', async t => {
  let calls = 0;
  const app = await boot(t, async function* () { calls++; return; });
  await app.services.importCookies({cookieHeader: 'sessionid=A'});
  const err = await ask(app).then(() => null, e => e);
  assert.ok(err, '必须抛错');
  assert.equal(err.status, 502);
  assert.ok(calls <= 3, '单请求最多试 3 次，实际 ' + calls);
});

test('验证码与登录失效不换号：属于人工处理，不是瞬时抖动', async t => {
  let calls = 0;
  const app = await boot(t, async function* () { calls++; throw {upstream_code: 710022004}; });
  await app.services.importCookies({cookieHeader: 'sessionid=A'});
  const err = await ask(app).then(() => null, e => e);
  assert.equal(err.status, 429);
  assert.equal(calls, 1, '不应重发');
});

test('额度耗尽的账号被轮空：选号阶段直接排除', async t => {
  const app = await boot(t, async function* () { yield {content: 'ok'}; },
    {quota: async () => ({plan: 'free', windows: [{label: '每月', view: '已用 100%', percent: 100}]})});
  const {id} = await app.services.importCookies({cookieHeader: 'sessionid=A'});
  await app.services.quota(id);
  const snap = app.services.snapshot();
  assert.equal(snap.accounts[0].exhausted, true, '额度用完须落盘 exhausted');
  const err = await ask(app).then(() => null, e => e);
  assert.equal(err.status, 503);
  assert.equal(err.type, 'accounts_exhausted');
});

test('128k 上下文闸：超限请求当场拒，不进上游', async t => {
  let calls = 0;
  const app = await boot(t, async function* () { calls++; yield {content: 'ok'}; });
  await app.services.importCookies({cookieHeader: 'sessionid=A'});
  const big = 'a'.repeat(131072 * 4 + 10000);
  const err = await ask(app, {model: 'fixture', messages: [{role: 'user', content: big}]}).then(() => null, e => e);
  assert.equal(calls, 0, '超限不得打上游');
  assert.ok(err, '必须拒');
});

test('128k 估算：短消息不误杀', () => {
  assert.ok(estimateMessages([{role: 'user', content: '你好'}]) < 100);
});
