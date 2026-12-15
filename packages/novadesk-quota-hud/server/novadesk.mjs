// The local novadesk this plugin asks: its gateway's address on this
// computer, and the two reads it serves without asking any vendor.
//
// The gateway takes requests from this computer without a key, and
// /v1/novadesk/quotas?kept=1 answers with the last readings the novadesk app
// already has — no vendor call, so a floating window can refresh often.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { novadeskDir } from './paths.mjs';
import { enabledQuotaRows } from './quotas.mjs';

export function novadeskPort(env = process.env) {
  const addr = String(env.NOVADESK_ADDR || '').trim();
  const override = Number(/(?:^|:)(\d+)$/.exec(addr)?.[1]);
  if (Number.isInteger(override) && override > 0 && override <= 65535) return override;
  try {
    const settings = JSON.parse(readFileSync(join(novadeskDir(env), 'settings.json'), 'utf8'));
    const port = Number(settings?.port);
    if (Number.isInteger(port) && port > 0 && port < 65536) return port;
  } catch { /* novadesk's default */ }
  return 3425;
}

export function baseURL(env = process.env) {
  return `http://127.0.0.1:${novadeskPort(env)}`;
}

async function get(path, { timeout = 4000, env } = {}) {
  const res = await fetch(baseURL(env) + path, {
    signal: AbortSignal.timeout(timeout), redirect: 'error',
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`novadesk ${path}: HTTP ${res.status}`);
  return res.json();
}

// hello says whether novadesk's gateway is there, and which version: the
// window shows it when the gateway can't be reached.
export async function hello(env = process.env, timeout = 1500) {
  try {
    return await get('/api/hello', { timeout, env });
  } catch {
    return null;
  }
}

// keptQuotas is every subscription, plan and key as novadesk last read it.
export async function keptQuotas(env = process.env) {
  const body = await get('/v1/novadesk/quotas?kept=1', { env });
  if (!Array.isArray(body?.data)) throw new Error('novadesk 的额度响应缺少账号列表');
  return enabledQuotaRows(body.data, env);
}

// refreshQuotas asks novadesk to read the vendors now, as the Usage page's
// refresh does, and returns the readings it came back with. It can take
// seconds and is only ever behind an explicit press.
export async function refreshQuotas(env = process.env) {
  const res = await fetch(baseURL(env) + '/v1/novadesk/quotas/refresh', {
    method: 'POST',
    signal: AbortSignal.timeout(35_000), redirect: 'error',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`novadesk refresh: HTTP ${res.status}`);
  // The POST returns SubscriptionQuota cards for remote NovaDesk instances.
  // The kept GET returns QuotaSpan windows (absolute resets, actual balances)
  // in the same format as the next poll and both exported runtimes.
  await res.body?.cancel();
  return keptQuotas(env);
}
