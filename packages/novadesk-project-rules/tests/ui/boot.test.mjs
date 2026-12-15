import test from 'node:test';
import assert from 'node:assert/strict';
import '../../page/boot-target.js';
import { readFile } from 'node:fs/promises';
const serviceTarget = globalThis.rulesServiceTarget;

test('local desktop fallback and remote proxy are distinct', () => {
  assert.equal(serviceTarget({ host: '127.0.0.1', port: 3497 }).origin, 'http://127.0.0.1:3497');
  assert.equal(serviceTarget({ host: 'wails.localhost', port: 3497 }).origin, 'http://127.0.0.1:3497');
  assert.equal(serviceTarget({ host: 'example.com', service: 'https://example.com/_novadesk/service/' }).pathname, '/_novadesk/service/');
  assert.throws(() => serviceTarget({ host: 'example.com' }));
  assert.throws(() => serviceTarget({ host: 'localhost', service: 'javascript:alert(1)' }));
});

test('opaque-origin launcher uses classic scripts without an import chain', async () => {
  const html = await readFile(new URL('../../page/index.html', import.meta.url), 'utf8');
  const boot = await readFile(new URL('../../page/boot.js', import.meta.url), 'utf8');
  assert.ok(!html.includes('type="module"'));
  assert.ok(!/^import\s/m.test(boot));
  assert.ok(boot.includes('runtime-'));
  assert.ok(boot.includes('runtime.ready'));
});
