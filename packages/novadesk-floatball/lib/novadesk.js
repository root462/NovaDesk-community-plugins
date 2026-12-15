'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const DEFAULT_ADDR = '127.0.0.1:3425';

function gatewayAddr() {
  if (process.env.NOVADESK_ADDR) return process.env.NOVADESK_ADDR.trim();
  try {
    const file = path.join(os.homedir(), '.config', 'novadesk', 'gateway.json');
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && typeof j.addr === 'string' && j.addr.trim()) return j.addr.trim();
  } catch (_) {}
  return DEFAULT_ADDR;
}

function baseUrl() {
  const addr = gatewayAddr();
  return /^https?:\/\//i.test(addr) ? addr.replace(/\/+$/, '') : 'http://' + addr;
}

async function getJson(url, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs || 15000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);

function mapWindow(w) {
  const used = typeof w.used === 'number' ? w.used : null;
  const remaining = typeof w.remaining === 'number' ? w.remaining : used != null ? Math.max(0, 100 - used) : null;
  return {
    name: w.name || '',
    used,
    period: num(w.period),
    unlimited: !!w.unlimited,
    remaining,
    resetsAt: w.resetsAt || '',
    aside: w.aside === true,
    display: w.display || '',
    balance: typeof w.balance === 'number' ? w.balance : null,
    balanceText: w.balanceText || '',
    marker: typeof w.marker === 'number' ? w.marker : null,
  };
}

function mapQuota(it) {
  return {
    provider: it.provider || '',
    name: it.name || it.provider || '',
    kind: it.kind || '',
    plan: it.plan || '',
    user: it.user || '',
    balance: typeof it.balance === 'string' ? it.balance : typeof it.balance === 'number' ? String(it.balance) : '',
    balanceSplit: Array.isArray(it.balanceSplit)
      ? it.balanceSplit.map((s) => ({ label: s.label || '', text: s.text || '' }))
      : [],
    resets: it.resets && typeof it.resets === 'object' ? { count: num(it.resets.count), until: it.resets.until || '' } : null,
    readAt: it.readAt || '',
    lastServedAt: it.lastServedAt || '',
    error: typeof it.error === 'string' ? it.error : '',
    windows: Array.isArray(it.windows) ? it.windows.map(mapWindow) : [],
  };
}

async function fetchQuotas() {
  const j = await getJson(baseUrl() + '/v1/novadesk/quotas', 20000);
  const items = j && Array.isArray(j.data) ? j.data : [];
  return items.map(mapQuota);
}

function topRows(arr, n) {
  return (Array.isArray(arr) ? arr : [])
    .slice()
    .sort((a, b) => num(b.cost) - num(a.cost) || num(b.calls) - num(a.calls))
    .slice(0, n)
    .map((x) => ({
      id: x.id || '',
      name: x.name || x.id || '',
      sub: x.sub || '',
      calls: num(x.calls),
      cost: num(x.cost),
    }));
}

function mapUsage(j) {
  return {
    period: j.period || '',
    since: j.since || '',
    calls: num(j.calls),
    errors: num(j.errors),
    input: num(j.input),
    output: num(j.output),
    cacheRead: num(j.cache_read),
    cacheWrite: num(j.cache_write),
    cacheUnknown: num(j.cache_unknown),
    cost: num(j.cost),
    series: Array.isArray(j.series) ? j.series.map(x => ({label: x.label || '', calls: num(x.calls)})) : [],
    models: topRows(j.models, 5),
  };
}

async function fetchUsage(period) {
  const j = await getJson(baseUrl() + '/v1/novadesk/usage?period=' + encodeURIComponent(period), 30000);
  return mapUsage(j);
}

let binCache = null;
function resolveBin() {
  if (binCache) return binCache;
  if (process.env.NOVADESK_BIN) return (binCache = process.env.NOVADESK_BIN);
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(finder, ['novadesk'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const first = String(out)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)[0];
    if (first) return (binCache = first);
  } catch (_) {}
  return (binCache = 'novadesk');
}

const ID_RE = /\b((?:group|auto)\/[^\s]+)/;

function parseMember(seg) {
  const m = /^(\S+)\s*(.*)$/.exec(seg);
  if (!m) return { model: seg, served: true, note: '' };
  const note = m[2].replace(/^\(|\)$/g, '').trim();
  return { model: m[1], served: !/not served/i.test(note), note };
}

function parseGroups(text) {
  const groups = [];
  let skipped = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    const m = ID_RE.exec(line);
    if (!m) {
      skipped += 1;
      continue;
    }
    const name = line.slice(0, m.index).trim();
    const id = m[1];
    const rest = line.slice(m.index + id.length).trim();
    const segs = rest
      .split(/\s{2,}/)
      .flatMap((col) => col.split(/\s+·\s+/))
      .map((s) => s.trim())
      .filter(Boolean);
    const routing = [];
    const members = [];
    for (const s of segs) {
      if (members.length === 0 && !/^[^\s(]+\/[^\s(]+/.test(s)) {
        routing.push(s);
        continue;
      }
      members.push(parseMember(s));
    }
    groups.push({ name: name || id, id, routing: routing.join(' · '), members });
  }
  return { groups, skipped };
}

function runGroups(timeoutMs) {
  return new Promise((resolve) => {
    execFile(
      resolveBin(),
      ['groups'],
      { timeout: timeoutMs || 25000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        const text = String(stdout || '');
        if (!text.trim()) {
          resolve({ ok: false, error: err ? String(err.message || err).slice(0, 200) : 'novadesk groups 没有输出', groups: [], skipped: 0 });
          return;
        }
        const parsed = parseGroups(text);
        resolve({
          ok: parsed.groups.length > 0,
          error: parsed.groups.length > 0 ? '' : '未能从 novadesk groups 输出解析出路由组',
          groups: parsed.groups,
          skipped: parsed.skipped,
        });
      }
    );
  });
}

module.exports = { resolveBin, gatewayAddr, baseUrl, fetchQuotas, fetchUsage, runGroups, parseGroups };
