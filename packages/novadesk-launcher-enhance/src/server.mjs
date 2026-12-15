import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Launcher } from './launcher.mjs';
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const pageDir = new URL('../page/', import.meta.url);
const assets = new Map([['', ['index.html', 'text/html; charset=utf-8']], ['index.html', ['index.html', 'text/html; charset=utf-8']], ['app.js', ['app.js', 'text/javascript; charset=utf-8']], ['boot.js', ['boot.js', 'text/javascript; charset=utf-8']], ['connection.js', ['connection.js', 'text/javascript; charset=utf-8']], ['style.css', ['style.css', 'text/css; charset=utf-8']], ['icon.svg', ['icon.svg', 'image/svg+xml']]]);
assets.set('host.js', ['host.js', 'text/javascript; charset=utf-8']);
for (const [route, file, type] of [
  ['quick.html', 'quick.html', 'text/html; charset=utf-8'],
  ['quick.js', 'quick.js', 'text/javascript; charset=utf-8'],
  ['quick.css', 'quick.css', 'text/css; charset=utf-8'],
  ['_novadesk/bridge.js', 'host.js', 'text/javascript; charset=utf-8'],
]) assets.set(route, [file, type]);
async function jsonBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new Error('请求必须为 JSON。');
  let body = '';
  for await (const chunk of request) { body += chunk; if (body.length > 16000) throw new Error('请求过大。'); }
  return JSON.parse(body || '{}');
}
export async function startServer({ port = 47824, accessKey, launcher = new Launcher() }) {
  if (!/^[a-f0-9]{64}$/.test(accessKey)) throw new Error('连接凭据无效。');
  const prefix = `/_launcher/${accessKey}/`;
  const origin = `http://127.0.0.1:${port}`;
  const server = createServer(async (req, res) => {
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const capability = `${origin}${prefix}`;
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src ${capability}; style-src ${capability}; img-src ${capability} data:; connect-src ${capability}; object-src 'none'; base-uri 'none'; form-action 'none'`);
    if (req.headers.host !== `127.0.0.1:${port}` || (req.headers.origin && ![origin, 'null'].includes(req.headers.origin)) || !req.url?.startsWith(prefix)) return send(404, { error: '找不到页面。' });
    if (req.headers.origin === 'null') { res.setHeader('Access-Control-Allow-Origin', 'null'); res.setHeader('Vary', 'Origin'); }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' });
      return res.end();
    }
    const route = req.url.slice(prefix.length).split('?')[0];
    try {
      if (req.method === 'GET' && route === 'api/identity') return send(200, { product: 'novadesk-launcher-enhance', version });
      if (req.method === 'GET' && route === 'connection.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end('// The local workbench is already connected.\n');
      }
      if (req.method === 'GET' && route === 'api/status') return send(200, await launcher.status());
      if (req.method === 'POST') {
        const body = await jsonBody(req);
        if (route === 'api/settings') return send(200, await launcher.save(body));
        if (route === 'api/launch') {
          if (Object.keys(body).some(k => !['id', 'restartToken'].includes(k)) || typeof body.id !== 'string' || (body.restartToken !== undefined && typeof body.restartToken !== 'string')) throw new Error('启动请求格式无效。');
          return send(200, await launcher.launch(body.id, { restartToken: body.restartToken }));
        }
        if (route === 'api/shortcut') return send(200, await launcher.skin.shortcut());
        if (route === 'api/desktop-session') {
          if (!Number.isInteger(body.hostPid)) throw new Error('桌面会话无效。');
          const session = await launcher.detectSession(body.hostPid);
          if (!session) return send(200, { phase: 'ignored', message: '命令行插件宿主不会自动启动智能体。' });
          launcher.autostart(session).catch(error => console.error(`NovaDesk Launcher: ${error.message}`));
          return send(200, { phase: 'accepted', message: '已登记 NovaDesk 桌面会话。' });
        }
      }
      if (req.method === 'GET' && assets.has(route)) {
        const [name, type] = assets.get(route);
        res.writeHead(200, { 'Content-Type': type });
        return res.end(await readFile(new URL(name, pageDir)));
      }
      send(404, { error: '找不到页面。' });
    } catch (error) { if (!res.headersSent) send(400, { error: error.message.replace(/\/_dreamskin\/[a-f0-9]{64}\//g, '/_dreamskin/[hidden]/') }); else res.destroy(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { url: `${origin}${prefix}`, launcher, close: () => new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())), unref: () => server.unref() };
}
