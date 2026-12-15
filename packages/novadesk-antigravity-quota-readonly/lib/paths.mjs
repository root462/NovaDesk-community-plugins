import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const APP_DIR_NAME = "novadesk-antigravity-quota-readonly";

export function getCacheDir(env = process.env, platform = process.platform) {
  if (env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_CACHE_DIR) {
    return path.resolve(env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_CACHE_DIR);
  }
  const home = os.homedir();
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return path.join(base, APP_DIR_NAME);
  }
  const base = env.XDG_CACHE_HOME || path.join(home, ".cache");
  return path.join(base, APP_DIR_NAME);
}

export function getCacheFile(env = process.env, platform = process.platform) {
  return path.join(getCacheDir(env, platform), "quota-cache.json");
}

export function getWrapperStateFile(env = process.env, platform = process.platform) {
  return path.join(getCacheDir(env, platform), "wrapper-state.json");
}

export function getHookDir(env = process.env, platform = process.platform) {
  if (env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_CACHE_DIR || platform === "win32") {
    return path.join(getCacheDir(env, platform), "hook");
  }
  return path.join(env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), APP_DIR_NAME, "hook");
}

export function getAgySettingsFile(env = process.env) {
  if (env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH) {
    return path.resolve(env.NOVADESK_ANTIGRAVITY_QUOTA_READONLY_SETTINGS_PATH);
  }
  return path.join(os.homedir(), ".gemini", "antigravity-cli", "settings.json");
}

export function isWsl(env = process.env, platform = process.platform) {
  if (platform !== "linux") return false;
  if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) return true;
  try {
    return fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export function findAgyBinary(env = process.env, platform = process.platform) {
  const candidates = [];
  if (env.ANTIGRAVITY_CLI_PATH) candidates.push(env.ANTIGRAVITY_CLI_PATH);

  const pathEnv = env.PATH || "";
  const sep = platform === "win32" ? ";" : ":";
  const binNames = platform === "win32" ? ["agy.exe", "agy.cmd", "agy"] : ["agy"];

  for (const dir of pathEnv.split(sep).filter(Boolean)) {
    for (const name of binNames) {
      candidates.push(path.join(dir, name));
    }
  }

  const home = os.homedir();
  if (platform === "win32") {
    const localApp = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    candidates.push(path.join(localApp, "agy", "bin", "agy.exe"));
    candidates.push(path.join(home, ".local", "bin", "agy.exe"));
  } else {
    candidates.push(path.join(home, ".local", "bin", "agy"));
    candidates.push("/opt/homebrew/bin/agy");
    candidates.push("/usr/local/bin/agy");
  }

  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
        return p;
      }
    } catch {
      // ignore unreadable entries
    }
  }
  return null;
}
