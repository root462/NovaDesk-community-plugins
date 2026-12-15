import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prepareQuotaCache } from "./cache.mjs";
import { getAgySettingsFile, getHookDir, getWrapperStateFile } from "./paths.mjs";

export function resolveCacheLocation(value, platform = process.platform, home = os.homedir()) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input || input.includes("\0") || /^[\\/]{2}/.test(input)) return null;
  const windows = platform === "win32";
  const fsPath = windows ? path.win32 : path.posix;
  const expanded = /^~(?:[\\/]|$)/.test(input) ? fsPath.join(home, input.slice(2)) : input;
  // A drive path is local to Windows. On Linux/WSL use the mounted POSIX path.
  if (windows ? !/^[a-z]:[\\/]/i.test(expanded) : !expanded.startsWith("/")) return null;
  if (windows && /[:*?<>|"\x00-\x1f]/.test(expanded.slice(2))) return null;
  if (windows && expanded.slice(3).split(/[\\/]/).some(part =>
    /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(part))) return null;
  return fsPath.normalize(expanded);
}

export function prepareCacheLocation(value) {
  const location = resolveCacheLocation(value);
  if (!location) return null;
  const stat = fs.lstatSync(location, { throwIfNoEntry: false });
  const directory = stat?.isDirectory() || (!stat &&
    (!/\.json$/i.test(location) || /[\\/]$/.test(location)));
  const file = directory ? path.join(location, "quota-cache.json") : location;
  if (!isCacheDestination(file)) return null;
  prepareQuotaCache(file);
  return file;
}

function isCacheDestination(file) {
  if (!file || !/\.json$/i.test(file)) return false;
  const insideHook = path.relative(getHookDir(), file);
  const outsideHook = path.isAbsolute(insideHook) || insideHook === ".." || insideHook.startsWith(`..${path.sep}`);
  return outsideHook && ![getAgySettingsFile(), getWrapperStateFile()]
    .some(protectedFile => path.relative(protectedFile, file) === "");
}

export function savedCacheLocation(auth) {
  const file = resolveCacheLocation(auth?.metadata?.quotaCacheFile);
  return isCacheDestination(file) ? file : null;
}
