// server.js - Web UI backend for NovaDesk models.dev Auto Matcher
const http = require('http');
const fs = require('fs');
const path = require('path');
const matcher = require('./matcher');

const APP_ID = 'novadesk-models-price';
const PORT = Number.parseInt(process.env.PORT, 10) || 3456;
// 首选端口被占用时最多往后试这么多个（3456..3465）：够绕开别人的服务，
// 又不会在端口被占满时无限试探。
const PORT_SPAN = 10;
// boundPort / preferredPort 只服务于 /__whoami：探测端口的工具（以及本仓库
// 的测试）要能核对「这个端口上跑的到底是不是本插件」。
let boundPort = null;
let preferredPort = PORT;
// Loopback only: the service writes settings.json and providers.json, and
// listening on every interface put those writes on the LAN (and on whatever a
// DNS rebinding page resolves to 127.0.0.1). The plugin page in novadesk's window
// reaches the service through the host bridge, and the standalone web UI is
// served by this same server, so neither needs a reachable address.
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');

// corsOrigin answers the origins a browser page here can legitimately have: the
// service's own origin and novadesk's local ones. A wildcard let any website the
// user had open POST /api/mode and rewrite their prices.
function corsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  let host;
  try {
    host = new URL(origin).hostname;
  } catch {
    return null;
  }
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' ? origin : null;
}

// loopbackHost is whether the request names this service, not some name a
// rebinding page resolved to 127.0.0.1: a browser sends "127.0.0.1:3456" for
// this service and "evil.example:3456" for a page that resolves there, so the
// Host header tells them apart where the socket address cannot.
function loopbackHost(req) {
  const host = String(req.headers.host || '');
  const name = host.replace(/:\d+$/, '').replace(/^\[/, '').replace(/\]$/, '');
  return name === '127.0.0.1' || name === 'localhost' || name === '::1';
}

// pathnameOf 只取路径：先解析再判权限，坏掉的 URL 不能把进程带崩
// （旧写法 new URL() 没有兜底，一个畸形请求就是一次未捕获异常）。
function pathnameOf(req) {
  try {
    return new URL(req.url || '/', 'http://' + (req.headers.host || HOST)).pathname;
  } catch {
    return '';
  }
}

// refusal is why this request may not touch the user's files, or "" when it
// may. Binding to loopback is not enough on its own: a page the user has open
// in another tab can still POST here, and a text/plain POST needs no preflight,
// so it arrives and is answered unless the Origin is checked too. What these
// routes write is novadesk's settings.json and providers.json, so every write is
// gated on all three:
//
//   - the Host must name loopback (a rebinding page sends its own name);
//   - a request carrying an Origin must carry a local one;
//   - a write must be application/json, which a cross-site page cannot send
//     without the preflight this service answers for local origins only.
function refusal(req) {
  if (!loopbackHost(req)) return 'this service answers 127.0.0.1 only';
  if (req.headers.origin && !corsOrigin(req)) return 'a page of another origin cannot change prices';
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return 'a write must be application/json';
  }
  return '';
}

function sendJson(res, data, status = 200) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  const origin = corsOrigin(res.req);
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    }
  });
}

const server = http.createServer((req, res) => {
  // CORS preflight, for the local origins corsOrigin names only: a foreign
  // origin gets no allow headers, so its JSON POST is never sent.
  if (req.method === 'OPTIONS') {
    const origin = corsOrigin(req);
    const headers = origin
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          Vary: 'Origin'
        }
      : { Vary: 'Origin' };
    res.writeHead(204, headers);
    return res.end();
  }

  const pathname = pathnameOf(req);

  // 端口发现端点：只回答「我是谁、我绑在哪个端口」，不含任何用户数据，
  // 所以不套用写接口那套 Origin 白名单（页面可能来自 novadesk 自己的 origin）；
  // Host 仍必须是回环名字，否则 DNS rebinding 页面能借它扫本机端口。
  if ((pathname === '/__whoami' || pathname === '/health') && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!loopbackHost(req)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('this service answers 127.0.0.1 only');
    }
    return sendJson(res, { ok: true, app: APP_ID, port: boundPort, preferred: preferredPort });
  }

  // A request this service must not answer never reaches a route.
  const denied = refusal(req);
  if (denied) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(denied);
  }

  // API Routes
  if (pathname === '/api/usage' && req.method === 'GET') {
    try {
      const { channelUsage, bareUsage, totalSummary } = matcher.getUsageData();
      sendJson(res, { summary: totalSummary, models: bareUsage, channels: channelUsage });
    } catch (e) {
      sendJson(res, { error: String((e && e.message) || e) }, 500);
    }
    return;
  }
  if (pathname === '/api/status' && req.method === 'GET') {
    try {
      // The optional web console is a one-off request handler, not the plugin
      // host: fold the log once so the list matches what the CLI shows.
      const report = matcher.scanAll({ readUsage: true });
      const unpriced = report.filter(r => r.isUnpriced);
      const priced = report.filter(r => !r.isUnpriced);
      const matchable = unpriced.filter(r => r.matched !== null);

      sendJson(res, {
        total: report.length,
        pricedCount: priced.length,
        unpricedCount: unpriced.length,
        matchableCount: matchable.length,
        items: report
      });
    } catch (e) {
      sendJson(res, { error: e.message }, 500);
    }
    return;
  }

  if (pathname === '/api/sync' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const items = payload.items; // array of { model, priceString }
        if (!Array.isArray(items) || items.length === 0) {
          return sendJson(res, { error: 'No items provided' }, 400);
        }

        const results = [];
        for (const item of items) {
          try {
            const out = matcher.applyPrice(item.model, item.priceString);
            results.push({ model: item.model, success: true, message: out });
          } catch (err) {
            results.push({ model: item.model, success: false, error: err.message });
          }
        }
        sendJson(res, { success: true, results });
      } catch (e) {
        sendJson(res, { error: e.message }, 500);
      }
    });
    return;
  }

  // 峰谷开关（总开关 + 按模型的开关）落在插件自己的 options 里：
  // 页面在 novadesk 窗口内的 localStorage 是每次打开都可能重建的沙箱，
  // 只有 plugins.json 才是插件重启后还在的地方。
  if (pathname === '/api/options' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const patch = {};
        if (payload.peakEnabled !== undefined) patch.peakEnabled = !!payload.peakEnabled;
        if (payload.peakTargets && typeof payload.peakTargets === 'object') {
          patch.peakTargets = payload.peakTargets;
        }
        let peakSync = null;
        if (payload.modelPeaks && typeof payload.modelPeaks === 'object') {
          const checked = matcher.normalizeModelPeaks(payload.modelPeaks);
          if (!checked.ok) {
            return sendJson(res, { success: false, error: checked.error }, 400);
          }
          patch.modelPeaks = checked.modelPeaks;
          peakSync = matcher.syncModelPeakWindows(checked.modelPeaks);
        }
        const ok = matcher.writePluginOptions(patch, __dirname);
        sendJson(res, { success: ok, saved: patch, peakSync });
      } catch (e) {
        sendJson(res, { error: String((e && e.message) || e) }, 500);
      }
    });
    return;
  }

  // 模型级峰谷设置：读插件 options + 各渠道当前 rateWindows，便于页面/测试核对。
  if (pathname === '/api/model-peaks' && req.method === 'GET') {
    try {
      const opts = matcher.readPluginOptions(__dirname) || {};
      sendJson(res, {
        modelPeaks: opts.modelPeaks || {},
        providers: matcher.listRateWindowTargets().providers || []
      });
    } catch (e) {
      sendJson(res, { error: String((e && e.message) || e) }, 500);
    }
    return;
  }

  // 保存后自检：插件页把价格交给这里落盘，再由这里回读 settings.json，
  // 页面据此告诉用户「价格到底生效没有」，而不是只弹一句已保存。
  if (pathname === '/api/verify' && req.method === 'GET') {
    try {
      const customPrices = matcher.readPluginOptions(__dirname)?.customPrices || {};
      sendJson(res, matcher.verifyCustomPrices(customPrices));
    } catch (e) {
      sendJson(res, { error: String((e && e.message) || e) }, 500);
    }
    return;
  }

  // 高峰时段与倍率：直接读写 NovaDesk providers.json 的 rateWindows。
  // NovaDesk 自己按这些窗口计价（叠加 PriceRate），插件只负责编辑与校验。
  if (pathname === '/api/rate-windows' && req.method === 'GET') {
    try {
      sendJson(res, matcher.listRateWindowTargets());
    } catch (e) {
      sendJson(res, { error: String((e && e.message) || e) }, 500);
    }
    return;
  }

  if (pathname === '/api/rate-windows' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const result = matcher.setRateWindows(payload.id, payload.windows);
        sendJson(res, result, result.ok ? 200 : 400);
      } catch (e) {
        sendJson(res, { error: String((e && e.message) || e) }, 500);
      }
    });
    return;
  }

  if (pathname === '/api/mode' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const mode = payload.mode || 'all-equivalent';
        const customPrices = payload.customPrices || {};
        matcher.applyGlobalMode(mode, customPrices);
        sendJson(res, { success: true, mode });
      } catch (e) {
        sendJson(res, { error: e.message }, 500);
      }
    });
    return;
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const models = payload.models; // array of model strings
        if (!Array.isArray(models) || models.length === 0) {
          return sendJson(res, { error: 'No models provided' }, 400);
        }

        const results = [];
        for (const m of models) {
          try {
            const out = matcher.resetPrice(m);
            results.push({ model: m, success: true, message: out });
          } catch (err) {
            results.push({ model: m, success: false, error: err.message });
          }
        }
        sendJson(res, { success: true, results });
      } catch (e) {
        sendJson(res, { error: e.message }, 500);
      }
    });
    return;
  }

  // Static files
  if (pathname === '/' || pathname === '/index.html') {
    return sendFile(res, path.join(PUBLIC_DIR, 'index.html'), 'text/html; charset=utf-8');
  }

  // Only files inside public/: pathname is URL-decoded by the time it reaches
  // here, so an encoded ../ could otherwise name anything on disk.
  if (pathname.endsWith('.css') || pathname.endsWith('.js')) {
    const file = path.resolve(PUBLIC_DIR, '.' + pathname);
    if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('Forbidden');
    }
    return sendFile(res, file, pathname.endsWith('.css') ? 'text/css' : 'application/javascript');
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

// listenOn 只试一个端口，成功就 resolve 实际绑上的端口。失败时把原始错误
// 抛出去（保留 code），好让调用方区分「别人占着」和「本机不给」。
function listenOn(target, port) {
  return new Promise((resolve, reject) => {
    const onListening = () => {
      target.removeListener('error', onError);
      resolve(port);
    };
    const onError = (err) => {
      target.removeListener('listening', onListening);
      reject(err);
    };
    target.once('listening', onListening);
    target.once('error', onError);
    target.listen(port, HOST);
  });
}

// bindFreePort 逐个候选端口直接 listen(port, HOST)，返回第一个真正绑上的端口。
// 它绝不「复用」别人已经占着的端口：旧实现在 EADDRINUSE 时只打印一句
// "reusing the existing instance" 就 resolve(null)，于是占用者（可能是别的插件、
// 也可能是自己上一代没退干净的进程）被当成本服务，页面和 CLI 都在跟它说话。
// 现在遇到 EADDRINUSE/EACCES 就换下一个候选，span 个都试完则抛出明确错误。
async function bindFreePort(preferred, span = PORT_SPAN, target = server) {
  const start = Math.trunc(Number(preferred));
  if (!Number.isFinite(start) || start < 1 || start > 65535) {
    throw new Error(`[${APP_ID}] invalid port: ${preferred}（应为 1-65535 的整数）`);
  }
  const width = Math.max(1, Math.trunc(Number(span)) || PORT_SPAN);
  const last = Math.min(65535, start + width - 1);
  const taken = [];
  for (let p = start; p <= last; p++) {
    try {
      await listenOn(target, p);
      return p;
    } catch (err) {
      const code = (err && err.code) || '';
      if (code !== 'EADDRINUSE' && code !== 'EACCES') {
        throw new Error(`[${APP_ID}] cannot listen on ${HOST}:${p}: ${code || (err && err.message)}`);
      }
      taken.push(p);
    }
  }
  throw new Error(`[${APP_ID}] no free port in ${HOST}:${start}-${last}（已被占用: ${taken.join(', ')}）`);
}

// startServer 先探测再绑定，并把实际端口打出来：端口是运行时才知道的事实，
// 打印首选端口只会让用户点到一个不是本服务的地方。
async function startServer(preferred = PORT, span = PORT_SPAN) {
  preferredPort = preferred;
  boundPort = await bindFreePort(preferred, span);
  console.log(`[${APP_ID}] listening on ${HOST}:${boundPort} (preferred ${preferred})`);
  console.log(`NovaDesk Price Matcher Web UI running at http://${HOST}:${boundPort}`);
  return server;
}

module.exports = { startServer, bindFreePort, server, APP_ID };

if (require.main === module) {
  startServer().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
