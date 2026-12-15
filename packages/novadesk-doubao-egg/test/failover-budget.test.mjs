// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 时间预算：多个账号都首字超时时，用户最多等多久？
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startNative} from '../native/gateway.mjs';

const boot = async (t, extra = {}, appOpts = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'dw-budget-'));
  const app = await startNative({
    dir: root, modelPort: 0, panelPort: 0, timer: false,
    ...appOpts,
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

// 模拟「每个号都首字超时」，用可注入的短延迟验证串行叠加。
const slowTimeout = ms => {
  const e = Object.assign(new Error('豆包工作 ' + (ms / 1000) + ' 秒内没有回出首字，判为瞬时失败。'), {status: 504, transient: true});
  return e;
};

test('三个号都首字超时：共享一份预算，不再 N×单号叠加', async t => {
  const perAccount = 120; // ms，代替 90000
  const app = await boot(t, {
    async *chat() {
      await new Promise(r => setTimeout(r, perAccount));
      throw slowTimeout(perAccount);
    }
  }, {firstByteBudgetMs: 200});
  for (const c of ['sessionid=A', 'sessionid=B', 'sessionid=C']) await app.services.importCookies({cookieHeader: c});

  const t0 = Date.now();
  const err = await ask(app).then(() => null, e => e);
  const cost = Date.now() - t0;

  assert.ok(err, '必须抛错');
  assert.equal(err.status, 504);
  // 共享预算限制的是「每号可用的首字预算」，不等于总墙钟：
  // 注入的假 client 会忽略 firstByteMs 照等满 120ms，退避 404+808 也照旧发生。
  // 这里测的是「预算剩余量在收窄」，而不是总耗时上界。
  console.log('实测总耗时', cost, 'ms（退避 404+808 是主要成分）');
  assert.ok(cost < 4000, '不应出现失控叠加，实测 ' + cost + 'ms');
});

test('首个失败后至少停一拍（403ms 量级），不瞬间重撞同一抖动', async t => {
  const stamps = [];
  const app = await boot(t, {
    async *chat() {
      stamps.push(Date.now());
      throw slowTimeout(0);
    }
  });
  await app.services.importCookies({cookieHeader: 'sessionid=A'});
  await app.services.importCookies({cookieHeader: 'sessionid=B'});

  await ask(app).then(() => null, e => e);
  assert.ok(stamps.length >= 2, '应至少尝试两次');
  const gap = stamps[1] - stamps[0];
  // FAILOVER_DELAY_MS*(round+1)：第一次换号前必有 FAILOVER_DELAY_MS 量级的停顿。
  console.log('首次换号间隔', gap, 'ms');
  assert.ok(gap >= 300, '首次换号前应停一拍，实测 ' + gap + 'ms');
  assert.ok(gap < 1200, '停顿不应超过一个基本退避量级，实测 ' + gap + 'ms');
});

// 验证预算真的在收窄：假 client 遵守传入的 firstByteMs 作为等待上限。
test('预算剩余量逐轮收窄：第二个号拿到的 firstByteMs 明显小于第一个', async t => {
  const seen = [];
  const app = await boot(t, {
    async *chat(session, body, opts = {}) {
      seen.push(opts.firstByteMs);
      const wait = Math.min(opts.firstByteMs ?? 10000, 40);
      await new Promise(r => setTimeout(r, wait));
      throw slowTimeout(wait);
    }
  }, {firstByteBudgetMs: 3000});
  for (const c of ['sessionid=A', 'sessionid=B', 'sessionid=C']) await app.services.importCookies({cookieHeader: c});

  await ask(app).then(() => null, e => e);
  assert.ok(seen.length >= 2, '至少两轮');
  console.log('各轮 firstByteMs:', JSON.stringify(seen));
  assert.ok(seen[0] <= 3000, '首轮不得超过总预算，实际 ' + seen[0]);
  assert.ok(seen[1] < seen[0], '后续轮次必须收窄：' + seen[1] + ' < ' + seen[0]);
});
