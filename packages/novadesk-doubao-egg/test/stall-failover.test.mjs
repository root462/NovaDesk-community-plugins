// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 验证：已出正文后停滞，是否会被换号（导致总时长叠加）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startNative} from '../native/gateway.mjs';

const boot = async (t, extra = {}, appOpts = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'dw-stall-'));
  const app = await startNative({
    dir: root, modelPort: 0, panelPort: 0, timer: false, ...appOpts,
    client: {
      identity: async s => ({identity: 'id:' + s.cookieHeader, name: 'n'}),
      models: async () => ['fixture'],
      ...extra
    }
  });
  t.after(async () => { await app.stop(); await rm(root, {recursive: true, force: true}); });
  return app;
};

const ask = async app => {
  const out = [];
  for await (const d of app.services.chat({model: 'fixture', messages: [{role: 'user', content: 'hi'}]}, {requestId: 'R'})) out.push(d);
  return out;
};

const stallErr = () => Object.assign(new Error('豆包工作已连续 120 秒没有输出新内容，判为停滞。'), {status: 504, transient: true});

test('已出正文后停滞：不换号，只发一次请求', async t => {
  const seen = [];
  const app = await boot(t, {
    async *chat(s) {
      seen.push(s.cookieHeader);
      yield {content: '前半段'};
      throw stallErr();
    }
  });
  for (const c of ['sessionid=A', 'sessionid=B', 'sessionid=C']) await app.services.importCookies({cookieHeader: c});

  const err = await ask(app).then(() => null, e => e);
  assert.ok(err, '必须报错');
  assert.equal(seen.length, 1, '已出正文不得换号，实际发了 ' + seen.length + ' 次');
});

test('未出正文就停滞：可换号，最多试 FAILOVER_LIMIT 次', async t => {
  const seen = [];
  const app = await boot(t, {
    async *chat(s) {
      seen.push(s.cookieHeader);
      throw stallErr();
    }
  });
  for (const c of ['sessionid=A', 'sessionid=B', 'sessionid=C']) await app.services.importCookies({cookieHeader: c});

  const err = await ask(app).then(() => null, e => e);
  assert.ok(err);
  assert.ok(seen.length <= 3, '最多 3 次，实际 ' + seen.length);
  console.log('停滞换号次数', seen.length);
});

test('停滞预算逐轮收窄：不再 N×120s 叠加', async t => {
  const seen = [];
  const app = await boot(t, {
    async *chat(session, body, opts = {}) {
      seen.push(opts.stallMs);
      // 遵守传入的 stallMs 作为等待上限（缩到极小以免测试变慢）
      const wait = Math.min(opts.stallMs ?? 10000, 30);
      await new Promise(r => setTimeout(r, wait));
      throw stallErr();
    }
  }, {stallBudgetMs: 3000, firstByteBudgetMs: 5000});
  for (const c of ['sessionid=A', 'sessionid=B', 'sessionid=C']) await app.services.importCookies({cookieHeader: c});

  await ask(app).then(() => null, e => e);
  assert.ok(seen.length >= 2, '至少两轮，实际 ' + seen.length);
  console.log('各轮 stallMs:', JSON.stringify(seen));
  assert.ok(seen[0] <= 5000, '首轮不得超过首字预算，实际 ' + seen[0]);
  assert.ok(seen[1] < seen[0], '后续轮次必须收窄：' + seen[1] + ' < ' + seen[0]);
});
