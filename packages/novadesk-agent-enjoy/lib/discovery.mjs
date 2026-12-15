// Finding the Enjoy on this machine.
//
// Enjoy keeps its LLM configuration in a SQLite database under its library
// folder. Two things have to be found: the folder, and the user id inside it
// whose database is the live one.
//
// The reliable way is Enjoy's own settings file: it says where the library
// is, and it says which user is signed in. Everything else is a fallback for
// a machine whose settings file has not been written yet.

import fs from 'node:fs';
import path from 'node:path';

import { expandPath, homeDir, isRecord } from './constants.mjs';

/** The database file inside a library folder. */
export const DATABASE_NAME = 'enjoy_database.sqlite';

/** The folder of one user's data inside the library. */
export function userDataDir(library, userId) {
  return path.join(library, String(userId));
}

/**
 * Read Enjoy's electron-settings file. It holds the library path and the
 * signed-in user, and it is the one place that says both.
 */
export function readAppSettings(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  const library =
    typeof parsed.library === 'string' && parsed.library.trim()
      ? parsed.library.trim()
      : '';
  const user = isRecord(parsed.user) ? parsed.user : {};
  const userId =
    user.id !== undefined && user.id !== null && String(user.id).trim()
      ? String(user.id).trim()
      : '';

  return { library, userId, raw: parsed };
}

/** Where Enjoy's electron-settings file is, per platform. */
export function appSettingsPaths(env = process.env) {
  const home = homeDir(env);
  const paths = [];

  if (env.SETTINGS_PATH) paths.push(path.join(env.SETTINGS_PATH, 'settings.json'));
  if (process.platform === 'win32') {
    paths.push(path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Enjoy', 'settings.json'));
    paths.push(path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Enjoy', 'settings.json'));
  } else if (process.platform === 'darwin') {
    paths.push(path.join(home, 'Library', 'Application Support', 'Enjoy', 'settings.json'));
  } else {
    paths.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Enjoy', 'settings.json'));
  }

  return paths;
}

/** Does a path hold an Enjoy database? */
export function isDatabase(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The user ids inside a library folder (folders of digits, as Enjoy names
 * them), the one whose database was written last first: that is the account
 * Enjoy was used with most recently. Ids without a database come after, by
 * number, so a fresh folder does not hide a used one.
 */
export function userIdsIn(library) {
  let entries;
  try {
    entries = fs.readdirSync(library, { withFileTypes: true });
  } catch {
    return [];
  }
  const mtime = new Map();
  const ids = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    ids.push(entry.name);
    try {
      mtime.set(
        entry.name,
        fs.statSync(path.join(userDataDir(library, entry.name), DATABASE_NAME)).mtimeMs,
      );
    } catch {
      mtime.set(entry.name, -1);
    }
  }
  return ids.sort(
    (a, b) => mtime.get(b) - mtime.get(a) || Number(b) - Number(a),
  );
}

/**
 * The database of one user inside a library folder, or null.
 *
 * @param {string} library the library folder
 * @param {string} [userId] which user; the most recently used one when not given
 */
export function databaseIn(library, userId) {
  if (!library) return null;
  const ids = userId ? [String(userId)] : userIdsIn(library);
  for (const id of ids) {
    const file = path.join(userDataDir(library, id), DATABASE_NAME);
    if (isDatabase(file)) return file;
  }
  return null;
}

/** The libraries to look in, when the settings file did not say. */
export function libraryCandidates(env = process.env) {
  const home = homeDir(env);
  const out = [];

  const push = (value) => {
    if (!value) return;
    const resolved = path.resolve(expandPath(value, env));
    if (!out.includes(resolved)) out.push(resolved);
  };

  push(env.ENJOY_LIBRARY);
  push(env.LIBRARY_PATH);
  push(path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Enjoy', 'EnjoyLibrary'));
  push(path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Enjoy', 'EnjoyLibrary'));
  if (process.platform === 'darwin') {
    push(path.join(home, 'Library', 'Application Support', 'Enjoy', 'EnjoyLibrary'));
  } else if (process.platform !== 'win32') {
    push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Enjoy', 'EnjoyLibrary'));
  }
  push(path.join(home, 'Documents', 'EnjoyLibrary'));
  push('D:/Apps/EnjoyLibrary');

  return out;
}

/**
 * Find Enjoy on this machine.
 *
 * @param {object} [env] the environment
 * @param {object} [options]
 * @param {string[]} [options.libraries] the library folders to look in; the
 *   usual ones when not given
 * @returns {{ok: boolean, database?: string, library?: string, userId?: string,
 *   source?: string, reason?: string}}
 */
export function discoverEnjoy(env = process.env, options = {}) {
  // 0. An explicit database, for a machine where Enjoy lives somewhere the
  //    settings file does not name, and for the tests.
  if (env.ENJOY_DATABASE) {
    const database = path.resolve(expandPath(env.ENJOY_DATABASE, env));
    if (isDatabase(database)) {
      return {
        ok: true,
        database,
        library: path.dirname(path.dirname(database)),
        userId: path.basename(path.dirname(database)),
        source: 'ENJOY_DATABASE',
      };
    }
    return {
      ok: false,
      reason: `ENJOY_DATABASE points at ${database}, which is not a database`,
    };
  }

  // 1. Enjoy's own settings file: it says where the library is and who is
  //    signed in, so it needs no guessing.
  for (const settingsFile of appSettingsPaths(env)) {
    const settings = readAppSettings(settingsFile);
    if (!settings) continue;
    if (!settings.library) continue;

    const library = path.resolve(expandPath(settings.library, env));
    const database = databaseIn(library, settings.userId);
    if (database) {
      return {
        ok: true,
        database,
        library,
        userId: settings.userId || path.basename(path.dirname(database)),
        settingsFile,
        source: 'settings.json',
      };
    }
  }

  // 2. A library folder with a database in it, from the usual places.
  const libraries = options.libraries ?? libraryCandidates(env);
  for (const library of libraries) {
    const database = databaseIn(library);
    if (database) {
      return {
        ok: true,
        database,
        library,
        userId: path.basename(path.dirname(database)),
        source: 'library',
      };
    }
  }

  return {
    ok: false,
    reason: 'no Enjoy library folder with a database was found',
  };
}
