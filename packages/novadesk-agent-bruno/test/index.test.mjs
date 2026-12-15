import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runSyncOnce } from '../index.mjs';
import { makeStore, rawSelection, tempDir, writeJson } from '../testlib/helpers.mjs';

function envFor(root) {
  const home = path.join(root, 'home');
  const dataDir = path.join(root, 'bruno');
  return {
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    BRUNO_DATA_DIR: dataDir,
    dataDir,
    preferences: path.join(dataDir, 'preferences.json'),
    selection: path.join(home, '.config', 'novadesk', 'bruno-agent.json'),
    state: path.join(home, '.config', 'novadesk', '.novadesk-bruno-state.json'),
    backups: path.join(home, '.config', 'novadesk', 'bruno-backups')
  };
}

test('runSyncOnce connects, backs up, then restores on disconnect', async (t) => {
  const root = tempDir(t);
  const env = envFor(root);
  const original = makeStore();
  writeJson(env.preferences, original, '\t');
  writeJson(env.selection, {
    gateway: { url: 'http://127.0.0.1:3425/v1/', key: '' },
    model: 'model-b',
    models: [
      { name: 'model-a', label: 'Model A' },
      { name: 'model-b', label: 'Model B' }
    ]
  });

  const connected = await runSyncOnce(env, process.platform);
  assert.equal(connected.ok, true);
  assert.equal(connected.stage, 'sync');
  assert.equal(connected.changed, true);
  assert.equal(connected.modelCount, 2);

  const written = JSON.parse(fs.readFileSync(env.preferences, 'utf8'));
  const novadesk = written.preferences.ai.openaiCompatibleEndpoints.find(
    (endpoint) => endpoint.id === 'novadesk'
  );
  assert.equal(novadesk.baseURL, 'http://127.0.0.1:3425/v1');
  assert.equal(written.preferences.ai.enabled, true);
  assert.equal(fs.existsSync(env.state), true);
  assert.equal(fs.existsSync(path.join(root, 'home', '.config', 'novadesk', 'bruno-home')), true);
  assert.equal(fs.existsSync(env.backups), true);

  const second = await runSyncOnce(env, process.platform);
  assert.equal(second.ok, true);
  assert.equal(second.changed, false);

  fs.rmSync(env.selection, { force: true });
  const restored = await runSyncOnce(env, process.platform);
  assert.equal(restored.ok, true);
  assert.equal(restored.stage, 'restore');
  assert.equal(restored.changed, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.preferences, 'utf8')), original);
  assert.equal(fs.existsSync(env.state), false);
});

test('runSyncOnce reports a missing Bruno install without writing', async (t) => {
  const root = tempDir(t);
  const env = envFor(root);
  writeJson(env.selection, rawSelection());

  const result = await runSyncOnce(env, process.platform);
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'detect');
  assert.equal(fs.existsSync(env.preferences), false);
});

test('malformed preferences are never overwritten', async (t) => {
  const root = tempDir(t);
  const env = envFor(root);
  fs.mkdirSync(env.dataDir, { recursive: true });
  fs.writeFileSync(env.preferences, '{ broken', 'utf8');
  writeJson(env.selection, rawSelection());

  const result = await runSyncOnce(env, process.platform);
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'preferences');
  assert.equal(fs.readFileSync(env.preferences, 'utf8'), '{ broken');
});

test('unreadable selection does not trigger a disconnect', async (t) => {
  const root = tempDir(t);
  const env = envFor(root);
  const original = makeStore();
  writeJson(env.preferences, original, '\t');
  writeJson(env.selection, rawSelection());

  const connected = await runSyncOnce(env, process.platform);
  assert.equal(connected.ok, true);
  const afterConnect = fs.readFileSync(env.preferences, 'utf8');

  fs.writeFileSync(env.selection, '{ broken', 'utf8');
  const result = await runSyncOnce(env, process.platform);
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'selection');
  assert.equal(fs.readFileSync(env.preferences, 'utf8'), afterConnect);
  assert.equal(fs.existsSync(env.state), true);
});

test('an empty NovaDesk selection stub triggers restore', async (t) => {
  const root = tempDir(t);
  const env = envFor(root);
  const original = makeStore();
  writeJson(env.preferences, original, '\t');
  writeJson(env.selection, rawSelection());

  const connected = await runSyncOnce(env, process.platform);
  assert.equal(connected.ok, true);
  assert.equal(connected.stage, 'sync');
  assert.notDeepEqual(JSON.parse(fs.readFileSync(env.preferences, 'utf8')), original);

  writeJson(env.selection, { gateway: {} });
  const restored = await runSyncOnce(env, process.platform);
  assert.equal(restored.ok, true);
  assert.equal(restored.stage, 'restore');
  assert.equal(restored.changed, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.preferences, 'utf8')), original);
  assert.equal(fs.existsSync(env.state), false);
});

test('a failed state write leaves preferences untouched', async (t) => {
  const root = tempDir(t);
  const env = envFor(root);
  const original = makeStore();
  writeJson(env.preferences, original, '\t');
  writeJson(env.selection, rawSelection());
  fs.mkdirSync(env.state, { recursive: true });

  await assert.rejects(runSyncOnce(env, process.platform));
  assert.deepEqual(JSON.parse(fs.readFileSync(env.preferences, 'utf8')), original);
});

