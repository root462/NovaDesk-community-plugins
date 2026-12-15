import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createAuth } from './auth.mjs';
import { bootstrap } from './bootstrap.mjs';
import { Problem, publicError } from '../errors.mjs';

export async function startService({ port = 3497, workspace } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Problem('validation', 422);
  const epoch = randomUUID();
  let auth;
  const server = createServer(async (request, response) => {
    let cors = {};
    const send = (status, body, type = 'application/json; charset=utf-8', extra = {}) => {
      const data = typeof body === 'string' && !type.startsWith('application/json') ? body : JSON.stringify(body);
      if (Buffer.byteLength(data || '') > 16 * 1024 * 1024) throw new Problem('limit', 413);
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-rules-epoch': epoch, ...cors, ...extra });
      response.end(data);
    };
    try {
      const url = new URL(request.url, `http://127.0.0.1:${auth.port}`);
      const api = url.pathname.startsWith('/api/v1/');
      auth.check(request);
      if (api) {
        cors = auth.cors(request);
        auth.check(request, true);
        if (request.method === 'OPTIONS') return send(204, undefined);
        if (workspace) return await workspace.handle(request, url.pathname.slice(7), send, epoch);
        if (url.pathname === '/api/v1/catalog' && request.method === 'GET') return send(200, { epoch, projects: [], sources: [], settings: { scanRoots: [], ignored: [] }, warning: '' });
        throw new Problem('not-found', 404);
      }
      if (url.pathname === '/' && request.method === 'GET') {
        const supplied = url.searchParams.get('uiOrigin');
        const allowedOrigins = [`http://127.0.0.1:${auth.port}`, `http://localhost:${auth.port}`];
        if (supplied && !allowedOrigins.includes(supplied)) throw new Problem('forbidden', 403, '页面地址不能扩大插件信任范围。');
        const origins = `'self' ${allowedOrigins.join(' ')}`;
        return send(200, await bootstrap(auth.token, epoch), 'text/html; charset=utf-8', { 'content-security-policy': `default-src 'none'; script-src ${origins}; style-src ${origins}; connect-src ${origins}; img-src 'none'; base-uri 'none'; form-action 'none'` });
      }
      const asset = url.pathname.match(/^\/assets\/([a-z][a-z0-9-]*\.(?:js|css))$/);
      if (asset && request.method === 'GET') { cors = auth.cors(request); return send(200, await readFile(new URL(`../../page/${asset[1]}`, import.meta.url), 'utf8'), asset[1].endsWith('.css') ? 'text/css' : 'text/javascript'); }
      const vendors = { '/vendor/marked.js': 'marked', '/vendor/purify.js': 'dompurify' };
      if (Object.hasOwn(vendors, url.pathname) && request.method === 'GET') { cors = auth.cors(request); return send(200, await readFile(new URL(import.meta.resolve(vendors[url.pathname])), 'utf8'), 'text/javascript'); }
      throw new Problem('not-found', 404);
    } catch (error) {
      if (!response.headersSent) send(error instanceof Problem ? error.status : 500, publicError(error));
      else response.end();
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const actualPort = server.address().port;
  auth = { ...createAuth(actualPort), port: actualPort };
  return { server, port: actualPort, url: `http://127.0.0.1:${actualPort}/`, epoch, close: () => new Promise(resolve => { server.close(resolve); server.closeIdleConnections?.(); }) };
}
