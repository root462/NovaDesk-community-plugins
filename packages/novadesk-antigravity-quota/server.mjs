import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { readOfficialQuota } from './quota.mjs';

const base = '/antigravity-quota/';
const knownErrors = new Set([
  'api_key', 'access_denied', 'bad_output', 'cli_failed', 'missing_cli',
  'network', 'old_cli', 'rate_limited', 'service_unavailable', 'sign_in', 'timeout', 'unknown_version',
]);

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export async function startServer({ port, readQuota = readOfficialQuota }) {
  const token = randomBytes(32).toString('hex');
  const [html, css, js] = await Promise.all(['index.html', 'style.css', 'app.js'].map(
    (name) => readFile(new URL(`./dashboard/${name}`, import.meta.url), 'utf8'),
  ));
  const assets = new Map([
    [base, ['text/html', html.replace('QUOTA_PAGE_TOKEN', token)]],
    [`${base}style.css`, ['text/css', css]],
    [`${base}app.js`, ['text/javascript', js]],
  ]);
  let inFlight;
  let nextRefresh = 0;
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const host = `127.0.0.1:${server.address().port}`;
    if (request.headers.host !== host || !request.url?.startsWith('/')) {
      return json(response, 403, { error: 'forbidden' });
    }
    const pathname = request.url.split('?')[0];
    const origin = request.headers.origin;
    const asset = assets.get(pathname);
    if (asset && request.method === 'GET') {
      const own = `http://${host}`;
      response.setHeader('Content-Security-Policy', [
        "default-src 'none'", "base-uri 'none'", "form-action 'none'",
        `script-src ${own}`, `style-src ${own}`, `connect-src ${own}`,
        'frame-ancestors http://wails.localhost https://wails.localhost wails://localhost http://127.0.0.1:* http://localhost:*',
      ].join('; '));
      response.writeHead(200, { 'Content-Type': `${asset[0]}; charset=utf-8` });
      return response.end(asset[1]);
    }
    if (pathname !== `${base}refresh`) return json(response, 404, { error: 'not_found' });
    if (origin && origin !== 'null' && origin !== `http://${host}`) {
      return json(response, 403, { error: 'forbidden' });
    }
    if (origin === 'null') response.setHeader('Access-Control-Allow-Origin', 'null');
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'X-Quota-Token',
      });
      return response.end();
    }
    if (request.method !== 'POST' || request.headers['x-quota-token'] !== token) {
      return json(response, 403, { error: 'forbidden' });
    }
    if (!inFlight && Date.now() < nextRefresh) return json(response, 429, { error: 'too_soon' });

    inFlight ??= Promise.resolve().then(readQuota)
      .then((groups) => ({ groups, checkedAt: new Date().toISOString() }))
      .finally(() => {
        nextRefresh = Date.now() + 5_000;
        inFlight = undefined;
      });
    try {
      return json(response, 200, await inFlight);
    } catch (error) {
      return json(response, 502, { error: knownErrors.has(error?.code) ? error.code : 'cli_failed' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}
