import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.mjs';

async function withServer(run) {
  const root = await mkdtemp(join(tmpdir(), 'dreamskin-api-test-'));
  let server;
  try {
    server = await startServer({ root });
    await run(server.url);
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
}

test('workbench serves assets and reads an empty theme library', async () => {
  await withServer(async url => {
    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /外观定制/);
    const script = await fetch(new URL('app.js', url));
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
    const response = await fetch(new URL('api/status', url));
    assert.equal(response.status, 200);
    const status = await response.json();
    assert.equal(status.active, null);
    assert.deepEqual(status.themes, []);
    const projectResponse = await fetch(new URL('api/project', url));
    assert.equal(projectResponse.status, 200);
    const project = await projectResponse.json();
    assert.match(project.version, /^\d+\.\d+\.\d+$/);
    assert.equal(typeof project.runtime.present, 'boolean');
    assert.match(project.runtime.version, /^22\./);
    assert.deepEqual(Object.keys(project).sort(), ['architecture', 'name', 'platform', 'runtime', 'supported', 'upstreamCommit', 'version']);
  });
});

test('capability, origin and request format protect API operations', async () => {
  await withServer(async url => {
    const origin = new URL(url).origin;
    assert.equal((await fetch(`${origin}/api/status`)).status, 404);
    const denied = await fetch(new URL('api/status', url), { headers: { Origin: 'https://example.com' } });
    assert.equal(denied.status, 403);
    const sandbox = await fetch(new URL('api/status', url), { headers: { Origin: 'null' } });
    assert.equal(sandbox.status, 200);
    assert.equal(sandbox.headers.get('access-control-allow-origin'), 'null');
    const preflight = await fetch(new URL('api/preferences', url), { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'null');
    const malformed = await fetch(new URL('api/import', url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    assert.equal(malformed.status, 400);
    const unsupported = await fetch(new URL('api/import', url), { method: 'POST', body: '{}' });
    assert.equal(unsupported.status, 415);
    const invalid = await fetch(new URL('api/import', url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: '../invalid' }) });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /编码/);
  });
});

test('an open editor URL remains valid after restarting its service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dreamskin-reconnect-test-'));
  const accessKey = 'a'.repeat(64);
  let app;
  try {
    app = await startServer({ root, accessKey });
    const original = app.url;
    const port = Number(new URL(original).port);
    assert.equal((await fetch(new URL('api/identity', original))).status, 200);
    await app.close();
    app = undefined;
    app = await startServer({ root, port, accessKey });
    assert.equal(app.url, original);
    assert.equal((await fetch(new URL('api/status', original))).status, 200);
    assert.equal((await fetch(original.replace(accessKey, 'b'.repeat(64)))).status, 404);
    await assert.rejects(startServer({ root, accessKey: '../invalid' }), /凭据无效/);
  } finally {
    await app?.close();
    await rm(root, { force: true, recursive: true });
  }
});
