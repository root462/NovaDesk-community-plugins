// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 端到端：浏览器代打路径「首字超时」必须真的触发换号，而不只是抛个错。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startNative} from '../native/gateway.mjs';

const boot = async (t, extra = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'dw-fb-e2e-'));
  const app = await startNative({
    dir: root, modelPort: 0, panelPort: 0, timer: false,
    client: {
      identity: async s => ({identity: 'id:' + s.cookieHeader, name: 'n'}),
      models: async () => ['fixture'],
      ...extra
    }
  });
  t.after(async () => { await app.stop(); await rm(root, {recursive: true, force: true}); });
  return app;
};

const ask = async (app, body = {model: 'fixture', messages: [{role: 'user', content: 'hi'}]}) => {
  const out = [];
  for await (const d of app.services.chat(body, {requestId: 'REQ'})) out.push(d);
  return out;
};

test('浏览器路径首字超时（504+transient）触发换号，第二个号成功出文', async t => {
  const seen = [];
  const app = await boot(t, {
    async *chat(s) {
      seen.push(s.cookieHeader);
      if (seen.length === 1) {
        // 与 chat-browser 首字截止一致的错误形状
        throw Object.assign(new Error('豆包工作 90 秒内没有回出首字，判为瞬时失败。'), {status: 504, transient: true});
      }
      yield {content: '第二个号' };
    }
  });
  for (const c of ['sessionid=A', 'sessionid=B']) await app.services.importCookies({cookieHeader: c});

  const out = await ask(app);
  assert.equal(seen.length, 2, '应换号重发一次，实际：' + JSON.stringify(seen));
  assert.ok(out.some(d => d.content === '第二个号'), '第二个号正文应透传');
});

test('首字超时若所有号都失败，最终报错而不是无限重试', async t => {
  let calls = 0;
  const app = await boot(t, {
    async *chat() {
      calls++;
      throw Object.assign(new Error('豆包工作 90 秒内没有回出首字，判为瞬时失败。'), {status: 504, transient: true});
    }
  });
  await app.services.importCookies({cookieHeader: 'sessionid=A'});

  const err = await ask(app).then(() => null, e => e);
  assert.ok(err, '必须抛错');
  assert.equal(err.status, 504);
  assert.ok(calls <= 3, '单请求最多试 3 次（FAILOVER_LIMIT），实际 ' + calls);
});

test('首字已有正文后的失败不再换号（避免重复正文）', async t => {
  const seen = [];
  const app = await boot(t, {
    async *chat(s) {
      seen.push(s.cookieHeader);
      yield {content: '前半段'};
      throw Object.assign(new Error('豆包工作 90 秒内没有回出首字，判为瞬时失败。'), {status: 504, transient: true});
    }
  });
  for (const c of ['sessionid=A', 'sessionid=B']) await app.services.importCookies({cookieHeader: c});

  const err = await ask(app).then(() => null, e => e);
  assert.ok(err, '已出正文后失败必须原样报错');
  assert.equal(seen.length, 1, '不得换号重发，实际发了 ' + seen.length + ' 次');
});
