import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { processAlive } from './proc.mjs';
import {
  studioDataDir,
  cleanStudio,
  hasStudioAssets,
  setStudioAssetHook
} from './studio-native.mjs';
import {
  getDataDir,
  cleanBackend,
  hasBackendAssets,
  setBackendAssetHook
} from './native.mjs';

export const PLUGIN_PACKAGE_NAME = 'novadesk-gemini-web';
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DETACHED_WORKER_PATH = fileURLToPath(new URL('./cleanup-detached.cjs', import.meta.url));

function normalizeComparePath(p, platform = process.platform) {
  let resolved = path.resolve(p);
  try {
    if (fs.existsSync(resolved)) resolved = fs.realpathSync(resolved);
  } catch {}
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isLocalPathSpec(spec) {
  return (
    spec.startsWith('/') ||
    spec.startsWith('./') ||
    spec.startsWith('../') ||
    spec.startsWith('file:') ||
    /^[a-zA-Z]:[\\/]/.test(spec)
  );
}

function resolvePathSpec(novadeskDir, spec) {
  if (spec.startsWith('file:')) {
    try {
      return fileURLToPath(spec);
    } catch {
      return null;
    }
  }
  return path.isAbsolute(spec) ? path.resolve(spec) : path.resolve(novadeskDir, spec);
}

function matchesPluginSpec(novadeskDir, rawSpec, pluginRoot = PLUGIN_ROOT) {
  if (typeof rawSpec !== 'string') return false;
  const spec = rawSpec.trim();
  if (!spec) return false;

  if (spec === PLUGIN_PACKAGE_NAME || spec.startsWith(`${PLUGIN_PACKAGE_NAME}@`)) {
    return true;
  }

  if (!isLocalPathSpec(spec)) {
    return /(?:^|[/:])novadesk-gemini-web(?:\.git)?(?:[#@/?].*)?$/.test(spec);
  }

  const target = resolvePathSpec(novadeskDir, spec);
  if (!target || !fs.existsSync(target)) return false;

  if (pluginRoot && normalizeComparePath(target) === normalizeComparePath(pluginRoot)) {
    return true;
  }

  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
    return pkg?.name === PLUGIN_PACKAGE_NAME;
  } catch {
    return false;
  }
}

// isPluginInNovaDesk checks whether novadesk-gemini-web is still listed in NovaDesk's plugins.json
// (including when disabled with "off": true). Returns:
//   - true  when the plugin is present in plugins.json
//   - false when plugins.json is valid and the plugin has been removed from it
//   - null  when plugins.json does not exist or cannot be parsed right now
export function isPluginInNovaDesk(novadeskDir, options = {}) {
  if (typeof novadeskDir !== 'string' || !novadeskDir.trim()) return null;
  const pluginsPath = path.join(novadeskDir, 'plugins.json');
  let raw;
  try {
    raw = fs.readFileSync(pluginsPath, 'utf8');
  } catch {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.plugins)) {
    return null;
  }

  const pluginRoot = options.pluginRoot ?? PLUGIN_ROOT;
  for (const item of parsed.plugins) {
    const spec = typeof item === 'string' ? item : item?.spec;
    if (matchesPluginSpec(novadeskDir, spec, pluginRoot)) {
      return true;
    }
  }

  return false;
}

export function hasDownloadedAssets(options = {}) {
  const studioDir = options.studioDir || studioDataDir();
  const webDir = options.webDir || getDataDir();
  return hasStudioAssets(studioDir) || hasBackendAssets(webDir);
}

// cleanDownloadedAssets stops and deletes downloaded local binaries, archives, and Camoufox
// for both AI Studio and Gemini Web while preserving user accounts, databases, and configs.
export async function cleanDownloadedAssets(options = {}) {
  const studioDir = options.studioDir || studioDataDir();
  const webDir = options.webDir || getDataDir();
  const platform = options.platform || process.platform;
  const fetchFn = options.fetchFn || globalThis.fetch;

  const [studio, web] = await Promise.all([
    cleanStudio({ dataDir: studioDir, platform, fetchFn }).catch(err => ({
      stopped: false,
      cleaned: false,
      removed: [],
      dataDir: studioDir,
      error: err.message
    })),
    cleanBackend({ dataDir: webDir, platform, fetchFn }).catch(err => ({
      stopped: false,
      cleaned: false,
      removed: [],
      dataDir: webDir,
      error: err.message
    }))
  ]);

  return { studio, web };
}

function watcherPidFilePath(novadeskDir) {
  const key = crypto.createHash('sha256').update(path.resolve(novadeskDir)).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `novadesk-gemini-web-cleanup-${key}.pid`);
}

const isProcessAlive = processAlive;

function readLiveWatcherPid(pidFile) {
  if (!pidFile) return null;
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (isProcessAlive(pid)) return pid;
  } catch {}
  return null;
}

export function spawnDetachedCleanup(config, spawnFn = spawn) {
  if (!fs.existsSync(DETACHED_WORKER_PATH)) return null;
  const child = spawnFn(process.execPath, [DETACHED_WORKER_PATH], {
    cwd: os.tmpdir(),
    env: {
      ...process.env,
      NOVADESK_CLEANUP_CFG: JSON.stringify(config)
    },
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.on?.('error', () => {});
  child.unref?.();
  return child;
}

export function ensureDetachedWatcher(options = {}) {
  const novadeskDir = options.novadeskDir;
  if (typeof novadeskDir !== 'string' || !novadeskDir.trim()) return null;
  const pluginRoot = options.pluginRoot ?? PLUGIN_ROOT;
  const studioDir = options.studioDir || studioDataDir();
  const webDir = options.webDir || getDataDir();
  const pollMs = options.pollMs ?? 2000;
  const spawnFn = options.spawnFn || spawn;

  if (!hasStudioAssets(studioDir) && !hasBackendAssets(webDir)) {
    return null;
  }

  const pidFile = options.pidFile || watcherPidFilePath(novadeskDir);
  const existingPid = readLiveWatcherPid(pidFile);
  if (existingPid) {
    return { pid: existingPid, pidFile, reused: true };
  }

  const child = spawnDetachedCleanup({
    novadeskDir: path.resolve(novadeskDir),
    pluginRoot,
    studioDir,
    webDir,
    pidFile,
    mode: 'watch',
    pollMs
  }, spawnFn);

  if (child?.pid) {
    try {
      fs.writeFileSync(pidFile, `${child.pid}\n`, { mode: 0o600 });
    } catch {}
  }

  return { pid: child?.pid ?? null, pidFile, reused: false };
}

const activeRegistrations = new Map();

export function isPluginRemovedInActiveNovaDesk() {
  for (const reg of activeRegistrations.values()) {
    if (isPluginInNovaDesk(reg.novadeskDir, { pluginRoot: reg.pluginRoot }) === false) {
      return true;
    }
  }
  return false;
}

// registerNovaDeskCleanup hooks NovaDesk's plugin lifecycle so removing novadesk-gemini-web from
// NovaDesk's plugins.json automatically stops and deletes downloaded local binaries and Camoufox.
export function registerNovaDeskCleanup(input, options = {}) {
  const novadeskDir = typeof input?.directory === 'string' ? input.directory.trim() : '';
  if (!novadeskDir) return null;

  const resolvedNovaDeskDir = path.resolve(novadeskDir);
  const pluginRoot = options.pluginRoot ?? PLUGIN_ROOT;
  if (isPluginInNovaDesk(resolvedNovaDeskDir, { pluginRoot }) !== true) {
    return null;
  }

  if (activeRegistrations.has(resolvedNovaDeskDir)) {
    const existing = activeRegistrations.get(resolvedNovaDeskDir);
    existing.ensureWatcher();
    return existing;
  }

  const studioDir = options.studioDir || studioDataDir();
  const webDir = options.webDir || getDataDir();
  const pollMs = options.pollMs ?? 2000;
  const spawnFn = options.spawnFn || spawn;
  const pidFile = options.pidFile || watcherPidFilePath(resolvedNovaDeskDir);

  let cleaned = false;
  let lastPid = null;
  let watcher = null;

  const ensureWatcher = () => {
    const state = isPluginInNovaDesk(resolvedNovaDeskDir, { pluginRoot });
    if (state === true) {
      cleaned = false;
    }
    if (cleaned || state === false) return null;
    const res = ensureDetachedWatcher({
      novadeskDir: resolvedNovaDeskDir,
      pluginRoot,
      studioDir,
      webDir,
      pollMs,
      pidFile,
      spawnFn
    });
    if (res?.pid) lastPid = res.pid;
    return res;
  };

  const triggerIfRemoved = () => {
    const state = isPluginInNovaDesk(resolvedNovaDeskDir, { pluginRoot });
    if (state === true) {
      if (cleaned) {
        cleaned = false;
        ensureWatcher();
      }
      return false;
    }
    if (state !== false || cleaned) return false;
    cleaned = true;
    // Rely on the detached worker instead of running in-process cleanup so an in-flight request in
    // the still-loaded host module cannot race with cleanup or leave cleaned permanently stuck.
    if (!readLiveWatcherPid(pidFile) && (hasStudioAssets(studioDir) || hasBackendAssets(webDir))) {
      const child = spawnDetachedCleanup({
        novadeskDir: resolvedNovaDeskDir,
        pluginRoot,
        studioDir,
        webDir,
        pidFile,
        mode: 'immediate'
      }, spawnFn);
      if (child?.pid) {
        lastPid = child.pid;
        try { fs.writeFileSync(pidFile, `${child.pid}\n`, { mode: 0o600 }); } catch {}
      }
    }
    return true;
  };

  try {
    watcher = fs.watch(resolvedNovaDeskDir, (_eventType, filename) => {
      if (!filename || filename === 'plugins.json') {
        triggerIfRemoved();
      }
    });
    watcher.on?.('error', () => {});
    watcher.unref?.();
  } catch {}

  const notifyAssetInstalled = () => {
    for (const reg of activeRegistrations.values()) {
      reg.ensureWatcher();
    }
  };
  setStudioAssetHook(notifyAssetInstalled);
  setBackendAssetHook(notifyAssetInstalled);
  ensureWatcher();

  const handle = {
    novadeskDir: resolvedNovaDeskDir,
    pluginRoot,
    pidFile,
    get pid() {
      const live = readLiveWatcherPid(pidFile);
      if (live) return live;
      return isProcessAlive(lastPid) ? lastPid : undefined;
    },
    ensureWatcher,
    triggerIfRemoved,
    close() {
      try { watcher?.close(); } catch {}
      activeRegistrations.delete(resolvedNovaDeskDir);
    }
  };

  activeRegistrations.set(resolvedNovaDeskDir, handle);
  return handle;
}
