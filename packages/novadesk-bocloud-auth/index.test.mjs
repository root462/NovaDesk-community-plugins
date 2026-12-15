import test from 'node:test';
import assert from 'node:assert/strict';
import { BoCloudAuthPlugin, BASE, PROVIDER } from './index.mjs';

test('registers a distinct Chat-only provider', async () => {
  const plugin = await BoCloudAuthPlugin();
  const cfg = { provider: { bocloud: { name: 'Existing' } } };
  await plugin.config(cfg);
  assert.equal(cfg.provider.bocloud.name, 'Existing');
  assert.equal(cfg.provider[PROVIDER].api, BASE);
  assert.equal(cfg.provider[PROVIDER].npm, '@ai-sdk/openai-compatible');
  assert.equal(plugin.auth.provider, PROVIDER);
  assert.deepEqual(await plugin.auth.loader(async () => undefined), {});
});

test('validates an explicitly entered API key and discovers only returned models', async t => {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(String(input), `${BASE}/models`);
    assert.equal(init.redirect, 'error');
    if (init.headers.get('Authorization') !== 'Bearer fixture-key') return new Response('', { status: 401 });
    return Response.json({ data: [{ id: 'BoCloud-2.0' }, { id: 'future-model', name: 'Future' }] });
  });
  const plugin = await BoCloudAuthPlugin();
  const method = plugin.auth.methods[0];
  assert.equal((await method.authorize({ key: '' })).type, 'failed');
  assert.equal((await method.authorize({ key: 'wrong' })).type, 'failed');
  assert.deepEqual(await method.authorize({ key: ' fixture-key ' }), { type: 'success', key: 'fixture-key' });
  const cfg = {};
  await plugin.config(cfg);
  const models = await plugin.provider.models(cfg.provider[PROVIDER], { auth: { type: 'api', key: 'fixture-key' } });
  assert.deepEqual(Object.keys(models), ['BoCloud-2.0', 'future-model']);
  assert.equal(models['BoCloud-2.0'].limit.context, 1000000);
  assert.equal(models['future-model'].name, 'Future');
  await assert.rejects(plugin.provider.models(cfg.provider[PROVIDER], { auth: { type: 'api', key: 'wrong' } }), /401/);
});

test('forwards authorized Chat requests without leaking the key to another origin', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(String(input), `${BASE}/chat/completions`);
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.get('Authorization'), 'Bearer fixture-key');
    assert.equal(init.headers.get('Content-Type'), 'application/json');
    assert.equal(init.redirect, 'error');
    return new Response('ok');
  });
  const plugin = await BoCloudAuthPlugin();
  const loader = await plugin.auth.loader(async () => ({ type: 'api', key: 'fixture-key' }));
  const response = await loader.fetch(`${BASE}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(await response.text(), 'ok');
  assert.throws(() => loader.fetch('https://unrelated.example/v1/chat/completions', {}), /outside/);
  assert.throws(() => loader.fetch('https://bomate.cn/api/usage', {}), /outside/);
  assert.equal(fetchMock.mock.callCount(), 1);
});
