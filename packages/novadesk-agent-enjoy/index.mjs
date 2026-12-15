// NovaDesk plugin-host entry for Enjoy.
//
// NovaDesk's agent descriptor (enjoy.agent.mjs) runs in a sandbox with no
// filesystem and no database, and it can only have NovaDesk write the one file
// it names. Enjoy's configuration lives in a SQLite database, so this module
// does the part that needs a filesystem and a database:
//
//   1. it finds the Enjoy on this machine,
//   2. it watches the bridge file NovaDesk writes,
//   3. it translates what NovaDesk offers into Enjoy's own settings,
//   4. it puts back what was there before when NovaDesk steps out.
//
// It opens no network listener of its own.

import fs from 'node:fs';
import path from 'node:path';

import {
  PLUGIN_ID,
  bridgePath,
  isRecord,
  pluginDir,
  readJSONFile,
  statePath,
  writeJSONIfChanged,
} from './lib/constants.mjs';
import { discoverEnjoy } from './lib/discovery.mjs';
import { isConnected, modelIds, translate } from './lib/bridge.mjs';
import {
  hasUserSettings,
  openDatabase,
  readSettings,
  restoreSetting,
  writeSetting,
} from './lib/settings.mjs';

/** The keys of user_settings this plugin owns. */
const KEYS = ['openai', 'gpt_engine'];

let bridgeWatcher;

// Syncs run one at a time: two syncs reading the same state file could each
// decide the other's writes were the user's, and back up NovaDesk's values as
// the originals. The queue also lets the watcher's debounce not lose a change
// that lands while a sync is running.
let queue = Promise.resolve();

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

/**
 * What Enjoy's settings should be, given the bridge file.
 *
 * @param {unknown} bridge the bridge file's contents
 * @param {{openai: unknown, gpt_engine: unknown}} current Enjoy's rows now
 */
export function desiredSettings(bridge, current) {
  return translate(bridge, current);
}

/**
 * The plugin's own record of what it wrote, so it can put it back.
 *
 * `had` holds each key's value before the first write, or null for a key
 * that was not there at all. `wrote` holds the value of the last write, to
 * tell a row the plugin wrote from one the user has since edited.
 */
function readState(stateFile) {
  const read = readJSONFile(stateFile);
  if (!read.exists) return { exists: false, state: { had: {}, wrote: {} } };
  if (read.error) return { exists: true, error: read.error };
  if (!isRecord(read.value)) return { exists: true, error: 'the state file is not an object' };
  return {
    exists: true,
    state: {
      ...read.value,
      had: isRecord(read.value.had) ? read.value.had : {},
      wrote: isRecord(read.value.wrote) ? read.value.wrote : {},
    },
  };
}

/** Run fn inside a transaction; a failure leaves the database as it was. */
function inTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // the rollback is best effort; the error below is the one that matters
    }
    throw error;
  }
}

/**
 * Write the settings into Enjoy's database, remembering what was there.
 *
 * The reads and the writes are one transaction, so a failure on the second
 * row cannot leave the first row changed. The snapshot reaches the disk
 * before the commit: a crash after the commit leaves the originals
 * recoverable, and a failed commit leaves rows the revert skips, because
 * they do not hold what `wrote` says.
 *
 * @param {object} db an open database
 * @param {object} desired what to write
 * @param {object} state the plugin's state, holding what was there before
 * @param {string} stateFile where that state is kept
 */
export function applySettings(db, desired, state, stateFile) {
  const had = { ...state.had };
  const wrote = { ...state.wrote };

  const written = inTransaction(db, () => {
    const current = readSettings(db);
    const writes = [];
    for (const key of KEYS) {
      const value = desired[key];
      if (value === undefined) continue;
      // Remember what was there before the first write, so it can go back.
      if (!(key in had)) had[key] = current[key] ?? null;
      if (JSON.stringify(current[key]) === JSON.stringify(value)) continue;
      writes.push({ key, value });
    }
    if (writes.length === 0) return [];

    for (const { key, value } of writes) wrote[key] = value;
    writeJSONIfChanged(stateFile, { ...state, had, wrote });

    for (const { key, value } of writes) writeSetting(db, key, value);
    return writes.map((w) => w.key);
  });

  return { had, wrote, written };
}

/**
 * Put back the settings as they were before the plugin wrote them.
 *
 * A row is only touched when it still holds what the plugin last wrote (or
 * is gone): a row the user has since edited in Enjoy is theirs, and is left
 * alone. A row that was not there before is taken out again.
 *
 * @param {object} db an open database
 * @param {object} state the plugin's state, holding what was there before
 */
export function revertSettings(db, state) {
  const had = state.had;
  const wrote = state.wrote;

  return inTransaction(db, () => {
    const current = readSettings(db);
    const reverted = [];
    for (const key of KEYS) {
      if (!(key in had)) continue;
      const mine = wrote[key];
      const now = current[key];
      const stillMine =
        mine !== undefined &&
        (now === null || JSON.stringify(now) === JSON.stringify(mine));
      const untouched =
        mine === undefined && had[key] === null && now === null;
      if (!stillMine && !untouched) continue;

      restoreSetting(db, key, had[key]);
      reverted.push(key);
    }
    return reverted;
  });
}

/** Forget what was written, once it has been put back. */
function clearBackup(state) {
  return { ...state, had: {}, wrote: {} };
}

/**
 * Bring Enjoy's settings in line with the bridge file.
 *
 * @param {object} options
 * @param {string} options.bridgeFile the bridge file NovaDesk writes
 * @param {string} options.stateFile the plugin's own state file
 * @param {object} [options.env] the environment
 */
export async function sync(options = {}) {
  return enqueue(() => syncOnce(options));
}

async function syncOnce(options) {
  const env = options.env || process.env;
  const bridgeFile = options.bridgeFile || bridgePath(env);
  const stateFile = options.stateFile || statePath(env);

  const found = discoverEnjoy(env);
  if (!found.ok) {
    return { ok: false, reason: found.reason };
  }

  // A bridge file that cannot be read is not a disconnect: it may be a
  // half-written file, and acting on it could throw away the backups.
  const bridgeRead = readJSONFile(bridgeFile);
  if (bridgeRead.exists && (bridgeRead.error || !isRecord(bridgeRead.value))) {
    return {
      ok: false,
      reason: 'the bridge file NovaDesk writes cannot be read',
      error: bridgeRead.error || 'the bridge file is not an object',
    };
  }
  const bridge = bridgeRead.exists ? bridgeRead.value : null;

  // A state file that cannot be read holds the only copy of the originals;
  // nothing destructive happens until it can be read again.
  const stateRead = readState(stateFile);
  if (stateRead.error) {
    return { ok: false, reason: 'the plugin state file cannot be read', error: stateRead.error };
  }
  const state = stateRead.state;

  // NovaDesk writes the bridge file while the agent is connected, and takes
  // it away again when the agent is disconnected. A file that is not there,
  // or one without the gateway's key in it, means the same thing: Enjoy
  // is not on NovaDesk, so it goes back to what it had.
  const connected = isRecord(bridge) && isConnected(bridge);

  let db;
  try {
    db = await openDatabase(found.database);
  } catch (error) {
    // Enjoy has its database locked, or it is gone.
    return { ok: false, reason: `Enjoy's database cannot be opened: ${error.message}` };
  }

  try {
    if (!hasUserSettings(db)) {
      return { ok: false, reason: "Enjoy's database has no user_settings table" };
    }

    if (!connected) {
      const reverted = revertSettings(db, state);
      if (reverted.length > 0 || Object.keys(state.had).length > 0) {
        writeJSONIfChanged(stateFile, {
          ...clearBackup(state),
          revertedAt: new Date().toISOString(),
        });
      }
      return { ok: true, connected: false, reverted, database: found.database };
    }

    const current = readSettings(db);
    const desired = desiredSettings(bridge, current);
    const { had, wrote, written } = applySettings(db, desired, state, stateFile);
    writeJSONIfChanged(stateFile, { ...state, had, wrote, updatedAt: new Date().toISOString() });

    return {
      ok: true,
      connected: true,
      written,
      database: found.database,
      models: modelIds(bridge).length,
    };
  } catch (error) {
    // The database was locked mid-way, or a write failed. The writes are
    // one transaction, so nothing was half written.
    return {
      ok: false,
      reason: `Enjoy's database could not be written: ${error.message}`,
      database: found.database,
    };
  } finally {
    try {
      db.close();
    } catch {
      // a database that is already closed is fine
    }
  }
}

/** Watch the bridge file, and sync whenever it changes. */
export function watchBridge(options = {}) {
  if (bridgeWatcher) return bridgeWatcher;
  const env = options.env || process.env;
  const file = options.bridgeFile || bridgePath(env);
  const dir = path.dirname(file);
  const name = path.basename(file);

  // The folder is watched, not the file: NovaDesk writes the file by writing a
  // temp one and renaming it over, which replaces the file the watch was
  // on. Watching the folder catches that, and the file is not there yet
  // when the plugin loads.
  const onChange = () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      sync(options).catch((error) => {
        console.error(`[novadesk-agent-${PLUGIN_ID}] sync:`, error.message);
      });
    }, 150);
    pending.unref?.();
  };
  let pending;

  try {
    fs.mkdirSync(dir, { recursive: true });
    bridgeWatcher = fs.watch(dir, (event, changed) => {
      if (changed && changed !== name) return;
      onChange();
    });
    bridgeWatcher.on('error', (error) => {
      console.error(`[novadesk-agent-${PLUGIN_ID}] bridge watch:`, error.message);
    });
    bridgeWatcher.unref?.();
  } catch (error) {
    console.error(`[novadesk-agent-${PLUGIN_ID}] bridge watch:`, error.message);
  }

  return bridgeWatcher;
}

/**
 * What the plugin host calls when the plugin loads.
 *
 * @param {unknown} input the host's input, which this plugin does not use
 * @param {unknown} options the plugin's options, which this plugin does not use
 * @param {object} [env] the environment
 */
export async function runPlugin(input, options, env = process.env) {
  // The plugin's own folder: NovaDesk's Agents page shows an agent whose dir
  // is there. The plugin never creates anything in Enjoy to be detected.
  fs.mkdirSync(pluginDir(env), { recursive: true });

  // The watch goes up before the first sync, so a change that happens while
  // the sync is running is not missed.
  watchBridge({ env });

  const result = await sync({ env });

  const file = statePath(env);
  const stateRead = readState(file);
  if (!stateRead.error) {
    writeJSONIfChanged(file, {
      ...stateRead.state,
      lastLoad: result,
      lastLoadAt: new Date().toISOString(),
    });
  }

  return {};
}

export default {
  id: 'enjoy-agent',
  server: runPlugin,
};
