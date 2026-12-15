// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// native/checkin-browser.mjs —— 无头 Chromium 真签到（手机版）
// 原理【实测】：活动页 async/pc_agent-explore_page.js 中 DailyCheckIn({scene: campaignGroupCode})
//   campaignGroupCode = "pc_incentive_task_mvp_v3"，成功判据 data.checked_in === true。
//   请求必须由页面自身 API 层发出（自动带 a_bogus + 全套查询参数），裸 fetch 复现不了，
//   故用无头浏览器点 [data-reward-code="daily_signin"] 按钮。UA 带 SamanthaDoubao/x.y.z 才渲染卡片。
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, accessSync, constants } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { browserCandidates } from '../platform.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 SamanthaDoubao/2.33.3';
const EXPLORE = 'https://www.doubao.com/pc/agent-explore';
const CARD_SEL = '[data-reward-code="daily_signin"]';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function findChromium(env = process.env) {
  const cands = [
    env.DW_CHROME_BIN,
    env.DW_EDGE_BIN,
    env.PREFIX && join(env.PREFIX, 'bin/chromium-browser'),
    '/data/data/com.termux/files/usr/bin/chromium-browser',
    '/data/data/com.termux/files/usr/bin/chromium',
    ...browserCandidates(process.platform, homedir(), env).map(b => b.path),
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  ].filter(Boolean);
  const unique = [...new Set(cands)];
  const mode = process.platform === 'win32' ? constants.F_OK : constants.X_OK;
  for (const p of unique) {
    try { if (existsSync(p)) { accessSync(p, mode); return p; } } catch (_) {}
  }
  return null;
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.waiters = new Map(); this.listeners = new Map();
    ws.addEventListener('message', ev => {
      let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString()); } catch (_) { return; }
      if (m.id && this.waiters.has(m.id)) {
        const w = this.waiters.get(m.id); this.waiters.delete(m.id);
        m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result);
        return;
      }
      // CDP 事件也走同一通道：交给注册的监听器（Network.responseReceived 等）。
      const fns = this.listeners.get(m.method);
      if (fns) for (const fn of fns) { try { fn(m.params); } catch (_) {} }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.waiters.set(id, { res, rej });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { this.waiters.delete(id); rej(e); }
    });
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

export function parseCookies(cookieHeader) {
  const out = [];
  for (const part of String(cookieHeader || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    // 空名或含分隔符的片段直接丢弃：SetCookie 不允许空名，带进去会被 CDP 拒绝。
    if (!name || /[;,\s]/.test(name)) continue;
    out.push({ name, value: part.slice(i + 1).trim() });
  }
  return out;
}

// 纯函数：DOM 卡片状态 → 该不该点。返回 {status,...} 表示就此收尾；返回 {} 表示可以点击领取。
// 关键语义：queryOnly（复查）即便看到「立即签到」也不点，避免同一自然日重复提交。
export function decideCardAction(state, queryOnly = false) {
  if (state === 'no_card') return { status: 'inactive', message: '页面上没有签到卡片（该账号今日已签，或没有此活动）。' };
  if (state === 'card_nobtn') return { status: 'done', message: '该账号今日已签到（卡片无按钮）。' };
  if (String(state).indexOf('立即签到') < 0) return { status: 'inactive', message: '卡片状态：' + state };
  if (queryOnly) return { status: 'pending', message: '卡片仍可签到，豆包侧尚未落账，本轮不重复提交。' };
  return {};
}

// 主函数：返回 {status, checked_in, reward_amount, continuous_days, message}
export async function browserCheckin(session, { signal, timeoutMs = 90000, chromium, queryOnly = false, reserve, impl } = {}) {
  // impl 注入点：测试用假实现替换真实 CDP 流程，生产不传即走无头 Chromium。
  if (typeof impl === 'function') return impl(session, { signal, queryOnly, reserve });
  const bin = chromium || findChromium();
  if (!bin) return { status: 'unavailable', message: '未找到 chromium，无法进行浏览器签到（请在 Termux 安装 chromium）。' };
  const cookieHeader = session && (session.cookieHeader || (Array.isArray(session.cookies) ? session.cookies.map(c => c.name + '=' + c.value).join('; ') : ''));
  const cookies = parseCookies(cookieHeader);
  if (!cookies.length) return { status: 'auth', message: '缺少登录 Cookie。' };

  const profile = await mkdtemp(join(tmpdir(), 'dbck-'));
  const port = 9300 + Math.floor(Math.random() * 400);
  const proc = spawn(bin, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
    '--window-size=1280,900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });

  let cdp = null;
  const cleanup = async () => {
    try { if (cdp) cdp.close(); } catch (_) {}
    try { proc.kill('SIGKILL'); } catch (_) {}
    try { await rm(profile, { recursive: true, force: true }); } catch (_) {}
  };
  const deadline = Date.now() + timeoutMs;
  const guard = () => { if (Date.now() > deadline) throw new Error('签到超时'); if (signal && signal.aborted) throw new Error('已取消'); };

  try {
    // 等调试端口
    let ver = null;
    for (let i = 0; i < 40; i++) {
      guard();
      try { const r = await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(500) }); if (r.ok) { ver = await r.json(); break; } } catch (_) {}
      await sleep(300);
    }
    if (!ver) return { status: 'error', message: 'chromium 启动失败或调试端口未就绪。' };

    // 连页面 target
    let wsUrl = null;
    for (let i = 0; i < 20; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + port + '/json', { signal: AbortSignal.timeout(800) })).json();
        const pg = list.find(t => t.type === 'page');
        if (pg && pg.webSocketDebuggerUrl) { wsUrl = pg.webSocketDebuggerUrl; break; }
        if (list.length) { wsUrl = 'ws://127.0.0.1:' + port + '/devtools/page/' + list[0].id; break; }
      } catch (_) {}
      await sleep(300);
    }
    if (!wsUrl) return { status: 'error', message: '无法连接浏览器页面。' };

    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    cdp = new CDP(ws);
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
    await cdp.send('Network.setUserAgentOverride', { userAgent: UA });
    // 签到回执可能走 fetch 也可能走 XHR：用 CDP Network 事件兜底抓 body，
    // 只靠 window.fetch 探针会漏掉 XHR 路径（实测 710010702 账号就是这样漏的）。
    let cdpRespBody = null;
    cdp.on('Network.responseReceived', p => {
      if (String(p?.response?.url || '').indexOf('landing/checkin') < 0) return;
      cdp.send('Network.getResponseBody', { requestId: p.requestId })
        .then(r => { if (r?.body) cdpRespBody = r.body; })
        .catch(() => {});
    });
    for (const ck of cookies) { try { await cdp.send('Network.setCookie', { name: ck.name, value: ck.value, domain: '.doubao.com', path: '/', secure: true }); } catch (_) {} }

    // 页面脚本一加载就先装探针（Page.addScriptToEvaluateOnNewDocument），
    // 否则等到导航后 7 秒再注入，页面早发的 landing/checkin 请求会漏抓。
    const installProbe = `window.__ck=window.__ck||{resp:null,req:null};
      if(!window.__ckInstalled){window.__ckInstalled=1;
        var of=window.fetch;window.fetch=function(u,o){
          var s=String(u);
          if(s.indexOf('landing/checkin')>=0){try{window.__ck.req=o&&o.body;}catch(_){}}
          return of.apply(this,arguments).then(function(r){
            if(s.indexOf('landing/checkin')>=0){try{r.clone().text().then(function(t){window.__ck.resp=t;});}catch(_){}}
            return r;
          });
        };
        var oo=window.XMLHttpRequest&&XMLHttpRequest.prototype.open, os=window.XMLHttpRequest&&XMLHttpRequest.prototype.send;
        if(oo&&os){XMLHttpRequest.prototype.open=function(m,u){this.__ckUrl=String(u);return oo.apply(this,arguments);};
          XMLHttpRequest.prototype.send=function(){var x=this;if(String(x.__ckUrl||'').indexOf('landing/checkin')>=0){
            x.addEventListener('load',function(){try{window.__ck.resp=x.responseText;}catch(_){}});}return os.apply(this,arguments);};}
      }
       'ok'`;
    try { await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: installProbe }); } catch (_) {}

    await cdp.send('Page.navigate', { url: EXPLORE });

    // 等页面/卡片渲染，再补注入一次（应对已加载的页面上下文）
    guard();
    await sleep(7000);
    try { await cdp.send('Runtime.evaluate', { expression: installProbe, returnByValue: true }); } catch (_) {}

    // 等待卡片（最多再等 ~12s）
    const probeExpr = `(function(){var cd=document.querySelector('${CARD_SEL}');if(!cd)return 'no_card';var b=cd.querySelector('button');return b?('btn:'+b.innerText):'card_nobtn';})()`;
    let state = 'no_card';
    for (let i = 0; i < 8; i++) {
      guard();
      const r = await cdp.send('Runtime.evaluate', { expression: probeExpr, returnByValue: true });
      state = r.result.value || 'no_card';
      if (state.indexOf('btn:') >= 0 || state === 'card_nobtn') break;
      await sleep(1500);
    }

    // 卡片状态 → 动作判定（纯函数，测试覆盖；queryOnly 复查绝不点击）。
    const decision = decideCardAction(state, queryOnly);
    if (decision.status) return decision;
    // 真实领取前先持久预约：reserve 抛错（今日已提交过）就不点按钮。
    if (typeof reserve === 'function') await reserve();

    // 点击按钮（用户手势），让页面 API 层发请求
    await cdp.send('Runtime.evaluate', {
      expression: `(function(){var b=document.querySelector('${CARD_SEL} button');if(b)b.click();return !!b;})()`,
      returnByValue: true, userGesture: true,
    });

    // 轮询回执：优先页面 fetch 探针，其次 CDP Network 抓到的 body（XHR 路径）。
    let parsed = null;
    for (let i = 0; i < 12; i++) {
      guard();
      await sleep(1000);
      const rr = await cdp.send('Runtime.evaluate', { expression: '(window.__ck&&window.__ck.resp)||null', returnByValue: true });
      const resp = rr.result.value || cdpRespBody;
      if (resp) { try { parsed = JSON.parse(resp); } catch (_) {} if (parsed) break; }
    }

    if (!parsed) return { status: 'pending', message: '点击后未捕获到签到回执（可能仍在处理，稍后复查即可）。' };
    if (parsed.code === 0 && parsed.data && parsed.data.checked_in === true) {
      return {
        status: 'claimed',
        checked_in: true,
        reward_amount: parsed.data.reward_amount || 0,
        continuous_days: parsed.data.continuous_days || 0,
        checkin_date: parsed.data.checkin_date || '',
        message: '签到成功，获得 ' + (parsed.data.reward_amount || 0) + ' 额度。',
      };
    }
    if (parsed.data === null && parsed.code) {
      return { status: 'failed', code: parsed.code, message: '签到失败：' + (parsed.msg || parsed.message || ('code ' + parsed.code)) };
    }
    if (parsed.code === 0 && parsed.data && parsed.data.checked_in === false) {
      return { status: 'failed', message: '签到未完成（checked_in=false）。' };
    }
    return { status: 'failed', message: '未知回执：' + JSON.stringify(parsed).slice(0, 120) };
  } catch (e) {
    return { status: 'error', message: String(e && e.message || e) };
  } finally {
    await cleanup();
  }
}

