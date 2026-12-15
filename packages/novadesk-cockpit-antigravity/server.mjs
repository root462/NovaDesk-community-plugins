#!/usr/bin/env node
// novadesk-cockpit-antigravity — 零依赖本地只读配额看板服务（Node 22+ / Bun 均可运行）
// 安全边界：
//   - 仅绑定 127.0.0.1
//   - 仅只读访问 Cockpit Tools 明文配额缓存与只读 SQLite，以及 NovaDesk 的 agy-switches.jsonl
//   - 绝不读取 accounts/antigravity_*.json 或 secure-account-storage.key，绝不发起外网请求
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.join(ROOT, "static");
const HOST = "127.0.0.1";
const PORT_BASE = 3456;
const STALE_MS = 30 * 60 * 1000;
const CORE_BUCKETS = ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"];

const CFG = {
  port: null,
  cockpitDir: null,
  pollSeconds: 30,
};

let PAGE_KEY = "";
let COCKPIT_DIR = "";
let POLL_SECONDS = 30;
let SQLITE_DRIVER = "none"; // "bun:sqlite" | "node:sqlite" | "none"
let sqliteOpenReadOnly = null;

function resolveNovaDeskConfigDir() {
  if (process.env.NOVADESK_CONFIG_DIR) return process.env.NOVADESK_CONFIG_DIR;
  try {
    const cwd = process.cwd();
    if (
      cwd !== ROOT &&
      (existsSync(path.join(cwd, "agy-switches.jsonl")) ||
        existsSync(path.join(cwd, "plugins.json")) ||
        existsSync(path.join(cwd, "providers.json")))
    ) {
      return cwd;
    }
  } catch {}
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg && path.isAbsolute(xdg)) return path.join(xdg, "novadesk");
  return path.join(os.homedir(), ".config", "novadesk");
}

function resolveCockpitDir(optDir) {
  const candidates = [
    optDir,
    process.env.COCKPIT_DIR,
    path.join(process.env.USERPROFILE || os.homedir(), ".cockpit_tools"),
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return path.resolve(c.trim());
  }
  return path.join(os.homedir(), ".cockpit_tools");
}

// 懒加载只读 SQLite 驱动：优先 bun:sqlite（NovaDesk 宿主），回退 node:sqlite（Node 22+），否则降级为 null
async function initSqliteDriver() {
  if (sqliteOpenReadOnly) return;
  try {
    const mod = await import("bun:sqlite");
    if (mod && typeof mod.Database === "function") {
      SQLITE_DRIVER = "bun:sqlite";
      sqliteOpenReadOnly = (filePath) => {
        const db = new mod.Database(filePath, { readonly: true });
        return {
          all(sql, ...params) {
            return db.query(sql).all(...params);
          },
          close() {
            try { db.close(); } catch {}
          },
        };
      };
      return;
    }
  } catch {}

  try {
    const mod = await import("node:sqlite");
    if (mod && typeof mod.DatabaseSync === "function") {
      SQLITE_DRIVER = "node:sqlite";
      sqliteOpenReadOnly = (filePath) => {
        const db = new mod.DatabaseSync(filePath, { readOnly: true });
        return {
          all(sql, ...params) {
            return db.prepare(sql).all(...params);
          },
          close() {
            try { db.close(); } catch {}
          },
        };
      };
      return;
    }
  } catch {}

  SQLITE_DRIVER = "none";
  sqliteOpenReadOnly = null;
}

function readActiveEmail() {
  const cfgDir = resolveNovaDeskConfigDir();
  const switchesPath = path.join(cfgDir, "agy-switches.jsonl");
  if (!existsSync(switchesPath)) return null;
  try {
    const raw = readFileSync(switchesPath, "utf8");
    const lines = raw.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      const obj = JSON.parse(line);
      if (obj && typeof obj.to === "string" && obj.to.trim()) {
        return {
          email: obj.to.trim(),
          at: typeof obj.at === "string" ? obj.at : null,
        };
      }
    }
  } catch {}
  return null;
}

function openSqliteWithRetry(filePath) {
  if (!sqliteOpenReadOnly || !existsSync(filePath)) return null;
  try {
    return sqliteOpenReadOnly(filePath);
  } catch {
    return null;
  }
}

function readAccountSummaries(cockpitDir) {
  const dbPath = path.join(cockpitDir, "antigravity_accounts.sqlite");
  const byEmail = new Map();
  const byId = new Map();
  const db = openSqliteWithRetry(dbPath);
  if (!db) {
    return { ok: false, byEmail, byId };
  }
  try {
    const rows = db.all(
      "SELECT source, position, account_id, email, name, plan_type FROM summaries ORDER BY source ASC, position ASC"
    );
    for (const r of rows) {
      const email = String(r.email || "").trim();
      const emailKey = email.toLowerCase();
      const accountId = r.account_id ? String(r.account_id) : null;
      if (!emailKey || byEmail.has(emailKey)) continue;
      const meta = {
        position: Number.isFinite(Number(r.position)) ? Number(r.position) : null,
        accountId,
        email,
        name: r.name ? String(r.name).trim() : null,
        planType: r.plan_type ? String(r.plan_type).trim() : null,
      };
      byEmail.set(emailKey, meta);
      if (accountId) byId.set(accountId, meta);
    }
    return { ok: true, byEmail, byId };
  } catch {
    return { ok: false, byEmail, byId };
  } finally {
    db.close();
  }
}

// Cockpit Tools 每次刷新配额都会写入 platform-quota-history-v1.sqlite 的 quota_observations，
// 而 cache/quota_api_v1_desktop/authorized/*.json 仅在全量拉取模型列表时才更新。
// 读取每个账号的最新观测快照，与 JSON 缓存按时间戳择新合并，确保刷新后立即同步最新余量。
function readLatestObservations(cockpitDir) {
  const dbPath = path.join(cockpitDir, "platform-quota-history-v1.sqlite");
  const byAccountId = new Map();
  const db = openSqliteWithRetry(dbPath);
  if (!db) {
    return { ok: false, byAccountId };
  }
  try {
    const rows = db.all(
      `SELECT account_id, metric, label, MAX(observed_at) AS observed_at, remaining, reset_at
       FROM quota_observations
       WHERE platform = 'antigravity'
       GROUP BY account_id, account_created_at, metric`
    );
    for (const r of rows) {
      const accId = r.account_id ? String(r.account_id) : "";
      const metric = r.metric ? String(r.metric) : "";
      const obsAt = Number(r.observed_at);
      const rem = Number(r.remaining);
      if (!accId || !metric || !Number.isFinite(obsAt) || !Number.isFinite(rem)) continue;

      let entry = byAccountId.get(accId);
      if (!entry) {
        entry = { maxObservedAt: 0, buckets: new Map(), models: new Map() };
        byAccountId.set(accId, entry);
      }
      if (obsAt > entry.maxObservedAt) entry.maxObservedAt = obsAt;

      const resetAt = r.reset_at !== null && r.reset_at !== undefined && Number.isFinite(Number(r.reset_at))
        ? Number(r.reset_at)
        : null;
      const item = {
        metric,
        label: r.label ? String(r.label).trim() : metric,
        observedAt: obsAt,
        remainingPct: Math.max(0, Math.min(100, rem)),
        resetTime: resetAt !== null ? new Date(resetAt).toISOString() : null,
      };

      const targetMap = CORE_BUCKETS.includes(metric) ? entry.buckets : entry.models;
      const prev = targetMap.get(metric);
      if (!prev || item.observedAt > prev.observedAt) {
        targetMap.set(metric, item);
      }
    }
    return { ok: true, byAccountId };
  } catch {
    return { ok: false, byAccountId };
  } finally {
    db.close();
  }
}

function buildModelsFromObservations(obsModelsMap, refTs) {
  const list = [];
  const seenDisplay = new Set();
  for (const [id, m] of obsModelsMap.entries()) {
    if (refTs - m.observedAt > 120_000) continue;
    if (id.startsWith("tab_") || id.includes("-tiered-") || id.endsWith("-sonar")) continue;
    const displayName = m.label || id;
    if (!displayName || displayName === id) continue;
    const dedupeKey = displayName.toLowerCase();
    if (seenDisplay.has(dedupeKey)) continue;
    seenDisplay.add(dedupeKey);

    let family = "other";
    if (id.startsWith("claude")) family = "claude";
    else if (id.startsWith("gemini")) family = "gemini";

    list.push({
      id,
      displayName,
      family,
      disabled: false,
      recommended: true,
      tagTitle: null,
      tagDescription: null,
      remainingFraction: m.remainingPct / 100,
      remainingPct: m.remainingPct,
      resetTime: m.resetTime,
    });
  }
  const familyRank = (f) => (f === "gemini" ? 0 : f === "claude" ? 1 : 2);
  list.sort((a, b) => {
    if (familyRank(a.family) !== familyRank(b.family)) return familyRank(a.family) - familyRank(b.family);
    return a.displayName.localeCompare(b.displayName, "en", { numeric: true });
  });
  return list;
}

function normalizeBuckets(quotaSummary) {
  const buckets = {
    "gemini-5h": null,
    "gemini-weekly": null,
    "3p-5h": null,
    "3p-weekly": null,
  };
  const groups = Array.isArray(quotaSummary?.groups) ? quotaSummary.groups : [];
  const groupInfo = [];
  for (const g of groups) {
    if (!g || typeof g !== "object") continue;
    groupInfo.push({
      displayName: g.displayName || "",
      description: g.description || "",
    });
    const list = Array.isArray(g.buckets) ? g.buckets : [];
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      const id = String(b.bucketId || "");
      if (!Object.prototype.hasOwnProperty.call(buckets, id)) continue;
      const frac = Number(b.remainingFraction);
      const validFrac = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : null;
      buckets[id] = {
        bucketId: id,
        displayName: b.displayName || id,
        window: b.window || (id.endsWith("-5h") ? "5h" : "weekly"),
        remainingFraction: validFrac,
        remainingPct: validFrac === null ? null : Math.round(validFrac * 1000) / 10,
        resetTime: typeof b.resetTime === "string" && b.resetTime ? b.resetTime : null,
        description: typeof b.description === "string" && b.description ? b.description : null,
      };
    }
  }
  return { buckets, groups: groupInfo };
}

function normalizeModels(rawModels) {
  if (!rawModels || typeof rawModels !== "object") return [];
  const entries = Array.isArray(rawModels)
    ? rawModels.map((m, idx) => [String(m?.id || m?.model || idx), m])
    : Object.entries(rawModels);

  const list = [];
  const seenDisplay = new Set();

  for (const [id, m] of entries) {
    if (!m || typeof m !== "object") continue;
    // 跳过无展示名的内部补全/辅助模型（如 tab_flash_lite_preview、sonar、tiered 别名）
    const displayName = typeof m.displayName === "string" ? m.displayName.trim() : "";
    if (!displayName) continue;
    if (id.startsWith("tab_") || id.includes("-tiered-")) continue;

    const disabled = Boolean(m.disabled);
    const dedupeKey = `${displayName.toLowerCase()}|${disabled ? "1" : "0"}`;
    if (seenDisplay.has(dedupeKey)) continue;
    seenDisplay.add(dedupeKey);

    const provRaw = String(m.modelProvider || m.apiProvider || "").toUpperCase();
    let family = "other";
    if (provRaw.includes("ANTHROPIC") || id.startsWith("claude")) family = "claude";
    else if (provRaw.includes("GOOGLE") || provRaw.includes("GEMINI") || id.startsWith("gemini")) family = "gemini";

    const qi = m.quotaInfo && typeof m.quotaInfo === "object" ? m.quotaInfo : null;
    const rawFrac = qi && qi.remainingFraction !== undefined ? Number(qi.remainingFraction) : NaN;
    const remainingFraction = Number.isFinite(rawFrac) ? Math.max(0, Math.min(1, rawFrac)) : null;

    list.push({
      id,
      displayName,
      family,
      disabled,
      recommended: Boolean(m.recommended),
      tagTitle: typeof m.tagTitle === "string" && m.tagTitle ? m.tagTitle : null,
      tagDescription: typeof m.tagDescription === "string" && m.tagDescription ? m.tagDescription : null,
      remainingFraction,
      remainingPct: remainingFraction === null ? null : Math.round(remainingFraction * 1000) / 10,
      resetTime: qi && typeof qi.resetTime === "string" && qi.resetTime ? qi.resetTime : null,
    });
  }

  // 排序：启用的在前，Gemini 4 / Claude 5.5 等主模型靠前，同组按名称排
  const familyRank = (f) => (f === "gemini" ? 0 : f === "claude" ? 1 : 2);
  list.sort((a, b) => {
    if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
    if (familyRank(a.family) !== familyRank(b.family)) return familyRank(a.family) - familyRank(b.family);
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, "en", { numeric: true });
  });
  return list;
}

function applyLatestObservations(acc, obs, now) {
  if (!obs || !obs.maxObservedAt) return;
  const jsonTs = acc.updatedAt || 0;
  if (obs.maxObservedAt <= jsonTs) return;

  const refTs = obs.maxObservedAt;
  acc.updatedAt = refTs;
  acc.ageMs = Math.max(0, now - refTs);
  acc.stale = acc.ageMs > STALE_MS;
  acc.dataSource = "sqlite";

  for (const key of CORE_BUCKETS) {
    const row = obs.buckets.get(key);
    // 仅合并属于最新一次刷新快照（与账号最新观测间隔 <= 2 分钟）的桶，避免已失效旧桶复活
    if (row && refTs - row.observedAt <= 120_000) {
      const prev = acc.buckets[key];
      acc.buckets[key] = {
        bucketId: key,
        displayName: prev?.displayName || row.label || key,
        window: prev?.window || (key.endsWith("-5h") ? "5h" : "weekly"),
        remainingFraction: row.remainingPct / 100,
        remainingPct: row.remainingPct,
        resetTime: row.resetTime,
        description: prev?.description || null,
      };
    } else if (acc.buckets[key]) {
      // 该桶不在最新观测快照里（如账号降级去掉了 3p-*），不沿用过期 JSON 假象
      if (obs.buckets.size > 0) acc.buckets[key] = null;
    }
  }

  if (acc.models.length > 0) {
    for (const m of acc.models) {
      if (m.disabled) continue;
      const mRow = obs.models.get(m.id);
      if (mRow && mRow.observedAt > jsonTs) {
        m.remainingPct = mRow.remainingPct;
        m.remainingFraction = mRow.remainingPct / 100;
        m.resetTime = mRow.resetTime;
      }
    }
  } else {
    acc.models = buildModelsFromObservations(obs.models, refTs);
  }
}

function readQuotasSnapshot() {
  const now = Date.now();
  const cockpitDir = COCKPIT_DIR;
  const authorizedDir = path.join(cockpitDir, "cache", "quota_api_v1_desktop", "authorized");
  const historyDbPath = path.join(cockpitDir, "platform-quota-history-v1.sqlite");
  const dirExists = existsSync(authorizedDir);
  const sqliteHistoryOk = Boolean(sqliteOpenReadOnly && existsSync(historyDbPath));
  const active = readActiveEmail();
  const activeEmailLower = active?.email ? active.email.toLowerCase() : null;
  const { ok: sqliteAccountsOk, byEmail, byId } = readAccountSummaries(cockpitDir);
  const { ok: sqliteObsOk, byAccountId: latestObsById } = sqliteHistoryOk
    ? readLatestObservations(cockpitDir)
    : { ok: false, byAccountId: new Map() };

  const accounts = [];
  const seenEmails = new Set();
  const seenAccountIds = new Set();

  if (dirExists) {
    let files = [];
    try {
      files = readdirSync(authorizedDir).filter((f) => f.toLowerCase().endsWith(".json")).sort();
    } catch {
      files = [];
    }

    for (const file of files) {
      const fullPath = path.join(authorizedDir, file);
      try {
        const raw = JSON.parse(readFileSync(fullPath, "utf8"));
        const email = typeof raw.email === "string" && raw.email.trim() ? raw.email.trim() : file;
        const emailLower = email.toLowerCase();
        const meta = byEmail.get(emailLower) || null;
        const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : null;
        const ageMs = updatedAt !== null ? Math.max(0, now - updatedAt) : null;
        const stale = ageMs !== null ? ageMs > STALE_MS : true;
        const payload = raw.payload && typeof raw.payload === "object" ? raw.payload : {};
        const { buckets, groups } = normalizeBuckets(payload.quota_summary);
        const models = normalizeModels(payload.models);

        const acc = {
          file,
          email,
          name: meta?.name || null,
          accountId: meta?.accountId || null,
          position: meta?.position ?? null,
          planType: meta?.planType || null,
          projectId: typeof raw.projectId === "string" ? raw.projectId : null,
          updatedAt,
          jsonUpdatedAt: updatedAt,
          ageMs,
          stale,
          dataSource: "json",
          isActive: Boolean(activeEmailLower && emailLower === activeEmailLower),
          corrupt: false,
          error: null,
          buckets,
          groups,
          models,
        };

        if (acc.accountId && sqliteObsOk) {
          applyLatestObservations(acc, latestObsById.get(acc.accountId), now);
        }

        seenEmails.add(emailLower);
        if (acc.accountId) seenAccountIds.add(acc.accountId);
        accounts.push(acc);
      } catch (err) {
        accounts.push({
          file,
          email: file,
          name: null,
          accountId: null,
          position: null,
          planType: null,
          projectId: null,
          updatedAt: null,
          jsonUpdatedAt: null,
          ageMs: null,
          stale: true,
          dataSource: "json",
          isActive: false,
          corrupt: true,
          error: String(err?.message || err || "JSON parse error").slice(0, 200),
          buckets: {
            "gemini-5h": null,
            "gemini-weekly": null,
            "3p-5h": null,
            "3p-weekly": null,
          },
          groups: [],
          models: [],
        });
      }
    }
  }

  // 兜底：已在 summaries + SQLite 历史中存在但尚未生成 authorized/*.json 的账号同样展示
  if (sqliteAccountsOk && sqliteObsOk) {
    for (const [accId, meta] of byId.entries()) {
      const emailLower = meta.email.toLowerCase();
      if (seenAccountIds.has(accId) || seenEmails.has(emailLower)) continue;
      const obs = latestObsById.get(accId);
      if (!obs || !obs.maxObservedAt) continue;
      const acc = {
        file: null,
        email: meta.email,
        name: meta.name,
        accountId: accId,
        position: meta.position,
        planType: meta.planType,
        projectId: null,
        updatedAt: null,
        jsonUpdatedAt: null,
        ageMs: null,
        stale: true,
        dataSource: "sqlite",
        isActive: Boolean(activeEmailLower && emailLower === activeEmailLower),
        corrupt: false,
        error: null,
        buckets: {
          "gemini-5h": null,
          "gemini-weekly": null,
          "3p-5h": null,
          "3p-weekly": null,
        },
        groups: [],
        models: [],
      };
      applyLatestObservations(acc, obs, now);
      accounts.push(acc);
    }
  }

  // 排序：有 SQLite position 按 position 升序，无则按邮箱字母升序，损坏卡排在末尾
  accounts.sort((a, b) => {
    if (a.corrupt !== b.corrupt) return a.corrupt ? 1 : -1;
    const ap = a.position !== null ? a.position : Number.MAX_SAFE_INTEGER;
    const bp = b.position !== null ? b.position : Number.MAX_SAFE_INTEGER;
    if (ap !== bp) return ap - bp;
    return a.email.localeCompare(b.email, "en", { sensitivity: "base" });
  });

  // 汇总统计
  const allPcts = [];
  const perBucket = {
    "gemini-5h": [],
    "gemini-weekly": [],
    "3p-5h": [],
    "3p-weekly": [],
  };
  let latestUpdatedAt = null;
  let validAccounts = 0;
  let corruptAccounts = 0;
  let minBucketInfo = null;

  for (const acc of accounts) {
    if (acc.corrupt) {
      corruptAccounts++;
      continue;
    }
    validAccounts++;
    if (acc.updatedAt !== null && (latestUpdatedAt === null || acc.updatedAt > latestUpdatedAt)) {
      latestUpdatedAt = acc.updatedAt;
    }
    for (const key of CORE_BUCKETS) {
      const b = acc.buckets[key];
      if (b && b.remainingPct !== null) {
        allPcts.push(b.remainingPct);
        perBucket[key].push(b.remainingPct);
        if (!minBucketInfo || b.remainingPct < minBucketInfo.pct) {
          minBucketInfo = { pct: b.remainingPct, email: acc.email, bucket: key };
        }
      }
    }
  }

  const avg = (arr) => (arr.length ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10 : null);
  const bucketAvgs = {};
  for (const key of CORE_BUCKETS) bucketAvgs[key] = avg(perBucket[key]);

  return {
    generatedAt: now,
    cockpitDir,
    authorizedDir,
    dirExists,
    activeEmail: active?.email || null,
    activeSwitchedAt: active?.at || null,
    sqliteDriver: SQLITE_DRIVER,
    sqliteAccountsOk,
    sqliteHistoryOk,
    pollSeconds: POLL_SECONDS,
    summary: {
      totalAccounts: accounts.length,
      validAccounts,
      corruptAccounts,
      minRemainingPct: minBucketInfo ? minBucketInfo.pct : null,
      minBucket: minBucketInfo,
      avgRemainingPct: avg(allPcts),
      bucketAvgs,
      latestUpdatedAt,
    },
    accounts,
  };
}

function downsampleSeries(points, maxPoints = 120) {
  if (points.length <= maxPoints) return points;
  // 先压缩连续相同值（保留变化边界点），再均匀分桶降采样
  const compact = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1][1];
    const curr = points[i][1];
    const next = points[i + 1][1];
    if (curr !== prev || curr !== next) compact.push(points[i]);
  }
  compact.push(points[points.length - 1]);
  if (compact.length <= maxPoints) return compact;

  const out = [compact[0]];
  const step = (compact.length - 2) / (maxPoints - 2);
  for (let i = 1; i < maxPoints - 1; i++) {
    const idx = Math.round(i * step);
    out.push(compact[Math.min(compact.length - 2, Math.max(1, idx))]);
  }
  out.push(compact[compact.length - 1]);
  return out;
}

function readAccountHistory(accountId, days = 7) {
  const now = Date.now();
  const clampedDays = Math.max(1, Math.min(30, Math.round(Number(days) || 7)));
  const fromMs = now - clampedDays * 24 * 60 * 60 * 1000;
  const emptySeries = {
    "gemini-5h": [],
    "gemini-weekly": [],
    "3p-5h": [],
    "3p-weekly": [],
  };

  const dbPath = path.join(COCKPIT_DIR, "platform-quota-history-v1.sqlite");
  if (!sqliteOpenReadOnly || !existsSync(dbPath)) {
    return {
      ok: true,
      available: false,
      reason: !sqliteOpenReadOnly ? "no sqlite driver" : "history db missing",
      accountId,
      days: clampedDays,
      fromMs,
      toMs: now,
      series: emptySeries,
    };
  }

  let db = null;
  try {
    db = sqliteOpenReadOnly(dbPath);
    const rows = db.all(
      `SELECT metric, observed_at, remaining
       FROM quota_observations
       WHERE platform = 'antigravity'
         AND account_id = ?
         AND metric IN ('gemini-5h', 'gemini-weekly', '3p-5h', '3p-weekly')
         AND observed_at >= ?
       ORDER BY observed_at ASC`,
      accountId,
      fromMs
    );

    const rawSeries = {
      "gemini-5h": [],
      "gemini-weekly": [],
      "3p-5h": [],
      "3p-weekly": [],
    };
    for (const r of rows) {
      const m = String(r.metric || "");
      if (!Object.prototype.hasOwnProperty.call(rawSeries, m)) continue;
      const ts = Number(r.observed_at);
      const val = Number(r.remaining);
      if (!Number.isFinite(ts) || !Number.isFinite(val)) continue;
      rawSeries[m].push([ts, Math.max(0, Math.min(100, val))]);
    }

    const series = {};
    let totalPoints = 0;
    for (const key of CORE_BUCKETS) {
      series[key] = downsampleSeries(rawSeries[key], 120);
      totalPoints += series[key].length;
    }

    return {
      ok: true,
      available: true,
      accountId,
      days: clampedDays,
      fromMs,
      toMs: now,
      totalPoints,
      series,
    };
  } catch (err) {
    return {
      ok: true,
      available: false,
      reason: String(err?.message || err || "sqlite query failed").slice(0, 160),
      accountId,
      days: clampedDays,
      fromMs,
      toMs: now,
      series: emptySeries,
    };
  } finally {
    if (db) db.close();
  }
}

// ---- 安全校验 & HTTP 辅助 ----
const VERSION = (() => {
  try {
    const v = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
    return typeof v === "string" ? v : "0";
  } catch {
    return "0";
  }
})();

const BUILD_FILES = ["server.mjs", "index.mjs", "package.json", "static/index.html", "page/index.html"];
const BUILD_ID = (() => {
  try {
    const h = createHash("sha256");
    for (const f of BUILD_FILES) {
      const fp = path.join(ROOT, f);
      if (existsSync(fp)) {
        h.update(f);
        h.update("\0");
        h.update(readFileSync(fp));
      }
    }
    return h.digest("hex").slice(0, 16);
  } catch {
    return "ver:" + VERSION;
  }
})();

function jsonResp(res, code, obj) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(obj));
}

function secHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

function hostAllowed(req) {
  const raw = String(req.headers.host || "").toLowerCase();
  const hostName = (raw.match(/^(\[[^\]]+\]|[^:]+)/) || [])[1] || "";
  return hostName === "127.0.0.1" || hostName === "localhost" || hostName === "[::1]";
}

function loopbackOrigin(o, boundPort) {
  if (!o) return false;
  if (
    boundPort &&
    (o === `http://127.0.0.1:${boundPort}` ||
      o === `http://localhost:${boundPort}` ||
      o === `http://[::1]:${boundPort}`)
  ) {
    return true;
  }
  // 兼容经 NovaDesk 网关（默认 3425 或 NOVADESK_ADDR）转发时的同源 Origin
  const addr = String(process.env.NOVADESK_ADDR || "127.0.0.1:3425").trim();
  const m = addr.match(/:(\d+)$/);
  const gwPort = m ? m[1] : "3425";
  return (
    o === `http://127.0.0.1:${gwPort}` ||
    o === `http://localhost:${gwPort}` ||
    o === `http://[::1]:${gwPort}`
  );
}

function originOk(req, boundPort) {
  const o = req.headers.origin;
  if (!o || o === "null") return true;
  return loopbackOrigin(o, boundPort);
}

function applyCors(req, res, boundPort) {
  const o = req.headers.origin;
  const allow = (v) => {
    res.setHeader("Access-Control-Allow-Origin", v);
    res.setHeader("Vary", "Origin");
    return true;
  };
  if (o === undefined || o === "null") return allow("null");
  if (loopbackOrigin(o, boundPort)) return allow(o);
  return false;
}

function authed(req) {
  if (!PAGE_KEY) return true;
  const provided = String(req.headers["x-key"] || req.headers["x-dash-key"] || "");
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(PAGE_KEY, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

async function handleRequest(req, res, url) {
  const p = url.pathname;
  const boundPort = server.address()?.port || 0;
  secHeaders(res);

  if (!hostAllowed(req)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("loopback host only");
  }

  const apiIdx = p.indexOf("/api/");
  const apiPath = apiIdx >= 0 ? p.slice(apiIdx) : null;

  if (apiPath) {
    if (apiPath === "/api/ping") {
      return jsonResp(res, 200, {
        service: "novadesk-cockpit-antigravity",
        ok: true,
        build: BUILD_ID,
        version: VERSION,
      });
    }

    if (req.method === "OPTIONS") {
      if (!applyCors(req, res, boundPort)) {
        console.log(`[novadesk-cockpit-antigravity] OPTIONS ${req.url} -> 403 origin=${req.headers.origin || "-"}`);
        res.writeHead(403);
        return res.end();
      }
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "X-Key, x-dash-key, Content-Type",
        "Access-Control-Max-Age": "86400",
      });
      return res.end();
    }

    if (!applyCors(req, res, boundPort)) {
      console.log(`[novadesk-cockpit-antigravity] ${req.method} ${req.url} -> 403 origin=${req.headers.origin || "-"}`);
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("cross-origin reads not allowed");
    }

    if (apiPath === "/api/health") {
      const snap = readQuotasSnapshot();
      return jsonResp(res, 200, {
        ok: true,
        service: "novadesk-cockpit-antigravity",
        version: VERSION,
        build: BUILD_ID,
        port: boundPort,
        cockpitDir: snap.cockpitDir,
        cacheExists: snap.dirExists,
        accounts: snap.summary.totalAccounts,
        validAccounts: snap.summary.validAccounts,
        corruptAccounts: snap.summary.corruptAccounts,
        sqliteDriver: snap.sqliteDriver,
        sqliteAccountsOk: snap.sqliteAccountsOk,
        sqliteHistoryOk: snap.sqliteHistoryOk,
        activeEmail: snap.activeEmail,
      });
    }

    if (!authed(req)) {
      console.log(`[novadesk-cockpit-antigravity] ${req.method} ${req.url} -> 401`);
      return jsonResp(res, 401, { error: "unauthorized: send the X-Key header" });
    }

    if (req.method !== "GET") {
      return jsonResp(res, 405, { error: "method not allowed" });
    }

    if (apiPath === "/api/quotas") {
      return jsonResp(res, 200, readQuotasSnapshot());
    }

    if (apiPath === "/api/history") {
      const accountId = String(url.searchParams.get("accountId") || "").trim();
      if (!accountId) {
        return jsonResp(res, 400, { error: "missing accountId query parameter" });
      }
      const days = Number(url.searchParams.get("days")) || 7;
      return jsonResp(res, 200, readAccountHistory(accountId, days));
    }

    console.log(`[novadesk-cockpit-antigravity] ${req.method} ${req.url} -> 404`);
    return jsonResp(res, 404, { error: "not found" });
  }

  let file = p === "/" ? "/index.html" : p;
  if (file.startsWith("/static/")) file = file.slice("/static".length);
  const full = path.resolve(STATIC_DIR, "." + file);
  const rel = path.relative(STATIC_DIR, full);
  let isFile = false;
  try {
    isFile = !rel.startsWith("..") && !path.isAbsolute(rel) && statSync(full).isFile();
  } catch {}

  if (!isFile) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("not found");
  }

  if (file === "/index.html") {
    if (!originOk(req, boundPort)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("cross-origin page read not allowed");
    }
    let html = await readFile(full, "utf8");
    const initSnap = readQuotasSnapshot();
    const safeJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
    const inject =
      `<script>` +
      `window.__KEY__=${safeJson(PAGE_KEY)};` +
      `window.__CONFIG__=${safeJson({ pollSeconds: POLL_SECONDS, version: VERSION, build: BUILD_ID })};` +
      `window.__INIT__=${safeJson(initSnap)};` +
      `</script>`;
    html = html.replace("<head>", () => "<head>" + inject);
    const loop = `http://127.0.0.1:${boundPort} http://localhost:${boundPort}`;
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'self' data:; script-src 'self' 'unsafe-inline' ${loop}; style-src 'self' 'unsafe-inline' ${loop}; img-src 'self' data: ${loop}; font-src 'self' data: ${loop}; connect-src 'self' ${loop}; object-src 'none'; base-uri 'none'; frame-ancestors *`,
    });
    return res.end(html);
  }

  const ext = path.extname(full).toLowerCase();
  const heads = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  };
  if (ext === ".svg") heads["Content-Security-Policy"] = "sandbox";
  res.writeHead(200, heads);
  res.end(await readFile(full));
}

const server = createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, "http://127.0.0.1");
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("bad request");
  }
  handleRequest(req, res, url).catch((e) => {
    console.error(`[novadesk-cockpit-antigravity] handler error: ${e?.message || e}`);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("internal server error");
    } else {
      try { res.end(); } catch {}
    }
  });
});

process.on("unhandledRejection", (e) => {
  console.error(`[novadesk-cockpit-antigravity] unhandled rejection: ${e?.message || e}`);
});

async function probe(hp) {
  try {
    const r = await fetch(`http://${hp}/api/ping`, { signal: AbortSignal.timeout(1200) });
    const j = await r.json();
    if (j && j.service === "novadesk-cockpit-antigravity") {
      return { build: String(j.build || ""), version: String(j.version || "") };
    }
  } catch {}
  return null;
}

// 跨宿主重启保持稳定的本机随机口令：NovaDesk 会在插件更新/配置变动时频繁重启 novadesk-bun，
// 若每次重启都更换内存随机口令，已打开的看板页会在下次轮询收到 401。
// 将随机 192-bit 口令以 0600 权限存于系统临时目录，重启复用；读写失败时自动退回纯内存随机口令。
function loadOrCreateSessionKey() {
  const keyFile = path.join(os.tmpdir(), "novadesk-cockpit-antigravity.key");
  try {
    if (existsSync(keyFile)) {
      const existing = readFileSync(keyFile, "utf8").trim();
      if (/^[A-Za-z0-9_-]{24,128}$/.test(existing)) return existing;
    }
  } catch {}
  const fresh = randomBytes(24).toString("base64url");
  try {
    writeFileSync(keyFile, fresh + "\n", { mode: 0o600 });
  } catch {}
  return fresh;
}

async function boot(resolve, reject) {
  await initSqliteDriver();

  const envKey = process.env.PAGE_KEY;
  PAGE_KEY = envKey !== undefined ? envKey : loadOrCreateSessionKey();
  COCKPIT_DIR = resolveCockpitDir(CFG.cockpitDir);
  const pollNum = Number(CFG.pollSeconds ?? process.env.POLL_SECONDS ?? 30);
  POLL_SECONDS = Number.isFinite(pollNum) && pollNum >= 5 && pollNum <= 3600 ? Math.round(pollNum) : 30;

  let target = PORT_BASE;
  const rawPort = CFG.port ?? process.env.PORT;
  if (rawPort !== undefined && rawPort !== null && rawPort !== "") {
    const n = Number(rawPort);
    if (!Number.isInteger(n) || n < 0 || n > 65535) {
      return reject(new Error(`invalid PORT=${rawPort} — must be an integer 0-65535`));
    }
    target = n;
  }

  const bindOnce = (p) =>
    new Promise((res) => {
      const onListen = () => {
        cleanup();
        const bound = server.address().port;
        console.log(
          `[novadesk-cockpit-antigravity] listening on http://${HOST}:${bound}/ cockpit=${COCKPIT_DIR} sqlite=${SQLITE_DRIVER} build=${BUILD_ID}`
        );
        server.on("error", (e) => console.error(`[novadesk-cockpit-antigravity] server error: ${e.message}`));
        resolve(bound);
        res(true);
      };
      const onErr = (e) => {
        cleanup();
        if (e.code !== "EADDRINUSE" && e.code !== "EACCES") {
          reject(new Error(`not started: ${e.code || e.message}`));
          res(true);
          return;
        }
        res(false);
      };
      const cleanup = () => {
        server.off("listening", onListen);
        server.off("error", onErr);
      };
      server.once("listening", onListen);
      server.once("error", onErr);
      server.listen(p, HOST);
    });

  const takeOver = (p) => {
    const tick = async () => {
      if (server.listening) return;
      if (await bindOnce(p)) {
        if (server.listening) {
          console.log(`[novadesk-cockpit-antigravity] took over port ${p}`);
        }
        return;
      }
      setTimeout(tick, 1000);
    };
    setTimeout(tick, 1000);
  };

  const deadline = Date.now() + 8000;
  const attempt = async () => {
    const bound = await bindOnce(target);
    if (bound) return;
    const st = await probe(`${HOST}:${target}`);
    if (st && st.build === BUILD_ID) {
      const confirm = await new Promise((r2) =>
        setTimeout(() => probe(`${HOST}:${target}`).then(r2, () => r2(null)), 1500)
      );
      if (confirm && confirm.build === BUILD_ID) {
        console.log(`[novadesk-cockpit-antigravity] port ${target} held by same build (${BUILD_ID}) — reusing`);
        takeOver(target);
        resolve(target);
        return;
      }
    }
    if (Date.now() < deadline) {
      setTimeout(attempt, 150);
      return;
    }
    reject(
      new Error(
        st
          ? `port ${target} is held by another build (${st.build || "unknown"}) — free it or set PORT`
          : `port ${target} is in use by another process — free it or set PORT`
      )
    );
  };

  attempt();
}

let bootPromise = null;
function startServer(options = {}) {
  if (bootPromise) return bootPromise;
  CFG.port = options && options.port !== undefined && options.port !== null && options.port !== ""
    ? Number(options.port)
    : null;
  CFG.cockpitDir = options && typeof options.cockpitDir === "string" ? options.cockpitDir : null;
  CFG.pollSeconds = options && Number.isFinite(Number(options.pollSeconds)) ? Number(options.pollSeconds) : 30;
  bootPromise = new Promise((resolve, reject) => {
    boot(resolve, reject).catch(reject);
  });
  bootPromise.catch(() => {
    bootPromise = null;
  });
  return bootPromise;
}

export { startServer, readQuotasSnapshot, readAccountHistory };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch((e) => {
    console.error(`[novadesk-cockpit-antigravity] not started: ${e?.message || e}`);
    process.exit(1);
  });
}
