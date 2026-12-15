#!/usr/bin/env node
// Exported beside account.json and a private copy of the quota normalizer.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, enabledQuotaRows, freshMs, matchQuota, toHudWindows } from './.novadesk-quotas.mjs';

const dir = dirname(fileURLToPath(import.meta.url));

function readJSON(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

function novadeskPort() {
  const addr = String(process.env.NOVADESK_ADDR || '').trim();
  const override = validPort(/(?:^|:)(\d+)$/.exec(addr)?.[1]);
  if (override) return override;
  const home = process.env.HOME || process.env.USERPROFILE || homedir();
  const base = process.env.NOVADESK_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'novadesk');
  return validPort(readJSON(join(base, 'settings.json'))?.port) || 3425;
}

async function main() {
  const account = readJSON(join(dir, 'account.json'));
  if (!account?.provider || !enabledQuotaRows([account]).length) return { error: 'source-missing' };
  let body;
  try {
    const res = await fetch(`http://127.0.0.1:${novadeskPort()}/v1/novadesk/quotas?kept=1`, {
      signal: AbortSignal.timeout(4000), redirect: 'error', headers: { accept: 'application/json' },
    });
    if (!res.ok) return { error: 'network' };
    body = await res.json();
  } catch { return { error: 'network' }; }
  if (!Array.isArray(body?.data)) return { error: 'parse' };
  const q = matchQuota(account, body.data);
  if (!q) return { error: 'source-missing' };
  const now = Date.now();
  const reading = describe(q, now);
  if (!reading.hasWindows) return { error: 'source-unsupported' };
  // The ref worker ignores adapter timestamps and stamps every success with
  // its own clock. Reserve its entire 60s cache lifetime at publication.
  // Its recognized error path preserves the previous success as stale.
  const workerTtlMs = 60_000;
  if (reading.freshness !== 'fresh' || now - Date.parse(reading.readAt) >= freshMs - workerTtlMs) {
    return { error: 'fetch' };
  }
  return { windows: toHudWindows(reading) };
}

try { console.log(JSON.stringify(await main())); }
catch { console.log(JSON.stringify({ error: 'fetch' })); }
