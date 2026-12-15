// The one importer, shared by the command line and by the plugin.
//
// `tools/import.mjs`, the page's import button and the health sweep must all
// do exactly the same thing, so the work lives here once: read a pool, place
// each account in a region, write it into novadesk's own sign-in store under the
// native provider, and report what happened.
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { keyFor, normalise } from './pools.mjs';
import { assignKeys } from './keys.mjs';
import { classify, providerFor, REGION_LABEL } from './region.mjs';
import { readAuth, writeAuth, readJsonFile } from './store.mjs';
import { probe } from './wb.mjs';
import { mask, MARK } from './snapshot.mjs';

const ASCII = { cn: 'CN', hmt: 'HMT', intl: 'INTL', unknown: 'UNK' };

// How close to the end of a refresh token is worth a warning.
const WARN_REFRESH_MS = 3 * 864e5;

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), 'utf8');
  renameSync(`${file}.tmp`, file);
}

// recordsFromText accepts the three shapes an export comes in — an array, a
// { accounts } wrapper, a bare object — and returns normalised records.
export function recordsFromText(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { records: [], error: `不是 JSON：${e.message}` };
  }
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data.accounts)
      ? data.accounts
      : Array.isArray(data.data)
        ? data.data
        : [data];
  const records = list.map((x) => normalise(x, '')).filter((r) => r);
  return { records, error: records.length ? '' : '没有可用账号（缺 access_token 或 uid）' };
}

export function recordsFromFile(file, sourceName = '') {
  if (!existsSync(file)) return { records: [], error: '文件不存在' };
  const text = readFileSync(file, 'utf8');
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { records: [], error: `不是 JSON：${e.message}` };
  }
  const list = Array.isArray(data) ? data : Array.isArray(data.accounts) ? data.accounts : Array.isArray(data.data) ? data.data : [data];
  const records = list.map((x) => normalise(x, sourceName || file)).filter((r) => r);
  return { records, error: records.length ? '' : '没有可用账号' };
}

// place decides provider, region and names for one record. A live probe is the
// only evidence that cannot lie about which build issued a token, so it is
// asked first when allowed.
async function place(rec, { fileName, probeLive }) {
  let live = null;
  if (probeLive) {
    for (const candidate of ['workbuddy', 'workbuddy-ai']) {
      try {
        const r = await probe(candidate, { access: rec.access, uid: rec.uid, domain: rec.domain });
        if (r.ok) {
          live = { provider: candidate, ...r };
          break;
        }
      } catch {
        // an unreachable build is not evidence either way
      }
    }
  }

  const cls = classify(rec, { probe: live?.build, fileName });
  const provider = live?.provider ?? providerFor(cls.region);
  const intl = /-ai$/.test(String(provider));
  const region = intl ? 'intl' : cls.region === 'intl' ? 'cn' : cls.region;

  // The export's nickname wins when it has one: that is the name the person is
  // called in WorkBuddy and the name novadesk prints in its account list, so the
  // pool uses it for both accountId and label. The masked phone is only the
  // fallback — it is ASCII, which is what a pin header needs.
  const tail = mask(rec.phone);
  const ascii = /^[\x20-\x7e]+$/.test(tail) && /\d/.test(tail)
    ? tail
    : String(rec.uid).replace(/[^0-9a-zA-Z]/g, '').slice(-6);
  const nick = String(rec.nickname ?? '').trim();
  return {
    key: keyFor(provider, rec.uid),
    provider,
    region,
    accountId: nick || `${ASCII[region] ?? 'UNK'}-${ascii}`,
    label: nick || `${REGION_LABEL[region] ?? REGION_LABEL.unknown} · ${tail}`,
    rec,
    live,
    reasons: cls.reasons,
  };
}

// importRecords is the whole operation. Nothing is written unless `dry` is
// false; the report is what the CLI prints and what the page shows.
//
// `prune` 控制「清理这次没导入的 allkit 账号」：
//   - false（默认）：增量导入，只加/更新，不删别的账号。分次加账号不会被误清。
//   - true：整包替换，把这份清单里没有的、之前 allkit 导入的账号清掉。
//     只有「拿一整份导出覆盖账号池」时才该传 true。
export async function importRecords({ records, fileName = '', authFile, stateFile, dry = false, probeLive = true, prune = false }) {
  const state = readJsonFile(stateFile, { accounts: {} });
  state.accounts ??= {};

  const { data, store } = readAuth(authFile);
  const planned = [];
  const seen = new Set();

  // 同一个 uid 已经在 store 里（不管前缀叫 workbuddy 还是 codebuddy）：沿用它的位置，
  // 只把 provider 前缀换对，这样 novadesk 改名不会让账号键跳来跳去。
  const keyByUid = new Map();
  for (const [key, entry] of Object.entries(store)) {
    const value = entry?.auth ?? entry;
    if (value?.uid) keyByUid.set(value.uid, key);
  }

  // 同一份导出里偶尔有重复 uid：只留第一条，免得两个键指向同一个账号。
  const unique = [];
  const seenUid = new Set();
  for (const rec of records) {
    if (!rec?.uid || seenUid.has(rec.uid)) continue;
    seenUid.add(rec.uid);
    unique.push(rec);
  }

  // 逐个探活是串行的，账号一多（20 个）会顶到 novadesk 给插件的 20 秒加载上限。
  // 这里并发跑（复用 sweepHealth 的 worker 模式），上限 5 个并行，顺序保持
  // 和 unique 一致——后续 assignKeys 按顺序定键，别打乱。
  const placed = new Array(unique.length);
  let cursor = 0;
  const placeWorker = async () => {
    while (cursor < unique.length) {
      const i = cursor++;
      const rec = unique[i];
      const p = await place(rec, { fileName, probeLive });
      p.entry = {
        type: 'oauth',
        access: rec.access,
        refresh: rec.refresh,
        expires: rec.expiresMs,
        accountId: p.accountId,
        uid: rec.uid,
        domain: rec.domain || (/-ai$/.test(String(p.provider)) ? 'www.workbuddy.ai' : 'www.codebuddy.cn'),
        tokenType: rec.tokenType || 'Bearer',
        method: MARK,
        pool: MARK,
        region: p.region,
        ...(rec.refreshExpiresMs ? { refreshExpiresAt: rec.refreshExpiresMs } : {}),
        ...(rec.enterpriseId ? { enterpriseId: rec.enterpriseId } : {}),
      };
      p.isNew = !keyByUid.has(rec.uid);
      placed[i] = p;
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, unique.length || 1) }, placeWorker));
  for (const p of placed) planned.push(p);

  // 账号键：novadesk 只认 `<provider>` 和 `<provider>#<后缀>`，社区插件只看前缀
  // （见 lib/keys.mjs）。第一个账号落到裸键上，其余沿用旧后缀。
  const { plan, renames } = assignKeys(store, planned.map((p) => ({ uid: p.rec.uid, provider: p.provider })));
  const chosen = new Map(plan.map((p) => [p.uid, p]));
  for (const p of planned) {
    const target = chosen.get(p.rec.uid);
    p.old = target?.old ?? null;
    p.key = target?.key ?? p.key;
    seen.add(p.key);
  }

  for (const p of planned) {
    const rec = p.rec;
    const previous = state.accounts[p.key] ?? (p.old ? state.accounts[p.old] : null) ?? {};
    state.accounts[p.key] = {
      uid: rec.uid,
      provider: p.provider,
      region: p.region,
      label: p.label,
      accountId: p.accountId,
      phone: rec.phone,
      domain: p.entry.domain,
      origin: rec.origin,
      sourceFile: rec.sourceFile || fileName,
      expires: rec.expiresMs,
      refreshExpiresAt: rec.refreshExpiresMs,
      importedAt: previous.importedAt ?? Date.now(),
      refreshedAt: previous.refreshedAt ?? 0,
      checkedAt: p.live?.ok ? Date.now() : previous.checkedAt ?? 0,
      health: p.live?.ok ? 'ok' : (previous.health ?? 'unchecked'),
      healthNote: p.live?.ok ? '' : (previous.healthNote ?? ''),
      lastError: '',
    };
  }

  // Accounts this pool wrote before but no longer finds are dropped — only the
  // ones it wrote; anything novadesk or another plugin signed in stays.
  // 只在整包替换（prune=true）时才清理；增量导入（默认）不碰其它账号，
  // 否则分次加账号会把上次导入的 allkit 账号误删（账号总数被锁在最后一批）。
  // 被「改名」（同 uid 换前缀）的旧键不算 drop，单独计数。
  const dropped = [];
  const renameSet = new Set(renames.map((r) => r.from));
  if (prune) {
    for (const [key, entry] of Object.entries(store)) {
      const value = entry?.auth ?? entry;
      const mine = value?.method === MARK || value?.pool === MARK;
      if (mine && !seen.has(key) && !renameSet.has(key)) dropped.push(key);
    }
  }

  const added = planned.filter((p) => p.isNew).length;

  if (!dry) {
    for (const key of renameSet) {
      delete store[key];
      delete state.accounts[key];
    }
    for (const p of planned) store[p.key] = p.entry;
    for (const key of dropped) {
      delete store[key];
      delete state.accounts[key];
    }
    writeAuth(authFile, data);
    writeJson(stateFile, state);
  }

  return { planned, dropped, renamed: [...renameSet], moves: renames, added, dry };
}

// sweepHealth asks WorkBuddy about every managed account and records the
// answer, so the page can say which ones are actually alive rather than which
// ones merely look unexpired.
export async function sweepHealth({ stateFile, authFile, only = null, concurrency = 3 }) {
  const state = readJsonFile(stateFile, { accounts: {} });
  const managed = state.accounts ?? {};
  const { store } = readAuth(authFile);

  const keys = Object.keys(managed).filter((k) => !only || only.includes(k));
  const results = [];
  let cursor = 0;

  const worker = async () => {
    while (cursor < keys.length) {
      const key = keys[cursor++];
      const meta = managed[key];
      const auth = store[key]?.auth ?? store[key];
      if (!auth?.access) {
        meta.health = 'missing';
        meta.healthNote = '登录态缺失';
        meta.checkedAt = Date.now();
        results.push({ key, health: 'missing' });
        continue;
      }
      try {
        const r = await probe(meta.provider, auth);
        meta.checkedAt = Date.now();
        if (r.ok) {
          meta.health = 'ok';
          meta.healthNote = r.nickname || r.phone || '';
        } else {
          meta.health = 'bad';
          meta.healthNote = r.reason || `HTTP ${r.status}`;
        }
        results.push({ key, health: meta.health });
      } catch (e) {
        meta.health = 'error';
        meta.healthNote = String(e?.message ?? e).slice(0, 120);
        meta.checkedAt = Date.now();
        results.push({ key, health: 'error' });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length || 1) }, worker));
  writeJson(stateFile, state);
  return { checked: results.length, results, state };
}

// healthOf is how an account reads at a glance, from the stored entry alone.
export function healthOf(entry) {
  if (!entry?.access) return { level: 'bad', text: '登录态缺失' };
  const now = Date.now();
  const exp = Number(entry.expires) || 0;
  const refreshExp = Number(entry.refreshExpiresAt) || 0;
  if (exp && exp <= now) return { level: 'bad', text: '已过期' };
  if (refreshExp && refreshExp <= now) return { level: 'bad', text: 'refresh 已过期，需重新导入' };
  if (refreshExp && refreshExp - now < WARN_REFRESH_MS) return { level: 'warn', text: 'refresh 即将过期' };
  if (exp && exp - now < 24 * 36e5) return { level: 'warn', text: 'access 24 小时内过期' };
  return { level: 'ok', text: '正常' };
}
