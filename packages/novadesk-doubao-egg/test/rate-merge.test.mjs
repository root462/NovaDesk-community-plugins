// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// P6/P9 回归：config() 与 provider.models() 都必须让真实倍率压过往期落盘的 rate=0。
// 注意一：config() 会尝试起内嵌面板（起不来只记日志）。每个用例结束都 unload()，
// 否则 node --test 会因未关的监听与定时器挂住不退出。
// 注意二：unload() 会把模块级 dynamicModels 置空，下一个用例必须先 config() 重新填充，
// 否则 modelsAsConfig() 落到 STATIC_MODELS（那里面没有 5 / seed-lite-7b 这些运行时模型）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DoubaoEggPlugin} from '../src/plugin.mjs';

const IDS = ['5', 'seed-lite-7b', 'person-glm-5-4'];

async function withPlugin(port, fn) {
  const p = await DoubaoEggPlugin({}, { panelPort: port });
  try {
    const cfg = {};
    await p.config(cfg);
    return await fn(p, cfg);
  } finally {
    await p.auth?.unload?.().catch(() => {});
  }
}

test('provider.models 收到空数组时回落到自带目录，不返回空表', async () => {
  await withPlugin(44871, async (p) => {
    const out = await p.provider.models({ id: 'doubaoegg', models: [] });
    assert.equal(Array.isArray(out), false, '应返回对象而不是数组');
    assert.ok(Object.keys(out).length > 0, '应返回非空目录');
  });
});

// P9 语义：宿主旧表只在插件没有该 id 时补位，同名 id 一律以插件算出的值为准。
test('provider.models 用插件目录覆盖宿主旧表（真实倍率优先）', async () => {
  await withPlugin(44872, async (p) => {
    const given = {
      x: { id: 'x', rate: 9 },
      '5': { id: '5', rate: 0, rateWas: 0 },
    };
    const out = await p.provider.models({ id: 'doubaoegg', models: given });
    assert.ok(out.x, '插件没有的 id 应保留宿主的');
    assert.equal(out.x.rate, 9, '插件没有的 id 应保留宿主的倍率');
    assert.equal(out['5'].rate, 0.65, '插件有的 id 应以插件值为准');
  });
});

test('config() 里真实 rate 压过 was.models 里的 0', async () => {
  await withPlugin(44873, async (p, cfg) => {
    const p2 = await DoubaoEggPlugin({}, { panelPort: 44874 });
    try {
      const stale = {};
      for (const id of IDS) stale[id] = { id, rate: 0, rateWas: 0, free: false };
      const cfg2 = { provider: { doubaoegg: { models: stale, maxConcurrency: 2 } } };
      await p2.config(cfg2);
      const models = cfg2.provider.doubaoegg.models;
      assert.equal(models['5'].rate, 0.65, '5 的真实倍率应压过 0');
      assert.equal(models['seed-lite-7b'].rate, 0.01, 'seed-lite-7b 的真实倍率应压过 0');
      assert.equal(cfg2.provider.doubaoegg.maxConcurrency, 2, '宿主字段应继承');
    } finally {
      await p2.auth?.unload?.().catch(() => {});
    }
  });
});
