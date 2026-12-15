// Shared by the NovaDesk plugin, its gateway hooks and its tests.
// Talks only to the local rage daemon on 127.0.0.1. No external requests.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WINDOWS = process.platform === "win32";

export function appDataDir() {
  if (WINDOWS) {
    return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AIRageMonitor");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "AIRageMonitor");
  }
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "AIRageMonitor");
}

export function databasePath() {
  return process.env.RAGE_DB || join(appDataDir(), "rage.sqlite");
}

export function runtimeFile() {
  return join(dirname(databasePath()), "runtime.json");
}

export function readRuntime() {
  try {
    const value = JSON.parse(readFileSync(runtimeFile(), "utf8"));
    if (!Number.isInteger(value?.port) || typeof value?.token !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export function runtimeFromEnv(env = process.env) {
  const raw = String(env.RAGE_API_URL || "").trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("RAGE_API_URL 不是合法 URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("RAGE_API_URL 只支持 http:// 或 https://");
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new Error("RAGE_API_URL 只写到 origin，例如 http://rage:8787");
  }
  const token = String(env.RAGE_API_TOKEN || "").trim();
  if (!token) throw new Error("设置了 RAGE_API_URL 时必须同时设置 RAGE_API_TOKEN");
  return { baseUrl: parsed.origin, token, remote: true };
}

function runtimeBase(runtime) {
  return runtime.baseUrl || `http://127.0.0.1:${runtime.port}`;
}

export async function healthy(runtime) {
  try {
    const response = await fetch(`${runtimeBase(runtime)}/health`, {
      signal: AbortSignal.timeout(700),
    });
    return response.ok;
  } catch {
    return false;
  }
}

let pending = null;

export function ensureDaemon() {
  if (pending) return pending;
  pending = (async () => {
    const remote = runtimeFromEnv();
    if (remote) {
      if (await healthy(remote)) return remote;
      throw new Error(`RAGE_API_URL 不可达：${remote.baseUrl}`);
    }
    const current = readRuntime();
    if (current && (await healthy(current))) return current;
    startDaemon();
    for (let attempt = 0; attempt < 40; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const runtime = readRuntime();
      if (runtime && (await healthy(runtime))) return runtime;
    }
    throw new Error(`本地服务没有启动。先运行 rage serve，或安装桌面版 / 从 https://github.com/sabercomo/ai-rage-monitor 安装核心。runtime=${runtimeFile()}`);
  })().finally(() => {
    pending = null;
  });
  return pending;
}

function startDaemon() {
  const directory = dirname(databasePath());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const candidates = [
    process.env.RAGE_BIN,
    join(homedir(), ".local", "bin", WINDOWS ? "rage.exe" : "rage"),
    "/opt/homebrew/bin/rage",
    "/usr/local/bin/rage",
    WINDOWS ? "rage.exe" : "rage",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate !== "rage" && candidate !== "rage.exe" && !existsSync(candidate)) continue;
    if (candidate === "rage" || candidate === "rage.exe") {
      if (!commandWorks(candidate, ["--help"])) continue;
    }
    if (launch(candidate, ["serve", "--db", databasePath()], {})) return;
  }

  const source = process.env.RAGE_HOME || join(dirname(fileURLToPath(import.meta.url)), "..");
  const env = { ...process.env };
  if (existsSync(join(source, "src", "rage"))) {
    env.PYTHONPATH = [join(source, "src"), env.PYTHONPATH].filter(Boolean).join(":");
  }
  const python = WINDOWS ? "python" : "python3";
  launch(python, ["-m", "rage", "serve", "--db", databasePath()], env);
}

function commandWorks(command, args) {
  try {
    const result = spawnSync(command, args, {
      stdio: "ignore",
      windowsHide: true,
      timeout: 2500,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

function launch(command, args, env) {
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, ...env },
    });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export async function api(path, { method = "GET", query = {}, body, timeout = 8000 } = {}) {
  const runtime = await ensureDaemon();
  const url = new URL(path, `${runtimeBase(runtime)}/`);
  url.searchParams.set("token", runtime.token);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    method,
    headers: {
      "X-Rage-Token": runtime.token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = { error: text };
  }
  if (!response.ok) {
    throw new Error(value?.error || `rage daemon HTTP ${response.status}`);
  }
  return value;
}

export function writeSnapshot(file, payload) {
  mkdirSync(dirname(file), { recursive: true });
  const text = `/* AI Rage Monitor 快照：只有摘要和片段，没有完整对话 */\nglobalThis.RAGE = ${JSON.stringify(payload)};\n`;
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600 });
  renameSync(temporary, file);
}

export function snapshotFrom(summary, status) {
  return {
    generated: new Date().toISOString(),
    ok: true,
    index: Math.round(Number(summary?.index) || 0),
    index_mode: summary?.index_mode || "absolute",
    latest_week: summary?.latest_week || null,
    latest_week_rate: Number(summary?.latest_week_rate) || 0,
    baseline: Number(summary?.baseline) || 0,
    events: Number(summary?.events) || 0,
    human_messages: Number(summary?.human_messages) || 0,
    rate: Number(summary?.rate) || 0,
    today_events: Number(summary?.today_events) || 0,
    last_hour_events: Number(summary?.last_hour_events) || 0,
    sparkline: Array.isArray(summary?.sparkline) ? summary.sparkline : [],
    models: (summary?.models || []).slice(0, 3).map((item) => ({
      model: item.model,
      rate: Number(item.rate) || 0,
      messages: Number(item.messages) || 0,
      min_met: Boolean(item.min_met),
      source_label: item.source_label,
      trigger: item.trigger,
    })),
    latest_case: summary?.latest_case
      ? {
          id: summary.latest_case.id,
          ts: summary.latest_case.ts,
          model: summary.latest_case.model,
          source_label: summary.latest_case.source_label,
          score: Number(summary.latest_case.score) || 0,
          excerpt: String(summary.latest_case.excerpt || "")
            .replace(/\*\*/g, "")
            .replace(/`/g, "")
            .replace(/\s+/g, " ")
            .trim(),
        }
      : null,
    sources: (summary?.sources || []).map((item) => item.label),
    scan: status?.last_scan
      ? { finished_at: status.last_scan.finished_at, started_at: status.last_scan.started_at }
      : null,
  };
}
