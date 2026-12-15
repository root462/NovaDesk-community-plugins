// Today's tokens, per provider, from NovaDesk's own usage log
// (~/.config/novadesk/usage.jsonl). The log is append-only and can be tens of
// megabytes, so the first read scans it once and later calls read only the
// bytes appended since, resetting when the day changes or the log shrinks.
import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { home } from './paths.mjs';

const cache = new Map(); // path -> { size, day, byProvider }

function localDay(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addLine(line, day, byProvider) {
  if (!line.includes(`"t":"${day}`)) return;
  let r;
  try { r = JSON.parse(line); } catch { return; }
  if (r?.status && r.status >= 400) return;
  const provider = r?.provider;
  if (!provider) return;
  const tokens = (Number(r.in) || 0) + (Number(r.out) || 0) + (Number(r.cache_read) || 0) + (Number(r.cache_write) || 0);
  if (tokens) byProvider.set(provider, (byProvider.get(provider) || 0) + tokens);
}

function readFrom(path, offset, day, byProvider) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const length = size - offset;
    if (length <= 0) return { size, read: 0 };
    const buffer = Buffer.allocUnsafe(length);
    let got = 0;
    while (got < length) {
      const n = readSync(fd, buffer, got, length - got, offset + got);
      if (!n) break;
      got += n;
    }
    for (const line of buffer.toString('utf8', 0, got).split('\n')) addLine(line, day, byProvider);
    return { size, read: got };
  } finally { closeSync(fd); }
}

// { provider: tokens } for the local day; only calls answered this day count.
export function todayTokens(env = process.env, now = new Date()) {
  const base = env.XDG_CONFIG_HOME || join(home(env), '.config');
  const path = join(env.NOVADESK_CONFIG_DIR || join(base, 'novadesk'), 'usage.jsonl');
  const day = localDay(now);
  let entry = cache.get(path);
  if (!entry || entry.day !== day) {
    entry = { size: 0, day, byProvider: new Map() };
    cache.set(path, entry);
  }
  let size = 0;
  try { size = statSync(path).size; } catch { cache.set(path, entry); return entry.byProvider; }
  if (size < entry.size) {
    entry.size = 0;
    entry.byProvider = new Map();
  }
  if (size === entry.size) return entry.byProvider;
  try {
    if (!entry.size && size > 0) {
      // first read: a whole pass, filtered by the day before parsing
      const text = readFileSync(path, 'utf8');
      for (const line of text.split('\n')) addLine(line, day, entry.byProvider);
      entry.size = size;
    } else {
      const { size: next } = readFrom(path, entry.size, day, entry.byProvider);
      entry.size = next;
    }
  } catch { /* a log mid-rotation is read next time */ }
  return entry.byProvider;
}
