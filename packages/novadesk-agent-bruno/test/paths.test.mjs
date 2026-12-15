import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultBrunoDataDir,
  paths,
  readJson,
  resolveBrunoDataDir,
  syncHomeLink,
  writeJsonAtomic
} from '../lib/paths.mjs';
import { tempDir } from '../testlib/helpers.mjs';

test('resolves Bruno data directories on all supported platforms', () => {
  const env = {
    HOME: path.join('C:', 'Users', 'tester'),
    APPDATA: path.join('C:', 'Users', 'tester', 'AppData', 'Roaming'),
    XDG_CONFIG_HOME: path.join('C:', 'Users', 'tester', '.config-custom')
  };

  assert.equal(
    defaultBrunoDataDir(env, 'win32'),
    path.join(env.APPDATA, 'bruno')
  );
  assert.equal(
    defaultBrunoDataDir(env, 'darwin'),
    path.join(env.HOME, 'Library', 'Application Support', 'bruno')
  );
  assert.equal(
    defaultBrunoDataDir(env, 'linux'),
    path.join(env.XDG_CONFIG_HOME, 'bruno')
  );
  assert.equal(
    defaultBrunoDataDir({ HOME: env.HOME }, 'linux'),
    path.join(env.HOME, '.config', 'bruno')
  );
});

test('BRUNO_DATA_DIR is honored only when preferences.json exists', (t) => {
  const root = tempDir(t);
  const dataDir = path.join(root, 'bruno');
  fs.mkdirSync(dataDir, { recursive: true });
  const env = { HOME: path.join(root, 'home'), BRUNO_DATA_DIR: dataDir };

  assert.equal(resolveBrunoDataDir(env, 'linux'), '');
  fs.writeFileSync(path.join(dataDir, 'preferences.json'), '{}\n', 'utf8');
  assert.equal(resolveBrunoDataDir(env, 'linux'), dataDir);
  assert.equal(paths(env, 'linux').preferences, path.join(dataDir, 'preferences.json'));
});

test('home link is created, reused, and retargeted', (t) => {
  const root = tempDir(t);
  const home = path.join(root, 'home');
  const firstDir = path.join(root, 'bruno-first');
  const secondDir = path.join(root, 'bruno-second');
  for (const dir of [firstDir, secondDir]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'preferences.json'), '{}\n', 'utf8');
  }

  const env = { HOME: home, BRUNO_DATA_DIR: firstDir };
  const first = syncHomeLink(env, process.platform);
  assert.equal(first.ok, true);
  assert.equal(first.created, true);
  assert.equal(fs.realpathSync(first.link), fs.realpathSync(firstDir));

  const second = syncHomeLink(env, process.platform);
  assert.equal(second.ok, true);
  assert.equal(second.created, false);

  env.BRUNO_DATA_DIR = secondDir;
  const third = syncHomeLink(env, process.platform);
  assert.equal(third.ok, true);
  assert.equal(fs.realpathSync(third.link), fs.realpathSync(secondDir));
});

test('atomic JSON write replaces content and keeps valid JSON', async (t) => {
  const root = tempDir(t);
  const file = path.join(root, 'nested', 'data.json');
  await writeJsonAtomic(file, { a: 1 }, { indent: '\t' });
  assert.deepEqual(readJson(file), { ok: true, value: { a: 1 } });
  await writeJsonAtomic(file, { a: 2, b: [1, 2] });
  assert.deepEqual(readJson(file), { ok: true, value: { a: 2, b: [1, 2] } });
  const leftovers = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers, []);
});

