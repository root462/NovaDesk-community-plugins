import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import qrcode from 'qrcode-generator';
import { readJson, sendJson } from './host.mjs';
import { macCompanion } from './launch-agent.mjs';
import { localRelay, parsePairing, parseRelayUrl, sameRelay } from './protocol.mjs';

const defaultPort = 18647;
const portRetryDelays = [100, 200, 400, 800, 1600, 3200];

function listenOnLoopback(server, port) {
  return new Promise((resolve, reject) => {
    function onError(error) {
      server.off('listening', onListening);
      reject(error);
    }
    function onListening() {
      server.off('error', onError);
      resolve();
    }
    server.once('error', onError);
    server.once('listening', onListening);
    try {
      server.listen(port, '127.0.0.1');
    } catch (error) {
      server.off('error', onError);
      onError(error);
    }
  });
}

function callCompanion(socketPath, message) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(message);
    const req = request({
      socketPath, path: '/', method: 'POST', headers: { 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let content = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { content += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve(JSON.parse(content)); } catch (error) { reject(error); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error('Local service timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

export async function PageService(_input, options) {
  const port = options?.port ?? defaultPort;
  const authority = `127.0.0.1:${port}`;
  const ownOrigin = `http://${authority}`;
  const companion = macCompanion(process.cwd());
  const relayUrl = options?.relayUrl;
  let configuredRelay;
  try { configuredRelay = parseRelayUrl(relayUrl); } catch { /* Keep local management available. */ }
  // Companions predating relayUrl only used the USB loopback and omitted this field.
  const matchesActiveRelay = ({ relay = localRelay }) => sameRelay(configuredRelay, relay);
  const secret = randomBytes(32).toString('hex');
  const template = readFileSync(new URL('./service.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./service.css', import.meta.url), 'utf8');
  const script = readFileSync(new URL('./service.js', import.meta.url), 'utf8');
  const icon = readFileSync(new URL('./icon.png', import.meta.url)).toString('base64');

  async function control({ token, action, id, allowUsage }) {
    if (typeof token !== 'string' || token.length !== secret.length ||
        Buffer.byteLength(token) !== secret.length ||
        !timingSafeEqual(Buffer.from(token), Buffer.from(secret))) return { error: 'forbidden' };
    if (action === 'stop') {
      companion.stop();
      return { ok: true };
    }
    if (!configuredRelay && (action === 'start' || action === 'issue')) return { error: 'invalid_relay' };
    if (action === 'start') {
      companion.start(relayUrl);
      return { ok: true };
    }

    let result;
    try {
      if (action === 'issue') {
        // A legacy companion ignores extra issue fields; check before it replaces a ticket.
        const status = await callCompanion(companion.socketPath, { action: 'status' });
        if (status.error) return { error: status.error };
        if (!matchesActiveRelay(status)) return { error: 'restart_required' };
      }
      result = await callCompanion(companion.socketPath, {
        action, id, allowUsage, relay: action === 'issue' ? configuredRelay : undefined,
      });
    } catch {
      if (action === 'status') {
        const canStop = companion.configured();
        if (!configuredRelay) return { status: 'invalid_relay', canStop, devices: [] };
        return { status: canStop ? 'unavailable' : 'disabled', devices: [] };
      }
      return { error: 'service_unavailable' };
    }
    if (action === 'status' && !result.error) {
      if (!configuredRelay) return { ...result, status: 'invalid_relay', canStop: true };
      if (!matchesActiveRelay(result)) return { ...result, status: 'restart_required' };
    }
    if (action === 'issue' && result.link) {
      if (!sameRelay(configuredRelay, parsePairing(result.link).offer.relay)) return { error: 'restart_required' };
      const code = qrcode(0, 'M');
      code.addData(result.link);
      code.make();
      result.qr = code.createDataURL(4);
    }
    return result;
  }

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (req.headers.host !== authority || (origin && origin !== 'null' && origin !== ownOrigin)) {
      sendJson(res, { error: 'forbidden' }, 403);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'GET' && req.url === '/') {
      const nonce = randomBytes(18).toString('base64');
      res.setHeader('Content-Security-Policy',
        `default-src 'none'; frame-ancestors 'self' wails: http://127.0.0.1:*; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self' ${ownOrigin}; img-src data:`);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(template.replaceAll('{{NONCE}}', nonce).replace('{{TOKEN}}', secret)
        .replaceAll('{{ICON}}', `data:image/png;base64,${icon}`)
        .replace('{{CSS}}', () => css).replace('{{SCRIPT}}', () => script));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/control') {
      sendJson(res, { error: 'not_found' }, 404);
      return;
    }
    if (origin === 'null') res.setHeader('Access-Control-Allow-Origin', 'null');
    try {
      const result = await control(await readJson(req));
      sendJson(res, result, result.error === 'forbidden' ? 403 : 200);
    } catch {
      sendJson(res, { error: 'operation_failed' }, 400);
    }
  });
  server.headersTimeout = 5000;
  server.requestTimeout = 5000;
  // During a NovaDesk update, the outgoing process can still own the page port.
  for (let attempt = 0; ; attempt++) {
    try {
      await listenOnLoopback(server, port);
      break;
    } catch (error) {
      const retryDelay = portRetryDelays[attempt];
      if (error.code !== 'EADDRINUSE' || retryDelay === undefined) throw error;
      await delay(retryDelay);
    }
  }
  try {
    companion.publishUsageGateway(process.env.NOVADESK_ADDR);
  } catch (error) {
    server.close();
    throw error;
  }
  return {};
}
