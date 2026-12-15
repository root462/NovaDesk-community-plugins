import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, configureTurns, onRequest as beforeRouting } from '../lib/turns.mjs';
import { onRequest, onProvider } from '../prompts.middleware.js';
import { TURN_FIELD } from '../lib/prompts.js';
import { emptyState, validateState } from '../lib/store.mjs';

const rules = { 'one/a': { prompt: 'A' }, 'two/a': { prompt: 'B' }, 'group/dev': { prompt: 'group' } };
const switched = 'first-or-switch';
const offline = async () => { throw new Error('unavailable'); };

// Simulate the two separate engines. A fresh middleware context is shared
// only by the provider attempts of one request, never by two turns.
function gateway(frequency = switched, fetcher = offline) {
  const track = createTracker(fetcher);
  return async (session, model, body = {}, extra = {}) => {
    const ctx = { protocol: 'anthropic', session, model, ...extra };
    const request = await track(structuredClone(body), ctx, frequency) ?? body;
    const mw = { protocol: ctx.protocol, model, state: {}, options: { frequency, rules } };
    const original = onRequest(request, mw) ?? request;
    assert.deepEqual(original, body);
    return (routed = model) => {
      const [id, ...name] = routed.split('/');
      return onProvider(structuredClone(original), { ...mw, provider: { id, model: name.join('/') } });
    };
  };
}

test('fresh and legacy settings default to first turn and model changes', async () => {
  assert.equal(emptyState().frequency, switched);
  assert.equal(validateState({ rules, frequency: 'unknown' }).frequency, switched);
  const legacy = validateState({ rules });
  assert.equal(legacy.frequency, switched);
  const send = gateway(legacy.frequency);
  const results = [];
  for (const model of ['one/a','one/a','two/a','two/a','one/a']) {
    results.push((await send('s', model))()?.system);
  }
  assert.deepEqual(results, ['A', undefined, 'B', undefined, 'A']);
});

test('saved choices override the default, including per-request injection', async () => {
  for (const frequency of ['always', 'first', switched, 'smart']) {
    assert.equal(validateState({ rules, frequency }).frequency, frequency);
  }
  const send = gateway('always');
  for (let i = 0; i < 3; i++) assert.equal((await send('s', 'one/a'))().system, 'A');
});

test('smart restores missing rules on follow-ups and checks each route independently', async () => {
  let lookups = 0;
  const send = gateway('smart', () => { lookups++; });
  for (const system of ['base', 'base', 'base\n\ngroup', 'base\n\nA', 'base\n\ngroup\n\nA']) {
    const attempt = await send('same', 'group/dev', { system });
    for (const [model, text] of [['one/a', 'A'], ['two/a', 'B']]) {
      const missing = ['group', text].filter(value => !system.split('\n').includes(value));
      assert.equal(attempt(model)?.system, missing.length ? [system, ...missing].join('\n\n') : undefined);
    }
  }
  assert.equal(lookups, 0);
});

test('first-or-switch isolates conversations and handles A → B → A and unconfigured models', async () => {
  const send = gateway();
  for (const [session, model, expected] of [
    ['x','one/a','A'], ['y','one/a','A'], ['x','one/a'], ['x','two/a','B'],
    ['x','two/a'], ['y','one/a'], ['x','one/a','A'], ['x','none/z'], ['x','one/a','A']
  ]) assert.equal((await send(session, model))()?.system, expected);
  for (const other of [{ key: { id: 'other' } }, { agent: 'other' }, { kind: 'subagent' }]) {
    assert.equal((await send('x','one/a',{},other))().system, 'A');
  }
});

test('only-first suppresses switches and reserves an opening before concurrent turns', async () => {
  const send = gateway('first');
  const [first, duplicate, changed] = await Promise.all([send('s','one/a'),send('s','one/a'),send('s','two/a')]);
  assert.equal(first().system, 'A');
  assert.equal(duplicate(), undefined);
  assert.equal(changed(), undefined);
  assert.equal((await send('other','two/a'))().system, 'B');
});

test('a group uses the previous real member for each independent attempt and strips internal hints', async () => {
  let member = 'one/a', status = 200;
  const calls = [];
  const send = gateway(switched, async (url, options) => {
    calls.push([url.href, options.redirect]);
    return Response.json({ route: { asked: 'group/dev', done: true, status, model: member } });
  });
  const turn = () => send('session x&y', 'group/dev', { system: 'base' }, { options: { gatewayAddress: '127.0.0.1:5678' } });
  assert.equal((await turn())('one/a').system, 'base\n\ngroup\n\nA');
  assert.equal(calls.length, 0);
  const attempt = await turn();
  assert.deepEqual(calls, [['http://127.0.0.1:5678/v1/novadesk/route?session=session+x%26y','error']]);
  assert.equal(attempt('one/a'), undefined);
  assert.equal(attempt('two/a').system, 'base\n\ngroup\n\nB');
  member = 'two/a';
  assert.equal((await turn())('two/a'), undefined);
  assert.equal((await turn())('one/a').system, 'base\n\ngroup\n\nA');
  status = 503;
  assert.equal((await turn())('two/a').system, 'base\n\ngroup\n\nB');
});

test('a change in automatic group spelling is not a switch, but a different routed model is', async () => {
  const catalog = 'auto/kimi-k3.1-pro', internal = 'group/auto-kimi-k3-1-pro';
  const send = gateway(switched, async () =>
    Response.json({ route: { asked: internal, done: true, status: 200, model: 'one/a' } }));
  assert.equal((await send('s', internal))('one/a').system, 'A');
  const repeat = await send('s', catalog);
  assert.equal(repeat('one/a'), undefined);
  assert.equal(repeat('two/a').system, 'B');
  assert.equal((await send('s', 'auto/glm-5.4'))('one/a').system, 'A');
});

test('all four protocols recognize replayed history and independent identical openings without session headers', async () => {
  const user = { role: 'user', content: 'hello' };
  const answer = { role: 'assistant', content: 'hi' };
  const gemini = { role: 'user', parts: [{ text: 'hello' }] };
  for (const [protocol, first, later] of [
    ['anthropic', { messages: [user] }, { messages: [user,answer,user] }],
    ['chat', { messages: [user] }, { messages: [user,answer,{role:'tool',content:'ok'}] }],
    ['responses', { input: 'hello' }, { input: [{role:'user',content:[{type:'input_text',text:'hello'}]}, {type:'function_call_output'}] }],
    ['gemini', { contents: [gemini] }, { contents: [gemini,{role:'model',parts:[]},gemini] }]
  ]) {
    const send = gateway();
    const run = async (body, model = 'one/a') => (await send('', model, body, { protocol }))();
    assert.ok(await run(first), protocol);
    assert.equal(await run(later), undefined, protocol);
    assert.ok(await run(later, 'two/a'), protocol);
    assert.ok(await run(first, 'two/a'), protocol);
  }
});

test('body session identifiers work with incremental input and are independent of text', async () => {
  for (const fields of [{ conversation: {id:'s'} }, { metadata:{session_id:'s'} },
    { metadata:{user_id:'{"session_id":"s"}'} }, { metadata:{user_id:'user_abc_session_s'} }]) {
    const send = gateway();
    const run = async text => (await send('', 'one/a', {...fields,messages:[{role:'user',content:text}]}))();
    assert.equal((await run('hello')).system, 'A');
    assert.equal(await run('different'), undefined);
  }
});

test('missing identity falls back to injection, and native Codex passthrough stays unmodified', async () => {
  const track = createTracker(offline);
  for (let i = 0; i < 2; i++) {
    assert.equal(await track({}, { protocol:'anthropic', model:'one/a' }, switched), undefined);
    assert.equal(await track({input:'hi'}, { session:'s', protocol:'responses', path:'/backend-api/codex/responses', model:'native' }, switched), undefined);
  }
});

test('the host hook responds to live mode changes and skips work when paused', async () => {
  const ctx = { session: 's', model: 'one/a' };
  const use = (frequency, enabled = true) => configureTurns(validateState({ frequency, rules, enabled }));
  use('first');
  assert.equal(await beforeRouting({},ctx), undefined);
  assert.deepEqual(await beforeRouting({},ctx), { [TURN_FIELD]: '*' });
  use('first',false);
  assert.equal(await beforeRouting({},ctx), undefined);
  use('first');
  assert.equal(await beforeRouting({},ctx), undefined);
  use('always');
  assert.equal(await beforeRouting({},ctx), undefined);
});
