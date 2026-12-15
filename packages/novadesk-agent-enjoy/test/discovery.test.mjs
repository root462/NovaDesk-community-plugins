import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  databaseIn,
  discoverEnjoy,
  readAppSettings,
  userIdsIn,
} from '../lib/discovery.mjs';

/** A library folder with one user's database in it. */
function makeLibrary(root, id = '44556677') {
  const library = path.join(root, 'EnjoyLibrary');
  const userDir = path.join(library, id);
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(userDir, 'enjoy_database.sqlite'), 'x');
  return library;
}

test('the settings file says where the library is and who is signed in', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-settings-'));
  const file = path.join(root, 'settings.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ library: 'D:\\Apps\\EnjoyLibrary', user: { id: 44556677, name: 'someone' } }),
  );

  const settings = readAppSettings(file);
  assert.equal(settings.library, 'D:\\Apps\\EnjoyLibrary');
  assert.equal(settings.userId, '44556677');
  assert.ok(settings.raw);
});

test('a settings file that is not JSON is no settings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-settings-'));
  const file = path.join(root, 'settings.json');
  fs.writeFileSync(file, 'not json');
  assert.equal(readAppSettings(file), null);
});

test('a settings file that is not there is no settings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-settings-'));
  assert.equal(readAppSettings(path.join(root, 'nope.json')), null);
});

test('the user folders of a library are the ones of digits', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-library-'));
  const library = makeLibrary(root, '44556677');
  fs.mkdirSync(path.join(library, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(library, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(library, '12345678'), { recursive: true });

  // The one with a database comes first; the empty folder after it.
  assert.deepEqual(userIdsIn(library), ['44556677', '12345678']);
});

test('the user whose database was written last comes first', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-library-'));
  const library = makeLibrary(root, '99999999');
  const older = path.join(library, '99999999', 'enjoy_database.sqlite');
  fs.mkdirSync(path.join(library, '12345678'), { recursive: true });
  const newer = path.join(library, '12345678', 'enjoy_database.sqlite');
  fs.writeFileSync(newer, 'x');

  // The bigger id is the older account: recency, not the number, decides.
  const past = new Date(Date.now() - 86400000);
  fs.utimesSync(older, past, past);

  assert.deepEqual(userIdsIn(library), ['12345678', '99999999']);
  // An env of its own, so this machine's own Enjoy is not the one found.
  const env = {
    HOME: root,
    USERPROFILE: root,
    SETTINGS_PATH: path.join(root, 'no-settings'),
    APPDATA: path.join(root, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(root, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(root, '.config'),
    ENJOY_DATABASE: '',
    ENJOY_LIBRARY: '',
    LIBRARY_PATH: '',
  };
  const found = discoverEnjoy(env, { libraries: [library] });
  assert.equal(found.ok, true);
  assert.equal(found.database, newer);
  assert.equal(found.userId, '12345678');
  assert.equal(found.library, library);
  assert.equal(found.source, 'library');
});

test('the database of a user is found in the library', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-library-'));
  const library = makeLibrary(root);
  const file = databaseIn(library);
  assert.ok(file.endsWith(path.join('44556677', 'enjoy_database.sqlite')));
});

test('a library without a database has none', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-library-'));
  const library = path.join(root, 'EnjoyLibrary');
  fs.mkdirSync(library, { recursive: true });
  assert.equal(databaseIn(library), null);
});

test('an explicit database is used as it is', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-explicit-'));
  const userDir = path.join(root, 'EnjoyLibrary', '44556677');
  fs.mkdirSync(userDir, { recursive: true });
  const file = path.join(userDir, 'enjoy_database.sqlite');
  fs.writeFileSync(file, 'x');

  const found = discoverEnjoy({ ENJOY_DATABASE: file });
  assert.equal(found.ok, true);
  assert.equal(found.database, file);
  assert.equal(found.userId, '44556677');
  assert.equal(found.library, path.join(root, 'EnjoyLibrary'));
  assert.equal(found.source, 'ENJOY_DATABASE');
});

test('an explicit database that is not there is refused', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-explicit-'));
  const found = discoverEnjoy({ ENJOY_DATABASE: path.join(root, 'nope.sqlite') });
  assert.equal(found.ok, false);
  assert.match(found.reason, /ENJOY_DATABASE/);
});

test('a machine without Enjoy is reported as such', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-empty-'));
  const env = {
    HOME: root,
    USERPROFILE: root,
    APPDATA: path.join(root, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(root, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(root, '.config'),
    ENJOY_DATABASE: '',
    ENJOY_LIBRARY: '',
    LIBRARY_PATH: '',
  };
  // The usual library folders are left out, so this machine's own Enjoy is
  // not the one being looked for.
  const found = discoverEnjoy(env, { libraries: [] });
  assert.equal(found.ok, false);
  assert.match(found.reason, /no Enjoy library/);
});
