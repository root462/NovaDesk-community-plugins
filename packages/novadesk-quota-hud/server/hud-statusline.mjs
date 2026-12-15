#!/usr/bin/env node
// Claude Code supplies its session JSON on stdin. Run its previous status
// command and read NovaDesk's kept snapshot concurrently. A successful read is
// published as the last-good cache, so a later miss shows a recent reading
// instead of the export-time snapshot.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { allowanceWindows, clean, describe, enabledQuotaRows, matchQuota, readReadingsCache, writeReadingsCache } from './.novadesk-quotas.mjs';

const dir = dirname(fileURLToPath(import.meta.url));
let state;
try { state = JSON.parse(readFileSync(join(dir, '.novadesk-statusline.json'), 'utf8')); } catch { state = {}; }
const accounts = enabledQuotaRows(Array.isArray(state?.accounts) ? state.accounts : []);
const offlineMaxAge = 24 * 60 * 60_000;
const wrap = (color, text) => `\x1b[${color}m${text}\x1b[0m`;

async function stdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of process.stdin) {
      length += chunk.length;
      if (length > 2_000_000) return '';
      chunks.push(chunk);
    }
  } catch { return ''; }
  return Buffer.concat(chunks).toString('utf8');
}

const inputPromise = stdin();

async function previous() {
  const command = typeof state?.previous === 'string' ? state.previous.trim() : '';
  const input = await inputPromise;
  if (!command) return '';
  return new Promise((resolve) => {
    const grouped = process.platform !== 'win32';
    const child = spawn(command, { shell: true, detached: grouped, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = [];
    let size = 0;
    function finish() {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8').trimEnd());
    }
    function stop() {
      try {
        if (grouped && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch { /* already exited */ }
      child.stdout.destroy();
      child.stdin.destroy();
      finish();
    }
    const timer = setTimeout(stop, 1200);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) stop();
      else chunks.push(chunk);
    });
    child.on('error', finish);
    child.on('close', finish);
    child.stdin.on('error', () => {}); // a previous command may ignore stdin
    child.stdin.end(input);
  });
}

// The read is usually a few milliseconds but can pass 300ms while NovaDesk is
// busy, and one miss used to fall straight back to the export-time snapshot.
// It runs in parallel with the previous command (bounded at 1.2s), so this
// budget costs no extra latency.
const gatewayMs = 1100;
const slugs = accounts.map(a => a.slug);

// novadesk's port can change after the export; read it live, as the panel does.
function novadeskPort() {
  const override = /(?:^|:)(\d+)$/.exec(String(process.env.NOVADESK_ADDR || '').trim())?.[1];
  if (override) return Number(override);
  try {
    const home = process.env.HOME || process.env.USERPROFILE || '';
    const base = process.env.NOVADESK_CONFIG_DIR || (process.env.XDG_CONFIG_HOME ? join(process.env.XDG_CONFIG_HOME, 'novadesk') : join(home, '.config', 'novadesk'));
    const port = Number(JSON.parse(readFileSync(join(base, 'settings.json'), 'utf8')).port);
    if (Number.isInteger(port) && port > 0 && port < 65536) return port;
  } catch { /* fall back to the exported port */ }
  return Number(state.port || 3425);
}

async function kept() {
  if (!accounts.length) return null;
  const port = novadeskPort();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/novadesk/quotas?kept=1`, {
      signal: AbortSignal.timeout(gatewayMs), redirect: 'error', headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await res.json();
    return Array.isArray(body?.data) ? body.data : null;
  } catch { return null; }
}

// Only the exported accounts are kept, so another account's readings can never
// leak into this user's status line.
function remember(data) {
  writeReadingsCache(dir, data.filter(q => accounts.some(a => matchQuota(a, [q]))), slugs);
}

const cachedReadings = () => readReadingsCache(dir, slugs);

const percent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const standalone = state.mode === 'replace' || (!state.previous && state.mode === 'statusline');
const shade = p => p >= 90 ? 31 : p >= 70 ? 33 : 32;
const dim = text => wrap(39, text);
function bar(p) {
  const filled = Math.round(Math.max(0, Math.min(100, p)) / 100 * 8);
  return `[${wrap(shade(p), '█'.repeat(filled))}${dim('░'.repeat(8 - filled))}]`;
}
function reset(seconds, now) {
  if (!Number.isFinite(seconds)) return '';
  const mins = Math.ceil((seconds * 1000 - now) / 60000);
  if (mins <= 0) return '待更新';
  if (mins >= 1440) return `${Math.floor(mins / 1440)}d${Math.floor(mins % 1440 / 60)}h`;
  return mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60}m` : `${mins}m`;
}
function formatWindow({ label, used_percentage: p, resets_at }, now) {
  const value = p > 0 && p < 0.01 ? '<0.01' : percent.format(p);
  if (!standalone) return `${label} ${wrap(shade(p), `${value}%`)}`;
  const period = label.replace(/^weekly$/i, '周').replace(/^(monthly|month)$/i, '月').replace(/^daily$/i,'日');
  const countdown = reset(resets_at, now);
  return `${dim(period)} ${bar(p)} ${wrap(shade(p), `${value}%`)}${countdown ? dim(` (${countdown})`) : ''}`;
}
function readingAge(value, now) {
  const at = Date.parse(value);
  const mins = Math.floor((now - at) / 60000);
  if (!Number.isFinite(mins) || mins < 0) return '读取时间未知';
  if (mins < 1) return '刚刚读取';
  if (mins < 60) return `${mins}分钟前读取`;
  if (mins < 1440) return `${Math.floor(mins / 60)}小时前读取`;
  return `${Math.floor(mins / 1440)}天前读取`;
}
function sessionHeader(raw) {
  let session;
  try { session = JSON.parse(raw); } catch { session = {}; }
  const model = clean(session.model?.display_name || session.model?.id || 'NovaDesk');
  const cwd = session.workspace?.current_dir || session.cwd;
  const parts = [model];
  if (typeof cwd === 'string' && cwd) {
    const home = process.env.HOME || homedir();
    const folder = cwd === home ? '~' : basename(cwd);
    if (folder) parts.push(clean(folder));
  }
  const context = session.context_window;
  let used = context?.used_percentage;
  if (!Number.isFinite(used) && Number.isFinite(context?.context_window_size) && context.context_window_size > 0 && context.current_usage) {
    const values = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map(k => context.current_usage[k] ?? 0);
    if (values.every(v => Number.isFinite(v) && v >= 0)) used = values.reduce((a,b) => a+b,0) / context.context_window_size * 100;
  }
  parts.push(Number.isFinite(used) ? `ctx ${bar(used)} ${percent.format(Math.max(0,Math.min(100,used)))}%` : 'ctx —');
  return parts.join(dim(' | '));
}

function accountText(account, source, now) {
  const { rows: list, offline } = source;
  const label = clean(account.label || account.name || account.provider);
  const cache = account.snapshot;
  let windows, status, readAt;
  if (list === null) {
    readAt = cache?.readAt;
    windows = allowanceWindows(cache?.windows);
    if (!windows.length) return '';
    const age = now - Date.parse(cache.readAt);
    if (!(age >= 0 && age <= offlineMaxAge)) return `${label} 离线 · 额度未知`;
    status = cache.error ? '离线 · 旧读数 · 读取失败' : '离线 · 旧读数';
  } else {
    const q = matchQuota(account, list);
    if (!q) return allowanceWindows(cache?.windows).length ? `${label} 来源不可用` : '';
    const reading = describe(q, now);
    readAt = reading.readAt;
    windows = reading.windows;
    if (!windows.length) return '';
    const age = now - Date.parse(readAt);
    if (!(age >= 0 && age <= offlineMaxAge)) return `${label} ${offline ? '离线 · ' : ''}额度未知`;
    status = [offline ? '离线' : '', { fresh: '', stale: '旧读数', unknown: '读数时间未知', error: '读取失败' }[reading.freshness]]
      .filter(Boolean).join(' · ');
  }
  if (!standalone) return [label, ...windows.map(w => formatWindow(w, now)), status && wrap(33, status)].filter(Boolean).join(' ');
  const note = status ? `  ${wrap(33, status)} · ${dim(readingAge(readAt, now))}` : '';
  return `${wrap(36, label)}  ${windows.map(w => formatWindow(w, now)).join(dim(' · '))}${note}`;
}

// Original commands do not expose structured slots, and they separate
// fields however they like (" | ", "·", ANSI-coloured bars). Remove only the
// spans that are a quota window — a period and a measured percentage — and
// keep every other character, so model, directory, context and cost survive.
const ANSI = String.raw`(?:\x1b\[[0-9;]*m)*`;
const WINDOW = new RegExp(
  `${ANSI}(?:\\d+\\s*[hd]|weekly|monthly|month|week|daily|\\u5c0f\\u65f6|\\u672c\\s*[\\u5468\\u6708\\u65e5]|\\u5468|\\u6708|\\u65e5)` +
  `${ANSI}(?:\\s*[:\\uff1a])?${ANSI}\\s*(?:\\[[^\\]]*\\]${ANSI}\\s*)?` +
  `(?:<?\\d+(?:[.,]\\d+)?\\s*%)(?:\\s*\\([^)]*\\))?${ANSI}`, 'gi');
const SEPARATOR = new RegExp(`${ANSI}\\s*[|\\u00b7\\u2022\\u2502]\\s*${ANSI}`, 'g');

function stripQuota(text) {
  const rest = text.replace(WINDOW, '');
  return { rest, removed: rest !== text };
}

function tidy(text) {
  return text
    .replace(/\s{2,}/g, ' ')
    .replace(new RegExp(`^\\s*(?:\\||\\u00b7|\\u2022|\\u2502)\\s*`), '')
    .replace(new RegExp(`\\s*(?:\\||\\u00b7|\\u2022|\\u2502)\\s*$`), '')
    .trim();
}

// Returns the line without its quota spans, and whether anything was removed.
function stripQuotaLine(line) {
  const segments = line.split(SEPARATOR);
  let removed = false;
  const kept = [];
  for (const segment of segments) {
    const { rest, removed: hit } = stripQuota(segment);
    if (!hit) { kept.push(tidy(segment)); continue; }
    removed = true;
    const clean = tidy(rest);
    if (clean) kept.push(clean);
  }
  return { text: kept.filter(Boolean).join(' | '), removed };
}

// Another HUD may print a quota window it could not measure ("5*", "本(7d17h)*")
// or a login hint. Those lines are quota displays too, so Replace removes
// them as a whole instead of leaving a second set of numbers behind.
const QUOTA_LINE = /(?:\b(?:5|7)\s*\*|\u672c\s*(?:\*|\()|\d+\s*[hd]\s*\*|codex\s*\u9700\u767b\u5f55|\d+\s*\u5c0f\u65f6\s*[:\uff1a]|\u672c\s*[\u5468\u6708\u65e5]|(?:\u6708|\u5468|\u65e5)\s*[:\uff1a]|\d+\s*%)/i;

const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');

// A quota field, independent of who printed the HUD: a window (5h, 小时,
// 周, 月, week, month…) with a percentage or a bar, an unmeasured 5*/7*
// window, or a countdown written as 本(7d17h)*. Context, cost, tools and
// model fields match none of these and stay untouched.
const QUOTA_FIELD = new RegExp(
  '(?:' +
    '(?:^|\\s)(?:5\\s*h|7\\s*d|5\\s*\\u5c0f\\u65f6|\\d+\\s*\\u5c0f\\u65f6|\\u5c0f\\u65f6|\\u672c\\s*[\\u5468\\u6708\\u65e5]|\\u5468|\\u6708|\\u65e5|week|month|day|daily)\\s*[:\\uff1a]?\\s*(?:\\[[^\\]]*\\]\\s*)?(?:<?\\d+(?:[.,]\\d+)?\\s*[%\\uff05])' +
    '|(?:^|\\s)(?:5|7)\\s*\\*' +
    '|\\u672c\\s*\\([^)]*\\)\\s*\\*' +
  ')', 'i');

function isQuotaSegment(segment) {
  const text = plain(segment).replace(/\s+/g, ' ').trim();
  if (!text) return true;
  if (/ctx|context|cost|tools?|agent|session|model/i.test(text)) return false;
  if (/需登录|来源账号已变化|重新写入 HUD/i.test(text)) return true;
  return QUOTA_FIELD.test(text);
}

// Replace only the quota fields of the HUD Claude is already running; model,
// directory, context, cost and tools survive. With no recognizable quota
// field, put our rows beside the untouched HUD instead of deleting it.
function replaceQuotaRegion(original, rows) {
  const kept = [];
  let found = false;
  for (const line of original.split('\n')) {
    const parts = [];
    for (const segment of line.split(SEPARATOR)) {
      if (isQuotaSegment(segment)) { found = true; continue; }
      const text = tidy(segment);
      if (text) parts.push(text);
    }
    if (parts.length) kept.push(parts.join(' | '));
  }
  if (!found) return { text: [original.trimEnd(), ...rows].join('\n'), found: false };
  return { text: [...kept, ...rows].join('\n'), found: true };
}

const [line, fresh, input] = await Promise.all([previous(), kept(), inputPromise]);
if (fresh) remember(fresh);
const cached = fresh ? null : cachedReadings();
const source = { rows: fresh || cached, offline: !fresh && Boolean(cached) };
const now = Date.now();
const rows = accounts.filter(Boolean).map(account => accountText(account, source, now)).filter(Boolean);
if (state.mode === 'replace' && line) {
  const { text: replaced, found } = replaceQuotaRegion(line, rows);
  // A previous command that timed out or printed only quotas leaves no
  // session header; keep the model, directory and context visible.
  const header = !found || /ctx|context/i.test(replaced) ? '' : sessionHeader(input);
  process.stdout.write([header, replaced].filter(Boolean).join('\n') + '\n');
}
else if (standalone) process.stdout.write([sessionHeader(input), ...rows].join('\n') + '\n');
else {
  const parts = [line, ...rows].filter(Boolean);
  if (parts.length) process.stdout.write(parts.join(' | ') + '\n');
}
