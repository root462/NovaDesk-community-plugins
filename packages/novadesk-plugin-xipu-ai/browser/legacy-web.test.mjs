import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { mountComposer } from './fixtures/legacy-composer.mjs';

const [worker, legacy] = await Promise.all(['page.js', 'legacy-web.js'].map(file => readFile(new URL(file, import.meta.url), 'utf8')));
const session = { id: 5, name: 'XIPU AI (NovaDesk v3)', model: 'fixture', contextCount: 0, prompt: '' };
const payload = { session_name: 'XIPU AI (NovaDesk)', model: session.model, text: '  fixture prompt\n', debug_web_session: true };
const endpoint = 'https://xipuai.xjtlu.edu.cn/jmapi/api/chat/completions';
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ sessions = [session], forward, handle, enabled = true, path = '/v3/chat', timer = setTimeout } = {}) {
  const calls = [], events = [], started = Promise.withResolvers();
  const location = new URL('https://xipuai.xjtlu.edu.cn' + path);
  const textarea = { value: '', getClientRects: () => [{}] };
  const root = { inert: false, contains: element => element === textarea,
    __vue_app__: { config: { globalProperties: { $pinia: { state: { value: { user: { token: 'fixture-key' } } } } } } } };
  const original = async (url, options) => {
    calls.push({ path: new URL(url).pathname, options });
    if (url === endpoint) return forward ? forward(options)
      : new Response('data: {"type":"string","data":"fixture reply"}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    if (url.includes('/api/chat/session?')) return Response.json({ code: 0, data: sessions });
    if (url.endsWith('/api/chat/saveSession')) {
      const row = { ...session, id: 6, name: JSON.parse(options.body).name };
      sessions.push(row);
      return Response.json({ code: 0, data: row });
    }
    if (url.includes('/api/chat/config?')) return Response.json({ code: 0, data: { models: [{ value: session.model, multimodal: true }] } });
    if (url.endsWith('/api/common/upload')) return Response.json({ code: 0, data: { url: 'https://example.invalid/fixture.png' } });
    assert.fail('Unexpected fetch');
  };
  const window = { fetch: original };
  const document = { querySelector: () => root, querySelectorAll: () => [textarea] };
  const ctx = vm.createContext({ document, location, window, localStorage: { getItem: () => 'en' },
    crypto, AbortController, TextDecoder, URL, atob, btoa, FormData, File, setTimeout: timer, clearTimeout });
  const factory = vm.runInContext(worker, ctx), legacyWeb = enabled ? vm.runInContext(legacy, ctx) : undefined;
  let dispatch, done;
  function send(extra) {
    done = Promise.withResolvers();
    dispatch = factory({ legacyWeb, emit(event) {
      events.push(event);
      if (event.kind === 'done') done.resolve(event);
    } });
    dispatch({ type: 'req', op: 'chat', job: 'one', payload: { ...payload, ...extra } });
  }
  let visible, stops = 0, sends = 0;
  const stop = () => { stops++; };
  const { input, chat, badge } = mountComposer(root, textarea, { ...session }, async request => {
    sends++;
    started.resolve();
    const last = { type: { __name: 'MessageGroup' }, props: { loading: true, onStop: stop,
      item: { userText: request.text, model: input.props.item.model, userFile: request.files[0] || null } } };
    chat.subTree.children.push(last);
    input.props.showExport++;
    const post = (body = request, url = endpoint) => window.fetch(url, { method: 'POST', body: JSON.stringify({ ...body, responseId: 'fixture history id' }) });
    const response = await (handle ? handle({ request, post, input, root, location }) : post());
    if (response) visible = await response.text();
    last.props.loading = false;
  }, stop);
  return { chat, input, badge, textarea, root, calls, events, window, original, started: started.promise, get done() { return done.promise; }, send,
    cancel: () => dispatch({ type: 'cancel', job: 'one' }), state: () => ({ visible, stops, sends }) };
}

async function prepareComposer({ sessions = [session], ...options } = {}) {
  const rows = [{ ...session, id: 1 }];
  const f = fixture({ sessions: rows, ...options });
  f.send();
  const setup = await f.done;
  assert.equal(setup.code, 'debug_web_session_unavailable');
  const name = /"(XIPU AI \(NovaDesk v3\) [0-9a-f-]{36})"/.exec(setup.message)[1];
  assert.ok(f.calls.every(call => !call.options.method));
  rows.push(...sessions.map(row => ({ ...row, name })));
  f.input.props.item.name = name;
  f.calls.length = f.events.length = 0;
  return f;
}

test('visible setup rejects an old conversation renamed to the issued name and pins the new ID', async () => {
  const old = { ...session }, rows = [old], f = fixture({ sessions: rows });
  f.send();
  const generated = /"(XIPU AI \(NovaDesk v3\) [0-9a-f-]{36})"/.exec((await f.done).message)[1];
  old.name = f.input.props.item.name = generated;
  f.send();
  assert.equal((await f.done).code, 'debug_web_session_unavailable');
  assert.ok(f.calls.every(call => !call.options.method));
  old.name = session.name;
  const owned = { ...session, id: 6, name: generated };
  rows.push(owned);
  f.input.props.item.id = owned.id;
  f.send();
  assert.equal((await f.done).message, undefined);
  owned.id = f.input.props.item.id = 7;
  f.send();
  assert.equal((await f.done).code, 'school_session_unsafe');
  assert.equal(f.state().sends, 1);
});

test('legacy Vue send displays and streams the same reply, forwards one verified image, and clears responseId', async () => {
  const f = await prepareComposer({ handle: async ({ post, root }) => { assert.equal(root.inert, true); return post(); } });
  f.send({ online: true, thinking: 'high', images: [{ mime: 'image/png', name: 'a.png', data: 'iVBORw0KGgo=' }] });
  assert.equal((await f.done).message, undefined);
  assert.deepEqual(f.events.map(e => e.kind), ['lifecycle', 'event', 'done']);
  assert.equal(f.events[1].event.data, 'fixture reply');
  assert.match(f.state().visible, /fixture reply/);
  assert.equal(f.state().sends, 1);
  assert.deepEqual(f.calls.map(call => call.path), ['/jmapi/api/chat/config', '/jmapi/api/chat/session', '/jmapi/api/common/upload',
    '/jmapi/api/chat/session', '/jmapi/api/chat/completions']);
  const options = f.calls.at(-1).options;
  assert.deepEqual(JSON.parse(options.body), { text: payload.text, files: ['https://example.invalid/fixture.png'], online: 1, thinking: 'high', sessionId: 5, lang: 'en', responseId: null });
  assert.equal(options.redirect, 'manual');
  assert.equal(f.root.inert, false);
  assert.equal(f.window.fetch, f.original);
  assert.doesNotMatch(JSON.stringify(f.events), /fixture-key|fixture history|fixture prompt/);
});

test('a missing opt-in or modern route cannot invoke the legacy handler', async () => {
  for (const options of [{ enabled: false }, { path: '/chat' }]) {
    const f = fixture(options);
    f.send();
    assert.equal((await f.done).code, 'debug_web_session_unavailable');
    assert.equal(f.state().sends, 0);
    assert.equal(f.calls.length, 0);
  }
  const direct = fixture();
  direct.send({ debug_web_session: false });
  assert.equal((await direct.done).message, undefined);
  assert.equal(direct.state().sends, 0);
  assert.equal(direct.calls.at(-1).path, '/jmapi/api/chat/completions');
});

test('a named SSE error ends the visible send while the official response body is still open', { timeout: 2000 }, async () => {
  let signal;
  const f = await prepareComposer({ forward: options => {
    signal = options.signal;
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"type":"string","data":"part"}\n\nevent: error\ndata: {"message":"failed"}\n\n'));
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    } }), { headers: { 'content-type': 'text/event-stream' } });
  } });
  f.send();
  assert.equal((await f.done).code, 'school_stream_error');
  assert.equal(f.events[1].event.data, 'part');
  assert.equal(signal.aborted, true);
});

test('legacy preflight rejects changed session ownership, drafts and unsafe page state before side effects', async () => {
  for (const [options, change] of [
    [{ sessions: [] }], [{ sessions: [{ ...session, model: 'other' }] }], [{ sessions: [{ ...session, prompt: 'private draft' }] }],
    [{}, f => { f.input.props.item.id = 6; }], [{}, f => { f.input.props.item.name = 'another'; }],
    [{}, f => { f.input.props.item.model = 'other'; }], [{}, f => { f.input.props.item.contextCount = 1; }],
    [{}, f => { f.textarea.value = 'private draft'; }], [{}, f => { f.badge.props.value = 1; }],
    [{}, f => { f.chat.subTree.props = { show: true }; }], [{}, f => { f.chat.subTree.props = { loading: true }; }],
    [{}, f => { f.input.props.showExport = 0; }], [{}, f => { f.root._vnode = null; }],
  ]) {
    const f = await prepareComposer(options);
    change?.(f);
    f.send();
    assert.equal((await f.done).code, 'debug_web_session_unavailable');
    assert.equal(f.state().sends, 0);
    assert.deepEqual(f.calls.map(call => call.path), ['/jmapi/api/chat/session']);
    assert.doesNotMatch(JSON.stringify(f.events), /private draft|fixture-key/);
  }
});

test('legacy interception rejects changed request bodies, destinations and Vue ownership', async () => {
  for (const handle of [
    ({ post, request }) => post({ ...request, text: 'other' }),
    ({ post, request }) => { request.files.push('unexpected'); return post(); },
    ({ post, request }) => post({ ...request, sessionId: 6 }),
    ({ post, request }) => post(request, 'https://other.invalid/send'),
    ({ post, input }) => { input.props.item.id = 7; return post(); },
    () => { throw new Error('private Vue detail'); },
  ]) {
    const f = await prepareComposer({ handle });
    f.send();
    assert.equal((await f.done).code, 'debug_web_session_unavailable');
    assert.equal(f.calls.length, 1);
    assert.doesNotMatch(JSON.stringify(f.events), /private Vue detail|fixture-key/);
    assert.equal(f.root.inert, false);
  }
});

test('a late Vue fetch after cancellation cannot submit, even when Vue swallows the failure', async () => {
  const release = Promise.withResolvers();
  const f = await prepareComposer({ handle: async ({ post }) => { await release.promise; try { await post(); } catch {} } });
  f.send();
  await f.started;
  f.cancel();
  assert.match((await f.done).message, /cancelled/);
  await tick();
  assert.equal(f.root.inert, false);
  release.resolve();
  await tick();
  assert.equal(f.calls.length, 1);
  assert.equal(f.window.fetch, f.original);
  assert.equal(f.state().stops, 1);
});

test('a detached composer cannot issue its first write after cancellation or startup timeout', async () => {
  for (const timeout of [false, true]) {
    let late, expire;
    const f = await prepareComposer({ handle: ({ post }) => { late = post; }, timer: callback => { expire = callback; } });
    f.send();
    await tick();
    if (timeout) expire();
    else f.cancel();
    assert.match((await f.done).message, timeout ? /in time/ : /cancelled/);
    await assert.rejects(late(), /blocked/);
    assert.equal(f.calls.length, 1);
    assert.equal(f.root.inert, false);
  }
});

test('cancellation aborts the actual completion and only stops the bridge-owned loading message', async () => {
  for (const changed of [false, true]) {
    const sent = Promise.withResolvers();
    const f = await prepareComposer({ forward: options => {
      sent.resolve(options.signal);
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('private transport detail'))));
    } });
    f.send();
    const signal = await sent.promise;
    if (changed) f.input.props.item.id = 7;
    f.cancel();
    assert.match((await f.done).message, /cancelled/);
    await tick();
    assert.equal(signal.aborted, true);
    assert.equal(f.state().stops, changed ? 0 : 1);
    assert.equal(f.window.fetch, f.original);
    assert.equal(f.root.inert, false);
    assert.equal(f.calls.length, 2);
    assert.doesNotMatch(JSON.stringify(f.events), /private transport detail|fixture-key/);
  }
});
