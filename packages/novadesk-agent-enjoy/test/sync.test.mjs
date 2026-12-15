import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { sync } from '../index.mjs';
import { openDatabase, readSettings, writeSetting } from '../lib/settings.mjs';

/** A folder with a bridge file, a state file and an Enjoy database. */
async function makeWorld() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-sync-'));
  const database = path.join(root, 'enjoy_database.sqlite');
  const db = await openDatabase(database);
  db.exec(
    'CREATE TABLE user_settings (id VARCHAR(255) NOT NULL PRIMARY KEY, key VARCHAR(255) NOT NULL, value TEXT NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)',
  );
  db.prepare(
    'INSERT INTO user_settings (id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(
    'id-1',
    'gpt_engine',
    JSON.stringify({ name: 'enjoyai', models: { default: 'gpt-4o' } }),
    '2026-11-14 10:00:00.000 +00:00',
    '2026-11-14 10:00:00.000 +00:00',
  );
  db.close();

  const bridgeFile = path.join(root, 'enjoy-novadesk.json');
  const stateFile = path.join(root, 'state.json');
  const env = { ...process.env, ENJOY_DATABASE: database };

  return { root, database, bridgeFile, stateFile, env };
}

const BRIDGE = {
  provider: {
    name: 'NovaDesk',
    key: 'novadesk-enjoy',
    baseUrl: 'http://127.0.0.1:3425/v1',
    gatewayUrl: 'http://127.0.0.1:3425',
  },
  models: [
    { id: 'group/gp-glm5.3', name: 'gp-GLM5.3', context: 1000000, output: 128000, images: false },
    { id: 'group/gp-kimi-k3.1-pro', name: 'gp-Kimi K3.1 Pro', context: 1048576, output: 1048576, images: false },
  ],
};

test('the bridge NovaDesk writes brings Enjoy the models', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));

  const result = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });

  assert.equal(result.ok, true);
  assert.equal(result.connected, true);
  assert.deepEqual(result.written, ['openai', 'gpt_engine']);

  const db = await openDatabase(world.database);
  const settings = readSettings(db);
  assert.equal(settings.openai.key, 'novadesk-enjoy');
  assert.equal(settings.openai.baseUrl, 'http://127.0.0.1:3425/v1');
  assert.equal(settings.openai.models, 'group/gp-glm5.3,group/gp-kimi-k3.1-pro');
  assert.equal(settings.gpt_engine.name, 'openai');
  assert.equal(settings.gpt_engine.models.default, 'group/gp-glm5.3');
  db.close();
});

test('NovaDesk stepping out puts Enjoy back as it was', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });

  // NovaDesk takes the key out of the file again when the agent is disconnected.
  fs.writeFileSync(
    world.bridgeFile,
    JSON.stringify({ provider: { name: 'NovaDesk', key: '', baseUrl: '' }, models: [] }, null, 2),
  );
  const result = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });

  assert.equal(result.connected, false);
  assert.deepEqual(result.reverted, ['openai', 'gpt_engine']);

  const db = await openDatabase(world.database);
  const settings = readSettings(db);
  // The openai row was not there before, so it is gone again.
  assert.equal(settings.openai, null);
  assert.deepEqual(settings.gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('a bridge file that is not there means Enjoy is not on NovaDesk', async () => {
  const world = await makeWorld();
  const result = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });
  // Nothing was written yet, so there is nothing to put back either.
  assert.equal(result.ok, true);
  assert.equal(result.connected, false);
  assert.deepEqual(result.reverted, []);
});

test('a bridge file taken away puts Enjoy back as it was', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });

  // NovaDesk removes the file altogether when the agent is disconnected.
  fs.rmSync(world.bridgeFile);
  const result = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });

  assert.equal(result.connected, false);
  assert.deepEqual(result.reverted, ['openai', 'gpt_engine']);

  const db = await openDatabase(world.database);
  assert.equal(readSettings(db).openai, null);
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('a machine without Enjoy is reported', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enjoy-none-'));
  const result = await sync({
    bridgeFile: path.join(root, 'bridge.json'),
    stateFile: path.join(root, 'state.json'),
    env: { ...process.env, ENJOY_DATABASE: path.join(root, 'nope.sqlite') },
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /ENJOY_DATABASE/);
});

test('syncing twice writes nothing the second time', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));

  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  const again = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });

  assert.deepEqual(again.written, []);
});

// The busy timeout is 5s, so this test needs longer than Bun's 5s default.
test('a database Enjoy has locked is reported, not thrown', { timeout: 30000 }, async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));

  // Enjoy holds its database while it runs.
  const holder = await openDatabase(world.database);
  holder.exec('BEGIN EXCLUSIVE');
  try {
    const result = await sync({
      bridgeFile: world.bridgeFile,
      stateFile: world.stateFile,
      env: world.env,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /database.*(locked|busy)/i);
    // Nothing was backed up or written while Enjoy held the lock.
    assert.equal(fs.existsSync(world.stateFile), false);
  } finally {
    holder.exec('ROLLBACK');
    holder.close();
  }

  // Once Enjoy lets go, the sync goes through.
  const after = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });
  assert.equal(after.ok, true);
  assert.equal(after.connected, true);
});

test('a bridge file that cannot be parsed is not a disconnect', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  const stateBefore = fs.readFileSync(world.stateFile, 'utf8');

  // A half-written file: acting on it as a disconnect would throw away
  // the backups while NovaDesk is still connected.
  fs.writeFileSync(world.bridgeFile, '{"provider": {"key": "mag');
  const result = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /bridge/);
  assert.equal(fs.readFileSync(world.stateFile, 'utf8'), stateBefore);
  const db = await openDatabase(world.database);
  assert.equal(readSettings(db).openai.key, 'novadesk-enjoy');
  db.close();
});

test('a state file that cannot be read stops the sync', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });

  // The state file holds the only copy of the originals.
  fs.writeFileSync(world.stateFile, 'not json');
  fs.rmSync(world.bridgeFile);
  const result = await sync({
    bridgeFile: world.bridgeFile,
    stateFile: world.stateFile,
    env: world.env,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /state/);
  const db = await openDatabase(world.database);
  assert.equal(readSettings(db).openai.key, 'novadesk-enjoy');
  db.close();
});

test('syncs landing together keep the first pre-NovaDesk backup', async () => {
  const world = await makeWorld();
  const bridge2 = {
    ...BRIDGE,
    models: [...BRIDGE.models, { id: 'group/gp-qwen3.8', name: 'gp-Qwen3.8' }],
  };

  // Two changes land while the first sync is still running: the watcher's
  // syncs queue up behind it instead of reading the same state file at once.
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  const first = sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  fs.writeFileSync(world.bridgeFile, JSON.stringify(bridge2, null, 2));
  const second = sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);

  const state = JSON.parse(fs.readFileSync(world.stateFile, 'utf8'));
  assert.equal(state.had.openai, null);
  assert.deepEqual(state.had.gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });

  // And the way back still lands on the originals.
  fs.rmSync(world.bridgeFile);
  const back = await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  assert.deepEqual(back.reverted, ['openai', 'gpt_engine']);
  const db = await openDatabase(world.database);
  assert.equal(readSettings(db).openai, null);
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('disconnecting twice in a row changes nothing the second time', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  fs.rmSync(world.bridgeFile);

  const first = await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  assert.deepEqual(first.reverted, ['openai', 'gpt_engine']);
  const again = await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  assert.equal(again.ok, true);
  assert.deepEqual(again.reverted, []);

  const db = await openDatabase(world.database);
  assert.deepEqual(readSettings(db).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  db.close();
});

test('a disconnect keeps a row the user changed in Enjoy meanwhile', async () => {
  const world = await makeWorld();
  fs.writeFileSync(world.bridgeFile, JSON.stringify(BRIDGE, null, 2));
  await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });

  // The user picks their own key again in Enjoy's settings while NovaDesk
  // is still connected.
  const mine = { key: 'sk-mine', baseUrl: 'https://api.openai.com/v1', models: 'gpt-4o' };
  const db = await openDatabase(world.database);
  writeSetting(db, 'openai', mine);
  db.close();

  fs.rmSync(world.bridgeFile);
  const result = await sync({ bridgeFile: world.bridgeFile, stateFile: world.stateFile, env: world.env });
  assert.deepEqual(result.reverted, ['gpt_engine']);

  const after = await openDatabase(world.database);
  assert.deepEqual(readSettings(after).openai, mine);
  assert.deepEqual(readSettings(after).gpt_engine, { name: 'enjoyai', models: { default: 'gpt-4o' } });
  after.close();
});
