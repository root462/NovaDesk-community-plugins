import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import JarvisPlugin from '../index.mjs';
import { createStore } from '../lib/state.mjs';

const ledgerPath = (directory, uid = '42') => join(directory, 'jarvisai-plugin', 'accounts', createHash('sha256').update(uid).digest('hex') + '.json');

const ORIGIN = 'https://jarvisai.to';
const fixtureAuth = () => ({ type: 'oauth', access: 'fixture-api-key', panelToken: 'fixture-panel-token', refresh: 'fixture-refresh-token', accountId: '42', uid: '42', expires: 1893456000000 });
const fixtureStatus = () => ({ user: { id: 42, banned: false }, checkin: { today: '20261214', done: false, amount: 340, streak: 2 }, astra: { cap: 100, used: 25, left: 75 } });

async function setup(context, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  let auth = fixtureAuth();
  const state = { status: fixtureStatus(), calls: [], claims: 0, failClaim: false, malformedClaim: false, expired: false, failProfile: false, persisted: [], refreshes: 0, panelToken: 'fixture-panel-token', locks: 0, claimStatus: 0, captchaClaim: false };
  const fetcher = async (url, init = {}) => {
    const path = new URL(url).pathname;
    state.calls.push({ path, method: init.method ?? 'GET', authorization: new Headers(init.headers).get('authorization'), body: init.body });
    if (path === '/api/v1/auth/refresh') {
      state.refreshes++;
      state.expired = false;
      state.panelToken = 'renewed-panel-token';
      return Response.json({ code: 0, data: { access_token: 'renewed-panel-token', refresh_token: 'rotated-refresh-token', expires_in: 3600 } });
    }
    if (path.startsWith('/perks/') || path === '/api/v1/auth/me') {
      if (state.expired || new Headers(init.headers).get('authorization') !== 'Bearer ' + state.panelToken) return Response.json({ error: 'expired' }, { status: 401 });
    }
    if (path === '/api/v1/auth/me') return state.failProfile ? Response.json({}, { status: 503 }) : Response.json({ code: 0, data: { id: state.status.user.id, balance: 123.45 } });
    if (path === '/api/v1/groups/available') return Response.json({ code: 0, data: state.groups ?? [{ id: 1, name: 'OpenAI', platform: 'openai', status: 'active' }] });
    if (path === '/api/v1/keys' && init.method === 'POST') {
      state.creations = (state.creations ?? 0) + 1;
      if (state.failCreate) throw new Error('fixture create timeout');
      if (state.createStatus) return Response.json({ error: 'fixture creation rejected' }, { status: state.createStatus });
      if (state.malformedCreate) return Response.json({});
      const body = JSON.parse(init.body);
      const key = { id: 2, key: 'sk-fixture-created', status: 'active', group_id: body.group_id, name: body.name };
      state.keys = { items: [key], total: 1, pages: 1 };
      return Response.json({ code: 0, data: key });
    }
    if (path === '/api/v1/keys') {
      assert.equal(init.method, 'GET');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + state.panelToken);
      const page = new URL(url).searchParams.get('page');
      return Response.json({ code: 0, data: state.keyPages?.[page] ?? state.keys ?? { items: [{ id: 1, key: 'sk-fixture-existing', status: 'active', group_id: 1 }], total: 1, pages: 1 } });
    }
    if (path === '/perks/api/status') return Response.json(state.status);
    if (path === '/perks/api/checkin') {
      state.claims++;
      if (state.captchaClaim) return new Response('Please complete CAPTCHA', { status: 403 });
      if (state.claimStatus) return Response.json({ error: 'fixture rejection' }, { status: state.claimStatus });
      if (state.failClaim) throw new Error('network failed fixture-panel-token');
      if (state.malformedClaim) return Response.json({});
      state.status.checkin.done = true;
      return Response.json({ amount: 340, streak: 3 });
    }
    if (path === '/v1/models') return Response.json({ data: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-6.3-astra' }] });
    if (path === '/v1/responses') return new Response('event: response.completed', { headers: { 'content-type': 'text/event-stream' } });
    throw new Error('Unexpected fixture path: ' + path);
  };
  const client = { auth: {
    set: async ({ body }) => { auth = body; state.persisted.push(body); return { data: undefined }; },
    lock: async (_request, callback) => { state.locks++; return callback(auth); },
  } };
  const input = { directory, client };
  const plugin = await JarvisPlugin(input, { autoCheckin: true, ...options, fetchImpl: fetcher });
  return { plugin, state, directory, input, fetcher, getAuth: async () => auth, setAuth: (value) => { auth = value; }, reload: () => JarvisPlugin(input, { autoCheckin: true, ...options, fetchImpl: fetcher }) };
}

test('declares a Responses provider without replacing existing settings', async () => {
  const plugin = await JarvisPlugin();
  const config = {};
  await plugin.config(config);
  assert.equal(config.provider['jarvisai-to'].npm, '@ai-sdk/openai');
  assert.ok(config.provider['jarvisai-to'].models['gpt-6.3-astra']);
  const custom = { custom: true };
  config.provider['jarvisai-to'] = custom;
  await plugin.config(config);
  assert.equal(config.provider['jarvisai-to'], custom);
});

test('claims once and keeps the receipt across plugin restarts', async (context) => {
  const env = await setup(context);
  const result = await env.plugin.auth.checkin(env.getAuth);
  assert.equal(result.outcome, 'claimed');
  assert.equal(result.credit, 340);
  assert.equal(result.streak, 3);
  const fresh = await env.reload();
  assert.equal((await fresh.auth.checkin(env.getAuth)).outcome, 'done');
  assert.equal(env.state.claims, 1);
  const ledger = await readFile(ledgerPath(env.directory), 'utf8');
  assert.ok(!ledger.includes('fixture-api-key'));
  assert.ok(!ledger.includes('fixture-panel-token'));
});

test('already claimed upstream never submits a POST', async (context) => {
  const env = await setup(context);
  env.state.status.checkin.done = true;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'done');
  assert.equal(env.state.claims, 0);
});

test('an uncertain POST is never repeated on the same site day', async (context) => {
  const env = await setup(context);
  env.state.failClaim = true;
  const result = await env.plugin.auth.checkin(env.getAuth);
  assert.equal(result.outcome, 'failed');
  assert.ok(!result.message.includes('fixture-panel-token'));
  const fresh = await env.reload();
  await fresh.auth.checkin(env.getAuth);
  assert.equal(env.state.claims, 1);
  env.state.status.checkin.done = true;
  assert.equal((await fresh.auth.checkin(env.getAuth)).outcome, 'done');
});

test('malformed successful replies do not become fake successful claims', async (context) => {
  const env = await setup(context);
  env.state.malformedClaim = true;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  await (await env.reload()).auth.checkin(env.getAuth);
  assert.equal(env.state.claims, 1);
});

test('concurrent hosts cannot both submit check-in', async (context) => {
  const env = await setup(context);
  const second = await env.reload();
  await Promise.all([env.plugin.auth.checkin(env.getAuth), second.auth.checkin(env.getAuth)]);
  assert.equal(env.state.claims, 1);
});

test('a new site day permits one new claim', async (context) => {
  const env = await setup(context);
  await env.plugin.auth.checkin(env.getAuth);
  env.state.status.checkin = { ...env.state.status.checkin, today: '20261215', done: false };
  await env.plugin.auth.checkin(env.getAuth);
  assert.equal(env.state.claims, 2);
});

test('missing or invalid site dates fail closed', async (context) => {
  const env = await setup(context);
  env.state.status.checkin.today = '20260231';
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.claims, 0);
});

test('a second verified account has an independent daily ledger', async (context) => {
  const env = await setup(context);
  await env.plugin.auth.checkin(env.getAuth);
  env.state.status.user.id = 43;
  env.setAuth({ ...fixtureAuth(), accountId: '43', uid: '43' });
  env.state.status.checkin.done = false;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'claimed');
  assert.equal(env.state.claims, 2);
  for (const uid of ['42', '43']) assert.equal(JSON.parse(await readFile(ledgerPath(env.directory, uid), 'utf8')).attempts['20261214'].state, 'done');
});

test('banned accounts and API-key-only accounts cannot check in', async (context) => {
  const env = await setup(context);
  env.state.status.user.banned = true;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'ineligible');
  env.setAuth({ type: 'api', key: 'fixture-api-key' });
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'ineligible');
  assert.equal(env.state.claims, 0);
});

test('a missing durable storage directory prevents a claim', async () => {
  const plugin = await JarvisPlugin({}, { autoCheckin: true, fetchImpl: () => { throw new Error('should not fetch'); } });
  assert.equal((await plugin.auth.checkin(async () => fixtureAuth())).outcome, 'failed');
});

test('usage keeps the Sol wallet and shared Astra allowance separate', async (context) => {
  const env = await setup(context);
  const result = await env.plugin.auth.usage(env.getAuth);
  assert.equal(result.balance, '$123.45');
  const astra = result.windows.find(window => window.models?.includes('gpt-6.3-astra'));
  assert.equal(astra.limit, 100);
  assert.equal(astra.amount, 25);
  assert.equal(astra.used, 25);
  assert.ok(!astra.models.includes('gpt-6.1-sol'));
  assert.equal(result.windows.find(window => window.name.includes('签到')).aside, true);
});

test('unknown wallet readings are never converted to zero', async (context) => {
  const env = await setup(context);
  env.state.failProfile = true;
  const result = await env.plugin.auth.usage(env.getAuth);
  assert.equal(result.balance, undefined);
  assert.ok(result.windows.some(window => window.models?.includes('gpt-6.3-astra')));
});

test('quota polling is cached and check-in invalidates the cache', async (context) => {
  const env = await setup(context);
  await env.plugin.auth.usage(env.getAuth);
  const count = env.state.calls.length;
  await env.plugin.auth.usage(env.getAuth);
  assert.equal(env.state.calls.length, count);
  await env.plugin.auth.checkin(env.getAuth);
  const afterClaim = env.state.calls.length;
  await env.plugin.auth.usage(env.getAuth);
  assert.ok(env.state.calls.length > afterClaim);
});

test('401 renews once under the host lock and saves rotated tokens', async (context) => {
  const env = await setup(context);
  env.state.expired = true;
  const result = await env.plugin.auth.checkin(env.getAuth);
  assert.equal(result.outcome, 'claimed');
  assert.equal(env.state.refreshes, 1);
  assert.equal(env.state.persisted[0].refresh, 'rotated-refresh-token');
  assert.equal(env.state.persisted[0].access, 'fixture-api-key');
  assert.equal(env.state.persisted[0].panelToken, 'renewed-panel-token');
});

test('native refresh returns panel tokens without replacing the model API key', async (context) => {
  const env = await setup(context);
  const result = await env.plugin.auth.refresh(fixtureAuth());
  assert.equal(result.panelToken, 'renewed-panel-token');
  assert.equal(result.access, 'fixture-api-key');
  assert.equal(result.refresh, 'rotated-refresh-token');
  assert.equal(env.state.locks, 0);
});

test('loader preserves native stream bodies and refuses credential redirects', async (context) => {
  const env = await setup(context);
  const loader = await env.plugin.auth.loader(env.getAuth);
  const body = JSON.stringify({ model: 'gpt-6.1-sol', stream: true, input: 'fixture' });
  const response = await loader.fetch(ORIGIN + '/v1/responses', { method: 'POST', body });
  assert.ok(response.headers.get('content-type').includes('event-stream'));
  assert.equal(env.state.calls.at(-1).body, body);
  assert.equal(env.state.calls.at(-1).authorization, 'Bearer fixture-api-key');
  const before = env.state.calls.length;
  await assert.rejects(() => loader.fetch('https://other.invalid/v1/responses', { method: 'POST', body }));
  assert.equal(env.state.calls.length, before);
});

test('live model discovery filters unsupported model ids', async (context) => {
  const env = await setup(context);
  const models = await env.plugin.provider.models({ models: {} }, { auth: fixtureAuth() });
  assert.deepEqual(Object.keys(models), ['gpt-6.1-sol', 'gpt-6.3-astra']);
});

test('automatic check-in is opt-in even when the host invokes the hook', async (context) => {
  const env = await setup(context, { autoCheckin: false });
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'inactive');
  assert.equal(env.state.calls.length, 0);
});

test('a malformed ledger cannot silently reset the daily attempt barrier', async (context) => {
  const env = await setup(context);
  await env.plugin.auth.checkin(env.getAuth);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(ledgerPath(env.directory), '{}');
  env.state.status.checkin.done = false;
  assert.equal((await (await env.reload()).auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.claims, 1);
});

test('renewal is refused without a working host renewal lock', async (context) => {
  const env = await setup(context);
  env.input.client.auth.lock = async () => ({ data: undefined });
  env.state.expired = true;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.refreshes, 0);
  assert.equal(env.state.claims, 0);
});

test('the entry exports just one plugin function so NovaDesk loads it once', async () => {
  const entry = await import('../index.mjs');
  assert.equal(Object.values(entry).filter(value => typeof value === 'function').length, 1);
});

test('web-session sign-in validates and returns the server identity', async (context) => {
  const env = await setup(context);
  const method = env.plugin.auth.methods.find(method => method.type === 'oauth');
  const auth = fixtureAuth();
  const attempt = await method.authorize({ apiKey: auth.access, panelToken: auth.panelToken, refreshToken: auth.refresh });
  const result = await attempt.callback();
  assert.equal(result.type, 'success');
  assert.equal(result.uid, '42');
  assert.equal(result.accountId, '42');
  assert.equal(result.access, auth.access);
  assert.equal(result.panelToken, auth.panelToken);
  assert.equal(env.state.claims, 0);
  assert.ok(!env.state.calls.some(call => call.method !== 'GET'));
});

async function webLogin(env, extra = {}) {
  const auth = await env.getAuth();
  const method = env.plugin.auth.methods.find(method => method.type === 'oauth');
  const attempt = await method.authorize({ panelToken: auth.panelToken, refreshToken: auth.refresh, ...extra });
  return attempt.type === 'failed' ? attempt : attempt.callback();
}

test('an empty account creates one OpenAI key with no unrelated writes', async (context) => {
  const env = await setup(context);
  env.state.keys = { items: [], pages: 1, total: 0 };
  const result = await webLogin(env);
  assert.equal(result.type, 'success');
  assert.equal(result.access, 'sk-fixture-created');
  assert.equal(env.state.creations, 1);
  const writes = env.state.calls.filter(call => call.method !== 'GET');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, '/api/v1/keys');
  assert.deepEqual(JSON.parse(writes[0].body), { name: ['NovaDesk', 'JarvisAI'].join(' '), group_id: 1 });
  assert.equal((await webLogin(env)).access, result.access);
  assert.equal(env.state.creations, 1);
});

test('multiple keys in the same group are reused deterministically', async (context) => {
  const env = await setup(context);
  env.state.keys = { items: [
    { id: 3, key: 'sk-third', status: 'active', group_id: 1 },
    { id: 1, key: 'sk-first', status: 'active', group_id: 1 },
  ], total: 2, pages: 1 };
  assert.equal((await webLogin(env)).access, 'sk-first');
  env.state.keys.items[0].name = ['NovaDesk', 'JarvisAI'].join(' ');
  assert.equal((await webLogin(env)).access, 'sk-third');
  assert.equal(env.state.creations ?? 0, 0);
});

test('existing keys on a later page are reused without creation', async (context) => {
  const env = await setup(context);
  env.state.keyPages = {
    '1': { items: [{ id: 1, status: 'inactive', group_id: 1, key: 'sk-disabled' }], total: 2, pages: 2 },
    '2': { items: [{ id: 2, status: 'active', group_id: 1, key: 'sk-page-two' }], total: 2, pages: 2 },
  };
  assert.equal((await webLogin(env)).access, 'sk-page-two');
  assert.equal(env.state.creations ?? 0, 0);
});

test('multiple groups require a group choice and create only in that group', async (context) => {
  const env = await setup(context);
  env.state.keys = { items: [], total: 0, pages: 1 };
  env.state.groups = [1, 2].map(id => ({ id, platform: 'openai' }));
  assert.equal((await webLogin(env)).type, 'failed');
  assert.equal(env.state.creations ?? 0, 0);
  assert.equal((await webLogin(env, { groupId: '2' })).type, 'success');
  const post = env.state.calls.find(call => call.method === 'POST');
  assert.equal(JSON.parse(post.body).group_id, 2);
});

test('keys across groups require a choice even when each group has keys', async (context) => {
  const env = await setup(context);
  env.state.groups = [1, 2].map(id => ({ id, platform: 'openai' }));
  env.state.keys = { items: [1, 2].map(id => ({ id, status: 'active', group_id: id, key: 'sk-group-' + id })), total: 2, pages: 1 };
  assert.equal((await webLogin(env)).type, 'failed');
  assert.equal((await webLogin(env, { groupId: '2' })).access, 'sk-group-2');
  assert.equal(env.state.creations ?? 0, 0);
});

for (const scenario of ['missing', 'anthropic', 'disabled', 'invalid-id']) test('key creation refuses ' + scenario + ' groups', async (context) => {
  const env = await setup(context);
  env.state.keys = { items: [], total: 0, pages: 1 };
  env.state.groups = scenario === 'missing' ? [] : [{ id: 1, platform: scenario === 'anthropic' ? 'anthropic' : 'openai', status: scenario === 'disabled' ? 'disabled' : 'active' }];
  assert.equal((await webLogin(env, scenario === 'invalid-id' ? { groupId: 'abc' } : {})).type, 'failed');
  assert.equal(env.state.creations ?? 0, 0);
});

test('automatic key creation can be disabled per plugin', async (context) => {
  const env = await setup(context, { autoCreateKey: false });
  env.state.keys = { items: [], total: 0, pages: 1 };
  assert.equal((await webLogin(env)).type, 'failed');
  assert.equal(env.state.creations ?? 0, 0);
});

for (const scenario of ['timeout', 'malformed', '403', '429']) test('uncertain key creation is persisted and not repeated: ' + scenario, async (context) => {
  const env = await setup(context);
  env.state.keys = { items: [], total: 0, pages: 1 };
  env.state.failCreate = scenario === 'timeout';
  env.state.malformedCreate = scenario === 'malformed';
  env.state.createStatus = Number(scenario) || 0;
  assert.equal((await webLogin(env)).type, 'failed');
  env.plugin = await env.reload();
  assert.equal((await webLogin(env)).type, 'failed');
  assert.equal(env.state.creations, 1);
  const ledger = JSON.parse(await readFile(ledgerPath(env.directory), 'utf8'));
  assert.equal(ledger.provisions['1'].state, 'uncertain');
  env.state.keys = { items: [{ id: 2, key: 'sk-recovered', status: 'active', group_id: 1 }], total: 1, pages: 1 };
  assert.equal((await webLogin(env)).access, 'sk-recovered');
  assert.equal(env.state.creations, 1);
});

test('concurrent logins cannot create duplicate keys', async (context) => {
  const env = await setup(context);
  env.state.keys = { items: [], total: 0, pages: 1 };
  const results = await Promise.all([webLogin(env), webLogin(env)]);
  assert.ok(results.some(result => result.type === 'success'));
  assert.equal(env.state.creations, 1);
});

test('legacy uncertain attempts migrate to their original account only', async (context) => {
  const env = await setup(context);
  const root = join(env.directory, 'jarvisai-plugin');
  await mkdir(root, { recursive: true });
  const legacy = { version: 1, accountHash: createHash('sha256').update('42').digest('hex'), attempts: { '20261214': { state: 'uncertain' } } };
  const original = JSON.stringify(legacy);
  await writeFile(join(root, 'state.json'), original);
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.claims, 0);
  env.setAuth({ ...fixtureAuth(), uid: '43', accountId: '43' });
  env.state.status.user.id = 43;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'claimed');
  assert.equal(env.state.claims, 1);
  assert.equal(await readFile(join(root, 'state.json'), 'utf8'), original);
  const migrated = JSON.parse(await readFile(ledgerPath(env.directory), 'utf8'));
  assert.equal(migrated.attempts['20261214'].state, 'uncertain');
});

test('one account lock cannot block another account ledger', async (context) => {
  const env = await setup(context);
  const store = createStore(env.directory);
  let release;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const task = store.transaction('42', async () => { started(); await hold; });
  await ready;
  try {
    await store.transaction('43', async (state, save) => { state.attempts['20261214'] = { state: 'done' }; await save(); });
    await assert.rejects(() => store.transaction('42', async () => {}));
  } finally { release(); await task; }
});

test('a malformed old ledger cannot reset daily barriers during migration', async (context) => {
  const env = await setup(context);
  await mkdir(join(env.directory, 'jarvisai-plugin'), { recursive: true });
  await writeFile(join(env.directory, 'jarvisai-plugin', 'state.json'), '{}');
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.claims, 0);
});

test('account usage caches are retained independently', async (context) => {
  const env = await setup(context);
  const first = await env.getAuth();
  await env.plugin.auth.usage(env.getAuth);
  env.setAuth({ ...first, uid: '43', accountId: '43', access: 'fixture-second-key' });
  env.state.status.user.id = 43;
  await env.plugin.auth.usage(env.getAuth);
  const count = env.state.calls.length;
  env.setAuth(first);
  env.state.status.user.id = 42;
  await env.plugin.auth.usage(env.getAuth);
  assert.equal(env.state.calls.length, count);
});

test('renewal refuses a host record belonging to another account', async (context) => {
  const env = await setup(context);
  env.state.expired = true;
  env.input.client.auth.lock = async (_request, callback) => callback({ ...fixtureAuth(), uid: '43' });
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.refreshes, 0);
});

test('incomplete web-session sign-in fails before making requests', async (context) => {
  const env = await setup(context);
  const method = env.plugin.auth.methods.find(method => method.type === 'oauth');
  assert.equal((await method.authorize({ apiKey: 'fixture-api-key' })).type, 'failed');
  assert.equal(env.state.calls.length, 0);
});

test('a host-supplied accountId alone is checked against the server', async (context) => {
  const env = await setup(context);
  const auth = fixtureAuth();
  delete auth.uid;
  auth.accountId = '43';
  env.setAuth(auth);
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  assert.equal(env.state.claims, 0);
});

for (const status of [403, 429]) test('HTTP ' + status + ' never causes another check-in submission that day', async (context) => {
  const env = await setup(context);
  env.state.claimStatus = status;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'failed');
  await (await env.reload()).auth.checkin(env.getAuth);
  assert.equal(env.state.claims, 1);
  assert.equal(env.state.refreshes, 0);
});

test('CAPTCHA returns manual action and never solves or resubmits it', async (context) => {
  const env = await setup(context);
  env.state.captchaClaim = true;
  assert.equal((await env.plugin.auth.checkin(env.getAuth)).outcome, 'captcha');
  await (await env.reload()).auth.checkin(env.getAuth);
  assert.equal(env.state.claims, 1);
});

test('the declared NovaDesk switch controls check-in in the real host path', async (context) => {
  const env = await setup(context);
  let enabled = false;
  env.input.novadesk = { option(provider, key) {
    assert.equal(provider, 'jarvisai-to');
    assert.equal(key, 'auto-checkin');
    return enabled;
  } };
  const plugin = await env.reload();
  assert.equal((await plugin.auth.checkin(env.getAuth)).outcome, 'inactive');
  assert.equal(env.state.calls.length, 0);
  enabled = true;
  assert.equal((await plugin.auth.checkin(env.getAuth)).outcome, 'claimed');
});

test('concurrent quota readers reuse a token renewed under the host lock', async (context) => {
  const env = await setup(context);
  const stale = await env.getAuth();
  env.state.expired = true;
  let tail = Promise.resolve();
  env.input.client.auth.lock = async (_request, callback) => {
    const next = tail.then(async () => callback(await env.getAuth()));
    tail = next.catch(() => {});
    return next;
  };
  const first = await env.reload();
  const second = await env.reload();
  const readings = await Promise.all([first.auth.usage(async () => stale), second.auth.usage(async () => stale)]);
  assert.equal(env.state.refreshes, 1);
  assert.ok(readings.every(reading => reading.balance === '$123.45'));
});

test('web-session login reuses an existing key when the API-key field is blank', async (context) => {
  const env = await setup(context);
  const auth = fixtureAuth();
  const method = env.plugin.auth.methods.find(method => method.type === 'oauth');
  const attempt = await method.authorize({ panelToken: auth.panelToken, refreshToken: auth.refresh });
  const result = await attempt.callback();
  assert.equal(result.type, 'success');
  assert.equal(result.access, 'sk-fixture-existing');
  assert.equal(env.state.claims, 0);
  assert.equal(env.state.calls.filter(call => call.path === '/api/v1/keys').length, 1);
  assert.ok(env.state.calls.every(call => call.method === 'GET'));
});

test('an explicit key does not read or change the account key list', async (context) => {
  const env = await setup(context);
  const auth = fixtureAuth();
  const method = env.plugin.auth.methods.find(method => method.type === 'oauth');
  const result = await (await method.authorize({ apiKey: auth.access, panelToken: auth.panelToken, refreshToken: auth.refresh })).callback();
  assert.equal(result.type, 'success');
  assert.equal(result.access, auth.access);
  assert.ok(!env.state.calls.some(call => call.path === '/api/v1/keys'));
});

for (const scenario of ['masked', 'paginated']) test('automatic key selection rejects ' + scenario + ' candidates without provisioning', async (context) => {
  const env = await setup(context);
  const first = { id: 1, key: 'sk-fixture-existing', status: 'active', group_id: 1 };
  const items = scenario === 'empty' ? [] : scenario === 'multiple' ? [first, { ...first, id: 2, key: 'sk-other-existing' }] : scenario === 'masked' ? [{ ...first, key: 'sk-****abcd' }] : scenario === 'expired' ? [{ ...first, expires_at: '2020-01-01T00:00:00Z' }] : [first];
  env.state.keys = { items, pages: scenario === 'paginated' ? 2 : 1, total: scenario === 'paginated' ? 101 : items.length };
  const auth = fixtureAuth();
  const method = env.plugin.auth.methods.find(method => method.type === 'oauth');
  const result = await (await method.authorize({ panelToken: auth.panelToken, refreshToken: auth.refresh })).callback();
  assert.equal(result.type, 'failed');
  assert.ok(!result.error.includes(first.key));
  assert.ok(env.state.calls.every(call => call.method === 'GET'));
});
