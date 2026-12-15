// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 真机冒烟：签名入口必须能产出 X-Bogus。需要本机 Chromium，缺失则跳过（不阻塞 CI）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createChatBrowser} from '../native/chat-browser.mjs';

const candidates = [
  process.env.DW_CHROME_BIN,
  process.env.PREFIX ? process.env.PREFIX + '/bin/chromium-browser' : '',
  '/data/data/com.termux/files/usr/bin/chromium-browser',
].filter(Boolean);

const chromium = candidates.find(p => { try { return existsSync(p); } catch { return false; } });
// 默认：本机有 chromium 就跑（签名器失效必须能被发现）；
// DW_LIVE_CHROME=0 显式跳过（CI 无浏览器或想省 4-8s 时用）。
const forcedOff = process.env.DW_LIVE_CHROME === '0';
const skip = forcedOff ? 'DW_LIVE_CHROME=0' : (chromium ? false : '本机未找到 chromium');

test('真机冒烟：chromium 冷启后 frontierSign 能产出 X-Bogus', {skip, timeout: 60000}, async () => {
  const cb = createChatBrowser({chromium, readyWaitMs: 20000});
  try {
    await cb.ensure();
    const r = await cb.cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify(window.bdms.frontierSign({"X-MS-STUB":"test"}))',
      returnByValue: true
    });
    const raw = r?.result?.value || '';
    assert.ok(raw, '必须返回内容，实际 ' + raw);
    const parsed = JSON.parse(raw);
    assert.equal(typeof parsed['X-Bogus'], 'string', '应产出 X-Bogus 字符串');
    assert.ok(parsed['X-Bogus'].length >= 8, 'X-Bogus 长度异常：' + parsed['X-Bogus']);
  } finally {
    await cb.close().catch(() => {});
  }
});
