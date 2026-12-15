// Run with the pinned Bun. LOONGPASS_IDENTITY_RUNTIME can select a temporary
// patched runtime; all package imports, host data and desktop credentials are
// copied/generated under a temporary directory. No real account or network.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const runtime = process.env.LOONGPASS_IDENTITY_RUNTIME ?? resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
const realFetch = globalThis.fetch;
let temporary, packages, LoomyAuthPlugin, ZCodeAuthPlugin;
const noNetwork = async () => { throw new Error('Network is forbidden in native identity tests'); };
beforeAll(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'loongpass-native-identity-'));
  packages = join(temporary, 'plugins');
  await mkdir(packages);
  for (const name of ['loomy', 'zcode']) {
    await cp(join(runtime, 'vendor/plugins', name), join(packages, name), { recursive: true });
  }
  // Stop before loading a supplier that could open another application's system store.
  const desktopSource = await readFile(join(packages, 'zcode/index.mjs'), 'utf8');
  expect(desktopSource).not.toContain('ZCode Credential Encryption');
  expect(desktopSource).not.toMatch(/\b(?:osKey|keepOsKey|askingStore)\b/);
  ({ LoomyAuthPlugin } = await import(pathToFileURL(join(packages, 'loomy/index.mjs')).href));
  ({ ZCodeAuthPlugin } = await import(pathToFileURL(join(packages, 'zcode/index.mjs')).href));
  globalThis.fetch = noNetwork;
});
afterEach(() => { globalThis.fetch = noNetwork; });
afterAll(async () => {
  globalThis.fetch = realFetch;
  if (temporary) await rm(temporary, { recursive: true, force: true });
});

async function loomySignIn(phone, uid) {
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== 'account.xfinfr.com' || init.method !== 'POST') return noNetwork();
    const body = JSON.parse(init.body);
    expect(body.param.phone).toBe(phone);
    if (url.pathname === '/login/phone/sendMsgCode') return Response.json({ code: '000000', data: { msgid: 'fake-message' } });
    if (url.pathname === '/login/phone/checkCode') {
      expect(body.param.msgid).toBe('fake-message');
      expect(body.param.mcode).toBe('123456');
      return Response.json({ code: '000000', data: { session: `fake-session-${phone}`, userid: uid } });
    }
    return noNetwork();
  };
  const hooks = await LoomyAuthPlugin();
  return (await hooks.auth.methods[0].authorize({ phone })).callback('123456');
}

const jwt = 'e30.' + Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url') + '.fake';
async function zcodeSignIn(site, options = {}) {
  const home = await mkdtemp(join(temporary, 'browser-'));
  const runner = fileURLToPath(new URL('./fixtures/zcode_browser_signin.mjs', import.meta.url));
  const child = Bun.spawn([process.execPath, runner, join(packages, 'zcode/index.mjs')], {
    cwd: home,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    stdin: new TextEncoder().encode(JSON.stringify({ site, options })),
    stdout: 'pipe', stderr: 'pipe',
  });
  const [output, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect(code, errors).toBe(0);
  return JSON.parse(output);
}

test('Loomy SMS stores official identity separately from a colliding masked label', async () => {
  const first = await loomySignIn('13800001234', 'official-a');
  const second = await loomySignIn('13899991234', 'official-b');
  expect(first).toMatchObject({ type: 'success', accountId: 'official-a', uid: 'official-a', userId: 'official-a', name: '138****1234' });
  expect(second).toMatchObject({ type: 'success', accountId: 'official-b', uid: 'official-b', userId: 'official-b', name: '138****1234' });
});

test('Loomy cannot save an SMS session with missing or malformed official UID', async () => {
  for (const uid of [undefined, '', '  ', { unexpected: 'object' }, 9007199254740992]) {
    expect((await loomySignIn('13800001234', uid)).type).toBe('failed');
  }
});

test('Loomy preserves a safe numeric official UID as an exact string', async () => {
  expect(await loomySignIn('13800001234', 123456789)).toMatchObject({
    type: 'success', accountId: '123456789', uid: '123456789', userId: '123456789',
  });
});

test('Loomy manual session fails instead of assigning an unverified shared identity', async () => {
  const hooks = await LoomyAuthPlugin();
  const pending = await hooks.auth.methods[1].authorize({ session: 'fake-manual-session' });
  const result = pending.callback ? await pending.callback() : pending;
  expect(result.type).toBe('failed');
  expect(result.error).toBeTruthy();
});

test('ZCode keeps the linked BigModel phone and the ZCode email independently on sign-in', async () => {
  const options = {linkedId: 'linked-customer', customer: {id: 'linked-customer', phoneNumber: '13800001234'}};
  const result = await zcodeSignIn('bigmodel', options);
  expect(result).toMatchObject({uid:'shared-uid', name:'same@example.invalid', phoneLabel:'****1234'});
  expect(JSON.stringify(result)).not.toContain('13800001234');
  await nativeHost(async ({signIn, saved}) => {
    const {account} = await signIn('zcode', result);
    expect((await saved())[account].phoneLabel).toBe('****1234');
  });
  const other = await zcodeSignIn('bigmodel', {...options, linkedId:'different-customer'});
  expect(other.phoneLabel).toBeUndefined();
  const restoredLink = await zcodeSignIn('bigmodel', {...options, linkedId: undefined, profileCustomerId: 'linked-customer'});
  expect(restoredLink.phoneLabel).toBe('****1234');
}, 10000);
for (const site of ['zai', 'bigmodel']) {
  for (const paid of [false, true]) {
    test(`ZCode ${site} ${paid ? 'paid-key' : 'JWT-only'} authorization uses its region and official UID`, async () => {
      const result = await zcodeSignIn(site, { paid });
      expect(result).toMatchObject({ type: 'success', uid: 'shared-uid', accountId: `${site}:shared-uid`, name: 'same@example.invalid' });
      expect(JSON.parse(result.refresh).site).toBe(site);
      expect(result.access).toBe(paid ? 'fake-key.fake-secret' : jwt);
    });
  }
}

test('ZCode missing official UID is rejected even when email and a valid gift are present', async () => {
  const result = await zcodeSignIn('bigmodel', { user: { email: 'same@example.invalid' } });
  expect(result.type).toBe('failed');
});

test('ZCode keeps its separate team entitlement under the canonical regional identity', async () => {
  const result = await zcodeSignIn('bigmodel', { team: true });
  expect(result).toMatchObject({ type: 'success', accountId: 'bigmodel:shared-uid (team)', uid: 'shared-uid', name: 'same@example.invalid (team)' });
});

test('ZCode raw API-key loading consumes its saved region without inventing an official UID', async () => {
  const hooks = await ZCodeAuthPlugin();
  const zai = await hooks.auth.loader(async () => ({ type: 'api', key: 'same.secret', metadata: { site: 'zai' } }));
  const bigmodel = await hooks.auth.loader(async () => ({ type: 'api', key: 'same.secret', metadata: { site: 'bigmodel' } }));
  expect(zai.baseURL).toBe('https://api.z.ai/api/anthropic/v1');
  expect(bigmodel.baseURL).toBe('https://open.bigmodel.cn/api/anthropic/v1');
});

// The desktop hook is tested in a child with an isolated home and synthetic
// encrypted credentials. No native plugin ever reads the user's home here.
async function desktop(steps) {
  const directory = await mkdtemp(join(temporary, 'desktop-'));
  const runner = join(directory, 'run.mjs');
  await writeFile(runner, `
    import { createCipheriv, createHash, randomBytes } from 'node:crypto';
    import { mkdirSync, writeFileSync } from 'node:fs';
    import { homedir } from 'node:os';
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    globalThis.fetch = async () => { throw new Error('Network forbidden'); };
    const { ZCodeAuthPlugin } = await import(pathToFileURL(process.argv[2]).href);
    const hooks = await ZCodeAuthPlugin();
    const dir = join(homedir(), '.zcode/v2');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'telemetry-state.json'), JSON.stringify({deviceMid:'01234567-89ab-4cde-abcd-0123456789ab'}));
    const seal = (value) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update('identity-fixture').digest(), iv);
      const data = Buffer.concat([cipher.update(value), cipher.final()]);
      return 'enc:v1:' + [iv, cipher.getAuthTag(), data].map(b => b.toString('base64url')).join('.');
    };
    const results = [];
    let auth;
    for (const step of JSON.parse(await Bun.stdin.text())) {
      writeFileSync(join(dir, 'credentials.json'), JSON.stringify(Object.fromEntries(Object.entries(step.credentials).map(([k, v]) => [k, step.v2 ? 'enc:v2:os:synthetic' : seal(v)]))));
      writeFileSync(join(dir, 'setting.json'), JSON.stringify(step.settings ?? {}));
      if (!auth) {
        const method = hooks.auth.methods.find(m => m.label === "ZCode app's sign-in");
        const result = await (await method.authorize()).callback();
        results.push(result);
        if (result.type === 'success') auth = { ...result, type: 'oauth' };
      } else {
        if (step.legacyPaid) {
          const saved = JSON.parse(auth.refresh);
          delete saved.desktopUid;
          auth = { ...auth, refresh: JSON.stringify(saved) };
        }
        try {
          const result = await hooks.auth.loader(async () => auth, { id: 'zcode' });
          results.push({ apiKey: result.apiKey, baseURL: result.baseURL });
        } catch (error) {
          results.push({ error: error.message });
        }
      }
    }
    process.stdout.write(JSON.stringify(results));
  `);
  const child = Bun.spawn([process.execPath, runner, join(packages, 'zcode/index.mjs')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory, ZCODE_CREDENTIAL_SECRET: 'identity-fixture' },
    stdin: new TextEncoder().encode(JSON.stringify(steps)), stdout: 'pipe', stderr: 'pipe',
  });
  const [output, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect(errors).toBe('');
  expect(code).toBe(0);
  return JSON.parse(output);
}

function desktopState(site, { uid = 'shared-uid', email = 'same@example.invalid', key = 'initial.secret', field = 'user_id' } = {}) {
  return {
    settings: { providerFamilyDomain: site },
    credentials: {
      zcodejwttoken: jwt,
      [`oauth:${site}:user_info`]: JSON.stringify({ [field]: uid, email }),
      ...(key ? { [`account-provider:coding-plan:account:${site}-individual-coding-plan:account:${uid}:api-key`]: key } : {}),
    },
  };
}

test('ZCode desktop takes the official profile belonging to the selected paid key region', async () => {
  const state = desktopState('bigmodel', { field: 'id' });
  state.credentials['oauth:zai:user_info'] = JSON.stringify({ user_id: 'wrong-region', email: 'wrong@example.invalid' });
  const [result] = await desktop([state]);
  expect(result).toMatchObject({ type: 'success', uid: 'shared-uid', accountId: 'bigmodel:shared-uid', name: 'same@example.invalid' });
});

test('ZCode 3.18 binds the active China profile and rejects a conflicting region', async () => {
  const state = desktopState('bigmodel');
  state.credentials['oauth:active_provider'] = 'zai_cn';
  state.credentials['oauth:zai_cn:user_info'] = JSON.stringify({user_id: 'active-cn'});
  const [active] = await desktop([state]);
  expect(active).toMatchObject({type: 'success', uid: 'active-cn'});
  expect(JSON.parse(active.refresh).key).toBe('');
  expect(JSON.parse(active.refresh).device).toBe('01234567-89ab-4cde-abcd-0123456789ab');
  // Another paid slot remains on disk; only the selected official UID can pay.
  state.credentials['account-provider:coding-plan:account:bigmodel-individual-coding-plan:account:active-cn:api-key'] = 'own.paid';
  const [bound] = await desktop([state]);
  expect(JSON.parse(bound.refresh).key).toBe('own.paid');
  state.credentials['oauth:active_provider'] = 'zai';
  const [conflict] = await desktop([state]);
  expect(conflict.type).toBe('failed');
});

for (const selected of [
  {providerFamilyConnectionSelections: {bigmodel: {kind: 'team-coding-plan'}}},
  {modelProviderFamilySelectedKeys: {bigmodel: 'team-plan:builtin:bigmodel-coding-plan:legacy'}},
]) {
  test(`ZCode desktop keeps a selected team away from individual billing (${Object.keys(selected)[0]})`, async () => {
    const current = desktopState('bigmodel');
    current.settings = {...current.settings, ...selected};
    const [imported] = await desktop([current]);
    expect(imported.type).toBe('failed');
    expect(imported.error).toContain('team');
    const [, loaded] = await desktop([desktopState('bigmodel'), current]);
    expect(loaded.error).toContain('team');
    expect(loaded.apiKey).toBeUndefined();
  });
}

test('ZCode desktop JWT-only sign-in retains the selected region', async () => {
  const [result] = await desktop([desktopState('bigmodel', { key: '' })]);
  expect(result).toMatchObject({ type: 'success', uid: 'shared-uid', accountId: 'bigmodel:shared-uid' });
  expect(JSON.parse(result.refresh).site).toBe('bigmodel');
});

test('ZCode system-encrypted desktop credentials explain browser authorization without reading the OS key store', async () => {
  const state = { ...desktopState('bigmodel'), v2: true };
  const [result] = await desktop([state]);
  expect(result.type).toBe('failed');
  expect(result.error).toContain("can't read");
  expect(result.error).toContain('Z.ai or BigModel sign-in');
  expect(await desktop([desktopState('bigmodel'), state])).toMatchObject([
    {type:'success'}, {apiKey:'initial.secret',baseURL:'https://open.bigmodel.cn/api/anthropic/v1'},
  ]);
});

test('ZCode desktop rejects a profile without official UID', async () => {
  const state = desktopState('bigmodel');
  state.credentials['oauth:bigmodel:user_info'] = JSON.stringify({ email: 'same@example.invalid' });
  expect((await desktop([state]))[0].type).toBe('failed');
});

test('ZCode desktop JWT-only sign-in rejects an unspecified region', async () => {
  const state = desktopState('bigmodel', { key: '' });
  state.settings = {};
  expect((await desktop([state]))[0].type).toBe('failed');
});

test('an older saved desktop grant cannot pay while another UID is active', async () => {
  const previous = desktopState('bigmodel', {uid: 'first', key: 'first.paid'});
  const current = desktopState('bigmodel', {uid: 'second', key: 'second.paid'});
  const [, result] = await desktop([previous, {...current, legacyPaid: true}]);
  expect(result.error).toContain('browser sign-in');
  expect(result.apiKey).toBeUndefined();
});

test('ZCode desktop follows same-account renewed credentials after a label change and never the other region', async () => {
  const results = await desktop([
    desktopState('bigmodel'),
    desktopState('bigmodel', { key: 'renewed.secret', email: 'renamed@example.invalid' }),
    desktopState('zai', { key: 'foreign.secret', email: 'renamed@example.invalid' }),
  ]);
  expect(results[1]).toEqual({ apiKey: 'renewed.secret', baseURL: 'https://open.bigmodel.cn/api/anthropic/v1' });
  expect(results[2]).toEqual({ apiKey: 'initial.secret', baseURL: 'https://open.bigmodel.cn/api/anthropic/v1' });
});

// extra are further synthetic providers beside Loomy and ZCode: { provider, same }, where same says
// the plugin tells which two of its sign-ins are one account (auth.same), as WorkBuddy's does by the
// vendor's uid and enterprise. events are the host's account events.
async function nativeHost(run, extra = []) {
  const directory = await mkdtemp(join(temporary, 'host-'));
  const method = `methods: [{ type: 'oauth', label: 'Synthetic', prompts: [{type: 'text', key: 'result'}], authorize: async inputs => ({ method: 'auto', callback: async () => inputs.result }) }]`;
  const fixture = join(directory, 'auth.mjs');
  await writeFile(fixture, `export const Synthetic = async (_, options) => ({ auth: { provider: options.provider, ${method} } });`);
  const plugins = ['loomy', 'zcode'].map(provider => ({ spec: `synthetic-${provider}`, target: fixture, options: { provider } }));
  if (extra.some(item => item.same)) {
    const knowing = join(directory, 'same.mjs');
    await writeFile(knowing, `export const Synthetic = async (_, options) => ({ auth: { provider: options.provider,
      same: (a, b) => typeof a?.uid === 'string' && typeof b?.uid === 'string' ? a.uid === b.uid && a.enterpriseId === b.enterpriseId : undefined,
      ${method} } });`);
  }
  for (const item of extra) {
    const target = join(directory, item.same ? 'same.mjs' : 'auth.mjs');
    plugins.push({ spec: `synthetic-${item.provider}`, target, options: { provider: item.provider } });
  }
  const entry = join(directory, 'host.mjs');
  await writeFile(entry, `globalThis.fetch = async () => { throw new Error('Network forbidden'); }; await import(${JSON.stringify(pathToFileURL(join(runtime, 'vendor/novadesk/host.js')).href)});`);
  const child = spawn(process.execPath, [entry], { cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const lines = createInterface({ input: child.stdout });
  let next = 0, errors = '';
  const events = [];
  child.stderr.on('data', chunk => { errors += chunk; });
  lines.on('line', line => {
    const message = JSON.parse(line), finish = pending.get(message.id);
    if (!finish) {
      if (message.event === 'auth') events.push(message);
      return;
    }
    pending.delete(message.id);
    clearTimeout(finish.timeout);
    if (message.error) finish.reject(new Error(message.error.message)); else finish.resolve(message.result);
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native host ${method} timed out`)); }, 4000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  const authPath = join(directory, 'plugin-auth.json');
  try {
    const initialized = await rpc('init', { directory, authPath, plugins });
    expect(initialized.plugins.every(plugin => !plugin.error)).toBe(true);
    const signIn = async (provider, result) => {
      const start = await rpc('authorize', { provider, method: 0, inputs: { result } });
      return rpc('callback', { session: start.session });
    };
    await run({ rpc, signIn, events, saved: async () => JSON.parse(await readFile(authPath, 'utf8')) });
  } finally {
    child.stdin.end();
    const kill = setTimeout(() => child.kill(), 1500);
    await exited;
    clearTimeout(kill);
    lines.close();
    for (const p of pending.values()) clearTimeout(p.timeout);
  }
  expect(errors).toBe('');
}

test('native host preserves migrated Loomy slots and keeps same-mask official accounts separate', async () => {
  const first = await loomySignIn('13800001234', 'official-a');
  const second = await loomySignIn('13899991234', 'official-b');
  await nativeHost(async ({ rpc, signIn, saved }) => {
    const key = 'loomy#lp' + createHash('sha256').update('cn\0official-a').digest('hex').slice(0, 32);
    await rpc('import', { provider: 'loomy', key, auth: { type: 'oauth', accountId: 'official-a', uid: 'official-a', userId: 'official-a', access: 'old', refresh: '', expires: 0 } });
    expect(await signIn('loomy', first)).toMatchObject({ ok: true, account: key });
    const other = await signIn('loomy', second);
    expect(other.account).not.toBe(key);
    expect(Object.keys(await saved())).toHaveLength(2);
    expect((await saved())[key].access).toBe('fake-session-13800001234');
  });
});

test('native host reuses canonical migrated ZCode slot and isolates equal UID/email in the other region', async () => {
  const bigmodel = await zcodeSignIn('bigmodel');
  const zai = await zcodeSignIn('zai');
  await nativeHost(async ({ rpc, signIn, saved }) => {
    const key = 'zcode#lp' + createHash('sha256').update('bigmodel\0shared-uid').digest('hex').slice(0, 32);
    const untouched = { type: 'oauth', access: 'unrelated-secret', refresh: '', expires: 0, accountId: 'untouched', uid: 'other', metadata: { nested: ['preserve', 7] } };
    await rpc('import', { provider: 'loomy', key: 'loomy#unrelated', auth: untouched });
    await rpc('import', { provider: 'zcode', key, auth: { type: 'oauth', accountId: 'bigmodel:shared-uid', uid: 'shared-uid', access: 'old', refresh: JSON.stringify({ site: 'bigmodel', jwt: 'old' }), expires: 0 } });
    expect(await signIn('zcode', bigmodel)).toMatchObject({ ok: true, account: key });
    const other = await signIn('zcode', zai);
    expect(other.account).not.toBe(key);
    expect(await signIn('zcode', { ...bigmodel, name: 'renamed@example.invalid', access: 'renewed' })).toMatchObject({ ok: true, account: key });
    const all = await saved();
    expect(Object.keys(all)).toHaveLength(3);
    expect(all[key]).toMatchObject({ accountId: 'bigmodel:shared-uid', uid: 'shared-uid', access: 'renewed' });
    expect(all[other.account]).toMatchObject({ accountId: 'zai:shared-uid', uid: 'shared-uid', access: jwt });
    expect(all['loomy#unrelated']).toEqual(untouched);
  });
}, 10000);

test('native host keeps one account for the sign-ins the plugin says are one, and tells of the ones it lets go', async () => {
  const who = { uid: 'uid-1', enterpriseId: 'team-1', accountId: 'Nickname', name: 'Nickname' };
  const named = { type: 'success', ...who };
  // Added twice before this rule: the same account under two keys.
  const stale = { type: 'oauth', ...who, access: 'stale', refresh: '', expires: 0 };
  await nativeHost(async ({ rpc, signIn, saved, events }) => {
    for (const key of ['twin#old', 'twin#older']) expect(await rpc('import', { provider: 'twin', key, auth: stale })).toEqual({ account: key });
    expect(await signIn('twin', { ...named, access: 'first' })).toMatchObject({ ok: true, account: 'twin#old' });
    expect(Object.keys(await saved())).toEqual(['twin#old']);
    // LoongPass lists its accounts again on an auth event, as it does for a sign-in or a sign-out.
    expect(events).toContainEqual({ event: 'auth', provider: 'twin', account: 'twin#older' });
    // Renamed by its vendor since: named by its phone, which is neither its old name nor its uid.
    expect(await signIn('twin', { ...named, accountId: '13800001234', name: '13800001234', access: 'second' })).toMatchObject({ ok: true, account: 'twin#old' });
    // The same person's other enterprise is another account, whatever it is named.
    const seat = await signIn('twin', { ...named, enterpriseId: 'team-2', access: 'third' });
    expect(seat.account).not.toBe('twin#old');
    // A plugin that says nothing of its sign-ins leaves the renamed one apart.
    const one = await signIn('plain', { ...named, access: 'one' });
    const two = await signIn('plain', { ...named, accountId: '13800001234', name: '13800001234', access: 'two' });
    expect(two.account).not.toBe(one.account);
    const all = await saved();
    expect(Object.keys(all).sort()).toEqual([seat.account, one.account, two.account, 'twin#old'].sort());
    expect(all[one.account]).toMatchObject({ access: 'one' });
    expect(all[two.account]).toMatchObject({ access: 'two' });
    // The account keeps the id it had, and holds the latest sign-in.
    expect(all['twin#old']).toMatchObject({ uid: 'uid-1', enterpriseId: 'team-1', accountId: 'Nickname', access: 'second' });
  }, [{ provider: 'twin', same: true }, { provider: 'plain' }]);
}, 10000);
