import test from 'node:test';
import assert from 'node:assert/strict';
import { startService } from '../../src/server/lifecycle.mjs';
import plugin from '../../index.mjs';
import { readFile, stat } from 'node:fs/promises';

test('loopback service starts and releases its own port', async () => {
  const service = await startService({ port: 0 });
  assert.equal(service.server.address().address, '127.0.0.1');
  await service.close();
  assert.equal(service.server.listening, false);
});

test('occupied port fails without connecting to or killing its owner', async () => {
  const first = await startService({ port: 0 });
  try {
    await assert.rejects(startService({ port: first.port }), { code: 'EADDRINUSE' });
    assert.equal(first.server.listening, true);
  } finally { await first.close(); }
});

test('plugin initialization is singleton and honors a moved CLI service port', async () => {
  const reservation = await startService({ port: 0 });
  const port = reservation.port;
  await reservation.close();
  await plugin({}, { servicePort: port });
  const key = Symbol.for('novadesk.project-rules.service.v1');
  const first = globalThis[key];
  try {
    const record = new URL(`../../page/runtime-${port}.js`, import.meta.url);
    const original = await stat(record);
    await new Promise(resolve => setTimeout(resolve, 20));
    await plugin({}, { servicePort: port });
    assert.equal((await stat(record)).mtimeMs, original.mtimeMs);
    assert.equal(globalThis[key], first);
    const moved = await startService({ port: 0 });
    const movedPort = moved.port;
    await moved.close();
    await plugin({}, { servicePort: movedPort });
    assert.equal(first.server.listening, false);
    assert.equal(globalThis[key].port, movedPort);
  } finally { await globalThis[key].close(); delete globalThis[key]; }
});

test('concurrent initialization shares startup and failed port move preserves a live service', async () => {
  const reservation = await startService({ port: 0 });
  const port = reservation.port;
  await reservation.close();
  const key = Symbol.for('novadesk.project-rules.service.v1');
  const occupied = await startService({ port: 0 });
  try {
    await Promise.all([plugin({}, { servicePort: port }), plugin({}, { servicePort: port })]);
    const active = globalThis[key];
    await assert.rejects(plugin({}, { servicePort: occupied.port }), { code: 'EADDRINUSE' });
    const readiness = await readFile(new URL(`../../page/runtime-${occupied.port}.js`, import.meta.url), 'utf8');
    assert.ok(readiness.includes('"ready":false'));
    assert.ok(!readiness.includes('token'));
    await plugin({}, { servicePort: port });
    assert.equal(globalThis[key], active);
    assert.equal(active.server.listening, true);
  } finally { await globalThis[key]?.close(); delete globalThis[key]; await occupied.close(); }
});
