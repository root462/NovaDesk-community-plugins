// Official Antigravity quota evaluation, safe pace line calculation,
// official `agy-real -p /usage --output-format json` syncer,
// and statusLine bridge snapshot reader / optional installer.

import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const FIVE_HOUR_SECONDS = 5 * 3600;
const WEEKLY_SECONDS = 7 * 24 * 3600;
const FIVE_HOUR_SETTLING_SHARE = 0.1; // First 10% (30 min) avoids false over-pace alerts
const MIN_VALID_TIMESTAMP_MS = Date.UTC(2000, 0, 1);
const STALE_THRESHOLD_SECONDS = 30 * 60;
const DEFAULT_CLI_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

export function defaultCLIConfigDir(home = os.homedir()) {
  return path.join(home, ".gemini", "antigravity-cli");
}

export function defaultDataDir(home = os.homedir()) {
  return path.join(home, ".config", "novadesk", "plugin-data", "novadesk-antigravity-usage");
}

export function defaultBridgeSnapshotPath(home = os.homedir()) {
  return path.join(defaultCLIConfigDir(home), "usage-monitor-snapshot.json");
}

export function defaultCachedSnapshotPath(home = os.homedir()) {
  return path.join(defaultDataDir(home), "official-quota-snapshot.json");
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function asText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isExecutable(filePath) {
  if (!filePath) return false;
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveAgyBinary(env = process.env, home = os.homedir()) {
  const explicit = asText(env.AGY_USAGE_BIN || env.AGY_QUOTA_BIN);
  if (isExecutable(explicit)) return explicit;

  const candidates = [
    path.join(home, ".local", "bin", "agy-real"),
    asText(env.AGY_PATH),
    path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "novadesk-agy-cli", "agy"),
    path.join(home, ".local", "bin", "agy"),
    "/opt/homebrew/bin/agy",
    "/usr/local/bin/agy",
    "/Applications/Antigravity.app/Contents/Resources/app/bin/agy",
    path.join(home, ".npm-global", "bin", "agy"),
  ];

  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }

  const pathDirs = String(env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const name of ["agy-real", "agy"]) {
      const full = path.join(dir, name);
      if (isExecutable(full)) return full;
    }
  }
  return null;
}

export function readAccountMeta(novadeskConfigDir = path.join(os.homedir(), ".config", "novadesk")) {
  let email = "";
  let planTier = "";
  try {
    const loginsPath = path.join(novadeskConfigDir, "logins.json");
    const logins = JSON.parse(fs.readFileSync(loginsPath, "utf8"));
    if (Array.isArray(logins)) {
      const entry =
        logins.find((item) => item?.agent === "plugin:agy-cli" && item?.on !== false) ??
        logins.find((item) => item?.agent === "plugin:agy-cli");
      if (entry) {
        if (asText(entry.user)) email = asText(entry.user);
        if (asText(entry.plan)) planTier = asText(entry.plan);
      }
    }
  } catch {
    // Optional metadata only
  }
  return { email, planTier };
}

export function classifyWindow(bucketId, windowField = "", resetInSeconds = null) {
  const combined = `${asText(windowField)} ${asText(bucketId)}`.toLowerCase();
  if (
    combined.includes("5h") ||
    combined.includes("5-hour") ||
    combined.includes("five_hour") ||
    combined.includes("five-hour") ||
    combined.includes("session") ||
    combined.includes("rolling")
  ) {
    return "fiveHour";
  }
  if (combined.includes("week") || combined.includes("7d") || combined.includes("7-day")) {
    return "weekly";
  }
  if (typeof resetInSeconds === "number" && Number.isFinite(resetInSeconds)) {
    if (resetInSeconds > 0 && resetInSeconds <= 6 * 3600) return "fiveHour";
    if (resetInSeconds > 24 * 3600 && resetInSeconds <= 8 * 24 * 3600) return "weekly";
  }
  return "other";
}

export function windowDurationSeconds(windowKind) {
  if (windowKind === "fiveHour") return FIVE_HOUR_SECONDS;
  if (windowKind === "weekly") return WEEKLY_SECONDS;
  return null;
}

function parseTimestampMs(raw) {
  if (raw == null || raw === "" || typeof raw === "boolean") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e11 ? raw * 1000 : raw;
    return ms >= MIN_VALID_TIMESTAMP_MS ? ms : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    const ms = num < 1e11 ? num * 1000 : num;
    return ms >= MIN_VALID_TIMESTAMP_MS ? ms : null;
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) && ms >= MIN_VALID_TIMESTAMP_MS ? ms : null;
}

export function computeSafeLine(windowKind, resetTimeMs, nowMs, isResetElapsed) {
  const duration = windowDurationSeconds(windowKind);
  if (isResetElapsed || resetTimeMs == null || duration == null) {
    return null;
  }

  const windowStartMs = resetTimeMs - duration * 1000;
  const elapsedSec = (nowMs - windowStartMs) / 1000;
  if (elapsedSec < 0) {
    return { fraction: 0, settling: windowKind === "fiveHour" };
  }

  if (windowKind === "fiveHour") {
    return {
      fraction: clamp01(elapsedSec / duration),
      settling: elapsedSec < duration * FIVE_HOUR_SETTLING_SHARE,
    };
  }
  if (windowKind === "weekly") {
    const dayIndex = Math.min(7, Math.floor(elapsedSec / 86400) + 1);
    return {
      fraction: clamp01(dayIndex / 7),
      settling: false,
    };
  }
  return null;
}

function bucketGroupInfo(bucketId, groupName = "") {
  const lower = `${asText(bucketId)} ${asText(groupName)}`.toLowerCase();
  if (lower.includes("gemini")) {
    return { family: "gemini", zh: "Gemini", en: "Gemini" };
  }
  if (lower.includes("3p") || lower.includes("third") || (lower.includes("claude") && lower.includes("gpt"))) {
    return { family: "3p", zh: "第三方模型 (Claude / GPT)", en: "3P Models (Claude / GPT)" };
  }
  if (lower.includes("claude")) {
    return { family: "3p", zh: "Claude", en: "Claude" };
  }
  if (lower.includes("gpt")) {
    return { family: "3p", zh: "GPT", en: "GPT" };
  }
  const clean = asText(groupName) || asText(bucketId)
    .replace(/-5h$/i, "")
    .replace(/-weekly$/i, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return { family: "other", zh: clean || bucketId, en: clean || bucketId };
}

export function evaluateQuotaSnapshot(snapshot, nowMs = Date.now(), staleThresholdSec = STALE_THRESHOLD_SECONDS) {
  if (!snapshot || typeof snapshot !== "object") {
    return {
      hasSnapshot: false,
      source: null,
      buckets: [],
      primaryFiveHour: null,
      primaryWeekly: null,
      snapshotCapturedAt: null,
      isStale: true,
      staleAgeSeconds: null,
      activeModelName: null,
      contextWindow: null,
      conversationTitle: null,
      agentState: null,
      planTier: null,
      email: null,
      sessionCostUSD: null,
    };
  }

  const capturedAtMs = parseTimestampMs(snapshot._captured_at ?? snapshot.capturedAt) ?? nowMs;
  const staleAgeSeconds = Math.max(0, (nowMs - capturedAtMs) / 1000);
  const isStale = staleAgeSeconds > staleThresholdSec;

  const quotaMap = snapshot.quota && typeof snapshot.quota === "object" ? snapshot.quota : {};
  const buckets = [];

  for (const [bucketId, raw] of Object.entries(quotaMap)) {
    if (!raw || typeof raw !== "object") continue;
    const windowKind = classifyWindow(bucketId, raw.window, raw.reset_in_seconds);
    let resetTimeMs = parseTimestampMs(raw.reset_time ?? raw.resetTime);
    if (resetTimeMs == null && typeof raw.reset_in_seconds === "number" && raw.reset_in_seconds > 0) {
      resetTimeMs = capturedAtMs + raw.reset_in_seconds * 1000;
    }

    let remainingSecondsUntilReset = null;
    let isResetElapsed = false;
    if (resetTimeMs != null) {
      const deltaSec = (resetTimeMs - nowMs) / 1000;
      isResetElapsed = deltaSec <= 0;
      remainingSecondsUntilReset = Math.max(0, deltaSec);
    }

    const rawRemaining = clamp01(raw.remaining_fraction ?? raw.remainingFraction ?? 1);
    const remainingFraction = isResetElapsed ? 1 : rawRemaining;
    const usedFraction = isResetElapsed ? 0 : clamp01(1 - rawRemaining);
    const usedPercentageInt = Math.floor(clamp01(usedFraction) * 100 + 1e-9);
    const remainingPercentageInt = Math.max(0, 100 - usedPercentageInt);

    const pace = computeSafeLine(windowKind, resetTimeMs, nowMs, isResetElapsed);
    const safeLineFraction = pace ? pace.fraction : null;
    const safeLinePercentageInt =
      safeLineFraction != null ? Math.floor(clamp01(safeLineFraction) * 100 + 1e-9) : null;
    const isPaceSettling = pace ? pace.settling : false;
    const isOverPace =
      !isPaceSettling &&
      !isResetElapsed &&
      safeLinePercentageInt != null &&
      usedPercentageInt > safeLinePercentageInt;

    const groupInfo = bucketGroupInfo(bucketId, raw.group_name);
    const displayNameZh =
      windowKind === "fiveHour"
        ? `5 小时 · ${groupInfo.zh}`
        : windowKind === "weekly"
          ? `本周 · ${groupInfo.zh}`
          : groupInfo.zh;
    const displayNameEn =
      windowKind === "fiveHour"
        ? `5-Hour · ${groupInfo.en}`
        : windowKind === "weekly"
          ? `Weekly · ${groupInfo.en}`
          : groupInfo.en;

    buckets.push({
      bucketId,
      family: groupInfo.family,
      groupName: groupInfo.zh,
      groupNameEn: groupInfo.en,
      displayName: displayNameZh,
      displayNameEn,
      description: asText(raw.description) || null,
      modelsNote: asText(raw.group_description) || null,
      windowKind,
      usedFraction,
      remainingFraction,
      usedPercentageInt,
      remainingPercentageInt,
      safeLineFraction,
      safeLinePercentageInt,
      isPaceSettling,
      isOverPace,
      resetTime: resetTimeMs != null ? new Date(resetTimeMs).toISOString() : null,
      resetTimeMs,
      remainingSecondsUntilReset,
      isResetElapsed,
      isDisabled: Boolean(raw.disabled),
    });
  }

  const kindOrder = { fiveHour: 0, weekly: 1, other: 2 };
  buckets.sort((a, b) => {
    const ka = kindOrder[a.windowKind] ?? 2;
    const kb = kindOrder[b.windowKind] ?? 2;
    if (ka !== kb) return ka - kb;
    const aGem = a.bucketId.toLowerCase().includes("gemini") ? 0 : 1;
    const bGem = b.bucketId.toLowerCase().includes("gemini") ? 0 : 1;
    if (aGem !== bGem) return aGem - bGem;
    return a.bucketId.localeCompare(b.bucketId);
  });

  const primaryFiveHour =
    buckets.find((b) => b.windowKind === "fiveHour" && !b.isDisabled) ??
    buckets.find((b) => b.windowKind === "fiveHour") ??
    null;
  const primaryWeekly =
    buckets.find((b) => b.windowKind === "weekly" && !b.isDisabled) ??
    buckets.find((b) => b.windowKind === "weekly") ??
    null;

  return {
    hasSnapshot: true,
    source: snapshot._source || "snapshot",
    buckets,
    primaryFiveHour,
    primaryWeekly,
    snapshotCapturedAt: new Date(capturedAtMs).toISOString(),
    snapshotCapturedAtMs: capturedAtMs,
    isStale,
    staleAgeSeconds,
    activeModelName: snapshot.model?.display_name || snapshot.model?.id || null,
    contextWindow: snapshot.context_window || null,
    conversationTitle: snapshot.conversation_title || null,
    agentState: snapshot.agent_state || null,
    planTier: snapshot.plan_tier || null,
    email: snapshot.email || null,
    sessionCostUSD: snapshot.cost?.total_usd ?? null,
  };
}

function extractJsonObject(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function classifyCliFailure(output) {
  const text = String(output || "");
  if (
    /not (?:logged|signed) in|unauthenticated|authentication required|login required|please (?:log|sign) in|invalid_grant|token has been expired or revoked/i.test(
      text,
    )
  ) {
    return {
      code: "auth_required",
      message: "Antigravity CLI 登录态已失效，请在终端运行 agy 重新登录。",
      messageEn: "Antigravity CLI session expired. Run `agy` in terminal to sign in again.",
    };
  }
  if (/valid license|\(#3501\)|eligibility check failed|not eligible|unsupported (?:country|region)/i.test(text)) {
    return {
      code: "ineligible",
      message: "Google 拒绝了当前账号的 Antigravity 额度查询，请检查账号资格或代理地区。",
      messageEn: "Antigravity quota query was rejected. Check account eligibility or proxy region.",
    };
  }
  if (/timeout|timed out|deadline exceeded|no such host|connection (?:refused|reset)|eof|network|proxy|tls|ssl/i.test(text)) {
    return {
      code: "network",
      message: "官方额度查询网络超时或代理连接失败，请稍后重试。",
      messageEn: "Official quota query timed out or failed due to network/proxy issues.",
    };
  }
  return {
    code: "failed",
    message: "无法从 agy CLI 读取官方配额，请在终端执行 agy-real -p /usage 检查状态。",
    messageEn: "Failed to read quota from agy CLI. Check `agy-real -p /usage` in terminal.",
  };
}

/**
 * Converts `agy-real -p /usage --output-format json` payload into unified StatusLineSnapshot format.
 */
export function parseAgyUsageCliToSnapshot(input, { nowMs = Date.now(), accountMeta = {} } = {}) {
  const report = typeof input === "string" ? extractJsonObject(input) : input;
  if (!report || typeof report !== "object") {
    throw Object.assign(new Error("Invalid JSON output from agy CLI"), {
      classified: classifyCliFailure(String(input || "")),
    });
  }
  if (report.status !== "SUCCESS" || report.command?.name !== "usage") {
    const errText = asText(report.error) || asText(report.response);
    throw Object.assign(new Error(errText || "agy /usage failed"), {
      classified: classifyCliFailure(errText),
    });
  }

  const rawGroups = Array.isArray(report.command?.data?.groups) ? report.command.data.groups : [];
  const quota = {};

  for (const group of rawGroups) {
    if (!group || typeof group !== "object") continue;
    const groupName = asText(group.displayName ?? group.display_name ?? group.name);
    const groupDescription = asText(group.description);
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];

    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== "object") continue;
      const id = asText(bucket.bucketId ?? bucket.bucket_id ?? bucket.id);
      if (!id) continue;
      const remainingObj = bucket.remaining;
      const fraction =
        bucket.remainingFraction ??
        bucket.remaining_fraction ??
        remainingObj?.remainingFraction ??
        remainingObj?.remaining_fraction ??
        (remainingObj?.case === "remainingFraction" ? remainingObj.value : undefined);

      if (typeof fraction !== "number" || !Number.isFinite(fraction)) continue;

      quota[id] = {
        remaining_fraction: clamp01(fraction),
        reset_time: bucket.resetTime ?? bucket.reset_time ?? null,
        window: bucket.window ?? null,
        disabled: Boolean(bucket.disabled),
        description: asText(bucket.description) || null,
        group_name: groupName || null,
        group_description: groupDescription || null,
      };
    }
  }

  if (Object.keys(quota).length === 0) {
    throw Object.assign(new Error("No quota buckets returned"), {
      classified: {
        code: "empty",
        message: "Antigravity 暂未返回可用配额窗口（请确认已登录个人账号且未被网关接管）。",
        messageEn: "No quota buckets returned by agy CLI.",
      },
    });
  }

  return {
    quota,
    email: asText(accountMeta.email) || null,
    plan_tier: asText(accountMeta.planTier) || null,
    _captured_at: new Date(nowMs).toISOString(),
    _source: "agy-cli",
  };
}

export async function runAgyUsageCli(
  bin,
  { timeoutMs = DEFAULT_CLI_TIMEOUT_MS, env = process.env, accountMeta } = {},
) {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "novadesk-agy-usage-"));
  let child;
  try {
    await fsp.chmod(tempDir, 0o700);
    const blocker = path.join(tempDir, "open");
    await fsp.writeFile(blocker, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
    await fsp.writeFile(path.join(tempDir, "xdg-open"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });

    const childEnv = {
      ...env,
      PATH: `${tempDir}${path.delimiter}${env.PATH || "/usr/bin:/bin"}`,
      BROWSER: blocker,
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    };

    const timeoutSec = Math.max(5, Math.ceil(timeoutMs / 1000));
    const args = ["-p", "/usage", "--output-format", "json", "--print-timeout", `${timeoutSec}s`];

    const outcome = await new Promise((resolve, reject) => {
      let settled = false;
      let bytes = 0;
      const stdout = [];
      const stderr = [];
      let timer;

      const killTree = () => {
        if (!child?.pid) return;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          try {
            child.kill("SIGKILL");
          } catch {}
        }
      };

      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err || child?.exitCode === null) killTree();
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        if (err) reject(err);
        else resolve(value);
      };

      try {
        child = spawn(bin, args, {
          cwd: tempDir,
          env: childEnv,
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        finish(error);
        return;
      }

      timer = setTimeout(() => {
        finish(
          Object.assign(new Error("agy /usage timeout"), {
            classified: classifyCliFailure("timeout"),
          }),
        );
      }, timeoutMs);
      timer.unref?.();

      const collect = (chunks) => (chunk) => {
        if (settled) return;
        bytes += chunk.length;
        if (bytes > MAX_OUTPUT_BYTES) {
          finish(new Error("agy output too large"));
          return;
        }
        chunks.push(chunk);
      };

      child.stdout.on("data", collect(stdout));
      child.stderr.on("data", collect(stderr));
      child.on("error", (err) => finish(err));
      child.on("close", (code) => {
        finish(null, {
          code,
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
        });
      });
    });

    if (outcome.code !== 0) {
      const parsed = extractJsonObject(outcome.stdout);
      const errText = asText(parsed?.error) || asText(parsed?.response) || `${outcome.stderr}\n${outcome.stdout}`;
      throw Object.assign(new Error(errText || "agy exited non-zero"), {
        classified: classifyCliFailure(errText),
      });
    }

    return parseAgyUsageCliToSnapshot(outcome.stdout, {
      accountMeta: accountMeta ?? readAccountMeta(),
    });
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function loadSnapshotFile(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    if (!parsed._captured_at && !parsed.capturedAt) {
      parsed._captured_at = stat.mtime.toISOString();
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveSnapshotFile(filePath, snapshot) {
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Non-fatal cache write failure
  }
}

/**
 * Picks the freshest snapshot between statusLine bridge snapshot and CLI cached snapshot,
 * enriching metadata (email, plan_tier, context_window) from whichever side has it.
 */
export function loadMergedBestSnapshot({
  bridgeSnapshotPath = defaultBridgeSnapshotPath(),
  cachedSnapshotPath = defaultCachedSnapshotPath(),
  accountMeta = readAccountMeta(),
} = {}) {
  const bridge = loadSnapshotFile(bridgeSnapshotPath);
  const cached = loadSnapshotFile(cachedSnapshotPath);

  if (!bridge && !cached) return null;

  const bridgeTs = bridge ? parseTimestampMs(bridge._captured_at ?? bridge.capturedAt) ?? 0 : -1;
  const cachedTs = cached ? parseTimestampMs(cached._captured_at ?? cached.capturedAt) ?? 0 : -1;

  const primary = bridgeTs >= cachedTs ? bridge : cached;
  const secondary = bridgeTs >= cachedTs ? cached : bridge;

  return {
    ...secondary,
    ...primary,
    quota: primary.quota && Object.keys(primary.quota).length > 0 ? primary.quota : secondary?.quota || {},
    email: primary.email || secondary?.email || accountMeta.email || null,
    plan_tier: primary.plan_tier || secondary?.plan_tier || accountMeta.planTier || null,
    context_window: primary.context_window || secondary?.context_window || null,
    model: primary.model || secondary?.model || null,
    _source: primary === bridge ? "statusline-bridge" : primary._source || "agy-cli",
    _captured_at: primary._captured_at || primary.capturedAt || new Date().toISOString(),
  };
}

// --- Optional statusLine Bridge Installer (safe chained wrapper, matching StatusLineBridgeInstaller.swift) ---

function shellSingleQuote(value) {
  return `'${String(value).replace(/'/g, `'\"'\"'`)}'`;
}

export function createStatusLineBridge(cliConfigDir = defaultCLIConfigDir()) {
  const settingsPath = path.join(cliConfigDir, "settings.json");
  const backupPath = path.join(cliConfigDir, "settings.json.usage-monitor.bak");
  const scriptPath = path.join(cliConfigDir, "usage-monitor-statusline.sh");
  const snapshotPath = path.join(cliConfigDir, "usage-monitor-snapshot.json");
  const metadataPath = path.join(cliConfigDir, "usage-monitor-bridge.json");

  function expandTilde(p) {
    if (typeof p !== "string") return "";
    if (p === "~") return os.homedir();
    if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
    return p;
  }

  function readSettings() {
    if (!fs.existsSync(settingsPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("settings.json 根节点必须是 JSON 对象");
    }
    return parsed;
  }

  function writeJsonAtomic(target, obj) {
    const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, target);
  }

  function readMeta() {
    try {
      return JSON.parse(fs.readFileSync(metadataPath, "utf8"));
    } catch {
      return null;
    }
  }

  function status() {
    try {
      const root = readSettings();
      const cmd = root?.statusLine?.command;
      if (!cmd) return { state: "not_installed", installed: false, existingCommand: null };
      if (expandTilde(cmd) === scriptPath || cmd === scriptPath) {
        const meta = readMeta();
        if (meta?.previousCommand) {
          return { state: "installed_chained", installed: true, originalCommand: meta.previousCommand };
        }
        return { state: "installed_direct", installed: true };
      }
      return { state: "not_installed", installed: false, existingCommand: cmd };
    } catch {
      return { state: "not_installed", installed: false, existingCommand: null };
    }
  }

  function install() {
    fs.mkdirSync(cliConfigDir, { recursive: true, mode: 0o700 });
    let root = {};
    if (fs.existsSync(settingsPath)) {
      root = readSettings();
      fs.copyFileSync(settingsPath, backupPath);
    }

    const existing = root.statusLine && typeof root.statusLine === "object" ? root.statusLine : null;
    const existingCommand = existing?.command || null;
    let chainedCommand = null;

    if (existingCommand && expandTilde(existingCommand) === scriptPath) {
      chainedCommand = readMeta()?.previousCommand || null;
    } else {
      writeJsonAtomic(metadataPath, {
        hadPreviousStatusLine: Boolean(existing),
        previousCommand: existingCommand,
        previousType: existing?.type ?? null,
        previousPadding: existing?.padding ?? null,
        previousEnabled: existing?.enabled ?? null,
        previousStackWithDefault: existing?.stack_with_default ?? null,
      });
      chainedCommand = existingCommand;
    }

    const lines = [
      "#!/bin/sh",
      "# Managed by novadesk-antigravity-usage (safe statusLine bridge; always exits 0).",
      "umask 077",
      `SNAPSHOT=${shellSingleQuote(snapshotPath)}`,
      'TMP_FILE=$(/usr/bin/mktemp "${SNAPSHOT}.tmp.XXXXXX" 2>/dev/null) || TMP_FILE=""',
      'if [ -n "$TMP_FILE" ] && cat > "$TMP_FILE" 2>/dev/null; then',
    ];
    if (chainedCommand) {
      lines.push(`    /bin/sh -c ${shellSingleQuote(chainedCommand)} < "$TMP_FILE" || true`);
    }
    lines.push('    mv -f "$TMP_FILE" "$SNAPSHOT" 2>/dev/null || rm -f "$TMP_FILE" 2>/dev/null || true');
    lines.push('elif [ -n "$TMP_FILE" ]; then');
    lines.push('    rm -f "$TMP_FILE" 2>/dev/null || true');
    lines.push("fi");
    lines.push("exit 0");

    const tmpScript = `${scriptPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpScript, lines.join("\n") + "\n", { mode: 0o700 });
    fs.renameSync(tmpScript, scriptPath);

    const nextStatusLine = {
      type: "command",
      command: scriptPath,
      enabled: true,
    };
    if (typeof existing?.padding === "number") nextStatusLine.padding = existing.padding;
    if (chainedCommand) {
      if (typeof existing?.stack_with_default === "boolean") {
        nextStatusLine.stack_with_default = existing.stack_with_default;
      }
    } else {
      nextStatusLine.stack_with_default = true;
    }

    root.statusLine = nextStatusLine;
    writeJsonAtomic(settingsPath, root);
    return status();
  }

  function uninstall() {
    if (fs.existsSync(settingsPath)) {
      const root = readSettings();
      const meta = readMeta();
      if (meta) {
        if (meta.hadPreviousStatusLine) {
          const restored = {};
          if (meta.previousCommand != null) restored.command = meta.previousCommand;
          if (meta.previousType != null) restored.type = meta.previousType;
          if (meta.previousPadding != null) restored.padding = meta.previousPadding;
          if (meta.previousEnabled != null) restored.enabled = meta.previousEnabled;
          if (meta.previousStackWithDefault != null) restored.stack_with_default = meta.previousStackWithDefault;
          root.statusLine = restored;
        } else {
          delete root.statusLine;
        }
        writeJsonAtomic(settingsPath, root);
      } else if (root?.statusLine?.command && expandTilde(root.statusLine.command) === scriptPath) {
        delete root.statusLine;
        writeJsonAtomic(settingsPath, root);
      }
    }
    try { fs.unlinkSync(scriptPath); } catch {}
    try { fs.unlinkSync(metadataPath); } catch {}
    return status();
  }

  return { status, install, uninstall, snapshotPath };
}
