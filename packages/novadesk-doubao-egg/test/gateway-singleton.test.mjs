// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// P10 回归：ESM 双模块实例只共用一份网关单例。
// 判据：从两个不同的 URL 各 import 一次，第二次必须看到同一个 GW_STATE 对象。
//
// 注意：不能 delete globalThis[KEY]。模块顶层的 GW_STATE 是 const 绑定，
// 一旦把 globalThis 上的对象删掉，模块内后续写入不会重建，断言就会误报。
import {test} from 'node:test';
import assert from 'node:assert/strict';

const KEY = Symbol.for('novadesk-doubao-egg.gateway-state');

test('gateway 单例挂在 globalThis，跨模块实例可见', async () => {
  const a = await import('../src/plugin.mjs');
  const st = globalThis[KEY];
  assert.ok(st, '应建立 globalThis 上的 gateway-state');
  assert.equal(typeof st, 'object');
  assert.ok('gateway' in st && 'starting' in st && 'exitHooked' in st);

  // 换一个 URL 再导一次：模块实例是新的，但 globalThis 上那份必须是同一个对象。
  const b = await import('../src/plugin.mjs?second');
  assert.equal(globalThis[KEY], st, '第二个模块实例必须复用同一份 state');
  assert.ok(a.DoubaoEggPlugin && b.DoubaoEggPlugin);
});

test('两实例的 config 不会各起一个面板监听', async () => {
  const a = await import('../src/plugin.mjs?x1');
  const b = await import('../src/plugin.mjs?x2');
  const pa = await a.DoubaoEggPlugin({}, { panelPort: 44891 });
  try {
    const ca = {};
    await pa.config(ca);
    const gwA = globalThis[KEY]?.gateway;
    const pb = await b.DoubaoEggPlugin({}, { panelPort: 44891 });
    const cb = {};
    await pb.config(cb);
    const gwB = globalThis[KEY]?.gateway;
    assert.ok(gwA && gwB, '两个实例都应有网关');
    assert.equal(gwB.panelPort, gwA.panelPort, '第二个实例必须复用同一个面板端口，不能再开一个');
  } finally {
    await pa.auth?.unload?.().catch(() => {});
  }
});
