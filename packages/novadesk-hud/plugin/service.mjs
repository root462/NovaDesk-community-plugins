// 页面服务：插件宿主在 127.0.0.1 上起的本地 HTTP 服务。
// 插件页（sandbox、connect-src 'none'）先跳到本服务，再由本服务同源提供 UI 与 API；
// 这也让 novadesk web 下由 NovaDesk 反代到 _novadesk/service/ 时照常工作。
//
// 安全模型（对应 PR #2388 的评审意见）：
// - 每个服务进程生成一个随机令牌，页面 HTML 内联携带，/api/* 必须带 x-novadesk-hud-token；
// - HTML 响应永不带 CORS 头，跨源页面读不到令牌，也就调不动 API；
// - CSP frame-ancestors 只允许 'self' wails: http://wails.localhost，外部网页无法嵌入本页；
// - Origin 决定「是否下发 CORS 头」；只接受缺失/null、wails 和本服务精确 origin，其它来源一律 403。
//   novadesk web 的 _novadesk/service/ 反代只在 Origin 缺失或 null 时转发，其它 Origin 在代理层就已被 403。

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 64 * 1024;
export const PLUGIN_BUILD = '0.4.1';

/** 调用 API 必须带的自定义头。 */
export const TOKEN_HEADER = ['x-novadesk-hud', 'token'].join('-');

/** Wails 桌面窗口页面的 origin。 */
export const WAILS_ORIGIN = 'http://wails.localhost';
const WAILS_ORIGINS = new Set([WAILS_ORIGIN, 'https://wails.localhost']);

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'self' wails: http://wails.localhost",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** NovaDesk 主题 token 的权威值（取自 internal/gui/assets/app.css）。 */
const THEME_TOKENS = {
  light: {
    '--novadesk-bg': '#f4f4f6',
    '--novadesk-card': '#ffffff',
    '--novadesk-card-2': '#f9f9fb',
    '--novadesk-pill': '#f1f1f4',
    '--novadesk-seg-track': '#e6e6eb',
    '--novadesk-line': '#e3e3e8',
    '--novadesk-line-2': '#ecf0f0',
    '--novadesk-fg': '#1c1c21',
    '--novadesk-fg-2': '#4b4b53',
    '--novadesk-muted': '#85858d',
    '--novadesk-faint': '#b9b9c2',
    '--novadesk-accent': '#4f46e5',
    '--novadesk-accent-soft': '#eeedfd',
    '--novadesk-green': '#189a58',
    '--novadesk-red': '#d64545',
    '--novadesk-amber': '#b45309',
    '--novadesk-pane': '#ffffff',
    '--novadesk-font': '"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI",system-ui,sans-serif',
    '--novadesk-font-mono': '"Cascadia Mono",Consolas,monospace',
    '--novadesk-code': '"Cascadia Mono",Consolas,monospace',
    '--novadesk-radius-control': '6px',
    '--novadesk-radius-card': '10px',
    '--novadesk-radius-seg': '8px',
    '--novadesk-radius-pill': '999px',
  },
  dark: {
    '--novadesk-bg': '#1a1a1e',
    '--novadesk-card': '#232327',
    '--novadesk-card-2': '#1f1f23',
    '--novadesk-pill': '#2d2d33',
    '--novadesk-seg-track': '#2d2d33',
    '--novadesk-line': '#333339',
    '--novadesk-line-2': '#2c2c32',
    '--novadesk-fg': '#ededf1',
    '--novadesk-fg-2': '#b9b9c1',
    '--novadesk-muted': '#9c9ca6',
    '--novadesk-faint': '#b9b9c2',
    '--novadesk-accent': '#a5b4fc',
    '--novadesk-accent-soft': '#2b2c47',
    '--novadesk-green': '#6fd99b',
    '--novadesk-red': '#f28b82',
    '--novadesk-amber': '#f2b544',
    '--novadesk-pane': 'rgba(35, 35, 39, .82)',
    '--novadesk-font': '"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI",system-ui,sans-serif',
    '--novadesk-font-mono': '"Cascadia Mono",Consolas,monospace',
    '--novadesk-code': '"Cascadia Mono",Consolas,monospace',
    '--novadesk-radius-control': '6px',
    '--novadesk-radius-card': '10px',
    '--novadesk-radius-seg': '8px',
    '--novadesk-radius-pill': '999px',
  },
};

const COLOR_TOKENS = new Set([
  '--novadesk-bg',
  '--novadesk-card',
  '--novadesk-card-2',
  '--novadesk-pill',
  '--novadesk-seg-track',
  '--novadesk-line',
  '--novadesk-line-2',
  '--novadesk-fg',
  '--novadesk-fg-2',
  '--novadesk-muted',
  '--novadesk-faint',
  '--novadesk-accent',
  '--novadesk-accent-soft',
  '--novadesk-green',
  '--novadesk-red',
  '--novadesk-amber',
  '--novadesk-pane',
]);
const FONT_TOKENS = new Set(['--novadesk-font', '--novadesk-font-mono', '--novadesk-code']);
const LENGTH_TOKENS = new Set([
  '--novadesk-radius-control',
  '--novadesk-radius-card',
  '--novadesk-radius-seg',
  '--novadesk-radius-pill',
]);
const THEME_TOKEN_KEYS = new Set([...COLOR_TOKENS, ...FONT_TOKENS, ...LENGTH_TOKENS]);
const COLOR_VALUE = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;
const FONT_VALUE = /^[A-Za-z0-9\s,"'-]+$/;
const LENGTH_VALUE = /^\d+(\.\d+)?(px|rem|em)?$/;

/** 校验单个主题 token；不合法返回 null。 */
function safeThemeValue(key, value) {
  if (!THEME_TOKEN_KEYS.has(key)) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) return null;
  if (/[;{}<>\\]/.test(value)) return null;
  if (/(?:url|expression)\s*\(|@import|javascript:/i.test(value)) return null;
  if (COLOR_TOKENS.has(key)) return COLOR_VALUE.test(value) ? value : null;
  if (FONT_TOKENS.has(key)) return FONT_VALUE.test(value) ? value : null;
  if (LENGTH_TOKENS.has(key)) return LENGTH_VALUE.test(value) ? value : null;
  return null;
}

/**
 * 解析 bridge 传来的 base64url JSON：{ theme, lang, tokens }。
 * 解析失败或字段非法时返回 null，由页面回退到自身媒体查询主题。
 */
export function decodeTheme(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 8192) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const theme = parsed.theme === 'dark' ? 'dark' : parsed.theme === 'light' ? 'light' : null;
    const lang =
      typeof parsed.lang === 'string' && /^[A-Za-z-]{2,10}$/.test(parsed.lang) ? parsed.lang : null;
    const tokens =
      parsed.tokens && typeof parsed.tokens === 'object' && !Array.isArray(parsed.tokens)
        ? parsed.tokens
        : null;
    return { theme, lang, tokens, wall: parsed.wall === true };
  } catch {
    return null;
  }
}

/** 把主题 token 合并到对应主题的权威表，生成安全的 :root 样式。 */
function themeStyle(theme, tokens) {
  const merged = { ...THEME_TOKENS[theme] };
  for (const [key, value] of Object.entries(tokens ?? {})) {
    const safe = safeThemeValue(key, value);
    if (safe != null) merged[key] = safe;
  }
  const declarations = Object.entries(merged)
    .map(([key, value]) => `${key}:${value}`)
    .join(';');
  return `:root{color-scheme:${theme};${declarations}}`;
}

/** 每个服务进程一个随机令牌（256 bit，hex）。 */
export function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * 常量时间比较：先比长度（长度不同时 timingSafeEqual 会抛），再比内容。
 * @param {string} expected
 * @param {unknown} provided
 */
export function tokenMatches(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (expected.length === 0) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * 允许下发 CORS 头的 origin：服务自身的精确 origin、Wails 窗口、opaque（null）。
 * @param {string} origin
 * @param {number} [port] 服务实际监听端口
 */
export function isAllowedOrigin(origin, port) {
  if (!origin) return false;
  if (origin === 'null') return true;
  if (WAILS_ORIGINS.has(origin)) return true;
  if (!Number.isInteger(port)) return false;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

/**
 * 请求准入：缺失 Origin、null、wails 与允许的 origin（本服务精确端口），其它一律拒绝。
 * novadesk web 反代只在 Origin 缺失或 null 时转发，不会把其它本机端口的 Origin 送到这里，
 * 因此不再对任意 localhost 端口放行。
 * @param {string} origin
 * @param {number} [port]
 */
export function isAcceptedOrigin(origin, port) {
  if (!origin) return true; // 同源请求不带 Origin
  return isAllowedOrigin(origin, port);
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

/**
 * 只有允许的 origin 才拿到 CORS 头；ACAO 回声具体 origin，不用 *（null origin 也不接受 *）。
 * @param {string} origin
 * @param {number} [port]
 */
export function corsHeaders(origin, port) {
  if (!isAllowedOrigin(origin, port)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type,x-novadesk-hud-token',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('请求体不是 JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * @param {object} input
 * @param {ReturnType<import('./hud.mjs').createHud>} input.hud
 * @param {{snapshot:object|null, start?:()=>void, stop?:()=>void}} [input.collector]
 * @param {string} [input.uiFile]
 * @param {() => number} [input.now]
 * @param {(message:string) => void} [input.log]
 * @param {string} [input.token] 每进程令牌（测试可注入）
 */
export function createService({
  hud,
  collector,
  uiFile = path.join(HERE, 'ui.html'),
  now = Date.now,
  log = () => {},
  token = generateToken(),
}) {
  const server = http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      log(`服务请求失败: ${err?.message ?? err}`);
      if (!res.headersSent) sendJson(res, 500, { error: err?.message ?? String(err) });
      else res.end();
    }
  });

  const serviceStatus = () => {
    const status = hud.status();
    collector?.setRateView?.(status.settings?.rateView);
    return {
      ts: now(),
      ...status,
      snapshot: collector?.snapshot ?? null,
    };
  };

  /** 服务实际监听端口（CORS 的「自身精确 origin」要用它）。 */
  const boundPort = () => {
    const address = server.address();
    return address && typeof address === 'object' ? address.port : undefined;
  };

  /**
   * 把令牌与 NovaDesk 主题写进页面 HTML。
   * 主题只接受白名单 token；解析失败时保留页面自己的浅/暗媒体查询回退。
   */
  const renderUi = (url) => {
    let source = fs.readFileSync(uiFile, 'utf8');
    const meta = `<meta name="novadesk-hud-token" content="${token}" />`;
    const themeInfo = decodeTheme(url?.searchParams?.get('t'));
    const theme = themeInfo?.theme ?? null;
    if (themeInfo?.lang) {
      source = source.replace(/<html([^>]*)>/i, (_tag, attrs) => {
        const cleaned = attrs.replace(/\slang="[^"]*"/i, '');
        return `<html${cleaned} lang="${themeInfo.lang}">`;
      });
    }
    if (theme) {
      source = source.replace(/<html([^>]*)>/i, (_tag, attrs) => {
        const cleaned = attrs.replace(/\sdata-theme="[^"]*"/i, '');
        return `<html${cleaned} data-theme="${theme}">`;
      });
    }
    if (themeInfo?.wall) {
      source = source.replace(/<html([^>]*)>/i, (_tag, attrs) => {
        const cleaned = attrs.replace(/\sdata-novadesk-wall(?:="[^"]*")?/i, '');
        return `<html${cleaned} data-novadesk-wall>`;
      });
    }
    const injection = theme
      ? `${meta}\n    <style data-novadesk-theme>${themeStyle(theme, themeInfo.tokens)}</style>`
      : meta;
    if (/<head[^>]*>/i.test(source)) {
      return source.replace(/<head[^>]*>/i, (tag) => `${tag}\n    ${injection}`);
    }
    return `${injection}\n${source}`;
  };

  async function route(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const routePath = url.pathname;
    const port = boundPort();

    // 防 DNS rebinding：Host 必须是本机回环名。
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) {
      sendJson(res, 403, { error: 'bad host' });
      return;
    }

    const origin = String(req.headers.origin ?? '');

    // 预检：只对允许的 origin 回应，且必须放行自定义令牌头。
    if (req.method === 'OPTIONS') {
      const cors = corsHeaders(origin, port);
      if (!cors['Access-Control-Allow-Origin']) {
        sendJson(res, 403, { error: 'cross-origin refused' });
        return;
      }
      res.writeHead(204, { ...cors, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    // 页面 HTML：永不带 CORS 头，跨源页面读不到令牌。
    if (req.method === 'GET' && (routePath === '/' || routePath === '/ui.html')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': CSP,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(renderUi(url));
      return;
    }

    // /api/* 一律要带本进程令牌；缺失或不匹配直接 403，且不回声任何 CORS 头。
    if (routePath.startsWith('/api/')) {
      const provided = req.headers[TOKEN_HEADER];
      if (!tokenMatches(token, provided)) {
        sendJson(res, 403, { error: 'missing or invalid token' });
        return;
      }
      // 令牌正确再看来源：只接受缺失/null、wails 与本服务精确 origin，其它一律拒绝。
      if (!isAcceptedOrigin(origin, port)) {
        sendJson(res, 403, { error: 'cross-origin refused' });
        return;
      }
    }

    const cors = corsHeaders(origin, port);
    for (const [key, value] of Object.entries(cors)) res.setHeader(key, value);

    // 所有 POST 必须是 application/json：跨站表单无法伪造，跨站 fetch 会先触发 CORS 预检。
    if (req.method === 'POST') {
      const type = String(req.headers['content-type'] ?? '').toLowerCase();
      if (!type.startsWith('application/json')) {
        sendJson(res, 415, { error: 'content-type must be application/json' });
        return;
      }
    }

    if (req.method === 'GET' && routePath === '/api/status') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(serviceStatus()));
      return;
    }

    if (req.method === 'GET' && routePath === '/api/snapshot') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ts: now(), snapshot: collector?.snapshot ?? null }));
      return;
    }

    if (req.method === 'GET' && routePath === '/api/health') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, service: 'novadesk-hud', build: PLUGIN_BUILD, ts: now() }));
      return;
    }

    if (req.method === 'POST' && routePath === '/api/action') {
      const body = await readBody(req);
      const action = String(body.action ?? '');
      if (action === 'start') return sendJson(res, 200, await hud.start());
      if (action === 'stop') return sendJson(res, 200, await hud.stop());
      if (action === 'restart') return sendJson(res, 200, await hud.restart());
      if (action === 'show' || action === 'hide' || action === 'toggle') {
        return sendJson(res, 200, await hud.window(action));
      }
      sendJson(res, 400, { error: `未知操作: ${action || '(空)'}` });
      return;
    }

    if (req.method === 'POST' && routePath === '/api/config') {
      const body = await readBody(req);
      const patch = body.patch && typeof body.patch === 'object' ? body.patch : body;
      sendJson(res, 200, await hud.configure(patch));
      return;
    }

    if (req.method === 'POST' && routePath === '/api/reset-position') {
      sendJson(res, 200, await hud.resetPosition());
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  }

  return {
    server,
    token,
    /** @param {number} port */
    listen(port, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        const onError = (err) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve({ port: server.address().port, host });
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
