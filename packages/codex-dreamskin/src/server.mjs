import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, stat, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalService } from './local.mjs';
import { createMarket } from './market.mjs';
import { projectInfo } from './project.mjs';
import { installShortcut } from './shortcut.mjs';

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const webRoot = fileURLToPath(new URL('../web/', import.meta.url));
const assets = new Map([
  ['', ['index.html', 'text/html; charset=utf-8']],
  ['index.html', ['index.html', 'text/html; charset=utf-8']],
  ['app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['style.css', ['style.css', 'text/css; charset=utf-8']],
]);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function body(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) fail(415, '请求必须使用 JSON。');
  const limit = 45 * 1024 * 1024;
  if (Number(request.headers['content-length']) > limit) fail(413, '上传文件过大。');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) fail(413, '上传文件过大。');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks, size).toString('utf8')); }
  catch { fail(400, 'JSON 格式无效。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, '请求内容必须是对象。');
  return value;
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

export async function startServer({ port = 0, root, accessKey = randomBytes(32).toString('hex') } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('本地服务端口无效。');
  if (!/^[a-f0-9]{64}$/.test(accessKey)) throw new Error('本地服务访问凭据无效。');
  const local = await createLocalService({ root });
  const market = createMarket(local);
  const base = `/_dreamskin/${accessKey}/`;
  let actualPort;
  const server = http.createServer(async (request, response) => {
    const own = `http://127.0.0.1:${actualPort}${base}`;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-DreamSkin-Version', version);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', `default-src 'none'; script-src ${own}; style-src ${own} 'unsafe-inline'; img-src ${own} data: blob:; connect-src ${own}; font-src ${own}; base-uri 'none'; object-src 'none'; form-action 'none'`);
    response.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const host = `127.0.0.1:${actualPort}`;
      if (request.headers.host !== host) fail(403, '仅允许本机访问。');
      const url = new URL(request.url, `http://${host}`);
      if (!url.pathname.startsWith(base)) fail(404, '页面不存在。');
      const origin = request.headers.origin;
      if (origin && origin !== `http://${host}` && origin !== 'null') fail(403, '请求来源无效。');
      if (origin === 'null') {
        response.setHeader('Access-Control-Allow-Origin', 'null');
        response.setHeader('Vary', 'Origin');
        response.setHeader('Access-Control-Expose-Headers', 'X-DreamSkin-Version');
      }
      if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.writeHead(204);
        return response.end();
      }
      const path = url.pathname.slice(base.length);
      if (request.method === 'GET' && assets.has(path)) {
        const [file, mime] = assets.get(path);
        response.writeHead(200, { 'Content-Type': mime });
        const content = await readFile(join(webRoot, file));
        return response.end(file === 'index.html'
          ? content.toString('utf8').replace('</head>', `<meta name="dreamskin-version" content="${version}"></head>`)
          : content);
      }
      if (request.method === 'GET') {
        if (path === 'api/identity') return json(response, 200, { product: 'codex-dreamskin' });
        if (path === 'api/project') return json(response, 200, await projectInfo());
        if (path === 'api/status') return json(response, 200, await local.status());
        if (path === 'api/connection') return json(response, 200, await local.connection());
        if (path === 'api/market') return json(response, 200, await market.list(url.searchParams));
        if (path === 'api/thumbnail') {
          const image = await market.thumbnail(url.searchParams.get('id'));
          response.writeHead(200, { 'Content-Type': image.mime });
          return response.end(image.data);
        }
        if (path === 'api/image') {
          const image = await local.image(url.searchParams.get('theme') || 'active');
          if ((await stat(image.path)).size > 10 * 1024 * 1024) fail(413, '背景图片过大。');
          const data = await readFile(image.path);
          response.writeHead(200, { 'Content-Type': image.mime });
          return response.end(data);
        }
      }
      if (request.method === 'POST' && path.startsWith('api/')) {
        const input = await body(request);
        let result;
        switch (path) {
          case 'api/download': result = await market.download(input.versionId); break;
          case 'api/preferences': result = await local.preferences(input); break;
          case 'api/use': result = await local.use(input); break;
          case 'api/enable': result = await local.enable(input); break;
          case 'api/runtime': result = await local.prepareRuntime(); break;
          case 'api/shortcut': result = await installShortcut(); break;
          case 'api/background': result = await local.background(input); break;
          case 'api/save': result = await local.save(input); break;
          case 'api/import': {
            if (typeof input.data !== 'string' || !input.data.length || input.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.data)) fail(400, 'ZIP 文件编码无效。');
            const data = Buffer.from(input.data, 'base64');
            if (data.length > 32 * 1024 * 1024) fail(413, 'ZIP 文件不能超过 32 MiB。');
            const directory = await mkdtemp(join(tmpdir(), 'novadesk-dreamskin-import-'));
            try {
              const archive = join(directory, 'theme.zip');
              await writeFile(archive, data, { flag: 'wx' });
              result = await local.importArchive(archive);
            } finally { await rm(directory, { recursive: true, force: true }); }
            break;
          }
          default: fail(404, '操作不存在。');
        }
        return json(response, 200, result ?? { message: '已完成。' });
      }
      fail(404, '页面不存在。');
    } catch (error) {
      if (response.headersSent) response.destroy(error);
      else json(response, error.status || 500, { error: error.message || '操作失败。' });
    }
  });
  server.requestTimeout = 180_000;
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', accept);
  });
  actualPort = server.address().port;
  local.startRecovery();
  return {
    url: `http://127.0.0.1:${actualPort}${base}`,
    close: async () => {
      await local.stopRecovery();
      await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
    },
  };
}
