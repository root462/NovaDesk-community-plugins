// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 真机契约测试：模型目录必须来自 get_item_conf，且 parseCatalog 能认出 item_list。
// 不需要浏览器：走普通 HTTPS + cookie，缺 vault 时跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {openStore} from '../native/store.mjs';
import {normalizeSession} from '../native/services.mjs';
import {parseCatalog} from '../native/doubao-client.mjs';

// 用独立变量：DW_STATE_DIR 会改变 launcher 测试的 state 路径，污染同进程其他用例。
const STATE_DIR = process.env.DW_LIVE_STATE_DIR || '';
const skip = !STATE_DIR || !existsSync(STATE_DIR + '/native-vault.json')
  ? 'DW_LIVE_STATE_DIR 未指向含 native-vault.json 的目录'
  : false;

const ORIGIN = 'https://www.doubao.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const QS = {
  version_code: '20800', language: 'zh', device_platform: 'web', doubao_device_platform: 'web',
  aid: '497858', os: 'windows', real_aid: '497858', pkg_type: 'release_version',
  pc_version: '3.49.10', doubao_pc_version: '3.49.10', region: 'CN', sys_region: 'CN',
  samantha_web: '1', web_platform: 'browser', 'use-olympus-account': '1',
};

test('真机契约：get_item_conf 返回非空 item_list，且 parseCatalog 能解析', {skip, timeout: 60000}, async () => {
  const store = await openStore({dir: STATE_DIR});
  try {
    const accounts = (store.snapshot().accounts || []).filter(a => a && a.enabled !== false);
    const acc = accounts.find(a => a.pluginSecret) || accounts[0];
    assert.ok(acc, '状态文件里没有可用账号');
    const session = normalizeSession(acc.pluginSecret || acc.session);
    const jar = new Map(session.cookieHeader.split('; ').map(k => [k.slice(0, k.indexOf('=')), k.slice(k.indexOf('=') + 1)]));

    const post = async (path, body) => {
      const qs = new URLSearchParams(QS);
      for (const k of ['device_id', 'web_id']) { const v = jar.get(k); if (v) qs.set(k, v); }
      const r = await fetch(ORIGIN + path + '?' + qs.toString(), {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(25000),
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json, text/plain, */*',
          'Agw-Js-Conv': 'str', Origin: ORIGIN, Referer: ORIGIN + '/chat/',
          'User-Agent': UA, Cookie: session.cookieHeader
        },
        body: JSON.stringify(body),
      });
      return JSON.parse(await r.text());
    };

    const launch = await post('/alice/user/launch', {});
    assert.equal(launch.code, 0, 'launch 应 code=0，实际 ' + launch.code);
    const bot = launch.data && launch.data.assistant_bot_id;
    assert.ok(bot, 'launch 应返回 assistant_bot_id');

    const gic = await post('/alice/slot/action_bar_v3/get_item_conf', {language_code: 'zh', bot_id: bot});
    assert.equal(gic.code, 0, 'get_item_conf 应 code=0，实际 ' + gic.code);
    const items = Object.keys((gic.data && gic.data.item_list) || {});
    assert.ok(items.length > 0, 'item_list 不得为空（上游契约变更）');

    const models = parseCatalog(gic);
    assert.ok(Object.keys(models).length > 0, 'parseCatalog 应能从 item_list 解析出模型');
    for (const [id, m] of Object.entries(models)) {
      assert.equal(typeof id, 'string');
      assert.ok(id.length > 0 && !id.includes('undefined'), '模型 id 不得为 null/undefined：' + id);
      assert.equal(m.id, id);
    }
  } finally {
    await store.close?.();
  }
});
