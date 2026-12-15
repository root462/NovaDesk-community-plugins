// The public fields of NovaDesk's Quota and QuotaSpan gateway contracts.
// This module is also copied beside both exported HUD runtimes.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// This module also runs from the standalone exports, without the plugin's paths module.
export function quotaConfigDir(env) {
  const home = env.HOME || env.USERPROFILE || homedir();
  return env.NOVADESK_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(home, '.config'), 'novadesk');
}

function statusFiles(env) {
  const config = quotaConfigDir(env);
  const home = env.HOME || env.USERPROFILE || homedir();
  const cache = env.XDG_CACHE_HOME ? join(env.XDG_CACHE_HOME, 'novadesk') :
    env.NOVADESK_CONFIG_DIR ? join(config, 'cache') : join(home, '.cache', 'novadesk');
  return [join(config, 'providers.json'), join(cache, 'providers-state.json'), join(config, 'logins.json'),
    join(config, 'plugins.json'), join(config, 'migrations.json'), join(config, 'plugin-providers.json')];
}

function fileStamp(path) {
  try {
    const { ino, size, mtimeMs, ctimeMs } = statSync(path);
    return { revision: `${ino}/${size}/${mtimeMs}/${ctimeMs}`, time: mtimeMs };
  } catch (e) { return { revision: e.code, time: 0 }; }
}

export function accountStatusRevision(env = process.env) {
  return statusFiles(env).map(path => fileStamp(path).revision).join('|');
}

// Keep only identity and switch fields between polls. Atomic replacement or an edit
// invalidates the memo. A malformed replacement leaves the last valid view in use.
const statusMemo = new Map();
function readStatus(path, stamp, project) {
  const last = statusMemo.get(path);
  if (last?.revision === stamp.revision) return last.value;
  let value, time = stamp.time;
  if (stamp.revision !== 'ENOENT') {
    try { value = project(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))); }
    catch { /* use last good view */ }
    if (!value) { value = last?.value; time = last?.time ?? 0; }
  }
  statusMemo.set(path, { revision: stamp.revision, value, time });
  return value;
}

function namedSwitch(map, name, off) {
  if (typeof name !== 'string' || !name) return;
  const key = name.toLowerCase();
  // Two keys/logins can have the same display name. Only hide a row if every
  // matching entry is explicitly off.
  map.set(key, off && map.get(key) !== false);
}

function providerSwitches(rows, publicView) {
  if (!Array.isArray(rows)) return;
  const result = new Map();
  for (const p of rows) {
    if (typeof p?.id !== 'string' || !p.id) continue;
    const keys = new Map(), logins = new Map();
    if (publicView) {
      for (const k of Array.isArray(p.keyList) ? p.keyList : []) namedSwitch(keys, k?.name || k?.masked, k?.on === false);
      for (const l of Array.isArray(p.account?.logins) ? p.account.logins : []) {
        namedSwitch(logins, l?.user, l?.on === false || l?.paused === true);
      }
    } else {
      namedSwitch(keys, p.keyName, false); // the first key always participates
      for (const k of Array.isArray(p.keys) ? p.keys : []) namedSwitch(keys, k?.name, k?.off === true);
    }
    const loginAgent = p.account?.builtin ? `plugin:${p.account.builtin}` : p.id;
    result.set(p.id, { off: p.off === true || p.hidden === true, keys, logins, loginAgent, pluginId: p.account?.builtin });
  }
  return result;
}

// The UI computes login.on from the active agent sign-in as well as the saved
// switch. A saved login without `on` can be the active account (including Codex).
// When the GUI view is older than a CLI edit, only use affirmative saved state.
function savedLoginSwitches(rows) {
  if (!Array.isArray(rows)) return;
  const result = new Map();
  for (const l of rows) {
    if (typeof l?.agent !== 'string' || typeof l.user !== 'string') continue;
    if (!result.has(l.agent)) result.set(l.agent, []);
    result.get(l.agent).push({ user: l.user.toLowerCase(), on: l.on === true, first: l.first === true, paused: l.paused === true });
  }
  return result;
}

function pluginMappings(rows) {
  if (!Array.isArray(rows)) return;
  const map = new Map();
  for (const p of rows) {
    if (typeof p?.id !== 'string' || typeof p.spec !== 'string' || !p.spec) continue;
    if (!map.has(p.id)) map.set(p.id, []);
    map.get(p.id).push(p.spec);
  }
  return map;
}

function publicSwitches(data) {
  const s = data?.providers;
  const providers = providerSwitches(s?.providers, true);
  return providers && { providers, plugins: pluginMappings(s.plugins) };
}

export function enabledQuotaRows(rows, env = process.env) {
  if (!rows?.length) return [];
  const [config, view, saved, registry, migrations, listing] = statusFiles(env);
  const cs = fileStamp(config), vs = fileStamp(view), ls = fileStamp(saved);
  const providers = readStatus(config, cs, data => providerSwitches(data?.providers, false));
  const displayed = readStatus(view, vs, publicSwitches);
  const viewTime = statusMemo.get(view).time;
  const savedLogins = ls.time > viewTime || !displayed ? readStatus(saved, ls, savedLoginSwitches) : null;
  const plugins = readStatus(registry, fileStamp(registry), data => Array.isArray(data?.plugins)
    ? new Map(data.plugins.filter(e => typeof e?.spec === 'string').map(e => [e.spec, e.off === true])) : undefined);
  const migrated = readStatus(migrations, fileStamp(migrations), data => data && typeof data === 'object' && !Array.isArray(data)
    ? new Map(Object.entries(data).filter(([, m]) => m?.state === 'plugin' && typeof m.package === 'string').map(([id, m]) => [id, m.package])) : undefined);
  const listed = readStatus(listing, fileStamp(listing), pluginMappings);
  return rows.filter(q => {
    if (!q || q.from) return !!q;
    const p = providers?.get(q.provider), ui = displayed?.providers.get(q.provider);
    if ((p ?? ui)?.off) return false;
    if (plugins && q.kind === 'subscription') {
      const known = displayed?.plugins?.get(q.provider);
      const moved = migrated?.get(q.provider);
      // OpenCode and gateway provider IDs can differ. Only the GUI's exact
      // mapping or a recorded migration establishes ownership of a quota ID.
      const pluginId = moved ? q.provider : ui?.pluginId;
      const specs = listed?.get(pluginId) || known || (moved && [moved]);
      if (specs?.length && specs.every(spec => plugins.get(spec) === true)) return false;
    }
    if (typeof q.user !== 'string' || !q.user) return true;
    const user = q.user.toLowerCase();
    if (q.kind === 'subscription') {
      if (savedLogins && statusMemo.get(saved).time >= viewTime) {
        const seats = savedLogins.get(ui?.loginAgent || q.provider) || [];
        const matches = seats.filter(l => l.user === user);
        if (matches.length === 1) {
          const l = matches[0];
          if (l.paused && seats.some(peer => peer.user !== user && peer.on)) return false;
          if (l.first || l.on || l.paused) return true;
          if (seats.some(peer => peer.first && peer.user !== user)) return false;
          // Token renewal rewrites this file too. An omitted switch cannot
          // overturn an explicit status computed by NovaDesk for this user.
        }
      }
      return ui?.logins.get(user) !== true;
    }
    if (q.kind !== 'plan' && q.kind !== 'balance') return true;
    const named = p?.keys.get(user);
    if (named !== undefined) return !named;
    // A newer provider edit may have renamed, re-enabled or replaced a key.
    // Masked key identities come only from NovaDesk's public view.
    return Boolean(p && statusMemo.get(config).time > viewTime) || ui?.keys.get(user) !== true;
  });
}

// The status line is a short-lived process, so its own successful reads would
// otherwise be forgotten the moment it exits. Both it and the long-lived
// service publish their last good read here; the file is only accepted for the
// exact account selection that produced it.
export const readingsCacheName = '.novadesk-statusline-cache.json';

export function readReadingsCache(dir, slugs) {
  try {
    const body = JSON.parse(readFileSync(join(dir, readingsCacheName), 'utf8'));
    if (!Array.isArray(body?.data) || !Array.isArray(body?.slugs)) return null;
    const expected = slugs.map(String).sort().join(',');
    if (body.slugs.slice().sort().join(',') !== expected) return null;
    return body.data;
  } catch { return null; }
}

export function writeReadingsCache(dir, rows, slugs) {
  try {
    const name = String(process.pid) + '-' + Math.random().toString(36).slice(2, 8);
    const tmp = join(dir, `.${name}.cache.tmp`);
    writeFileSync(tmp, JSON.stringify({ at: new Date().toISOString(), slugs: slugs.map(String).sort(), data: rows }), { mode: 0o600 });
    renameSync(tmp, join(dir, readingsCacheName));
    return true;
  } catch { return false; }
}

export const slugPrefix = 'mqp-';
export const freshMs = 15 * 60_000;
const identity = ['from', 'provider', 'kind', 'user', 'name'];

export function accountKey(q) {
  const values = identity.map((key) => q?.[key] ?? '');
  // Preserve installed slugs, including for old descriptors without `from`.
  // An embedded separator must never move a value into another field.
  return values.some((v) => typeof v !== 'string' || v.includes('\0'))
    ? '\0'.repeat(5) + JSON.stringify(values) : values.join('\0');
}

export function slugFor(q) {
  const id = createHash('sha256').update(accountKey(q)).digest('hex').slice(0, 8);
  const provider = String(q?.provider || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|-+$/g, '').slice(0, 32) || 'account';
  return `${slugPrefix}${provider}-${id}`;
}

export function isOurs(slug) {
  return typeof slug === 'string' && slug.startsWith(slugPrefix);
}

export function clean(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 80);
}

export function shortWindow(name) {
  const short = clean(name).trim().replace(/(\d+)\s*hours?\b/gi, '$1h')
    .replace(/(\d+)\s*days?\b/gi, '$1d').replace(/\s+hours?\b/gi, 'h').replace(/\s+days?\b/gi, 'd');
  return short.length > 24 ? short.slice(0, 23) + '…' : short || '额度';
}

function number(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function resetSeconds(value, now = Date.now()) {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at > now ? Math.round(at / 1000) : null;
}

// Both the gateway and saved 0.2.0 readings can contain placeholder 0%
// shares on text, unlimited, and wallet rows. Discard these before reading
// numeric fields. Counted windows need a positive cap to establish a ratio.
function allowanceWindow(w, label, used, reset) {
  // MCP/search/browser calls are tool quotas, not model allowance windows.
  if (/\bmcp(?:\b|月)/i.test(String(label || ''))) return null;
  if (!w || w.text || w.unlimited || Object.hasOwn(w, 'balance') || /^(unknown|unlimited)$/i.test(clean(w.display).trim())) return null;
  const amount = number(w.amount), limit = number(w.limit);
  if (Object.hasOwn(w, 'amount') && (amount === null || amount < 0)) return null;
  if (Object.hasOwn(w, 'limit') && !(limit > 0)) return null;
  const hasRatio = amount !== null && amount >= 0 && limit > 0;
  const share = number(used);
  let percent;
  if (hasRatio) percent = Math.min(1, amount / limit) * 100;
  else if (share !== null && share >= 0 && share <= 100) percent = share;
  else return null;

  const row = { label: shortWindow(label), used_percentage: percent };
  if (Number.isFinite(reset) && reset > 0) row.resets_at = reset;
  if (hasRatio) {
    row.amount = amount;
    row.limit = limit;
    const unit = clean(w.unit).trim();
    if (unit) row.unit = unit;
  }
  return row;
}

export function toWindows(q, now = Date.now()) {
  if (!Array.isArray(q?.windows)) return [];
  return q.windows.map(w => allowanceWindow(w, w?.name, w?.used, resetSeconds(w?.resetsAt, now))).filter(Boolean);
}

// Saved snapshots have already shortened labels and store UNIX reset seconds.
// In 0.2.0 counted windows had amount/limit alone, including currency budgets.
export function allowanceWindows(windows) {
  if (!Array.isArray(windows)) return [];
  return windows.map(w => allowanceWindow(w, w?.label, w?.used_percentage, w?.resets_at)).filter(Boolean);
}

export function toHudWindows(account) {
  // token-hud can choose amount/limit for display when both forms are sent.
  return allowanceWindows(account?.windows).map(({ label, used_percentage, resets_at }) => (
    resets_at ? { label, used_percentage, resets_at } : { label, used_percentage }
  ));
}

export function labelFor(q, taken = new Set()) {
  const base = clean(q?.alias || q?.name || q?.provider || 'account').slice(0, 40) || 'account';
  if (!taken.has(base)) return base;
  const who = clean(q?.user || '').split('@')[0] || clean(q?.kind).slice(0, 4);
  const named = `${base} ${who}`.trim();
  if (!taken.has(named)) return named;
  for (let i = 2; ; i++) if (!taken.has(`${named} ${i}`)) return `${named} ${i}`;
}

export function freshness(q, now = Date.now()) {
  if (q?.error) return 'error';
  if (q?.asOf || q?.readDeferred || q?.stale === true) return 'stale';
  const at = typeof q?.readAt === 'string' ? Date.parse(q.readAt) : NaN;
  if (!Number.isFinite(at) || at > now) return 'unknown';
  return now - at >= freshMs ? 'stale' : 'fresh';
}

export function describe(q, now = Date.now(), taken = new Set()) {
  const windows = toWindows(q, now);
  const status = freshness(q, now);
  return {
    slug: slugFor(q),
    provider: q?.provider ?? '', name: q?.name ?? '', kind: q?.kind ?? '',
    user: q?.user ?? '', from: q?.from ?? '',
    plan: clean(q?.plan), alias: clean(q?.alias), label: labelFor(q, taken),
    windows, hasWindows: windows.length > 0, hudSupported: windows.length > 0,
    readAt: q?.readAt ?? q?.asOf ?? null, lastServedAt: q?.lastServedAt ?? null,
    last: q?.last === true, error: clean(q?.error), freshness: status, stale: status !== 'fresh',
  };
}

export function describeAll(quotas, now = Date.now()) {
  const list = (Array.isArray(quotas) ? quotas : []).filter((q) => typeof q?.provider === 'string' && q.provider);
  const counts = new Map();
  for (const q of list) {
    const slug = slugFor(q);
    counts.set(slug, (counts.get(slug) || 0) + 1);
  }
  const taken = new Set(), out = [];
  for (const q of list) {
    const a = describe(q, now, taken);
    if (!a.hasWindows || counts.get(a.slug) !== 1) continue;
    taken.add(a.label);
    out.push(a);
  }
  return out;
}

export function matchQuota(account, quotas) {
  if (!account?.provider || !Array.isArray(quotas)) return null;
  const key = accountKey(account);
  if (account.slug && account.slug !== slugFor(account)) return null;
  const matches = quotas.filter((q) => q?.provider && accountKey(q) === key);
  return matches.length === 1 ? matches[0] : null;
}
