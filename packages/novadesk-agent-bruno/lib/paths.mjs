import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const APP_DIR_NAME = 'bruno';
export const HOME_LINK = 'bruno-home';
export const SELECTION_FILE = 'bruno-agent.json';
export const STATE_FILE = '.novadesk-bruno-state.json';
export const BACKUPS_DIR = 'bruno-backups';

export function homeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

export function novadeskConfigRoot(env = process.env) {
  return path.join(homeDir(env), '.config', 'novadesk');
}

export function defaultBrunoDataDir(env = process.env, platform = process.platform) {
  if (platform === 'darwin') {
    return path.join(homeDir(env), 'Library', 'Application Support', APP_DIR_NAME);
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir(env), 'AppData', 'Roaming');
    return path.join(appData, APP_DIR_NAME);
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir(env), '.config');
  return path.join(configHome, APP_DIR_NAME);
}

export function preferencesPath(dataDir) {
  return dataDir ? path.join(dataDir, 'preferences.json') : '';
}

function overrideDataDir(env) {
  for (const key of ['BRUNO_DATA_DIR', 'ELECTRON_USER_DATA_PATH']) {
    const value = String(env[key] ?? '').trim();
    if (value) return value;
  }
  return '';
}

export function resolveBrunoDataDir(env = process.env, platform = process.platform) {
  const override = overrideDataDir(env);
  if (override) {
    return fs.existsSync(preferencesPath(override)) ? override : '';
  }
  const candidate = defaultBrunoDataDir(env, platform);
  return fs.existsSync(preferencesPath(candidate)) ? candidate : '';
}

export function paths(env = process.env, platform = process.platform) {
  const root = novadeskConfigRoot(env);
  const dataDir = resolveBrunoDataDir(env, platform);
  return {
    root,
    dataDir,
    preferences: preferencesPath(dataDir),
    homeLink: path.join(root, HOME_LINK),
    selection: path.join(root, SELECTION_FILE),
    state: path.join(root, STATE_FILE),
    backups: path.join(root, BACKUPS_DIR)
  };
}

function realpath(file) {
  try {
    return fs.realpathSync.native ? fs.realpathSync.native(file) : fs.realpathSync(file);
  } catch {
    return null;
  }
}

/**
 * Keep ~/.config/novadesk/bruno-home pointed at Bruno's user-data directory so
 * NovaDesk can detect Bruno. Never removes a real directory.
 */
export function syncHomeLink(env = process.env, platform = process.platform) {
  const target = resolveBrunoDataDir(env, platform);
  const link = path.join(novadeskConfigRoot(env), HOME_LINK);

  let stat = null;
  try {
    stat = fs.lstatSync(link);
  } catch (err) {
    if (err?.code !== 'ENOENT') return { ok: false, reason: err.message, link };
  }

  if (stat && !stat.isSymbolicLink()) {
    return { ok: false, reason: `${link} already exists and is not a link`, link };
  }

  if (!target) {
    if (stat) fs.unlinkSync(link);
    return { ok: false, reason: 'Bruno preferences.json not found', link };
  }

  if (stat) {
    const existing = realpath(link);
    const wanted = realpath(target);
    if (existing && wanted && existing === wanted) {
      return { ok: true, created: false, link, target };
    }
    fs.unlinkSync(link);
  }

  fs.mkdirSync(path.dirname(link), { recursive: true });
  // A junction needs no elevation on Windows. The type is ignored on POSIX.
  fs.symlinkSync(target, link, platform === 'win32' ? 'junction' : 'dir');
  return { ok: true, created: true, link, target };
}

export function readJson(file) {
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (err) {
    return { ok: false, missing: err?.code === 'ENOENT', error: err?.message ?? String(err) };
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(from, to) {
  const retryable = new Set(['EPERM', 'EACCES', 'EBUSY']);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (err) {
      if (!retryable.has(err?.code) || attempt === 7) throw err;
      await delay(40 * (attempt + 1));
    }
  }
}

export async function writeJsonAtomic(file, value, { indent = 2, mode = 0o600 } = {}) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });

  let targetMode = mode;
  try {
    targetMode = fs.statSync(file).mode & 0o777;
  } catch {
    /* new file */
  }

  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  let handle = null;
  try {
    handle = await fs.promises.open(tmp, 'w', targetMode);
    await handle.writeFile(`${JSON.stringify(value, null, indent)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await renameWithRetry(tmp, file);
  } catch (err) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        /* ignore */
      }
    }
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

export async function backupPreferences(file, backupRoot) {
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const dir = path.join(backupRoot, `${stamp}-${crypto.randomBytes(3).toString('hex')}`);
  await fs.promises.mkdir(dir, { recursive: true });
  const target = path.join(dir, 'preferences.json');
  await fs.promises.copyFile(file, target);
  return { dir, file: target };
}

