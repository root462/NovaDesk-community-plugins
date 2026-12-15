import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeBucket, stripBom } from "./cache.mjs";

export const DESKTOP_KEY = "desktop-powertools";

function objectEntries(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
}

function addBucket(buckets, id, fraction, reset, timestamp, label, period) {
  if (typeof id !== "string" || !/^[\w.-]{1,120}$/.test(id) ||
      !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return;
  const date = new Date(reset);
  const resetTime = date.getUTCFullYear() >= 2020 ? date.toISOString() : null;
  const capturedAt = new Date(timestamp).toISOString();
  if (buckets[id]?.capturedAt >= capturedAt) return;
  const bucket = normalizeBucket(id, { remainingFraction: fraction, resetTime, label }, timestamp);
  buckets[id] = { ...bucket, capturedAt, windowSeconds: period ?? bucket.windowSeconds };
}

function validTime(value) {
  return Number.isFinite(value) && value > 0 && Number.isFinite(new Date(value).getTime());
}

function snapshot(source, timestamp, buckets) {
  return Object.keys(buckets).length ? { desktopSource: source, updatedAt: new Date(timestamp).toISOString(), buckets } : null;
}

function powerTools(data) {
  return objectEntries(data).flatMap(([account, record]) => {
    if (!validTime(record?.observedAt) || !Array.isArray(record.groups)) return [];
    const buckets = Object.create(null);
    for (const group of record.groups) {
      for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
        if (!bucket || bucket.disabled === true) continue;
        const period = bucket.window === "weekly" ? 604800 : bucket.window === "5h" ? 18000 : null;
        addBucket(buckets, bucket.bucketId, bucket.remainingFraction,
          bucket.resetTimeMs ?? bucket.resetAt, record.observedAt, null, period);
      }
    }
    const result = snapshot("Agy Powertools", record.observedAt, buckets);
    return result ? [[account, result]] : [];
  });
}

function agyMax(data) {
  const accounts = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    if (row?.active !== true || typeof row.id !== "string" || !validTime(row.resetTimeMs)) continue;
    // lastAt can advance without a persisted observation. Use the saved checkpoint's time.
    const point = Array.isArray(row.checkpoints) ? row.checkpoints.at(-1) : null;
    if (!validTime(point?.atMs)) continue;
    const separator = row.id.indexOf("::");
    const account = separator < 0 ? "" : row.id.slice(0, separator);
    const id = separator < 0 ? row.id : row.id.slice(separator + 2);
    const state = accounts.get(account) ?? { timestamp: 0, buckets: Object.create(null) };
    addBucket(state.buckets, id, point.fraction, row.resetTimeMs, point.atMs);
    if (Object.hasOwn(state.buckets, id)) state.timestamp = Math.max(state.timestamp, point.atMs);
    accounts.set(account, state);
  }
  return [...accounts].flatMap(([account, { timestamp, buckets }]) => {
    const result = snapshot("agy-max", timestamp, buckets);
    return result ? [[account, result]] : [];
  });
}

function usageMonitor(data) {
  if (data?.schemaVersion !== 1) return [];
  return objectEntries(data.accounts).flatMap(([account, record]) => {
    const latest = record?.latestSnapshot;
    if (!validTime(latest?.fetchedAt) || !Array.isArray(latest.pools)) return [];
    const buckets = Object.create(null);
    for (const pool of latest.pools) {
      if (typeof pool?.poolKey !== "string") continue;
      const id = pool.poolKey.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const label = pool.poolKey.replace(/[^\w &.-]/g, "").trim();
      for (const [window, percent, reset, period] of [
        ["5h", pool.remainingPct, pool.resetTime, 18000],
        ["Weekly", pool.weeklyRemainingPct, pool.weeklyResetTime, 604800],
      ]) {
        if (!id || !Number.isFinite(percent)) continue;
        addBucket(buckets, `${id}-${window.toLowerCase()}`, percent / 100,
          reset, latest.fetchedAt, `${label} ${window}`, period);
      }
    }
    const result = snapshot("Antigravity Usage Monitor", latest.fetchedAt, buckets);
    return result ? [[account, result]] : [];
  });
}

function contextViewer(data) {
  if (data?.schemaVersion !== 1 || !Array.isArray(data.sessions)) return [];
  const accounts = new Map();
  const labels = {
    shared_gemini_main: "Gemini",
    shared_gemini_argon: "Gemini Argon",
    shared_gemini_carbon: "Gemini Carbon",
    shared_3p_pool: "3P",
  };
  for (const session of data.sessions) {
    for (const entry of Array.isArray(session?.entries) ? session.entries : []) {
      const account = entry?.accountScopeKey;
      const pool = entry?.poolKey;
      if (typeof account !== "string" || !/^acct_[a-f0-9]{16}$/.test(account) ||
          typeof pool !== "string" || !/^[a-z0-9_-]{1,100}$/.test(pool) || entry.accountSwitched) continue;
      const state = accounts.get(account) ?? { timestamp: 0, buckets: Object.create(null) };
      for (const [key, label, period] of [["5h", "5h", 18000], ["weekly", "Weekly", 604800]]) {
        const window = entry.windows?.[key];
        if (!window || window.status === "account_switched") continue;
        // Post-reset reconciliation can synthesize a 100% starting point.
        const before = window.reconciledSegment === "post_reset" ? null : window.before;
        for (const point of [window.after, before]) {
          if (point?.source !== "host_quota_summary" || !validTime(point.sampledAtMs)) continue;
          const id = `${pool}-${key}`;
          const reset = point.resetTimeIso || point.resetAtMs;
          addBucket(state.buckets, id, point.remainingFraction, reset, point.sampledAtMs,
            `${Object.hasOwn(labels, pool) ? labels[pool] : pool} ${label}`, period);
          if (Object.hasOwn(state.buckets, id)) {
            state.timestamp = Math.max(state.timestamp, Date.parse(state.buckets[id].capturedAt));
          }
        }
      }
      accounts.set(account, state);
    }
  }
  return [...accounts].flatMap(([account, { timestamp, buckets }]) => {
    const result = snapshot("Antigravity Context Viewer", timestamp, buckets);
    return result ? [[account, result]] : [];
  });
}

function contextViewerFile(home, env) {
  const base = process.platform === "win32"
    ? env.LOCALAPPDATA || path.join(home, "AppData", "Local")
    : process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : env.XDG_STATE_HOME || path.join(home, ".local", "state");
  const stateDir = env.AG_METER_STATE_DIR || path.join(base, "AntigravityContextMeter");
  return path.join(stateDir, "task_quota_history_v1.json");
}

function desktopSources({ home = os.homedir(), env = process.env, powertoolsFile } = {}) {
  if (powertoolsFile) return [[powertoolsFile, powerTools]];
  const gemini = path.join(home, ".gemini");
  const plugins = path.join(gemini, "antigravity", "plugin_data");
  const monitorDirs = [env.USAGE_MONITOR_DATA_DIR, ...["antigravity", "antigravity-cli", "antigravity-ide"].flatMap(host => {
    const panel = path.join(env.ANTIGRAVITY_GEMINI_DIR || gemini, host, "sidecar_data", "usage-monitor");
    return [path.join(panel, "panel", "data"), path.join(panel, "data")];
  })];
  return [
    [path.join(plugins, "agy-powertools", "quota-snapshots.json"), powerTools],
    [path.join(plugins, "agy-max", "quota-samples.json"), agyMax],
    ...[...new Set(monitorDirs.filter(Boolean))].map(dir => [path.join(dir, "account_quota_history.json"), usageMonitor]),
    [contextViewerFile(home, env), contextViewer],
  ];
}

function isLocalPath(file) {
  return path.isAbsolute(file) && !/^[\\/]{2}/.test(file);
}

export function desktopSnapshotFiles(options) {
  return desktopSources(options).map(([file]) => file).filter(isLocalPath);
}

export function hasDesktopInstallation({ home = os.homedir(), env = process.env, powertoolsFile } = {}) {
  const geminiRoots = new Set([path.join(home, ".gemini"), env.ANTIGRAVITY_GEMINI_DIR].filter(Boolean));
  const candidates = [
    ...[...geminiRoots].flatMap(root => ["agy-powertools", "agy-max", "usage-monitor", "context-viewer", "context-meter"]
      .map(name => path.join(root, "config", "plugins", name, "plugin.json"))),
    ...desktopSnapshotFiles({ home, env, powertoolsFile }),
  ];
  return candidates.some(file => {
    try {
      return isLocalPath(file) && fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

export function createDesktopReader(options) {
  const sources = desktopSources(options);
  const fallback = sources.at(-1)[1] === contextViewer ? sources.pop() : null;
  const parsed = new Map();
  return () => readSources(sources, fallback, parsed);
}

export function readDesktopSnapshots(options) {
  return createDesktopReader(options)();
}

function readSources(sources, fallback, parsed) {
  let detected = false;
  const readSource = ([file, parse]) => {
    try {
      if (!isLocalPath(file)) return [];
      const stat = fs.lstatSync(file);
      detected = true;
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) {
        parsed.delete(file);
        return [];
      }
      const stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      if (parsed.get(file)?.stamp === stamp) return parsed.get(file).records;
      const records = parse(JSON.parse(stripBom(fs.readFileSync(file, "utf8"))));
      parsed.set(file, { stamp, records });
      return records;
    } catch (error) {
      parsed.delete(file);
      if (!["ENOENT", "ENOTDIR"].includes(error.code) || fs.existsSync(path.dirname(file))) detected = true;
      return [];
    }
  };
  const readings = sources.flatMap(readSource);
  // History uses opaque account IDs and may cover fewer windows than a snapshot.
  if (!readings.length && fallback) readings.push(...readSource(fallback));
  if (!readings.length) return { status: detected ? "desktopWaiting" : "desktopMissing" };
  const accounts = new Set(readings.map(([account]) => account.trim().toLowerCase()));
  if (accounts.size > 1) return { status: "desktopAmbiguous" };
  const lastGood = readings.map(([, entry]) => entry)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return { lastGood };
}
