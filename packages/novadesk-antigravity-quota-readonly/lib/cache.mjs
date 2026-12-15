import fs from "node:fs";
import path from "node:path";
import { getCacheFile } from "./paths.mjs";
import { getLanguage, messages } from "./i18n.mjs";

const SENTINEL_YEAR_CUTOFF = 2020;
const DISPLAY_NAME = "antigravity-quota-readonly";

const BUCKET_LABELS = {
  "gemini-5h": "Gemini 5h",
  "gemini-weekly": "Gemini Weekly",
  "3p-5h": "3P 5h",
  "3p-weekly": "3P Weekly",
};

export function stripBom(str) {
  const s = String(str || "");
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback
    }
  }
}

export function atomicWriteJson(filePath, data, { silentOnBusy = false } = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  const contents = JSON.stringify(data, null, 2) + "\n";
  try {
    fs.writeFileSync(tmp, contents, { mode: 0o600 });
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // There may be no partial file to remove.
    }
    throw err;
  }

  let lastErr = null;
  for (const delay of [0, 15, 30, 50]) {
    if (delay > 0) sleepSync(delay);
    try {
      fs.renameSync(tmp, filePath);
      return true;
    } catch (err) {
      lastErr = err;
      if (err?.code !== "EPERM" && err?.code !== "EBUSY" && err?.code !== "EACCES") {
        break;
      }
    }
  }
  try {
    fs.unlinkSync(tmp);
  } catch {
    // ignore cleanup error
  }
  if (silentOnBusy && ["EPERM", "EBUSY", "EACCES"].includes(lastErr?.code)) return false;
  throw lastErr;
}

export function isSentinelTimestamp(ts) {
  if (!ts || typeof ts !== "string") return false;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return true;
  return d.getUTCFullYear() < SENTINEL_YEAR_CUTOFF;
}

export function inferWindowSeconds(bucketId) {
  const id = String(bucketId || "").toLowerCase();
  if (id.includes("5h")) return 5 * 3600;
  if (id.includes("weekly") || id.includes("7d") || id.includes("week")) return 7 * 24 * 3600;
  if (id.includes("daily") || id.includes("24h")) return 24 * 3600;
  return null;
}

export function prettyBucketName(bucketId, rawLabel) {
  if (rawLabel && rawLabel !== bucketId) return rawLabel;
  return Object.hasOwn(BUCKET_LABELS, bucketId) ? BUCKET_LABELS[bucketId] : String(bucketId);
}

export function normalizeBucket(id, raw, nowMs = Date.now()) {
  if (typeof id !== "string" || !id || !raw || typeof raw !== "object") return null;

  let remainingFraction = null;
  if (typeof raw.remaining_fraction === "number" && Number.isFinite(raw.remaining_fraction)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remaining_fraction));
  } else if (typeof raw.remainingFraction === "number" && Number.isFinite(raw.remainingFraction)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingFraction));
  } else if (typeof raw.remaining_percentage === "number" && Number.isFinite(raw.remaining_percentage)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remaining_percentage / 100));
  }

  const remainingAmount =
    typeof raw.remaining_amount === "number" && Number.isFinite(raw.remaining_amount)
      ? raw.remaining_amount
      : null;

  if (remainingFraction === null && remainingAmount === null && raw.disabled !== true) return null;

  const rawReset = raw.reset_time || raw.resetTime || null;
  const sentinel = isSentinelTimestamp(rawReset);
  const resetSeconds = raw.reset_in_seconds;
  const relativeReset = Number.isFinite(resetSeconds) && resetSeconds > 0
    ? new Date(nowMs + resetSeconds * 1000)
    : null;

  // Drop incomplete/dirty reading: consumed bucket with zero/sentinel reset time
  if (raw.disabled !== true && sentinel && !Number.isFinite(relativeReset?.getTime()) &&
      remainingFraction !== null && remainingFraction < 1) {
    return null;
  }

  let resetTime = null;
  let unused = false;
  if (rawReset && typeof rawReset === "string" && !sentinel) {
    resetTime = new Date(rawReset).toISOString();
  } else if (Number.isFinite(relativeReset?.getTime())) {
    resetTime = relativeReset.toISOString();
  } else if (sentinel && remainingFraction === 1) {
    unused = true;
  }

  return {
    id: String(id),
    label: prettyBucketName(id, typeof raw.label === "string" ? raw.label : null),
    remainingFraction,
    remainingAmount,
    resetTime,
    windowSeconds: inferWindowSeconds(id),
    disabled: raw.disabled === true,
    unused,
  };
}

/**
 * Whitelist-only extraction from agy statusLine stdin JSON or agy usage --output-format json.
 * Strictly strips email, session_id, conversation_id, transcript_path, cwd, vcs.
 */
export function extractSnapshot(payload, source = "statusline") {
  if (!payload || typeof payload !== "object") return null;

  const nowMs = Date.now();
  const updatedAt = new Date(nowMs).toISOString();
  const buckets = Object.create(null);

  if (payload.quota && typeof payload.quota === "object" && !Array.isArray(payload.quota)) {
    for (const [k, v] of Object.entries(payload.quota)) {
      const norm = normalizeBucket(k, v, nowMs);
      if (norm) buckets[norm.id] = { ...norm, capturedAt: updatedAt };
    }
  }

  const groups =
    payload.command?.data?.groups ||
    payload.data?.groups ||
    (Array.isArray(payload.groups) ? payload.groups : null);

  if (Array.isArray(groups)) {
    for (const g of groups) {
      if (!g || typeof g !== "object") continue;
      const key = g.id || g.group_id || g.bucket || g.name || g.label;
      if (!key) continue;
      const norm = normalizeBucket(key, g, nowMs);
      if (norm) buckets[norm.id] = { ...norm, capturedAt: updatedAt };
    }
  } else if (groups && typeof groups === "object") {
    for (const [k, v] of Object.entries(groups)) {
      const norm = normalizeBucket(k, v, nowMs);
      if (norm) buckets[norm.id] = { ...norm, capturedAt: updatedAt };
    }
  }

  if (Object.keys(buckets).length === 0) return null;

  const context = payload.context_window;
  const model = payload.model;
  const session = source === "statusline" ? {
    model: typeof model?.display_name === "string" ? model.display_name : null,
    lastInputTokens: context?.current_usage?.input_tokens,
    lastOutputTokens: context?.current_usage?.output_tokens,
    costUsd: payload.cost?.total_usd,
    subagentCostUsd: payload.cost?.subagent_usd,
    estimatedCost: payload.cost?.estimated === true,
  } : null;
  if (session) {
    for (const [key, value] of Object.entries(session)) {
      if (key !== "model" && key !== "estimatedCost" &&
          (!Number.isFinite(value) || value < 0)) delete session[key];
    }
  }
  return {
    updatedAt,
    source,
    cliVersion: typeof payload.version === "string" ? payload.version : null,
    planTier:
      typeof payload.plan_tier === "string"
        ? payload.plan_tier
        : typeof payload.command?.data?.plan_tier === "string"
          ? payload.command.data.plan_tier
          : typeof payload.command?.data?.plan_name === "string"
            ? payload.command.data.plan_name
            : null,
    buckets,
    session,
  };
}

export function readCache(cacheFile = getCacheFile()) {
  try {
    const raw = stripBom(fs.readFileSync(cacheFile, "utf8"));
    const parsed = JSON.parse(raw);
    if (parsed && parsed.schemaVersion === 1) {
      return parsed;
    }
  } catch {
    // missing or unreadable
  }
  return { schemaVersion: 1, lastGood: null };
}

export function rememberSnapshot(file, snapshot) {
  if (!snapshot) return;
  try {
    if (readCache(file).lastGood?.updatedAt >= snapshot.updatedAt) return;
    atomicWriteJson(file, { schemaVersion: 1, lastGood: snapshot }, { silentOnBusy: true });
  } catch {
    // Snapshot display and upload remain available if disk storage fails.
  }
}

function readWritableCache(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  try {
    if (stat.isFile() && stat.size <= 16 * 1024 * 1024) {
      const data = JSON.parse(stripBom(fs.readFileSync(file, "utf8")));
      const previous = data?.lastGood;
      if (data?.schemaVersion === 1 && (previous === null ||
          (Number.isFinite(Date.parse(previous?.updatedAt)) && previous.buckets &&
            typeof previous.buckets === "object" && !Array.isArray(previous.buckets)))) return data;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw Object.assign(new Error("Invalid quota cache file"), { code: "INVALID_QUOTA_CACHE" });
}

export function prepareQuotaCache(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (readWritableCache(file)) return;
  try {
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, lastGood: null }) + "\n", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST" || !readWritableCache(file)) throw error;
  }
}

export function acquireLocalLock(lock) {
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  let fd;
  for (const wait of [0, 15, 30, 50]) {
    if (wait) sleepSync(wait);
    try {
      fd = fs.openSync(lock, "wx", 0o600);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      // Recover a lock left by a crashed writer. An active writer always holds it briefly.
      try {
        const stat = fs.lstatSync(lock);
        if (stat.isFile() && stat.size < 32 && Date.now() - stat.mtimeMs > 120_000) {
          const owner = fs.readFileSync(lock, "utf8");
          const pid = Number(/^novadesk:([1-9][0-9]{0,9})$/.exec(owner)?.[1]);
          if (Number.isInteger(pid) && pid <= 0x7fffffff) {
            try {
              process.kill(pid, 0);
            } catch (killError) {
              if (killError.code === "ESRCH" && fs.readFileSync(lock, "utf8") === owner) fs.unlinkSync(lock);
            }
          }
        }
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
    }
  }
  if (fd === undefined) return null;
  const release = () => {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
  };
  try {
    fs.writeFileSync(fd, `novadesk:${process.pid}`);
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

// The CLI hook and NovaDesk can publish to the same opt-in destination.
function withCacheLock(file, callback) {
  const release = acquireLocalLock(`${file}.novadesk-quota.lock`);
  if (!release) return readWritableCache(file) ?? { schemaVersion: 1, lastGood: null };
  try {
    return callback();
  } finally {
    release();
  }
}

export function saveSnapshot(snapshot, { cacheFile = getCacheFile(), silentOnBusy = false, shared = false } = {}) {
  const write = () => {
    const current = shared ? readWritableCache(cacheFile) ?? { schemaVersion: 1, lastGood: null } : readCache(cacheFile);
    return updateSnapshot(cacheFile, current, snapshot, { silentOnBusy, shared });
  };
  return shared ? withCacheLock(cacheFile, write) : write();
}

function updateSnapshot(cacheFile, current, snapshot, { silentOnBusy, shared }) {
  const prev = current.lastGood;
  if (shared && prev?.updatedAt >= snapshot.updatedAt) return current;
  if (shared && snapshot.desktopSource) {
    const next = { schemaVersion: 1, lastGood: snapshot };
    return atomicWriteJson(cacheFile, next, { silentOnBusy }) ? next : current;
  }
  const sameSource = !shared || (prev?.source === snapshot.source && !prev?.desktopSource);
  const samePlan = !prev?.planTier || !snapshot.planTier || prev.planTier === snapshot.planTier;
  const mergedBuckets = { ...(sameSource && samePlan ? prev?.buckets : {}), ...snapshot.buckets };
  const next = {
    schemaVersion: 1,
    lastGood: {
      updatedAt: snapshot.updatedAt,
      source: snapshot.source,
      cliVersion: snapshot.cliVersion || (sameSource && prev?.cliVersion) || null,
      planTier: snapshot.planTier || (sameSource && prev?.planTier) || null,
      buckets: mergedBuckets,
      session: snapshot.session ?? null,
    },
  };
  return atomicWriteJson(cacheFile, next, { silentOnBusy }) ? next : current;
}

export function importManualJson(rawText, { cacheFile = getCacheFile() } = {}) {
  const text = stripBom(rawText).trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return { ok: false, error: "No JSON object found in input." };
  }
  let parsed;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { ok: false, error: "Invalid JSON syntax." };
  }
  const snap = extractSnapshot(parsed, "manual-import");
  if (!snap) {
    return { ok: false, error: "No valid quota buckets found in JSON." };
  }
  const state = saveSnapshot(snap, { cacheFile });
  return { ok: true, state };
}

function formatAge(iso, nowMs, relativeTime) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const sec = Math.max(0, Math.floor((nowMs - time) / 1000));
  if (sec < 60) return relativeTime.format(-sec, "second");
  if (sec < 3600) return relativeTime.format(-Math.floor(sec / 60), "minute");
  if (sec < 86400) return relativeTime.format(-Math.floor(sec / 3600), "hour");
  return relativeTime.format(-Math.floor(sec / 86400), "day");
}

/**
 * Converts local cache snapshot into NovaDesk's native auth.usage() return shape:
 * { plan, user, windows: [{ name, used, resetsAt?, span?, display? }] }
 */
export function formatNovaDeskUsage(cache, { accountLabel = "", nowMs = Date.now(), locale } = {}) {
  const language = getLanguage(locale);
  const text = messages(language);
  const cleanLabel = typeof accountLabel === "string" ? accountLabel.trim() : "";
  const isPathLike = !cleanLabel || /[\\/]/.test(cleanLabel) ||
    cleanLabel.startsWith("~") || cleanLabel.toLowerCase().endsWith(".json");
  // NovaDesk keys quota history by provider and user. Keep this label stable.
  const user = isPathLike || cleanLabel.toLowerCase() === "local" ? "local" : cleanLabel;
  const good = cache?.lastGood;
  if (!good || !good.buckets || Object.keys(good.buckets).length === 0) {
    return {
      plan: DISPLAY_NAME,
      user,
      windows: [{ name: text.snapshot, display: text.waiting, aside: true }],
    };
  }

  const order = ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"];
  const activeBuckets = Object.values(good.buckets)
    .filter((b) => b && typeof b.id === "string" && !b.disabled)
    .sort((a, b) => {
      const ia = order.indexOf(a.id);
      const ib = order.indexOf(b.id);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.id.localeCompare(b.id);
    });

  const windows = [];
  const relativeTime = new Intl.RelativeTimeFormat(language, { numeric: "auto", style: "short" });
  const ageOf = (time) => formatAge(time, nowMs, relativeTime);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 4 });
  for (const b of activeBuckets) {
    const win = { name: typeof b.label === "string" && b.label ? b.label : b.id };
    if (Number.isFinite(b.remainingFraction)) {
      const usedPct = (1 - b.remainingFraction) * 100;
      // Preserve tiny positive remainders that round to 100% used.
      win.used = b.remainingFraction > 0 && usedPct >= 99.995
        ? 99.99
        : Math.max(0, Math.min(100, Number(usedPct.toFixed(2))));
    } else if (!Number.isFinite(b.remainingAmount)) {
      continue;
    }

    if (b.windowSeconds) {
      win.span = b.windowSeconds;
    }

    const details = [];
    if (Number.isFinite(b.remainingAmount)) details.push(`${text.remaining} ${number.format(b.remainingAmount)}`);
    const bucketAge = b.capturedAt !== good.updatedAt ? ageOf(b.capturedAt) : "";
    if (bucketAge) details.push(`${text.captured} ${bucketAge}`);
    if (!b.unused && b.resetTime) {
      const resetMs = new Date(b.resetTime).getTime();
      if (resetMs > nowMs) {
        win.resetsAt = b.resetTime;
      } else if (Number.isFinite(resetMs)) {
        details.push(text.expired);
        // A pre-reset percentage must not be recorded as a new window's balance.
        delete win.used;
      }
    } else if (b.unused) {
      details.push(text.unused);
    } else if (win.used !== undefined) {
      details.push(text.unknownReset);
    }
    if (win.used === undefined && Number.isFinite(b.remainingFraction)) {
      const remainingPct = b.remainingFraction * 100;
      details.unshift(`${text.snapshotRemaining} ${remainingPct > 0 && remainingPct < 0.01 ? "<0.01" : number.format(Number(remainingPct.toFixed(2)))}%`);
    }
    if (details.length) win.display = details.join(" · ");
    windows.push(win);
  }

  const session = good.session;
  if (session) {
    const metric = (label, value, unit = "") =>
      Number.isFinite(value) ? `${label} ${number.format(value)}${unit}` : "";
    const lastCall = [
      metric(text.input, session.lastInputTokens),
      metric(text.output, session.lastOutputTokens),
    ].filter(Boolean);
    if (lastCall.length) windows.push({ name: text.call, display: lastCall.join(" · "), aside: true });
    const costs = [
      Number.isFinite(session.costUsd) ? `US$${number.format(session.costUsd)}` : "",
      Number.isFinite(session.subagentCostUsd) ? `${text.subagent} US$${number.format(session.subagentCostUsd)}` : "",
    ].filter(Boolean);
    if (costs.length) {
      windows.push({
        name: text.cost,
        display: [...costs, session.estimatedCost ? text.estimated : ""].filter(Boolean).join(" · "),
        aside: true,
      });
    }
  }

  const age = ageOf(good.updatedAt);
  if (age || session?.model) {
    const display = [
      good.source === "manual-import" ? text.manual : "",
      good.desktopSource,
      age,
      session?.model,
    ].filter(Boolean).join(" · ");
    windows.push({ name: text.snapshot, display, aside: true });
  }

  return {
    plan: good.planTier || DISPLAY_NAME,
    user,
    windows,
  };
}
