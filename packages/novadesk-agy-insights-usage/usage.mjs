import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { COMPLIANCE } from "./compliance.mjs";

const WEEKLY_SPAN_SECONDS = 7 * 86400;
const FIVE_HOUR_SPAN_SECONDS = 5 * 3600;

export class AgyNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "AgyNotFoundError";
    this.code = "AGY_NOT_FOUND";
  }
}

function userHome() {
  return process.env?.HOME || process.env?.USERPROFILE || homedir();
}

export function defaultCachePath() {
  const xdg = process.env?.XDG_CONFIG_HOME;
  const base = xdg ? join(xdg, "novadesk") : join(userHome(), ".config", "novadesk");
  return join(base, "plugin-data", "novadesk-agy-insights-usage", "cache.json");
}

export function formatMissingCliMessage(platform = process.platform) {
  const installCmd =
    platform === "win32"
      ? "irm https://antigravity.google/cli/install.ps1 | iex"
      : "curl -fsSL https://antigravity.google/cli/install.sh | bash";
  const shellName = platform === "win32" ? "PowerShell" : "终端";
  return `未找到 agy CLI。请先在 ${shellName} 运行：${installCmd} ，然后运行 agy 完成登录，再点击「重试」。`;
}

export function resolveBinaryCandidates({
  platform = process.platform,
  env = process.env,
  home = userHome(),
  fileExists = existsSync,
} = {}) {
  const isWin = platform === "win32";
  const pathMod = isWin ? win32 : posix;
  const candidates = isWin ? ["agy.exe", "agy"] : ["agy"];

  if (isWin) {
    const localAppData = env?.LOCALAPPDATA || pathMod.join(home, "AppData", "Local");
    const officialWinBin = pathMod.join(localAppData, "agy", "bin", "agy.exe");
    if (fileExists(officialWinBin)) candidates.push(officialWinBin);
  }

  const localBin = pathMod.join(home, ".local", "bin", isWin ? "agy.exe" : "agy");
  if (fileExists(localBin)) candidates.push(localBin);

  return [...new Set(candidates)];
}

export function execOfficialAgyUsage({
  platform = process.platform,
  env = process.env,
  home = userHome(),
  fileExists = existsSync,
  runExecFile = execFile,
} = {}) {
  const candidates = resolveBinaryCandidates({ platform, env, home, fileExists });
  return new Promise((resolve, reject) => {
    const attempt = (index) => {
      const bin = candidates[index];
      runExecFile(
        bin,
        [...COMPLIANCE.allowedArgs],
        {
          shell: false,
          windowsHide: true,
          timeout: COMPLIANCE.execTimeoutMs,
          maxBuffer: COMPLIANCE.maxStdoutBytes,
        },
        (err, stdout, stderr) => {
          if (!err) {
            resolve(String(stdout || ""));
            return;
          }
          if (err.code === "ENOENT") {
            if (index + 1 < candidates.length) {
              attempt(index + 1);
              return;
            }
            reject(new AgyNotFoundError(formatMissingCliMessage(platform)));
            return;
          }
          const detail = String(stderr || err.message || "agy usage failed").trim().slice(0, 200);
          reject(new Error(`agy usage 执行失败：${detail}`));
        },
      );
    };
    attempt(0);
  });
}

export function parseAgyUsage(rawStdout) {
  let payload;
  try {
    payload = JSON.parse(rawStdout);
  } catch (err) {
    throw new Error(`agy usage 返回了无效 JSON：${err.message}`);
  }

  if (!payload || typeof payload !== "object") {
    throw new Error("agy usage 返回为空");
  }
  if (payload.status && payload.status !== "SUCCESS") {
    throw new Error(`agy usage 状态异常：${payload.status}`);
  }

  const groups = payload.command?.data?.groups;
  if (!Array.isArray(groups)) {
    throw new Error("agy usage 缺少 command.data.groups 字段");
  }

  return groups.map((group) => ({
    name: String(group?.name || "Unknown"),
    buckets: Array.isArray(group?.buckets)
      ? group.buckets.map((b) => {
          const raw = Number(b?.remaining_fraction);
          const remainingFraction = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
          return {
            id: String(b?.id || ""),
            name: String(b?.name || ""),
            window: String(b?.window || ""),
            remainingFraction,
            resetTime: typeof b?.reset_time === "string" && b.reset_time ? b.reset_time : null,
            disabled: Boolean(b?.disabled),
          };
        })
      : [],
  }));
}

function shortGroupName(name) {
  if (/gemini/i.test(name)) return "Gemini";
  if (/claude/i.test(name) && /gpt/i.test(name)) return "Claude & GPT";
  if (/claude/i.test(name)) return "Claude";
  return name.replace(/\s+models?$/i, "").trim() || name;
}

function windowMeta(bucket) {
  const w = bucket.window.toLowerCase();
  if (w === "weekly") return { label: "7天", span: WEEKLY_SPAN_SECONDS };
  if (w === "5h") return { label: "5小时", span: FIVE_HOUR_SPAN_SECONDS };
  return { label: bucket.window || bucket.name || "额度", span: undefined };
}

export function toNovaDeskUsage(groups) {
  const windows = [];
  for (const group of groups) {
    const prefix = shortGroupName(group.name);
    for (const bucket of group.buckets) {
      if (bucket.remainingFraction === null) continue;
      const meta = windowMeta(bucket);
      const used = Math.round((1 - bucket.remainingFraction) * 1000) / 10;
      const win = {
        name: bucket.disabled ? `${prefix} ${meta.label}（已停用）` : `${prefix} ${meta.label}`,
        used: Math.max(0, Math.min(100, used)),
      };
      if (bucket.resetTime) win.resetsAt = bucket.resetTime;
      if (meta.span) win.span = meta.span;
      windows.push(win);
    }
  }

  return {
    plan: "CLI",
    user: "本机 agy CLI",
    windows,
  };
}

function readDiskCache(cachePath) {
  if (!cachePath) return null;
  try {
    const data = JSON.parse(readFileSync(cachePath, "utf8"));
    if (
      data &&
      data.version === 1 &&
      Number.isFinite(data.fetchedAt) &&
      data.usage &&
      Array.isArray(data.usage.windows)
    ) {
      return { fetchedAt: data.fetchedAt, usage: data.usage };
    }
  } catch {}
  return null;
}

function writeDiskCache(cachePath, entry) {
  if (!cachePath) return;
  const tmp = `${cachePath}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(cachePath), { recursive: true, mode: 0o700 });
    writeFileSync(
      tmp,
      JSON.stringify({ version: 1, fetchedAt: entry.fetchedAt, usage: entry.usage }),
      { mode: 0o600 },
    );
    renameSync(tmp, cachePath);
  } catch {
    try {
      unlinkSync(tmp);
    } catch {}
  }
}

export function createUsageFetcher({
  execUsage = execOfficialAgyUsage,
  now = () => Date.now(),
  cachePath = defaultCachePath(),
} = {}) {
  let cached = readDiskCache(cachePath);
  let inFlight = null;
  let consecutiveFailures = 0;
  let backoffUntil = 0;
  let lastError = null;

  function withStaleNote(usage, errorMessage) {
    return {
      ...usage,
      error: `${errorMessage}（显示上次缓存数据）`,
    };
  }

  async function runFreshFetch() {
    try {
      const stdout = await execUsage();
      const parsed = parseAgyUsage(stdout);
      const usage = toNovaDeskUsage(parsed);
      const fetchedAt = now();
      cached = { fetchedAt, usage };
      consecutiveFailures = 0;
      backoffUntil = 0;
      lastError = null;
      writeDiskCache(cachePath, cached);
      return usage;
    } catch (err) {
      lastError = err?.message || "读取 agy usage 失败";
      if (err?.code !== "AGY_NOT_FOUND") {
        consecutiveFailures += 1;
        const delay = Math.min(
          COMPLIANCE.errorBackoffBaseMs * 2 ** (consecutiveFailures - 1),
          COMPLIANCE.errorBackoffMaxMs,
        );
        backoffUntil = now() + delay;
      }
      if (cached) return withStaleNote(cached.usage, lastError);
      return { windows: [], error: lastError };
    }
  }

  return {
    async getUsage() {
      const t = now();
      if (cached && t - cached.fetchedAt < COMPLIANCE.minRefreshIntervalMs) {
        return cached.usage;
      }
      if (t < backoffUntil) {
        if (cached) return withStaleNote(cached.usage, lastError || "冷却中");
        return { windows: [], error: lastError || "查询冷却中，稍后重试" };
      }
      if (!inFlight) {
        inFlight = runFreshFetch().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}
