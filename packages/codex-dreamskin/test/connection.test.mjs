import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectionFor } from '../src/connection.mjs';
import { startServer } from '../src/server.mjs';

test('updates preserve the editor URL after replacing the installation and restart its service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dreamskin-update-'));
  let app;
  try {
    app = await startServer({ root: join(root, 'themes') });
    const port = Number(new URL(app.url).port);
    const legacyFile = join(root, 'connection.js');
    await writeFile(legacyFile, `window.dreamSkinConnection = ${JSON.stringify(app.url)};\n`);
    const directory = join(root, 'persistent');
    const original = await connectionFor({ port, directory, legacyFile });
    assert.equal(original.url, app.url);
    await rm(legacyFile);
    const updated = await connectionFor({ port, directory, legacyFile });
    assert.deepEqual(updated, original);
    await app.close();
    app = await startServer({ port, root: join(root, 'themes'), accessKey: updated.accessKey });
    assert.equal((await fetch(new URL('api/status', original.url))).status, 200);
    const page = await fetch(original.url, { headers: { Origin: 'null' } });
    assert.match(await page.text(), /meta name="dreamskin-version"/);
    assert.match(page.headers.get('access-control-expose-headers'), /X-DreamSkin-Version/);
    assert.match(page.headers.get('x-dreamskin-version'), /^\d+\.\d+\.\d+$/);
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }); }
});

test('concurrent hosts share a credential and corrupt credentials fail closed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dreamskin-session-'));
  try {
    const [first, second] = await Promise.all([connectionFor({ port: 47823, directory }), connectionFor({ port: 47823, directory })]);
    assert.deepEqual(first, second);
    await writeFile(join(directory, 'connection-47823.json'), '{"schemaVersion":1,"accessKey":"invalid"}');
    await assert.rejects(connectionFor({ port: 47823, directory }), /凭据损坏/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
