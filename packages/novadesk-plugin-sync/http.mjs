import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { publishReady } from './sync/page-signal.mjs';
import { pageOwner } from './sync/page-owner.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('./page/', import.meta.url));
const assets = new Set(
  readdirSync(root, { recursive: true })
    .filter((name) => /\.(css|svg|js)$/.test(name))
    .map((name) => name.replaceAll('\\', '/')),
);
function listen(port, getService) {
  const nonce = randomBytes(32).toString('hex'),
    address = `127.0.0.1:${port}`,
    origin = `http://${address}`;
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  const html = readFileSync(root + 'settings.html', 'utf8').replace('__SYNC_NONCE__', nonce);
  return Bun.serve({
    hostname: '127.0.0.1',
    port,
    maxRequestBodySize: 1024 * 1024,
    idleTimeout: 120,
    async fetch(req) {
      const source = req.headers.get('Origin'),
        name = new URL(req.url).pathname.slice(1);
      if (req.headers.get('host') !== address || (source && source !== origin && source !== 'null'))
        return new Response(null, { status: 403 });
      const service = getService();
      if (!service && !name.startsWith('api/')) return new Response('Plugin Sync 正在初始化', { status: 503, headers });
      if (!name && req.method === 'GET')
        return new Response(html, {
          headers: {
            ...headers,
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              `default-src 'none'; frame-ancestors 'self' wails://localhost http://wails.localhost; script-src 'self' ${origin}; connect-src 'self' ${origin}; style-src 'self' ${origin} 'unsafe-inline'; img-src 'self' ${origin} data:; object-src 'none'; base-uri 'none'; form-action 'none'`,
          },
        });
      // Sandboxed NovaDesk pages use an opaque origin. Only public assets and
      // nonce-authenticated API responses may be read across that boundary.
      const cors = { ...headers, 'Access-Control-Allow-Origin': source || origin, Vary: 'Origin' };
      if (assets.has(name) && req.method === 'GET') return new Response(Bun.file(root + name), { headers: cors });
      if (name.startsWith('api/') && req.method === 'OPTIONS')
        return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Control' } });
      if (!name.startsWith('api/') || req.method !== 'POST') return new Response(null, { status: 404 });
      if (!service) return Response.json({ code: 'starting', error: '服务正在启动' }, { status: 503, headers: cors });
      const supplied = Buffer.from(req.headers.get('X-Sync-Control') || '');
      if (!source || supplied.length !== nonce.length || !timingSafeEqual(supplied, Buffer.from(nonce)))
        return Response.json({ code: 'page-expired', error: '页面授权已失效，请重新打开 Plugin Sync。' }, { status: 403, headers: cors });
      try {
        return Response.json(await service.execute(name.slice(4), await req.json()), { headers: cors });
      } catch (e) {
        return Response.json(
          { error: e instanceof SyntaxError ? '配置内容无效' : e.message, uncertain: !!e.uncertain, syncState: e.syncState },
          { status: 400, headers: cors },
        );
      }
    },
  });
}

// Keep the successful bind through initialization. A probe-and-close would
// give a retiring or competing host another chance to take this address.
export async function startPage(port, initialize, announce = publishReady, profile) {
  const owner = profile ? pageOwner(profile, port) : null;
  let deadline = Date.now() + 2400;
  let cancelHandoff, releaseOwner, releaseSignal;
  let listener, service;
  let handoffChecked = false;
  try {
    for (;;) {
      try {
        listener = listen(port, () => service);
        break;
      } catch (error) {
        if (error.code !== 'EADDRINUSE') throw error;
        if (!handoffChecked) {
          handoffChecked = true;
          const expires = Date.now() + 5300;
          cancelHandoff = owner?.request(expires);
          if (cancelHandoff) deadline = expires;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          const hint = cancelHandoff ? '上一个 Plugin Sync 实例仍在同步。等待同步结束后重试。'
            : '如果刚重载了 NovaDesk，请等待原请求结束后重试。持续占用时可检查占用进程或设置 controlPort。';
          throw Object.assign(new Error(`127.0.0.1:${port} 仍被占用。${hint}`, { cause: error }), { code: error.code });
        }
        await Bun.sleep(Math.min(150, remaining));
      }
    }
    service = await initialize();
    releaseSignal = announce(port);
    async function close() {
      service.close();
      releaseSignal?.();
      releaseOwner?.();
      await listener.stop(true);
    }
    releaseOwner = owner?.claim(
      () => {
        // The replacement's boot page needs a heartbeat from the new host.
        releaseSignal?.();
        releaseSignal = undefined;
        if (service.tryRetire()) void close();
      },
      () => {
        try { releaseSignal = announce(port); } catch {}
      },
    );
    return { service, listener, close };
  } catch (error) {
    service?.close();
    releaseSignal?.();
    await listener?.stop(true);
    throw error;
  } finally {
    cancelHandoff?.();
  }
}
