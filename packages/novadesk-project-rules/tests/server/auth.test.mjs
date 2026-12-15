import test from 'node:test';
import assert from 'node:assert/strict';
import { startService } from '../../src/server/lifecycle.mjs';
import { get } from 'node:http';

test('bootstrap carries a private token; API needs token, origin and Host', async () => {
  const service = await startService({ port: 0 });
  try {
    const response = await fetch(service.url);
    const html = await response.text();
    const token = html.match(/name="rules-token" content="([a-f0-9]+)"/)[1];
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(service.url + 'api/v1/catalog')).status, 401);
    assert.equal((await fetch(service.url + 'api/v1/catalog', { headers: { 'x-rules-token': token, Origin: 'https://evil.example' } })).status, 403);
    const allowed = await fetch(service.url + 'api/v1/catalog', { headers: { 'x-rules-token': token, Origin: 'null' } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'null');
    const rejected = await new Promise((resolve, reject) => get(service.url + 'api/v1/catalog', { headers: { Host: 'evil.example', 'x-rules-token': token } }, result => { result.resume(); resolve(result.statusCode); }).on('error', reject));
    assert.equal(rejected, 403);
  } finally { await service.close(); }
});

test('untrusted uiOrigin cannot widen executable or connection CSP sources', async () => {
  const service = await startService({ port: 0 });
  try {
    for (const origin of ['https://attacker.example', 'https://*']) {
      const response = await fetch(service.url + '?uiOrigin=' + encodeURIComponent(origin));
      assert.equal(response.status, 403);
    }
    const response = await fetch(service.url);
    assert.ok(response.headers.get('content-security-policy').includes("script-src 'self'"));
    assert.ok(!response.headers.get('content-security-policy').includes('attacker'));
  } finally { await service.close(); }
});

test('expired tokens expose only sanitized errors to validated origins, never untrusted sources', async () => {
  const service = await startService({ port: 0 });
  try {
    for (const origin of ['null', new URL(service.url).origin]) {
      const response = await fetch(service.url + 'api/v1/catalog', { headers: { Origin: origin, 'x-rules-token': '0'.repeat(64) } });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      assert.equal(response.headers.get('access-control-expose-headers'), 'x-rules-epoch');
      assert.equal((await response.json()).error, 'unauthorized');
    }
    const rejected = await fetch(service.url + 'api/v1/catalog', { headers: { Origin: 'https://evil.example' } });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get('access-control-allow-origin'), null);
    const html = await fetch(service.url, { headers: { Origin: 'null' } });
    assert.equal(html.headers.get('access-control-allow-origin'), null);
    const badHost = await new Promise((resolve, reject) => get(service.url + 'api/v1/catalog', { headers: { Host: 'evil.example', Origin: 'null' } }, result => { result.resume(); resolve(result); }).on('error', reject));
    assert.equal(badHost.statusCode, 403);
    assert.equal(badHost.headers['access-control-allow-origin'], undefined);
  } finally { await service.close(); }
});
