import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 37419;
export const ALLOWED_PRESETS = ["bento", "novadesk"];
export const ALLOWED_LANGS = ["zh", "en"];
export const ALLOWED_METRICS = ["tokens", "calls", "cost"];
export const ALLOWED_SYNC_MODES = ["daily", "manual"];
export const PROTECTED_BRANCHES = new Set(["main", "master", "output"]);
export const MAX_LOG_ENTRIES = 30;

export const DEFAULT_CONFIG = Object.freeze({
  syncMode: "daily", // "daily" (once per local day) | "manual" (explicit sync only)
  repo: "",
  branch: "novadesk-heatmap",
  dir: "",
  preset: "bento",
  lang: "zh",
  title: "",
  subtitle: "",
  metrics: ["tokens"],
  includeCache: true,
  showSummary: true,
  showUpdated: true,
  showLegend: true,
  showTopModels: false,
  weeks: 53,
  novadeskBin: "",
  timezone: "local",
  port: DEFAULT_PORT,
  forceOrphan: true,
  allowForceProtectedBranch: false,
  allowFallbackPublish: false,
  writeBranchReadme: true,
});

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_RE = /^(?!\/)(?!.*\/\/)(?!.*\.\.)(?!.*@\{)[^\s~^:?*[\]\\]+(?<!\/)(?<!\.lock)$/;

export function isChildProcessGuard() {
  return process.env.NOVADESK_TOKEN_HEATMAP_CHILD === "1";
}

export function normalizeDir(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== "." && s !== "..")
    .join("/");
}

export function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function isValidTimezone(tz) {
  if (!tz || tz === "local") return true;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function sanitizeConfig(raw = {}, base = DEFAULT_CONFIG) {
  const src = raw && typeof raw === "object" ? raw : {};
  const b = { ...DEFAULT_CONFIG, ...(base && typeof base === "object" ? base : {}) };

  let syncMode = ALLOWED_SYNC_MODES.includes(b.syncMode) ? b.syncMode : DEFAULT_CONFIG.syncMode;
  if (ALLOWED_SYNC_MODES.includes(src.syncMode)) {
    syncMode = src.syncMode;
  } else if (src.syncMode === undefined && typeof src.enabled === "boolean") {
    // Legacy v1.0 config migration: enabled -> daily/manual
    syncMode = src.enabled ? "daily" : "manual";
  }

  const repo = typeof src.repo === "string" ? src.repo.trim() : b.repo;
  const branch = typeof src.branch === "string" ? src.branch.trim() || DEFAULT_CONFIG.branch : b.branch;
  const dir = src.dir !== undefined ? normalizeDir(src.dir) : normalizeDir(b.dir);
  const preset = ALLOWED_PRESETS.includes(src.preset) ? src.preset : b.preset;
  const lang = ALLOWED_LANGS.includes(src.lang) ? src.lang : b.lang;
  const title = typeof src.title === "string" ? src.title.trim().slice(0, 80) : b.title;
  const subtitle = typeof src.subtitle === "string" ? src.subtitle.trim().slice(0, 120) : b.subtitle;

  let metrics = Array.isArray(b.metrics) ? [...b.metrics] : ["tokens"];
  if (Array.isArray(src.metrics)) {
    const filtered = [...new Set(src.metrics.filter((m) => ALLOWED_METRICS.includes(m)))];
    metrics = filtered.length ? filtered : ["tokens"];
  } else if (typeof src.metrics === "string" && src.metrics.trim()) {
    const filtered = [
      ...new Set(
        src.metrics
          .split(",")
          .map((s) => s.trim())
          .filter((m) => ALLOWED_METRICS.includes(m))
      ),
    ];
    metrics = filtered.length ? filtered : ["tokens"];
  }

  const tzCandidate = typeof src.timezone === "string" ? src.timezone.trim() || "local" : b.timezone;
  const timezone = isValidTimezone(tzCandidate) ? tzCandidate : b.timezone;

  return {
    syncMode,
    repo,
    branch,
    dir,
    preset,
    lang,
    title,
    subtitle,
    metrics,
    includeCache: typeof src.includeCache === "boolean" ? src.includeCache : Boolean(b.includeCache),
    showSummary: typeof src.showSummary === "boolean" ? src.showSummary : Boolean(b.showSummary),
    showUpdated: typeof src.showUpdated === "boolean" ? src.showUpdated : Boolean(b.showUpdated),
    showLegend: typeof src.showLegend === "boolean" ? src.showLegend : Boolean(b.showLegend),
    showTopModels: typeof src.showTopModels === "boolean" ? src.showTopModels : Boolean(b.showTopModels),
    weeks: clampInt(src.weeks ?? b.weeks, 4, 104, DEFAULT_CONFIG.weeks),
    novadeskBin: typeof src.novadeskBin === "string" ? src.novadeskBin.trim() : b.novadeskBin,
    timezone,
    port: clampInt(src.port ?? b.port, 1024, 65535, DEFAULT_PORT),
    forceOrphan: typeof src.forceOrphan === "boolean" ? src.forceOrphan : Boolean(b.forceOrphan),
    allowForceProtectedBranch:
      typeof src.allowForceProtectedBranch === "boolean"
        ? src.allowForceProtectedBranch
        : Boolean(b.allowForceProtectedBranch),
    allowFallbackPublish:
      typeof src.allowFallbackPublish === "boolean"
        ? src.allowFallbackPublish
        : Boolean(b.allowFallbackPublish),
    writeBranchReadme:
      typeof src.writeBranchReadme === "boolean" ? src.writeBranchReadme : Boolean(b.writeBranchReadme),
  };
}

export function validateConfigForPublish(cfg) {
  const errors = [];
  if (!cfg.repo) {
    errors.push("Target repository (repo) is not configured (expected owner/repo).");
  } else if (!REPO_RE.test(cfg.repo)) {
    errors.push(`Invalid repository format "${cfg.repo}" (expected owner/repo).`);
  }
  if (!cfg.branch || !BRANCH_RE.test(cfg.branch)) {
    errors.push(`Invalid branch name "${cfg.branch}".`);
  }
  if (cfg.forceOrphan && PROTECTED_BRANCHES.has(cfg.branch) && !cfg.allowForceProtectedBranch) {
    errors.push(
      `Refusing to force-orphan protected branch "${cfg.branch}". Use a dedicated branch like "novadesk-heatmap", disable forceOrphan, or explicitly enable allowForceProtectedBranch.`
    );
  }
  return errors;
}

export function validateConfigPatch(raw = {}) {
  const errors = [];
  if (typeof raw.repo === "string" && raw.repo.trim() && !REPO_RE.test(raw.repo.trim())) {
    errors.push("Repository must be in owner/repo format.");
  }
  if (typeof raw.branch === "string" && raw.branch.trim() && !BRANCH_RE.test(raw.branch.trim())) {
    errors.push("Invalid Git branch name.");
  }
  if (raw.syncMode !== undefined && !ALLOWED_SYNC_MODES.includes(raw.syncMode)) {
    errors.push(`Invalid syncMode "${raw.syncMode}". Use "daily" or "manual".`);
  }
  if (typeof raw.timezone === "string" && raw.timezone.trim() && !isValidTimezone(raw.timezone.trim())) {
    errors.push(`Unknown timezone "${raw.timezone.trim()}". Use "local" or an IANA zone like "Asia/Shanghai".`);
  }
  return errors;
}

/**
 * Resolve NovaDesk's config directory matching yetone/novadesk internal/appdir/appdir.go.
 */
export function resolveNovaDeskConfigDir(opts = {}) {
  const env = opts.env || process.env;
  if (env.NOVADESK_CONFIG_DIR && env.NOVADESK_CONFIG_DIR.trim()) {
    return path.resolve(env.NOVADESK_CONFIG_DIR.trim());
  }
  if (opts.novadeskBin) {
    try {
      const real = fs.realpathSync(opts.novadeskBin);
      const binDir = path.dirname(real);
      const dataDir = path.join(binDir, "data");
      const hasMarker =
        fs.existsSync(path.join(binDir, ".portable")) ||
        fs.existsSync(path.join(dataDir, "usage.jsonl"));
      if (hasMarker && fs.existsSync(dataDir)) {
        return dataDir;
      }
    } catch {
      // ignore invalid path
    }
  }
  if (env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim()) {
    return path.join(path.resolve(env.XDG_CONFIG_HOME.trim()), "novadesk");
  }
  return path.join(os.homedir(), ".config", "novadesk");
}

export function getStorePaths(opts = {}) {
  const novadeskConfigDir = opts.novadeskConfigDir || resolveNovaDeskConfigDir(opts);
  const stateDir = opts.stateDir || path.join(novadeskConfigDir, "token-heatmap");
  return {
    novadeskConfigDir,
    usageJsonlPath: path.join(novadeskConfigDir, "usage.jsonl"),
    stateDir,
    configPath: path.join(stateDir, "config.json"),
    secretPath: path.join(stateDir, "secret.json"),
    sessionKeyPath: path.join(stateDir, "session.key"),
    statePath: path.join(stateDir, "state.json"),
    cachePath: path.join(stateDir, "heatmap-cache.json"),
    outDir: path.join(stateDir, "out"),
  };
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // brief spin only used on transient Windows EPERM/EBUSY rename locks
  }
}

/**
 * Windows-safe atomic write with optional `.bak` backup and transient rename retry.
 */
export function atomicWriteFileSync(filePath, content, options = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  if (options.backup && fs.existsSync(filePath)) {
    try {
      const prev = fs.readFileSync(filePath, "utf8");
      if (prev.trim().length > 0) {
        fs.writeFileSync(`${filePath}.bak`, prev, { encoding: "utf8", mode: options.mode });
      }
    } catch {
      // best-effort backup
    }
  }

  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: "utf8", mode: options.mode });
  if (options.mode && process.platform !== "win32") {
    try {
      fs.chmodSync(tmp, options.mode);
    } catch {
      // ignore chmod failure on non-POSIX filesystems
    }
  }

  let lastErr = null;
  for (let i = 0; i < 5; i++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = err && err.code;
      if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
        sleepSync(15 * (i + 1));
        continue;
      }
      break;
    }
  }

  // Fallback for locked target on Windows where rename-over-existing fails
  try {
    fs.writeFileSync(filePath, content, { encoding: "utf8", mode: options.mode });
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw lastErr;
  }
  try {
    fs.unlinkSync(tmp);
  } catch {
    // ignore
  }
}

export function readJsonSafe(filePath, fallback, options = {}) {
  const tryRead = (p) => {
    try {
      const raw = fs.readFileSync(p, "utf8");
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  };
  const primary = tryRead(filePath);
  if (primary !== null) return primary;
  if (options.fallbackBak) {
    const bak = tryRead(`${filePath}.bak`);
    if (bak !== null) return bak;
  }
  return fallback;
}

export function getFileMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

export function hashObject(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

function stableSortObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const out = {};
  for (const k of Object.keys(obj).sort()) {
    out[k] = stableSortObject(obj[k]);
  }
  return out;
}

/**
 * Persistent local CSRF token so keep-alive sidebar tabs do not break with 403
 * when NovaDesk restarts the `novadesk-bun` host process.
 */
export function loadOrCreateSessionKey(paths) {
  try {
    const existing = fs.readFileSync(paths.sessionKeyPath, "utf8").trim();
    if (existing.length >= 24) return existing;
  } catch {
    // create below
  }
  const key = crypto.randomBytes(24).toString("base64url");
  try {
    atomicWriteFileSync(paths.sessionKeyPath, key + "\n", { mode: 0o600 });
  } catch {
    // still usable in memory if directory is read-only
  }
  return key;
}

export function loadState(paths) {
  const raw = readJsonSafe(paths.statePath, {}, { fallbackBak: true });
  return {
    lastSyncAt: typeof raw.lastSyncAt === "string" ? raw.lastSyncAt : null,
    lastSyncDate: typeof raw.lastSyncDate === "string" ? raw.lastSyncDate : null,
    lastAttemptAt: typeof raw.lastAttemptAt === "string" ? raw.lastAttemptAt : null,
    lastAttemptMs: typeof raw.lastAttemptMs === "number" ? raw.lastAttemptMs : 0,
    lastCommitSha: typeof raw.lastCommitSha === "string" ? raw.lastCommitSha : null,
    lastDataHash: typeof raw.lastDataHash === "string" ? raw.lastDataHash : null,
    lastStatus: typeof raw.lastStatus === "string" ? raw.lastStatus : "idle",
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
    lastSourceMode: typeof raw.lastSourceMode === "string" ? raw.lastSourceMode : null,
    lastFiles: Array.isArray(raw.lastFiles) ? raw.lastFiles : [],
    lastSummary: raw.lastSummary && typeof raw.lastSummary === "object" ? raw.lastSummary : null,
    optionsHash: typeof raw.optionsHash === "string" ? raw.optionsHash : null,
    logs: Array.isArray(raw.logs) ? raw.logs.slice(0, MAX_LOG_ENTRIES) : [],
  };
}

export function saveState(paths, state) {
  const trimmed = {
    ...state,
    logs: Array.isArray(state.logs) ? state.logs.slice(0, MAX_LOG_ENTRIES) : [],
  };
  atomicWriteFileSync(paths.statePath, JSON.stringify(trimmed, null, 2) + "\n", { backup: true });
  return trimmed;
}

export function redactSecrets(text, extraTokens = []) {
  let out = String(text ?? "");
  out = out.replace(/\b(gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,})\b/g, "***REDACTED***");
  out = out.replace(/(Bearer\s+)[A-Za-z0-9_.-]{8,}/gi, "$1***REDACTED***");
  for (const tok of extraTokens) {
    if (tok && typeof tok === "string" && tok.length >= 6) {
      out = out.split(tok).join("***REDACTED***");
    }
  }
  return out;
}

export function appendLog(state, level, message, extra = {}) {
  const entry = {
    at: new Date().toISOString(),
    level,
    message: redactSecrets(message),
    ...extra,
  };
  state.logs = [entry, ...(Array.isArray(state.logs) ? state.logs : [])].slice(0, MAX_LOG_ENTRIES);
  return entry;
}

export function loadConfig(paths, hostOptions = null) {
  const saved = readJsonSafe(paths.configPath, null, { fallbackBak: true });
  const hadFile = saved !== null;
  let cfg = sanitizeConfig(saved || {}, DEFAULT_CONFIG);
  let dirty = false;

  if (hostOptions && typeof hostOptions === "object") {
    const { port: hostPort, token: _ignoredSecret, ...rest } = hostOptions;
    const cleaned = {};
    for (const [k, v] of Object.entries(rest)) {
      if (v === undefined || v === null) continue;
      if (!(k in DEFAULT_CONFIG) && k !== "enabled") continue;
      // Never overwrite a configured repo with an empty string from host options
      if (k === "repo" && typeof v === "string" && !v.trim() && cfg.repo) continue;
      cleaned[k] = v;
    }

    const sig = Object.keys(cleaned).length > 0 ? hashObject(stableSortObject(cleaned)) : null;
    if (sig) {
      const state = loadState(paths);
      const needsRepoHeal =
        !cfg.repo && typeof cleaned.repo === "string" && cleaned.repo.trim().length > 0;
      if (!hadFile || state.optionsHash !== sig || needsRepoHeal) {
        cfg = sanitizeConfig(cleaned, cfg);
        dirty = true;
        state.optionsHash = sig;
        try {
          saveState(paths, state);
        } catch {
          // ignore read-only state error
        }
      }
    }

    if (dirty) {
      try {
        saveConfig(paths, cfg);
      } catch {
        // ignore read-only config error
      }
    }

    if (hostPort !== undefined && Number(hostPort) > 0) {
      // Honor NovaDesk's rewritten port in memory (e.g., ServePages(false)) without mutating saved port
      cfg = { ...cfg, port: clampInt(hostPort, 1, 65535, cfg.port) };
    }
  }

  return cfg;
}

export function saveConfig(paths, cfg) {
  const clean = sanitizeConfig(cfg, DEFAULT_CONFIG);
  delete clean.token;
  delete clean.githubToken;
  atomicWriteFileSync(paths.configPath, JSON.stringify(clean, null, 2) + "\n", { backup: true });
  return clean;
}

export function maskToken(token) {
  if (!token || typeof token !== "string") return "";
  const t = token.trim();
  if (t.length <= 8) return "••••";
  const prefixMatch = t.match(/^(github_pat_|gh[pousr]_)/);
  const prefix = prefixMatch ? prefixMatch[1] : t.slice(0, 4);
  const suffix = t.slice(-4);
  return `${prefix}…${suffix}`;
}

export function readSavedToken(paths) {
  const raw = readJsonSafe(paths.secretPath, {});
  return typeof raw.token === "string" && raw.token.trim() ? raw.token.trim() : "";
}

export function writeSavedToken(paths, token) {
  const trimmed = typeof token === "string" ? token.trim() : "";
  if (!trimmed) {
    clearSavedToken(paths);
    return { configured: false, hint: "" };
  }
  atomicWriteFileSync(
    paths.secretPath,
    JSON.stringify({ token: trimmed, updatedAt: new Date().toISOString() }, null, 2) + "\n",
    { mode: 0o600 }
  );
  return { configured: true, hint: maskToken(trimmed) };
}

export function clearSavedToken(paths) {
  try {
    fs.unlinkSync(paths.secretPath);
  } catch {
    // ignore missing file
  }
}

export function buildRawBaseUrl(cfg) {
  if (!cfg.repo) return "";
  const branch = cfg.branch || DEFAULT_CONFIG.branch;
  const dir = normalizeDir(cfg.dir);
  const encodedBranch = branch.split("/").map(encodeURIComponent).join("/");
  const prefix = dir ? `${dir.split("/").map(encodeURIComponent).join("/")}/` : "";
  return `https://raw.githubusercontent.com/${cfg.repo}/${encodedBranch}/${prefix}`;
}

export function buildMarkdownSnippet(cfg, metric = "tokens") {
  const base = buildRawBaseUrl(cfg);
  if (!base) return "";
  const fileBase = metric === "tokens" ? "heatmap" : `heatmap-${metric}`;
  const darkUrl = `${base}${fileBase}-dark.svg`;
  const lightUrl = `${base}${fileBase}-light.svg`;
  const altMap = {
    tokens: "NovaDesk token usage heatmap",
    calls: "NovaDesk request count heatmap",
    cost: "NovaDesk usage cost heatmap",
  };
  const alt = altMap[metric] || altMap.tokens;
  return [
    `<p align="center">`,
    `  <picture>`,
    `    <source media="(prefers-color-scheme: dark)" srcset="${darkUrl}">`,
    `    <source media="(prefers-color-scheme: light)" srcset="${lightUrl}">`,
    `    <img alt="${alt}" src="${darkUrl}" width="98%">`,
    `  </picture>`,
    `</p>`,
  ].join("\n");
}
