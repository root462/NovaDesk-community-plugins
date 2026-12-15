// The native panel and its settings read a loopback service in NovaDesk's host.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { chmodSync, createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { novadeskUI, openStar } from './novadesk-ui.mjs';
import * as float from './float.mjs';
import { exportHud, hudStatus, removeHud } from './hud.mjs';
import { novadeskPort, keptQuotas, refreshQuotas } from './novadesk.mjs';
import { todayTokens } from './usage.mjs';
import { accountStatusRevision, describeAll, enabledQuotaRows, slugFor, writeReadingsCache } from './quotas.mjs';
import { cachedReadings, panelStyles, load as loadState, save as saveState, storeReadings } from './state.mjs';
import { adoptLegacyState, claudeDir, hudDir, isMac, novadeskLanguage, pluginRoot, stateDir } from './paths.mjs';
import { release as osRelease } from 'node:os';
import { pluginState } from './lifecycle.mjs';

const webDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/static/style.css', ['style.css', 'text/css']], ['/static/app.js', ['app.js', 'text/javascript']],
  ['/i18n.js', ['i18n.js', 'text/javascript']], ['/locales.js', ['locales.js', 'text/javascript']], ['/control.js', ['control.js', 'text/javascript']],
]);
for (const provider of ['codex', 'zcode', 'ollama-cloud', 'clinepass']) {
  assets.set(`/static/logos/${provider}.png`, [`logos/${provider}.png`, 'image/png']);
}
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const defaultPort = 3483;

function invalid(message, status = 400) {
  return Object.assign(new Error(message), { httpStatus: status });
}

function slugs(input) {
  if (!Array.isArray(input) || input.length > 1000 || !input.every(s => typeof s === 'string' && /^mqp-[\w.-]{1,120}$/u.test(s))) {
    throw invalid('账号选择无效，请重新选择。');
  }
  return [...new Set(input)];
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw invalid('需要 JSON 请求。', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 128 * 1024) throw invalid('请求过大。', 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* report a client error */ }
  throw invalid('无效的 JSON 对象。');
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

// An export is explicit and takes a snapshot of the requested order. A missing
// account fails the whole operation, so an incomplete read cannot remove peers.
export async function doExport(env, mode, requested) {
  if (!['off', 'hud', 'statusline', 'replace'].includes(mode)) throw invalid('请选择有效的 HUD 模式。');
  const selection = slugs(requested ?? loadState(env).selection);
  if (mode === 'off' || !selection.length) {
    const report = removeHud({ env });
    saveState({ hudMode: 'off', exportedAt: Date.now(), selection }, env);
    return { ...report, hud: hudStatus({ env }) };
  }
  let rows;
  try {
    rows = describeAll(await keptQuotas(env));
  } catch {
    throw invalid('无法读取 NovaDesk 的账号，请在网关恢复后写入。');
  }
  const accounts = selection.map(slug => rows.find(row => row.slug === slug));
  if (accounts.some(row => !row)) throw invalid('选中的账号已不可用或身份不唯一，请检查选择。');
  const report = exportHud({ accounts, mode, env });
  saveState({ selection, hudMode: mode, exportedAt: Date.now() }, env);
  return { ...report, hud: hudStatus({ env }) };
}

export function createService({ env = process.env, port = Number(env.QHUD_PORT) || defaultPort, hostPid = 0 } = {}) {
  const controlToken = randomBytes(32).toString('hex');
  const accountRevision = () => accountStatusRevision(env);
  let sourcePort = novadeskPort(env);
  let snapshot = { at: 0, accounts: cachedReadings(env, sourcePort), error: '' };
  let pendingRead, pendingRefresh, watchdog, exporting = false, autoTimer, lastAutoAt = 0, stopping = false, unknownSince = 0;
  // Every novadesk host that called in. novadesk restarts its host on any plugin
  // change, and the new host must hand its pid over before the old one goes,
  // so the service follows the newest host instead of dying with the first.
  const hosts = new Map();
  // Open appearance streams: a settings save reaches every floating window at
  // once, so the new opacity is visible without waiting for a poll.
  const appearanceWaiters = new Set();
  const appearance = () => { const s = loadState(env); return { opacity: s.opacity, contentOpacity: s.contentOpacity, style: s.style, showTokens: s.showTokens }; };
  function pushAppearance() {
    for (const waiter of appearanceWaiters) waiter.respond();
  }
  const hostAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const hostMark = pid => {
    try { return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', timeout: 2000 }).trim(); }
    catch { return ''; }
  };
  function registerHost(pid) {
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || !hostAlive(pid)) return false;
    hosts.set(pid, hostMark(pid));
    return true;
  }
  function checkHosts() {
    if (!hosts.size) return;
    for (const [pid, mark] of hosts) {
      if (!hostAlive(pid) || (mark && hostMark(pid) !== mark)) hosts.delete(pid);
    }
    if (!hosts.size) shutdown('novadesk exited').catch(() => {});
  }
  async function fetchAccounts(fresh) {
    const port = novadeskPort(env);
    const revision = accountRevision();
    if (port !== sourcePort) {
      snapshot = { at: 0, accounts: [], error: '' };
      sourcePort = port;
    }
    try {
      const raw = fresh ? await refreshQuotas(env) : await keptQuotas(env);
      const rows = describeAll(raw);
      if (!snapshot.at || snapshot.error || JSON.stringify(rows) !== JSON.stringify(snapshot.accounts)) {
        try { storeReadings(env, port, rows); }
        catch (error) { console.error('[quota-hud] 保存离线读数失败', error.message); }
      }
      snapshot = { at: Date.now(), revision, raw, accounts: rows, error: '' };
    } catch (e) {
      snapshot = { ...snapshot, at: Date.now(), revision, error: String(e.message || e), accounts: enabledQuotaRows(snapshot.accounts, env).map(a => ({ ...a, stale: true, freshness: 'stale' })) };
    }
    return snapshot;
  }
  function accounts({ fresh = false } = {}) {
    if (pendingRefresh) return pendingRefresh;
    if (fresh) {
      pendingRefresh = Promise.resolve(pendingRead).then(() => fetchAccounts(true)).finally(() => { pendingRefresh = null; });
      return pendingRefresh;
    }
    if (pendingRead) return pendingRead;
    if (snapshot.at && snapshot.revision === accountRevision() && Date.now() - snapshot.at < 2000) return Promise.resolve(snapshot);
    pendingRead = fetchAccounts(false).finally(() => { pendingRead = null; });
    return pendingRead;
  }
  // The status line is short-lived and may miss the gateway; every successful
  // poll here publishes the same last-good read it would have written itself.
  function publishReadings(raw) {
    try {
      if (!Array.isArray(raw) || !raw.length) return;
      const hud = hudStatus({ env });
      if (!['statusline', 'replace'].includes(hud.mode) || !hud.selected?.length) return;
      const wanted = new Set(hud.selected);
      // The renderer matches raw gateway rows, so the cache keeps the same shape
      // rather than this service's normalized view.
      const rows = raw.filter(row => wanted.has(slugFor(row)));
      if (rows.length) writeReadingsCache(hudDir(env), rows, hud.selected);
    } catch { /* a cache is an optimization, never a reason to fail a poll */ }
  }
  // A reading can only be as new as novadesk's own vendor poll. When it falls
  // behind the user's interval, ask novadesk to poll now instead of showing the
  // same numbers for hours. The vendor call is throttled: one attempt a minute
  // at most, and none at all while a previous refresh is still running.
  // Off or removed in novadesk, the plugin must leave nothing behind: no window
  // reopening every half minute, no vendor polls, no service on 3477.
  async function shutdown(reason) {
    if (stopping) return;
    stopping = true;
    console.error('[quota-hud] stopping:', reason);
    try { if (float.ownedBy(service.url, env)) float.close(env); } catch { /* already gone */ }
    clearInterval(watchdog);
    clearInterval(autoTimer);
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
    if (env.QHUD_NO_EXIT !== '1') process.exit(0);
  }

  // "unknown" (an unreadable list, or a portable novadesk whose folder this is
  // not) is not proof of removal; the host watchdog ends the service with
  // novadesk itself. Only a list that was read and lacks the plugin stops it.
  function checkLifecycle() {
    const state = pluginState(env);
    if (state === 'on') { unknownSince = 0; return state; }
    if (state === 'unknown') return state;
    shutdown(`plugin ${state}`).catch(() => {});
    return state;
  }

  async function maintain(now = Date.now()) {
    if (pluginState(env) !== 'on') return { refreshed: false, reason: 'plugin-off' };
    const state = loadState(env);
    const interval = Number(state.autoRefreshSeconds);
    if (!Number.isInteger(interval) || interval <= 0) return { refreshed: false, reason: 'off' };
    if (pendingRefresh || exporting) return { refreshed: false, reason: 'busy' };
    if (now - lastAutoAt < 60_000) return { refreshed: false, reason: 'cooldown' };
    const active = ['statusline', 'replace', 'hud'].includes((() => {
      try { return hudStatus({ env }).mode; } catch { return 'off'; }
    })()) || float.status(env).running;
    if (!active) return { refreshed: false, reason: 'idle' };
    try {
      const current = await accounts({});
      publishReadings(current.raw);
      if (current.error) return { refreshed: false, reason: 'error' };
      const newest = current.accounts.reduce((latest, a) => {
        const at = Date.parse(a.readAt);
        return Number.isFinite(at) ? Math.max(latest, at) : latest;
      }, 0);
      if (newest && now - newest < interval * 1000) return { refreshed: false, reason: 'fresh' };
      lastAutoAt = now;
      const refreshed = await accounts({ fresh: true });
      publishReadings(refreshed.raw);
      return { refreshed: true, error: refreshed.error };
    } catch (e) {
      return { refreshed: false, reason: String(e.message || e) };
    }
  }
  function preferencesRevision(state, accountsRevision) {
    return JSON.stringify([state.style, state.refreshSeconds, state.autoRefreshSeconds, state.floatingSelection, state.floatingOrder || [], accountsRevision]);
  }
  async function payload(fresh = false) {
    const q = await accounts({ fresh });
    if (!q.error) publishReadings(q.raw);
    const state = loadState(env);
    const visible = new Set(q.accounts.map(a => a.slug));
    const visibleOnly = list => list.filter(slug => visible.has(slug));
    let hud;
    try { hud = hudStatus({ env }); } catch (e) {
      hud = { installed: false, selected: [], entries: [], mode: 'off', error: e.message };
    }
    return {
      preferencesRevision: preferencesRevision(state, q.revision), accountsRevision: q.revision, application: 'novadesk-quota-hud', servicePid: process.pid, version, novadesk: { port: novadeskPort(env), error: q.error },
      accounts: (() => { const tokens = todayTokens(env); return q.accounts.map(a => ({ ...a, todayTokens: tokens.get(a.provider) || 0 })); })(),
      selection: visibleOnly(state.selection), floatingSelection: state.floatingSelection && visibleOnly(state.floatingSelection), floatingOrder: visibleOnly(state.floatingOrder || []),
      hud: { ...hud, selected: visibleOnly(hud.selected || []) },
      float: (() => { const status = float.status(env); return { ...status, open: status.running || state.float.open }; })(), settings: { refreshSeconds: state.refreshSeconds, autoRefreshSeconds: state.autoRefreshSeconds, style: state.style, opacity: state.opacity, contentOpacity: state.contentOpacity, showTokens: state.showTokens },
      platform: process.platform,
      about: {
        version,
        servicePid: process.pid,
        servicePort: service.port,
        novadeskPort: novadeskPort(env),
        pluginRoot: pluginRoot(),
        stateDir: stateDir(env),
        claudeDir: claudeDir(env),
        hudDir: hudDir(env),
        runtime: process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.version}`,
        platform: process.platform,
        arch: process.arch,
        os: osRelease(),
        lang: novadeskLanguage(env),
      },
    };
  }
  async function handle(req, res) {
    const host = req.headers.host;
    if (host !== `127.0.0.1:${service.port}` && host !== `localhost:${service.port}`) throw invalid('仅支持本机访问。', 403);
    const path = new URL(req.url, service.url).pathname;
    // Every route that reads or changes anything needs the token this
    // process made. Only the bootstrap pages and their assets are open.
    const guarded = path.startsWith('/api/') || path.startsWith('/control/');
    const tokenOK = req.headers['x-quota-control'] === controlToken;
    if (req.headers.origin === 'null' && req.method === 'OPTIONS' && guarded) {
      res.writeHead(204, { 'Access-Control-Allow-Origin':'null', 'Access-Control-Allow-Headers':'content-type,x-quota-control', 'Access-Control-Allow-Methods':'GET,POST' });
      return res.end();
    }
    if (req.headers.origin && req.headers.origin !== `http://${host}` && !(req.headers.origin === 'null' && tokenOK)) throw invalid('forbidden origin', 403);
    if (tokenOK) res.setHeader('Access-Control-Allow-Origin', 'null');
    if (path === '/health') {
      if (req.method !== 'GET') throw invalid('method not allowed', 405);
      return json(res, 200, { application: 'novadesk-quota-hud', version, servicePid: process.pid });
    }
    if (guarded && !tokenOK) throw invalid('控制凭证已失效，请重新打开插件页面。', 403);
    if (path === '/' || path === '/settings' || path === '/index.html') {
      if (req.method !== 'GET') throw invalid('method not allowed',405);
      const lang = novadeskLanguage(env);
      const html = readFileSync(join(webDir, 'index.html'), 'utf8').replace('<head>', `<head><meta name="quota-control" content="${controlToken}"><script>window.QHUD_LANG=${JSON.stringify(lang)}</script>`);
      const framing = path === '/' || path === '/index.html' ? { 'x-frame-options': 'DENY' }
        : { 'content-security-policy': "frame-ancestors 'self' wails://localhost http://127.0.0.1:* http://localhost:*" };
      res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer', ...framing});
      return res.end(html);
    }
    if (path === '/launcher') {
      if (req.method !== 'GET') throw invalid('method not allowed',405);
      const lang = novadeskLanguage(env);
      const html = readFileSync(join(webDir, 'launcher.html'), 'utf8').replace('__CONTROL_TOKEN__', controlToken).replace('<head>', `<head><script>window.QHUD_LANG=${JSON.stringify(lang)}</script>`);
      res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','x-frame-options':'DENY'});
      return res.end(html);
    }
    if (path === '/control/state') return json(res,200,{running:float.status(env).running, accountsRevision: accountRevision()});
    if (path === '/control/float') {
      const body = await readBody(req);
      if (typeof body.open !== 'boolean') throw invalid('需要指定开关状态');
      const pid = body.open ? float.open(service.url,env).pid : (float.close(env),0);
      saveState({float:{open:body.open,pid}},env);
      return json(res,200,{running:float.status(env).running});
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.method === 'GET') {
      if (path === '/api/state') return json(res, 200, await payload());
      if (path === '/api/window') return json(res, 200, { running: float.status(env).running, accountsRevision: accountRevision() });
      if (path === '/api/preferences') return json(res, 200, {revision: preferencesRevision(loadState(env), accountRevision())});
      if (path === '/api/appearance') return json(res, 200, appearance());
      if (path === '/api/events') {
        // Long poll: the response is held until the appearance changes (or 25s
        // pass), so a saved slider reaches the window in one round trip.
        let timer;
        const waiter = {
          respond() {
            if (!appearanceWaiters.delete(waiter)) return;
            clearTimeout(timer);
            json(res, 200, appearance());
          },
        };
        appearanceWaiters.add(waiter);
        timer = setTimeout(() => waiter.respond(), 25_000);
        timer.unref?.();
        res.on('close', () => { clearTimeout(timer); appearanceWaiters.delete(waiter); });
        return;
      }
      if (path === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const asset = assets.get(path);
      if (!asset) throw invalid('not found', 404);
      const filename = join(webDir, asset[0]);
      const size = statSync(filename).size;
      res.writeHead(200, { 'content-type': asset[1].startsWith('text/') ? asset[1] + '; charset=utf-8' : asset[1], 'content-length': size, 'cache-control': 'no-store' });
      createReadStream(filename).on('error', e => res.destroy(e)).pipe(res);
      return;
    }
    if (req.method !== 'POST') throw invalid('method not allowed', 405);
    const body = await readBody(req);
    switch (path) {
      case '/api/novadesk-panel':
      case '/api/plugin-settings': {
        await novadeskUI(path === '/api/novadesk-panel' ? 'panel' : 'settings', env, service.url);
        return json(res, 200, { ok: true });
      }
      case '/api/refresh': return json(res, 200, await payload(true));
      case '/api/selection':
      case '/api/floating-selection': {
        if (path === '/api/floating-selection' && Object.hasOwn(body, 'order')) slugs(body.order);
        const field = path === '/api/selection' ? 'selection' : 'floatingSelection';
        if (field === 'floatingSelection' && body.slugs === null) {
          saveState({ floatingSelection: null }, env);
        } else {
          const picked = slugs(body.slugs);
          const q = await accounts();
          const known = new Set(q.accounts.map(a => a.slug));
          saveState({ [field]: picked.filter(s => known.has(s)) }, env);
        }
        if (field === 'floatingSelection' && Object.hasOwn(body, 'order')) saveState({ floatingOrder: slugs(body.order) }, env);
        break;
      }
      case '/api/hud': {
        if (exporting) throw invalid('已有一次 HUD 写入正在执行。', 409);
        exporting = true;
        try {
          const selection = Object.hasOwn(body, 'slugs') ? slugs(body.slugs) : undefined;
          const report = await doExport(env, body.mode, selection);
          return json(res, 200, { ...report, state: await payload() });
        } catch (e) { throw invalid(e.message); }
        finally { exporting = false; }
      }
      case '/api/float': {
        if (typeof body.open !== 'boolean') throw invalid('需要指定窗口的开关状态。');
        const pid = body.open ? float.open(service.url, env).pid : (float.close(env), 0);
        saveState({ float: { open: body.open, pid } }, env);
        const state = await payload();
        return json(res, 200, { float: state.float, state });
      }
      case '/api/host': {
        if (!registerHost(Number(body.pid))) throw invalid('无效的宿主进程。');
        return json(res, 200, { hosts: hosts.size });
      }
      case '/api/star': {
        if (req.method !== 'POST') throw invalid('method not allowed', 405);
        return json(res, 200, await openStar(env));
      }
      case '/api/shutdown': {
        res.writeHead(202, { 'content-type':'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => { shutdown('requested').catch(() => {}); }, 50);
        return;
      }
      case '/api/float/closed':
        saveState({ float: { open: false, pid: 0 } }, env);
        return json(res, 200, { ok: true });
      case '/api/settings': {
        const patch = {};
        if (Object.hasOwn(body, 'style')) {
          if (!panelStyles.includes(body.style)) throw invalid('请选择卡片、玻璃、紧凑、列表或数值样式。');
          patch.style = body.style;
        }
        if (body.opacity !== undefined) {
          if (typeof body.opacity !== 'number' || body.opacity < 0.3 || body.opacity > 1) throw invalid('背景透明度需要在 30% 到 100% 之间。');
          patch.opacity = body.opacity;
        }
        if (body.contentOpacity !== undefined) {
          if (typeof body.contentOpacity !== 'number' || body.contentOpacity < 0.1 || body.contentOpacity > 1) throw invalid('内容透明度需要在 10% 到 100% 之间。');
          patch.contentOpacity = body.contentOpacity;
        }
        if (body.showTokens !== undefined) {
          if (typeof body.showTokens !== 'boolean') throw invalid('showTokens must be true or false');
          patch.showTokens = body.showTokens;
        }
        const seconds = body.refreshSeconds;
        if (Number.isInteger(seconds) && seconds >= 10 && seconds <= 3600) patch.refreshSeconds = seconds;
        const auto = body.autoRefreshSeconds;
        if (auto === 0 || (Number.isInteger(auto) && auto >= 60 && auto <= 3600)) patch.autoRefreshSeconds = auto;
        if (Object.keys(patch).length) { saveState(patch, env); pushAppearance(); }
        break;
      }
      default: throw invalid('not found', 404);
    }
    return json(res, 200, await payload());
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(e => json(res, e.httpStatus || (e.code === 'unsupported' ? 400 : 500), { error: e.message }));
  });
  function restore() {
    if (!isMac || !loadState(env).float.open || float.status(env).running) return;
    try {
      const { pid } = float.open(service.url, env);
      saveState({ float: { open: true, pid } }, env);
    } catch (e) { console.error('[quota-hud] 恢复悬浮窗失败', e.message); }
  }
  const service = {
    server, port, url: `http://127.0.0.1:${port}/`, accounts, maintain, controlToken, checkLifecycle, shutdown, registerHost,
    async start({ waitMs = 45_000 } = {}) {
      const until = Date.now() + waitMs;
      for (;;) {
        try {
          await new Promise((resolve, reject) => {
            const failed = e => { server.removeListener('listening', ready); reject(e); };
            const ready = () => { server.removeListener('error', failed); resolve(); };
            server.once('error', failed).once('listening', ready).listen(port, '127.0.0.1');
          });
          break;
        } catch (e) {
          if (e.code !== 'EADDRINUSE' || Date.now() >= until) throw e;
          await new Promise(r => setTimeout(r, 400));
        }
      }
      service.port = server.address().port;
      service.url = `http://127.0.0.1:${service.port}/`;
      // Only now that the port is ours: an upgrade that fails here must not
      // have touched the previous release's state.
      try { adoptLegacyState(env); } catch { /* keep the old folder if it cannot move */ }
      try { chmodSync(stateDir(env), 0o700); } catch { /* best effort */ }
      try { writeFileSync(join(stateDir(env), 'lang'), `${novadeskLanguage(env)}\n`); } catch { /* best effort */ }
      if (hostPid) registerHost(hostPid);
      restore();
      watchdog = setInterval(restore, 30_000);
      watchdog.unref?.();
      // One tick: stop if the plugin is gone, otherwise consider a refresh.
      autoTimer = setInterval(() => { if (checkLifecycle() === 'on') maintain().catch(() => {}); }, 30_000);
      autoTimer.unref?.();
      if (hostPid) { const timer = setInterval(checkHosts, 5000); timer.unref?.(); }
      return service;
    },
    async stop() {
      clearInterval(watchdog);
      clearInterval(autoTimer);
      await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
    },
  };
  return service;
}
