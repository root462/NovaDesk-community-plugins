// Tavily 自己的额度：GET /usage，用 key 问，回执里有这把 key 用掉多少、
// 它的账号套餐是多少。novadesk 的 `novadesk search` 显示的就是这个数
// （internal/gateway/search_quota.go 的 readTavilyUsage，这里照同样的规则解析）。
//
// 只在服务端向 Tavily 出示 key。页面只拿脱敏后的显示名与额度。
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const USAGE_URL = "https://api.tavily.com/usage";
const KEEP_MS = 5 * 60_000; // Tavily 允许 10 分钟 10 次，5 分钟一读很稳
const FAIL_KEEP_MS = 30_000; // 读失败只留 30 秒，别把一次抖动缓存 5 分钟
const RATE_KEEP_MS = 10 * 60_000; // 429 是被限流：按 Tavily 的窗口退避，别越限越频繁

// 缓存落盘：宿主重启一次就会把所有 key 重新问一遍，几次重启就撞上 Tavily
// 10 分钟 10 次的限制，反而全部读不到。
const CACHE_FILE = join(tmpdir(), "novadesk-usage-plus-tavily.json");
const cache = new Map(); // SHA-256(key) -> { at, until, quota }
const pending = new Map();
let loaded = false;

const errors = {
  not_read: "Tavily 未提供可用额度",
  rate_limited: "Tavily 查询受限，请稍后重试",
  authorization_failed: "Tavily API Key 未获授权或已失效",
  timed_out: "Tavily 查询超时",
  read_failed: "Tavily 额度查询失败",
};
const keyId = (key) => createHash("sha256").update(key).digest("hex");
const amount = (n) => Number.isFinite(n) && n >= 0 ? n : 0;
const failure = (reason) => ({ known: false, reason, err: errors[reason] });

export function isOfficialTavilySearch(search) {
  if (String(search?.vendor || "").trim() !== "tavily") return false;
  try {
    const url = new URL(search.url || USAGE_URL);
    return url.origin === "https://api.tavily.com" && !url.username && !url.password
      && !url.search && !url.hash && ["/", "/search", "/search/", "/usage"].includes(url.pathname);
  } catch {
    return false;
  }
}

function safePlan(value, key) {
  const plan = typeof value === "string" ? value.trim() : "";
  return /(tvly-)[a-z0-9_-]+/i.test(plan) || (key && plan.includes(key)) ? "" : plan.slice(0, 120);
}

function legacyReason(value) {
  if (typeof value?.reason === "string" && Object.hasOwn(errors, value.reason)) return value.reason;
  const message = typeof value?.err === "string" ? value.err : "";
  if (/\b429\b/.test(message)) return "rate_limited";
  if (/\b(401|403)\b/.test(message)) return "authorization_failed";
  if (/timeout|timed out/i.test(message)) return "timed_out";
  return "read_failed";
}

function storedQuota(value, key) {
  if (value.known !== true) return failure(legacyReason(value));
  const unlimited = value.unlimited === true;
  const quota = {
    known: true,
    used: amount(value.used),
    limit: amount(value.limit),
    of: value.of === "key" ? "key" : value.of === "plan" || unlimited ? "plan" : "",
    plan: safePlan(value.plan, key),
    paygoLeft: amount(value.paygoLeft),
    paygoKnown: value.paygoKnown === true || value.paygoLeft > 0,
    unlimited,
    usedUp: value.usedUp === true,
  };
  if (value.stale === true) {
    quota.stale = true;
    quota.reason = legacyReason(value);
    quota.err = errors[quota.reason];
  }
  return quota;
}

function load() {
  if (loaded) return;
  loaded = true;
  let file;
  let raw;
  try {
    file = openSync(CACHE_FILE, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(file).isFile()) return;
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return;
  } finally {
    if (file !== undefined) closeSync(file);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const current = raw.version === 1;
  for (const [key, value] of Object.entries(current ? raw.entries || {} : raw)) {
    if (!Number.isFinite(value?.at) || Math.abs(value.at) > 8.64e15 || typeof value.quota !== "object" || !value.quota) continue;
    if (current && !/^[0-9a-f]{64}$/.test(key)) continue;
    const id = current ? key : keyId(key);
    const quota = storedQuota(value.quota, current ? "" : key);
    const until = Number.isFinite(value.until) ? value.until : value.at + (quota.known ? KEEP_MS : FAIL_KEEP_MS);
    cache.set(id, { at: value.at, until, quota });
  }
  if (!current) save();
}

function save() {
  const staging = `${CACHE_FILE}.${randomUUID()}.tmp`;
  try {
    writeFileSync(staging, JSON.stringify({ version: 1, entries: Object.fromEntries(cache) }), { mode: 0o600, flag: "wx" });
    renameSync(staging, CACHE_FILE);
  } catch {
    try { unlinkSync(staging); } catch { /* staging 文件未写成 */ }
  }
}

const num = (o, f) => {
  const v = o?.[f];
  if (v === null) return { n: 0, null: true, ok: true };
  if (typeof v !== "number" && (typeof v !== "string" || !v.trim())) return { n: 0, null: false, ok: false };
  const x = Number(v);
  return Number.isFinite(x) && x >= 0 ? { n: Math.trunc(x), null: false, ok: true } : { n: 0, null: false, ok: false };
};

// 把 Tavily 的回执读成「用了多少 / 上限 / 属于谁」，规则与 novadesk 一致：
//   ① key 自己有 limit → 用 key 的 limit 与 usage；
//   ② 否则账号有 plan_limit → 用 plan 的 limit 与 plan_usage；
//   ③ plan_limit 为 null → 不限量，used 仍是这把 key 的 usage；
//   都没有就是「读不到」，绝不当成 0。
export function parseTavilyUsage(reply, secret = "") {
  if (!reply || typeof reply !== "object") return failure("not_read");
  const key = reply.key;
  if (!key) return failure("not_read");
  const account = reply.account || {};
  const out = { known: false, used: 0, limit: 0, of: "", plan: safePlan(account.current_plan, secret), paygoLeft: 0, paygoKnown: false };

  const pl = num(account, "paygo_limit");
  if (pl.ok && !pl.null) {
    const pu = num(account, "paygo_usage");
    if (pu.ok && !pu.null) {
      out.paygoKnown = true;
      out.paygoLeft = Math.max(0, pl.n - pu.n);
    }
  }

  const ku = num(key, "usage");
  const kl = num(key, "limit");
  const planLimit = num(account, "plan_limit");

  if (kl.ok && !kl.null) {
    if (!ku.ok || ku.null) return failure("not_read");
    out.used = ku.n;
    out.limit = kl.n;
    out.of = "key";
  } else if (planLimit.ok && !planLimit.null) {
    const pu = num(account, "plan_usage");
    if (!pu.ok || pu.null) return failure("not_read");
    out.used = pu.n;
    out.limit = planLimit.n;
    out.of = "plan";
  } else if (planLimit.ok && planLimit.null) {
    out.unlimited = true;
    out.of = "plan";
    out.used = ku.ok && !ku.null ? ku.n : 0;
  } else {
    return failure("not_read");
  }
  out.known = true;
  out.usedUp = !out.unlimited && out.used >= out.limit && (out.of === "key" || out.paygoLeft === 0);
  return out;
}

async function fetchQuota(key, { timeoutMs, fetchImpl }) {
  let quota;
  try {
    const res = await fetchImpl(USAGE_URL, {
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
    if (res.ok) quota = parseTavilyUsage(await res.json(), key);
    else if (res.status === 429) quota = failure("rate_limited");
    else if (res.status === 401 || res.status === 403) quota = failure("authorization_failed");
    else quota = failure("read_failed");
  } catch (err) {
    quota = failure(err?.name === "TimeoutError" ? "timed_out" : "read_failed");
  }
  return quota;
}

async function ask(key, options) {
  const id = keyId(key);
  const hit = cache.get(id);
  if (hit && Date.now() < hit.until) return hit;
  if (pending.has(id)) return pending.get(id);

  const request = fetchQuota(key, options).then((quota) => {
    const now = Date.now();
    const ttl = quota.known ? KEEP_MS : quota.reason === "rate_limited" ? RATE_KEEP_MS : FAIL_KEEP_MS;
    // 保留下次重试前的旧数值和实际读取时间，并始终标记为缓存。
    const previous = !quota.known && hit?.quota.known;
    const entry = {
      at: previous ? hit.at : now,
      until: now + ttl,
      quota: previous ? { ...hit.quota, stale: true, reason: quota.reason, err: quota.err } : quota,
    };
    cache.set(id, entry);
    save();
    return entry;
  }).finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

// key 供服务端调用方匹配，必须在返回页面前脱敏。
export async function tavilyQuotas(keys, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  load();
  const list = (keys || []).filter(Boolean);
  return Promise.all(
    list.map(async (key) => {
      const { quota, at } = await ask(key, { timeoutMs, fetchImpl });
      return { ...quota, key, readAt: quota.known ? new Date(at).toISOString() : "" };
    }),
  );
}

export function clearTavilyCache() {
  cache.clear();
}
