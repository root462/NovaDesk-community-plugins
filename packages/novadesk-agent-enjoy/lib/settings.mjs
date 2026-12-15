// Reading and writing Enjoy's own settings.
//
// Enjoy keeps its configuration in a SQLite database: the `user_settings`
// table, one row per key, the value a JSON string. The two rows this plugin
// owns are `openai` (the OpenAI-compatible provider: its key, its address and
// its model list) and `gpt_engine` (which provider is the default, and which
// model each of its jobs uses).
//
// The database is opened with node:sqlite, which both Node and Bun (the
// runtime NovaDesk's plugin host uses) have. bun:sqlite is the fallback for a
// runtime that has no node:sqlite.

import { randomUUID } from 'node:crypto';

import { isRecord } from './constants.mjs';

/** How long to wait for the database when Enjoy has it locked. */
const BUSY_TIMEOUT_MS = 5000;

/** How many times to try opening a database that Enjoy holds. */
const OPEN_ATTEMPTS = 5;

/** How long to wait between those attempts. */
const OPEN_BACKOFF_MS = 300;

/** Open a database, whichever sqlite this runtime has. */
async function openOnce(file) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    // This runtime has no node:sqlite.
  }
  if (DatabaseSync) {
    // The timeout is how long a query waits for Enjoy's lock.
    return new DatabaseSync(file, { timeout: BUSY_TIMEOUT_MS });
  }
  const { Database } = await import('bun:sqlite');
  return new Database(file, { timeout: BUSY_TIMEOUT_MS });
}

/**
 * Open a database, waiting for it when Enjoy has it locked.
 *
 * Enjoy holds its database while it runs, so a write can find it locked.
 * Waiting a moment is better than failing, and better than the user being
 * left with Enjoy half-wired.
 */
export async function openDatabase(file) {
  let lastError;
  for (let attempt = 0; attempt < OPEN_ATTEMPTS; attempt += 1) {
    try {
      return await openOnce(file);
    } catch (error) {
      lastError = error;
      if (!/locked|busy/i.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, OPEN_BACKOFF_MS));
    }
  }
  throw lastError;
}

/**
 * A timestamp in the shape Sequelize writes them in SQLite, so a row this
 * plugin writes looks like one Enjoy wrote.
 */
export function timestamp(date = new Date()) {
  const iso = date.toISOString();
  return `${iso.slice(0, 19).replace('T', ' ')}.${iso.slice(20, 23)} +00:00`;
}

/**
 * Does the database have the table and columns this plugin needs?
 *
 * A query that fails (Enjoy has the database locked) is an error, not a
 * missing table: reporting "no table" would tell the user to look in the
 * wrong place.
 */
export function hasUserSettings(db) {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_settings'")
    .all();
  if (!rows || rows.length === 0) return false;

  const columns = db.prepare("PRAGMA table_info('user_settings')").all();
  const names = new Set(columns.map((column) => column.name));
  return names.has('key') && names.has('value') && names.has('id');
}

/**
 * The row of user_settings that Enjoy reads for a key.
 *
 * The key column has no unique index, so duplicates are possible. Enjoy
 * reads with findOne, which is the first row in rowid order; the plugin
 * reads and writes that same row and leaves any duplicates alone.
 */
function rowFor(db, key) {
  return db
    .prepare('SELECT id, value FROM user_settings WHERE key = ? ORDER BY rowid LIMIT 1')
    .get(key);
}

/**
 * The rows of the user_settings table this plugin owns.
 *
 * @returns {{openai: unknown, gpt_engine: unknown}} the parsed values; null
 *   for a key that is not there
 */
export function readSettings(db) {
  const out = { openai: null, gpt_engine: null };
  for (const key of ['openai', 'gpt_engine']) {
    const row = rowFor(db, key);
    if (!row) continue;
    try {
      out[key] = JSON.parse(row.value);
    } catch {
      out[key] = row.value;
    }
  }
  return out;
}

/**
 * Write one row of user_settings, creating it when it is not there.
 *
 * @param {object} db an open database
 * @param {string} key the setting's key
 * @param {unknown} value the value, as JSON
 */
export function writeSetting(db, key, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const now = timestamp();
  const existing = rowFor(db, key);

  if (existing) {
    db.prepare('UPDATE user_settings SET value = ?, updated_at = ? WHERE id = ?').run(
      text,
      now,
      existing.id,
    );
    return 'updated';
  }

  db.prepare(
    'INSERT INTO user_settings (id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(randomUUID(), key, text, now, now);
  return 'created';
}

/** Delete the row Enjoy reads for a key, leaving any duplicates alone. */
export function deleteSetting(db, key) {
  const existing = rowFor(db, key);
  if (!existing) return false;
  const result = db.prepare('DELETE FROM user_settings WHERE id = ?').run(existing.id);
  return Number(result?.changes ?? 0) > 0;
}

/**
 * Put back what a row held before this plugin touched it.
 *
 * @param {object} db an open database
 * @param {string} key the setting's key
 * @param {unknown} value the value it had; null for a key that was not there
 */
export function restoreSetting(db, key, value) {
  if (value === null || value === undefined) return deleteSetting(db, key);
  return writeSetting(db, key, value);
}
