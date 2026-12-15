import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  deleteSetting,
  hasUserSettings,
  openDatabase,
  readSettings,
  restoreSetting,
  timestamp,
  writeSetting,
} from '../lib/settings.mjs';
import { applySettings, revertSettings } from '../index.mjs';

/** A database with Enjoy's user_settings table in it. */
async function makeDatabase() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-db-'));
  const file = path.join(root, 'enjoy_database.sqlite');
  const db = await openDatabase(file);
  db.exec(
    'CREATE TABLE user_settings (id VARCHAR(255) NOT NULL PRIMARY KEY, key VARCHAR(255) NOT NULL, value TEXT NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)',
  );
  const stateFile = path.join(root, 'state.json');
  return { db, file, root, stateFile };
}

const DESIRED = {
  openai: { key: 'novadesk-enjoy', baseUrl: 'http://127.0.0.1:3425/v1', models: 'a,b' },
  gpt_engine: { name: 'openai', models: { default: 'a' } },
};

const FRESH = () => ({ had: {}, wrote: {} });

test('a timestamp looks like the ones SQLite keeps', () => {
  const stamp = timestamp(new Date('2026-11-14T10:02:19.263Z'));
  assert.match(stamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \+00:00$/);
});

test('a table that is not there is reported', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-empty-'));
  const db = await openDatabase(path.join(root, 'empty.sqlite'));
  assert.equal(hasUserSettings(db), false);
  db.close();
});

test('a setting is written and read back', async () => {
  const { db } = await makeDatabase();
  assert.equal(writeSetting(db, 'openai', { key: 'k', baseUrl: 'u' }), 'created');
  assert.equal(writeSetting(db, 'openai', { key: 'k2', baseUrl: 'u' }), 'updated');

  const settings = readSettings(db);
  assert.deepEqual(settings.openai, { key: 'k2', baseUrl: 'u' });
  db.close();
});

test('a setting that is not there reads as null', async () => {
  const { db } = await makeDatabase();
  assert.equal(readSettings(db).openai, null);
  db.close();
});

test('a setting is taken out again', async () => {
  const { db } = await makeDatabase();
  writeSetting(db, 'openai', { key: 'k' });
  assert.equal(deleteSetting(db, 'openai'), true);
  assert.equal(readSettings(db).openai, null);
  assert.equal(deleteSetting(db, 'openai'), false);
  db.close();
});

test('a setting is put back as it was', async () => {
  const { db } = await makeDatabase();
  writeSetting(db, 'gpt_engine', { name: 'enjoyai', models: { default: 'gpt-4o' } });
  restoreSetting(db, 'gpt_engine', { name: 'openai', models: { default: 'x' } });
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'openai', models: { default: 'x' } });
  db.close();
});

test('a setting that was not there is taken out when put back', async () => {
  const { db } = await makeDatabase();
  writeSetting(db, 'openai', { key: 'k' });
  restoreSetting(db, 'openai', null);
  assert.equal(readSettings(db).openai, null);
  db.close();
});

test('what was there before a write is remembered and put back', async () => {
  const { db, stateFile } = await makeDatabase();
  writeSetting(db, 'gpt_engine', { name: 'enjoyai', models: { default: 'gpt-4o' } });

  const { had, wrote, written } = applySettings(db, DESIRED, FRESH(), stateFile);
  assert.deepEqual(written, ['openai', 'gpt_engine']);
  assert.equal(had.openai, null);
  assert.deepEqual(had.gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  assert.equal(readSettings(db).openai.key, 'novadesk-enjoy');

  // The state on disk holds both the originals and what was written.
  const onDisk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.deepEqual(onDisk.had, had);
  assert.deepEqual(onDisk.wrote, wrote);

  const reverted = revertSettings(db, { had, wrote });
  assert.deepEqual(reverted, ['openai', 'gpt_engine']);
  assert.equal(readSettings(db).openai, null);
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('writing the same settings again changes nothing', async () => {
  const { db, stateFile } = await makeDatabase();

  const first = applySettings(db, DESIRED, FRESH(), stateFile);
  const again = applySettings(db, DESIRED, first, stateFile);
  assert.deepEqual(again.written, []);
  assert.deepEqual(again.had, first.had);
  db.close();
});

test('a second connect does not back up the first connect as the original', async () => {
  const { db, stateFile } = await makeDatabase();
  writeSetting(db, 'gpt_engine', { name: 'enjoyai', models: { default: 'gpt-4o' } });

  const first = applySettings(db, DESIRED, FRESH(), stateFile);
  const changed = {
    ...DESIRED,
    openai: { ...DESIRED.openai, models: 'a,b,c' },
  };
  const second = applySettings(db, changed, first, stateFile);

  // The backup is still what was there before NovaDesk, not NovaDesk's first write.
  assert.equal(second.had.openai, null);
  assert.deepEqual(second.had.gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });

  revertSettings(db, second);
  assert.equal(readSettings(db).openai, null);
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('a row the user has edited since is left alone on the way back', async () => {
  const { db, stateFile } = await makeDatabase();
  const state = applySettings(db, DESIRED, FRESH(), stateFile);

  // The user picks their own provider again in Enjoy's settings.
  const mine = { key: 'sk-mine', baseUrl: 'https://api.openai.com/v1', models: 'gpt-4o' };
  writeSetting(db, 'openai', mine);

  const reverted = revertSettings(db, state);
  // openai is the user's now; only gpt_engine still holds what was written.
  assert.deepEqual(reverted, ['gpt_engine']);
  assert.deepEqual(readSettings(db).openai, mine);
  assert.equal(readSettings(db).gpt_engine, null);
  db.close();
});

test('a failure on the second row leaves the first row as it was', async () => {
  const { db, stateFile } = await makeDatabase();
  writeSetting(db, 'gpt_engine', { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.exec(
    "CREATE TRIGGER refuse_engine BEFORE UPDATE ON user_settings WHEN OLD.key = 'gpt_engine' BEGIN SELECT RAISE(ABORT, 'enjoy says no'); END",
  );

  assert.throws(() => applySettings(db, DESIRED, FRESH(), stateFile), /enjoy says no/);

  const settings = readSettings(db);
  assert.equal(settings.openai, null);
  assert.deepEqual(settings.gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });

  // The state on disk names writes the database never took; a revert must
  // not touch rows that do not hold them. The absent openai row is put back
  // to absent (it was not there before either), which changes nothing.
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  db.exec('DROP TRIGGER refuse_engine');
  const reverted = revertSettings(db, state);
  assert.deepEqual(reverted, ['openai']);
  assert.equal(readSettings(db).openai, null);
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('duplicate rows: the row Enjoy reads is the one written and put back', async () => {
  const { db, stateFile } = await makeDatabase();
  const original = { name: 'enjoyai', models: { default: 'gpt-4o' } };
  const stale = { name: 'azure', models: { default: 'old' } };
  // Enjoy reads with findOne: the first row in rowid order. A duplicate
  // behind it must not be touched.
  writeSetting(db, 'gpt_engine', original);
  db.prepare(
    'INSERT INTO user_settings (id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('dup', 'gpt_engine', JSON.stringify(stale), timestamp(), timestamp());

  const state = applySettings(db, DESIRED, FRESH(), stateFile);
  assert.deepEqual(readSettings(db).gpt_engine, DESIRED.gpt_engine);

  revertSettings(db, state);
  assert.deepEqual(readSettings(db).gpt_engine, original);
  const rows = db.prepare("SELECT value FROM user_settings WHERE key = 'gpt_engine' ORDER BY rowid").all();
  assert.equal(rows.length, 2);
  assert.deepEqual(JSON.parse(rows[1].value), stale);
  db.close();
});

test('a fresh database is empty again after a disconnect', async () => {
  const { db, stateFile } = await makeDatabase();
  const state = applySettings(db, DESIRED, FRESH(), stateFile);

  const reverted = revertSettings(db, state);
  assert.deepEqual(reverted, ['openai', 'gpt_engine']);
  const rows = db.prepare('SELECT COUNT(*) AS n FROM user_settings').get();
  assert.equal(Number(rows.n), 0);
  db.close();
});