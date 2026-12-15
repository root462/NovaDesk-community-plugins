import { statSync } from "node:fs";

import {
  DEFAULT_CONCURRENCY,
  DEFAULT_RPM,
  POOL_OFF,
  POOL_ROUND_ROBIN,
} from "./constants.mjs";
import {
  accountId,
  emptyDoc,
  readAccounts,
  credentialsPath,
} from "./credentials.mjs";
import { nextCursor, normalizePoolMode, selectIndex } from "./pool.mjs";
import { createLimiter } from "./ratelimit.mjs";
import { maskKey, normalizePlan, toNumber } from "./util.mjs";

export function resolveAccountSettings(auth, options = {}) {
  const metadata = auth?.metadata ?? {};
  return {
    key: String(auth?.key ?? "").trim(),
    dataDir: String(metadata.dataDir ?? options.dataDir ?? "").trim(),
    pool: normalizePoolMode(metadata.pool ?? options.pool ?? POOL_OFF),
    defaultAccount: String(
      metadata.defaultAccount ?? options.defaultAccount ?? "",
    ).trim(),
  };
}

export function createAccount(record, deps = {}) {
  const limiter = createLimiter({
    requestsPerMinute: toNumber(deps.requestsPerMinute, DEFAULT_RPM),
    concurrent: toNumber(deps.concurrent, DEFAULT_CONCURRENCY),
    windowMs: deps.windowMs,
    backoffMs: deps.backoffMs,
    now: deps.now,
    timers: deps.timers,
  });
  return {
    id: String(record?.id ?? "").trim() || accountId(record?.apiKey ?? ""),
    label: String(record?.label ?? "").trim() || "account",
    key: String(record?.apiKey ?? "").trim(),
    keyId: String(record?.keyId ?? "").trim(),
    keyPrefix: String(record?.keyPrefix ?? "").trim(),
    plan: normalizePlan(record?.plan),
    addedAt: String(record?.addedAt ?? "").trim(),
    lastVerifiedAt: String(record?.lastVerifiedAt ?? "").trim(),
    info: null,
    limitsAt: 0,
    limiter,
  };
}

export function applyKeyInfo(account, info) {
  if (!account || !info) return account;
  account.info = info;
  if (info.plan) account.plan = normalizePlan(info.plan) || info.plan;
  if (info.prefix) account.keyPrefix = maskKey(info.prefix);
  if (info.id) account.keyId = info.id;
  const rpm = toNumber(info.rateLimits?.requestsPerMinute, 0);
  const concurrent = toNumber(info.rateLimits?.concurrentRequests, 0);
  account.limiter.update({
    requestsPerMinute: rpm > 0 ? rpm : DEFAULT_RPM,
    concurrent: concurrent > 0 ? concurrent : DEFAULT_CONCURRENCY,
  });
  return account;
}

export function accountSnapshot(account) {
  const snap = account.limiter.snapshot();
  return {
    ...snap,
    id: account.id,
    label: account.label,
    plan: account.plan,
    prefix: account.keyPrefix || maskKey(account.key),
  };
}

function fileStamp(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

export function createAccountStore({ options = {}, deps = {} } = {}) {
  const cache = new Map();
  let cursor = 0;
  let loaded = { path: "", stamp: -1, doc: emptyDoc(), error: null };

  function toAccount(record) {
    const key = String(record?.apiKey ?? "").trim();
    if (!key) return null;
    let account = cache.get(key);
    if (!account) {
      account = createAccount(record, deps);
      cache.set(key, account);
    }
    if (record.id) account.id = record.id;
    if (record.label) account.label = record.label;
    if (record.plan) account.plan = normalizePlan(record.plan) || record.plan;
    if (record.keyId) account.keyId = record.keyId;
    if (record.keyPrefix) account.keyPrefix = record.keyPrefix;
    return account;
  }

  function load(settings) {
    const path = credentialsPath({ explicitDir: settings.dataDir });
    const stamp = fileStamp(path);
    if (path === loaded.path && stamp === loaded.stamp) return loaded;
    const read = readAccounts({ explicitDir: settings.dataDir });
    loaded = read.ok
      ? { path, stamp, doc: read.doc, error: null }
      : { path, stamp, doc: emptyDoc(), error: read.reason };
    return loaded;
  }

  function list(settings) {
    const state = load(settings);
    const records = state.doc.accounts.slice();
    if (settings.key && !records.some((item) => item.apiKey === settings.key)) {
      records.unshift({
        id: accountId(settings.key),
        label: "auth",
        apiKey: settings.key,
        keyId: "",
        keyPrefix: maskKey(settings.key),
        plan: "",
        addedAt: "",
        lastVerifiedAt: "",
      });
    }
    return records.map(toAccount).filter(Boolean);
  }

  function preferred(accounts, settings) {
    if (accounts.length === 0) return null;
    const wanted = String(settings.defaultAccount ?? "")
      .trim()
      .toLowerCase();
    if (wanted) {
      const chosen = accounts.find(
        (item) =>
          item.label.toLowerCase() === wanted ||
          item.id.toLowerCase() === wanted,
      );
      if (chosen) return chosen;
    }
    const byKey = accounts.find((item) => item.key === settings.key);
    if (byKey) return byKey;
    const state = load(settings);
    const byId = accounts.find((item) => item.id === state.doc.defaultAccount);
    return byId ?? accounts[0];
  }

  function pick(settings) {
    const accounts = list(settings);
    if (accounts.length === 0) return null;
    const mode = normalizePoolMode(settings.pool ?? options.pool);
    if (mode === POOL_OFF) return preferred(accounts, settings);
    const snapshots = accounts.map((account) => account.limiter.snapshot());
    const index = selectIndex(snapshots, { mode, cursor });
    if (mode === POOL_ROUND_ROBIN) cursor = nextCursor(cursor, accounts.length);
    return accounts[index] ?? accounts[0];
  }

  function byKey(settings, key) {
    const wanted = String(key ?? "").trim();
    if (!wanted) return null;
    const accounts = list(settings);
    return accounts.find((account) => account.key === wanted) ?? null;
  }

  function doc(settings) {
    return load(settings).doc;
  }

  function error(settings) {
    return load(settings).error;
  }

  function invalidate() {
    loaded = { path: "", stamp: -1, doc: emptyDoc(), error: null };
  }

  return { list, pick, preferred, byKey, doc, error, invalidate };
}
