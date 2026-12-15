// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 真机冷启验证：并行 enable 的命令顺序约束、UA override 与 navigate 的先后、连接退避是否够快。
// 用法：node scripts/probe-coldstart.mjs [chromium路径]
import {createChatBrowser} from '../native/chat-browser.mjs';

const chromium = process.argv[2] || process.env.DW_CHROME_BIN || '/data/data/com.termux/files/usr/bin/chromium-browser';
const timings = [];
const errors = [];

const cb = createChatBrowser({
  chromium,
  readyWaitMs: 8000,
  onTiming: e => timings.push(e),
});

// 包一层 cdp.send 记录每条命令的耗时与错误（ensure 之后 cdp 才有值）。
const origEnsure = cb.ensure.bind(cb);
cb.ensure = async () => {
  const t0 = Date.now();
  await origEnsure();
  console.log('ensure 总耗时', Date.now() - t0, 'ms');
};

try {
  const t0 = Date.now();
  await cb.ensure();
  const cold = Date.now() - t0;
  console.log('connect + 冷启就绪:', cold, 'ms');

  // 验证 UA 是否真的生效（override 晚于 navigate 会看到默认 UA）
  const ua = await cb.cdp.send('Runtime.evaluate', {expression: 'navigator.userAgent', returnByValue: true});
  const uaValue = ua?.result?.value || '';
  console.log('页面 UA:', uaValue.slice(0, 80));
  console.log('UA 含 Windows NT（override 生效）:', /Windows NT/.test(uaValue));

  // 验证 readyState 与页面签名器是否就位
  const state = await cb.cdp.send('Runtime.evaluate', {expression: 'document.readyState', returnByValue: true});
  console.log('readyState:', state?.result?.value);
  const signer = await cb.cdp.send('Runtime.evaluate', {
    expression: '(()=>{const src=String(window.fetch);return {ready:document.readyState,signed:!src.includes("[native code]"),bdms:typeof window.bdms,head:src.slice(0,40)};})()',
    returnByValue: true
  });
  console.log('页面签名状态:', JSON.stringify(signer?.result?.value));

  // 验证签名入口可真实调用：frontierSign({...}) 应产出 {X-Bogus: string}。
  // 真机实测【2026-12-12】：frontierSign({'X-MS-STUB':'abc'}) -> {"X-Bogus":"fh3DWc/1mqhwv3yO"}；
  // bdms.init() 直接外部调用会因内部态缺失（reading 'boe'）报错，属正常，不需调 init。
  try {
    const sig = await cb.cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify(window.bdms.frontierSign({"X-MS-STUB":"probe"}))',
      returnByValue: true
    });
    const raw = sig?.result?.value || '';
    let ok = false;
    try {
      const parsed = JSON.parse(raw);
      ok = typeof parsed['X-Bogus'] === 'string' && parsed['X-Bogus'].length > 0;
    } catch {}
    console.log('签名可调用:', ok, '| 产出:', raw.slice(0, 80));
    if (!ok) errors.push('frontierSign 未产出 X-Bogus');
  } catch (e) {
    errors.push('frontierSign: ' + e.message);
    console.log('签名调用失败:', e.message);
  }

  // 验证 Network 域是否真的启用（并行 enable 若没生效，这里会报错）
  try {
    await cb.cdp.send('Network.setCookie', {name: 'probe', value: '1', domain: '.doubao.com', path: '/'});
    console.log('Network.setCookie 可用: true（Network.enable 已生效）');
  } catch (e) {
    errors.push('Network.setCookie: ' + e.message);
    console.log('Network.setCookie 失败:', e.message);
  }
} catch (e) {
  errors.push(e.message);
  console.log('冷启失败:', e.message);
} finally {
  await cb.close().catch(() => {});
}

console.log('--- 计时事件 ---');
for (const t of timings) console.log(JSON.stringify(t));
if (errors.length) {
  console.log('--- 错误 ---');
  for (const e of errors) console.log(e);
  process.exitCode = 1;
}
