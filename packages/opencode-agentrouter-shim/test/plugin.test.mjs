import test from 'node:test';
import assert from 'node:assert/strict';

import plugin, { _internal } from '../index.mjs';
import { onRequest } from '../hooks.mjs';
import { createImageCompressor } from '../src/images.mjs';
import { sanitizeResponsesRequest, ShimError } from '../src/sanitize.mjs';

// 1x1 transparent PNG
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const silentClient = { app: { log: () => Promise.resolve() } };

/** Minimal stand-in for the AI SDK `fetch` contract: remembers what the plugin sent. */
function stubFetch(responder = () => new Response('{}', { status: 200 })) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return responder(url, init);
  };
  return { calls, restore: () => { globalThis.fetch = previous; } };
}

function responsesBody(overrides = {}) {
  return {
    model: 'gpt-5',
    stream: true,
    store: false,
    prompt_cache_key: 'cache-1',
    input: [
      { type: 'message', id: 'msg_1', role: 'user', content: [{ type: 'input_text', text: 'hello' }] },
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'secret', summary: [] },
      { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'shell', arguments: '{"cmd":"ls"}' },
      { type: 'function_call_output', id: 'fco_1', call_id: 'call_1', output: [{ type: 'input_text', text: 'ok' }] },
    ],
    ...overrides,
  };
}

test('sanitize drops reasoning items and replayable ids, keeps everything else', () => {
  const { body, stats } = sanitizeResponsesRequest(responsesBody());
  assert.equal(stats.reasoning_items_removed, 1);
  assert.equal(stats.item_ids_removed, 3);
  assert.deepEqual(body.input.map((item) => item.type), ['message', 'function_call', 'function_call_output']);
  assert.equal('id' in body.input[0], false);
  assert.equal(body.input[1].call_id, 'call_1');
  assert.equal(body.store, false);
  assert.equal(body.prompt_cache_key, 'cache-1');
});

test('sanitize refuses opaque state only in strict mode', () => {
  const body = responsesBody({ previous_response_id: 'resp_1' });
  assert.equal(sanitizeResponsesRequest(body).stats.opaque_state_items, 1);
  assert.throws(() => sanitizeResponsesRequest(body, { strict: true }), (error) => {
    assert.ok(error instanceof ShimError);
    assert.equal(error.code, 'stateful_reference_unsupported');
    return true;
  });
});

test('the default export is what novadesk loads', async () => {
  assert.equal(typeof plugin.server, 'function');
  assert.equal(plugin.id, 'agentrouter-responses-shim');
  const hooks = await plugin.server({ client: silentClient }, {});
  assert.equal(hooks.auth.provider, 'agentrouter');
  assert.deepEqual(hooks.auth.methods.map((method) => method.type), ['api']);
  assert.equal(hooks.provider.id, 'agentrouter');
});

test('config registers a Responses-API provider and leaves user config alone', async () => {
  const hooks = await _internal.server({ client: silentClient }, { models: ['gpt-5'] });
  const cfg = {};
  await hooks.config(cfg);
  assert.equal(cfg.provider.agentrouter.npm, '@ai-sdk/openai');
  assert.equal(cfg.provider.agentrouter.api, 'https://agentrouter.org/v1');
  assert.equal(cfg.provider.agentrouter.models['gpt-5'].api.npm, '@ai-sdk/openai');

  const existing = { provider: { agentrouter: { npm: '@ai-sdk/openai-compatible', models: {} } } };
  await hooks.config(existing);
  assert.equal(existing.provider.agentrouter.npm, '@ai-sdk/openai-compatible');
  assert.deepEqual(existing.provider.agentrouter.models, {});
});

test('fetch rewrites /responses bodies and reopens the length headers', async () => {
  const hooks = await _internal.server({ client: silentClient }, { imageMode: 'off' });
  const loader = await hooks.auth.loader(async () => ({ type: 'api', key: 'sk-test' }));
  assert.equal(loader.baseURL, 'https://agentrouter.org/v1');
  assert.equal(loader.apiKey, 'sk-test');

  const stub = stubFetch();
  try {
    const sent = JSON.stringify(responsesBody());
    await loader.fetch('https://agentrouter.org/v1/responses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(sent.length), authorization: 'Bearer sk-test' },
      body: sent,
    });
  } finally {
    stub.restore();
  }

  const [call] = stub.calls;
  const forwarded = JSON.parse(call.init.body);
  assert.deepEqual(forwarded.input.map((item) => item.type), ['message', 'function_call', 'function_call_output']);
  assert.equal(call.init.headers.get('content-length'), null);
  assert.equal(call.init.headers.get('authorization'), 'Bearer sk-test');
});

test('fetch never touches chat completions or clean responses bodies', async () => {
  const hooks = await _internal.server({ client: silentClient }, { imageMode: 'off' });
  const loader = await hooks.auth.loader(async () => ({ type: 'api', key: 'sk-test' }));
  const stub = stubFetch();
  const clean = JSON.stringify({ model: 'gpt-5', messages: [{ role: 'user', content: 'hi' }] });
  const alreadyClean = JSON.stringify({ model: 'gpt-5', input: 'plain text' });
  try {
    await loader.fetch('https://agentrouter.org/v1/chat/completions', { method: 'POST', body: clean });
    await loader.fetch('https://agentrouter.org/v1/responses', { method: 'POST', body: alreadyClean });
    await loader.fetch('https://agentrouter.org/v1/responses', { method: 'POST', body: clean });
  } finally {
    stub.restore();
  }
  assert.equal(stub.calls[0].init.body, clean);
  assert.equal(stub.calls[1].init.body, alreadyClean);
  // non-array input is not a Responses conversation payload: forwarded byte for byte
  assert.equal(stub.calls[2].init.body, clean);
});

test('strict mode answers with a vendor-shaped 400 instead of forwarding', async () => {
  const hooks = await _internal.server({ client: silentClient }, { imageMode: 'off', strict: true });
  const loader = await hooks.auth.loader(async () => ({ type: 'api', key: 'sk-test' }));
  const stub = stubFetch();
  let response;
  try {
    response = await loader.fetch('https://agentrouter.org/v1/responses', {
      method: 'POST',
      body: JSON.stringify(responsesBody({ conversation: 'conv_1' })),
    });
  } finally {
    stub.restore();
  }
  assert.equal(stub.calls.length, 0);
  assert.equal(response.status, 400);
  const payload = await response.json();
  assert.equal(payload.error.code, 'stateful_reference_unsupported');
  assert.equal(payload.error.param, 'conversation');
});

test('inline images are converted when an encoder exists and skipped when it does not', async () => {
  const sharp = (bytes) => ({
    metadata: async () => ({ format: 'png', depth: 'uchar', pages: 1 }),
    keepMetadata() { return this; },
    webp() { return this; },
    timeout() { return this; },
    toBuffer: async () => Buffer.from('much-smaller-webp'),
  });
  const body = () => ({
    model: 'gpt-5',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_image', image_url: PNG_DATA_URL }] }],
  });

  const withEncoder = createImageCompressor({ imageMode: 'lossy', sharpLoader: async () => sharp });
  const converted = await withEncoder(body());
  assert.equal(converted.changed, true);
  assert.equal(converted.stats.images_converted, 1);
  assert.match(converted.body.input[0].content[0].image_url, /^data:image\/webp;base64,/);

  const withoutEncoder = createImageCompressor({ imageMode: 'lossy', sharpLoader: async () => { throw new Error('sharp unavailable'); } });
  const skipped = await withoutEncoder(body());
  assert.equal(skipped.changed, false);
  assert.equal(skipped.stats.skipped_no_encoder, 1);
  assert.equal(skipped.body.input[0].content[0].image_url, PNG_DATA_URL);
});

test('provider.models discovers the account model list and keeps configured entries', async () => {
  const plain = await _internal.server({ client: silentClient }, {
    models: { 'keep-me': { name: 'Configured model' } },
    modelDeny: ['embed'],
  });

  const stub = stubFetch(() => new Response(JSON.stringify({
    data: [{ id: 'gpt-5.1' }, { id: 'claude-sonnet-4.5' }, { id: 'text-embedding-3-large' }],
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  let models;
  try {
    models = await plain.provider.models({ models: { 'keep-me': { name: 'Configured model' } } }, { auth: { type: 'api', key: 'sk' } });
  } finally {
    stub.restore();
  }

  assert.equal(stub.calls[0].url, 'https://agentrouter.org/v1/models');
  assert.ok(models['gpt-5.1']);
  assert.ok(models['claude-sonnet-4.5']);
  assert.equal(models['text-embedding-3-large'], undefined);
  assert.equal(models['keep-me'].name, 'Configured model');
  assert.equal(models['claude-sonnet-4.5'].capabilities.reasoning, true);

  // no auth / discovery off: the configured list is returned unchanged
  const offline = await plain.provider.models({ models: { 'keep-me': {} } }, {});
  assert.deepEqual(Object.keys(offline), ['keep-me']);
  const discoveryOff = await _internal.server({ client: silentClient }, { discoverModels: false });
  assert.deepEqual(Object.keys(await discoveryOff.provider.models({ models: { 'a': {} } }, { auth: { type: 'api', key: 'k' } })), ['a']);
});

test('declareProvider: false turns the provider plugin into a no-op (hooks do the work)', async () => {
  const filterOnly = await _internal.server({ client: silentClient }, { declareProvider: false });
  assert.deepEqual(filterOnly, {});
  assert.equal(_internal.normalizeOptions({ declareProvider: false }).declareProvider, false);
  assert.equal(_internal.normalizeOptions({}).declareProvider, true);
});

test('the gateway hook filters an existing provider without any sign-in', async () => {
  const reports = [];
  const ctx = { options: { imageMode: 'off' }, report: (code, bytes) => reports.push([code, bytes]) };

  const rewritten = await onRequest(responsesBody(), ctx);
  assert.deepEqual(rewritten.input.map((item) => item.type), ['message', 'function_call', 'function_call_output']);
  assert.equal(rewritten.store, false);
  assert.equal(reports[0][0], 'ready');

  // nothing to strip: the hook returns undefined so novadesk keeps the original body
  assert.equal(await onRequest({ model: 'gpt-5', input: 'plain text' }, ctx), undefined);
  // a protocol without a Responses input array is left alone
  assert.equal(await onRequest({ model: 'gpt-5', messages: [{ role: 'user', content: 'hi' }] }, ctx), undefined);
  assert.equal(reports.at(-1)[0], 'skipped');
});

test('the hook only touches the providers it is meant for', async () => {
  const reports = [];
  const ctx = (model) => ({ model, options: { imageMode: 'off' }, report: (code) => reports.push(code) });

  assert.ok(await onRequest(responsesBody(), ctx('agentrouter/gpt-6-astra')));
  assert.ok(await onRequest(responsesBody(), ctx('agentrouter-plugin/gpt-6-astra')));
  assert.equal(await onRequest(responsesBody(), ctx('openai/gpt-5')), undefined);
  assert.equal(reports.at(-1), 'skipped');
  // no model id at all: cannot tell the provider, so it acts
  assert.ok(await onRequest(responsesBody(), ctx(undefined)));
  // hookProviders: [] opts into every provider
  const everywhere = { options: { imageMode: 'off', hookProviders: [] }, report: () => {} };
  assert.ok(await onRequest(responsesBody(), { ...everywhere, model: 'openai/gpt-5' }));
});

test('invalid options fall back instead of throwing', () => {
  const warnings = [];
  const options = _internal.normalizeOptions({
    serverUrl: 'ftp://nope', apiStyle: 'grpc', imageMode: 'ultra', imageQuality: 900, strict: 'yes',
  }, { onWarning: (message) => warnings.push(message) });
  assert.equal(options.serverUrl, 'https://agentrouter.org/v1');
  assert.equal(options.apiStyle, 'responses');
  assert.equal(options.imageMode, 'lossy');
  assert.equal(options.imageQuality, 90);
  assert.equal(options.strict, false);
  assert.equal(warnings.length, 5);
});

test('modelApi patterns can move a model to chat completions', () => {
  const options = _internal.normalizeOptions({ modelApi: { 'gpt-4o': 'chat', '/^o1/': 'chat' } });
  assert.equal(_internal.apiStyleFor('gpt-4o', options), 'chat');
  assert.equal(_internal.apiStyleFor('o1-preview', options), 'chat');
  assert.equal(_internal.apiStyleFor('gpt-5', options), 'responses');
  assert.equal(_internal.modelEntry('gpt-4o', options).api.npm, '@ai-sdk/openai-compatible');
});
