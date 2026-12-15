import fs from "node:fs";
import path from "node:path";
import { homeOf } from "./discover.js";

const DEFAULT_PORT = 3425;

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function hasNovaDeskFiles(dir) {
  return ["providers.json", "logins.json", "settings.json"].some((name) => isFile(path.join(dir, name)));
}

// 安装版 NovaDesk 的配置在 ~/.config/novadesk，或 $XDG_CONFIG_HOME/novadesk。
// 便携版在可执行文件旁边的 data/（有 .portable，或 data 里已有 NovaDesk 自己的文件且不在下载目录一类的共享位置）。
export function novadeskDir(env = process.env, bin = "") {
  if (bin && isFile(bin)) {
    let exe = bin;
    try {
      exe = fs.realpathSync(bin);
    } catch {
      // 用原路径。
    }
    const base = path.dirname(exe);
    const data = path.join(base, "data");
    if (isFile(path.join(base, ".portable"))) return data;
    if (isDir(data) && hasNovaDeskFiles(data) && !sharedDir(base, env)) return data;
  }
  if (env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)) {
    return path.join(env.XDG_CONFIG_HOME, "novadesk");
  }
  return path.join(homeOf(env), ".config", "novadesk");
}

function sharedDir(dir, env) {
  const home = homeOf(env);
  const banned = [
    home,
    path.join(home, "Downloads"),
    path.join(home, "Desktop"),
    path.join(home, "Documents"),
    "/Applications",
    path.join(home, "Applications"),
  ];
  const cur = path.resolve(dir);
  return banned.some((d) => path.resolve(d) === cur);
}

export function usageLogPath(env = process.env, bin = "") {
  if (env.ORCA_AGY_USAGE_LOG) return env.ORCA_AGY_USAGE_LOG;
  return path.join(novadeskDir(env, bin), "usage.jsonl");
}

export function stopFilePath(env = process.env) {
  if (env.ORCA_AGY_USAGE_STOP) return env.ORCA_AGY_USAGE_STOP;
  const base = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(homeOf(env), ".config");
  return path.join(base, "orca-agy-usage", "stopped");
}

export function settingsPort(env = process.env, bin = "") {
  const file = path.join(novadeskDir(env, bin), "settings.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const port = parsed.port;
    if (port === 0 || port == null) return DEFAULT_PORT;
    if (Number.isInteger(port) && port >= 1024 && port <= 65535) return port;
  } catch {
    // 没有 settings 就用默认端口。
  }
  return DEFAULT_PORT;
}

export function gatewayBase(env = process.env, bin = "") {
  if (env.ORCA_AGY_USAGE_URL) return String(env.ORCA_AGY_USAGE_URL).replace(/\/$/, "");
  const raw = env.NOVADESK_ADDR || `127.0.0.1:${settingsPort(env, bin)}`;
  return `http://${hostPort(raw)}`;
}

function hostPort(raw) {
  let value = String(raw).trim();
  if (value.startsWith("http://") || value.startsWith("https://")) {
    const url = new URL(value);
    let host = url.hostname;
    if (host === "0.0.0.0" || host === "::") host = "127.0.0.1";
    return `${host}:${url.port || DEFAULT_PORT}`;
  }
  const idx = value.lastIndexOf(":");
  if (idx <= 0) return `127.0.0.1:${DEFAULT_PORT}`;
  let host = value.slice(0, idx);
  const port = value.slice(idx + 1);
  if (host === "0.0.0.0" || host === "::" || host === "") host = "127.0.0.1";
  return `${host}:${port || DEFAULT_PORT}`;
}
