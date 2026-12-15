// Reading a pool: every account export dropped into novadesk's pool folder,
// whichever shape it came in, made into one record shape.
//
// The exports people have are not all alike. A CodeBuddy export carries
// `auth_raw` with a domain and a session state; a WorkBuddy pool export carries
// a bare `origin` tag and an 8-digit number; both carry `access_token` and
// `refresh_token` at the top. A record is normalised once here so nothing
// downstream has to know which exporter produced it.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, basename, extname } from 'node:path';

// novadesk 配置目录：NOVADESK_CONFIG_DIR 优先，其次 XDG_CONFIG_HOME/novadesk，
// 否则在 ~/.config/novadesk 与 Docker 常见的 /config/novadesk 之间挑一个真实存在的。
// （Docker 镜像里 HOME 常是 /config/home，直接按 HOME 拼会去找
// /config/home/.config/novadesk，而真实配置在 /config/novadesk —— issue #4。）
// 与 engine/store.mjs 的解析口径保持一致。
function novadeskConfigDir() {
  const explicit = String(process.env.NOVADESK_CONFIG_DIR || '').trim();
  if (explicit) return explicit;
  const xdg = String(process.env.XDG_CONFIG_HOME || '').trim();
  if (xdg) return join(xdg, 'novadesk');

  const home = process.env.USERPROFILE || homedir();
  const fallback = join(home, '.config', 'novadesk');
  const candidates = [fallback];
  if (home !== homedir()) candidates.push(join(homedir(), '.config', 'novadesk'));
  candidates.push('/config/novadesk');

  // 先挑真有 plugin-auth.json 的，再挑任意存在的目录，都没有就用默认路径（首次运行）。
  for (const dir of candidates) {
    try { if (existsSync(join(dir, 'plugin-auth.json'))) return dir; } catch {}
  }
  for (const dir of candidates) {
    try { if (existsSync(dir)) return dir; } catch {}
  }
  return fallback;
}
export const CONFIG_DIR = novadeskConfigDir();
export const POOL_DIR = join(CONFIG_DIR, 'workbuddy-pool');
export const AUTH_FILE = join(CONFIG_DIR, 'plugin-auth.json');
export const STATE_FILE = join(POOL_DIR, 'state.json');

const sec = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

// 导出有两种写法：秒（expires_at）与毫秒（expiresAt，wb-switch 的写法），
// 还有 auth_raw.auth 里那一层。统一成毫秒，别把 2026 年的毫秒当成秒去乘 1000。
const ms = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? n : n * 1000;
};

// normalise turns one exported record into the pool's own shape.
export function normalise(raw = {}, sourceFile = '') {
  const authRaw = raw.auth_raw ?? {};
  const profile = raw.profile_raw ?? {};

  const access = String(raw.access_token ?? authRaw.accessToken ?? '').trim();
  const refresh = String(raw.refresh_token ?? authRaw.refreshToken ?? '').trim();
  if (!access) return null;

  // 过期时间：秒、毫秒、相对秒都认，最后统一成毫秒（novadesk 的口径）。
  const nested = authRaw.auth ?? {};
  const expiresMs =
    ms(raw.expires_at) ||
    ms(raw.expiresAt) ||
    ms(authRaw.expiresAt) ||
    ms(nested.expiresAt) ||
    (sec(raw.expires_in ?? authRaw.expiresIn ?? nested.expiresIn) * 1000 || 0) ||
    0;

  const refreshExpiresMs =
    ms(raw.refresh_expires_at) ||
    ms(raw.refreshExpiresAt) ||
    ms(authRaw.refreshExpiresAt) ||
    ms(nested.refreshExpiresAt) ||
    (sec(raw.refresh_expires_in ?? authRaw.refreshExpiresIn ?? nested.refreshExpiresIn) * 1000 || 0) ||
    0;

  const phone = String(
    profile.phoneNumber ?? authRaw.phoneNumber ?? raw.phone ?? raw.email ?? raw.nickname ?? '',
  ).trim();

  const uid = String(raw.uid ?? authRaw.uid ?? '').trim();
  if (!uid) return null;

  return {
    uid,
    access,
    refresh,
    expiresMs,
    refreshExpiresMs,
    domain: String(authRaw.domain ?? raw.domain ?? '').trim(),
    origin: String(raw.origin ?? authRaw.origin ?? '').trim(),
    tokenType: String(raw.token_type ?? authRaw.tokenType ?? 'Bearer'),
    phone,
    nickname: String(raw.nickname ?? profile.nickname ?? '').trim(),
    status: String(raw.status ?? '').trim(),
    enterpriseId: String(authRaw.enterpriseId ?? profile.enterpriseId ?? '').trim(),
    createdAt: sec(raw.created_at),
    lastUsed: sec(raw.last_used),
    sourceFile: basename(sourceFile),
  };
}

// keyFor is the auth key a record is stored under: the provider, a '#', and a
// short stable digest of the uid, which is the shape novadesk itself uses for a
// provider's second and later accounts.
export function keyFor(provider, uid) {
  const digest = createHash('sha256').update(`${provider}\n${uid}`).digest('hex').slice(0, 7);
  return `${provider}#${digest}`;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// loadFile reads one export file and returns its normalised records. A file
// that holds a single object, or a wrapper with `accounts`, is accepted too.
export function loadFile(file) {
  const data = readJson(file);
  if (!data) return { file, name: basename(file), records: [], error: 'not JSON' };
  let list;
  if (Array.isArray(data)) list = data;
  else if (Array.isArray(data.accounts)) list = data.accounts;
  else if (Array.isArray(data.data)) list = data.data;
  else list = [data];

  const records = [];
  for (const item of list) {
    const n = normalise(item, file);
    if (n) records.push(n);
  }
  return { file, name: basename(file), records, error: records.length ? '' : 'no usable account' };
}

// listPoolFiles is every account export in the pool folder, newest first. The
// pool's own bookkeeping (state, throttle, last import) is dot-prefixed or
// named, and is never mistaken for an export.
const NOT_A_POOL = new Set(['state.json', 'last-import.json']);
export function listPoolFiles(dir = POOL_DIR) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => extname(n).toLowerCase() === '.json' && !n.startsWith('.') && !NOT_A_POOL.has(n))
    .map((n) => join(dir, n))
    .filter((p) => {
      try {
        return statSync(p).isFile();
      } catch {
        return false;
      }
    })
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

// loadPools reads every pool file and folds duplicate uids into one record,
// keeping the copy with the longest-lived access token.
export function loadPools(dir = POOL_DIR) {
  const files = listPoolFiles(dir);
  const byUid = new Map();
  const problems = [];

  for (const file of files) {
    const { records, error, name } = loadFile(file);
    if (error) problems.push({ file: name, error });
    for (const rec of records) {
      const seen = byUid.get(rec.uid);
      if (!seen) {
        byUid.set(rec.uid, rec);
        continue;
      }
      // Same account in two exports: keep whichever token lives longer, and
      // remember the other file so nothing looks lost.
      const better = rec.expiresMs > seen.expiresMs ? rec : seen;
      const other = better === rec ? seen : rec;
      better.alsoIn = [...new Set([...(seen.alsoIn ?? []), ...(rec.alsoIn ?? []), other.sourceFile])].filter(
        (f) => f !== better.sourceFile,
      );
      byUid.set(rec.uid, better);
    }
  }

  return { files, records: [...byUid.values()], problems };
}
