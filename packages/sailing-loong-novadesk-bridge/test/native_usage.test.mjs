// Pinned Bun, synthetic replies only. LOONGPASS_USAGE_RUNTIME may select a
// private patched runtime; packages and host account data stay in temp dirs.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootRuntime = resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? rootRuntime;
const realFetch = globalThis.fetch;
const noNetwork = async () => { throw new Error('Network forbidden in native usage tests'); };
const future = Date.UTC(2100, 0, 1);
const auth = { type: 'oauth', uid: 'synthetic', accountId: 'synthetic', access: 'fake', refresh: '', expires: 0 };
let temporary, packages, mini, trae, MiniMaxCodeAuthPlugin, LoomyAuthPlugin, TraeCNAuthPlugin;
beforeAll(async () => {
  globalThis.fetch = noNetwork;
  temporary = await mkdtemp(join(tmpdir(), 'loongpass-native-usage-'));
  packages = join(temporary, 'plugins');
  await mkdir(packages);
  for (const name of ['minimax', 'trae', 'loomy']) {
    await cp(join(runtime, 'vendor/plugins', name), join(packages, name), { recursive: true });
  }
  ({ MiniMaxCodeAuthPlugin, _internal: mini } = await import(pathToFileURL(join(packages, 'minimax/index.mjs')).href));
  ({ LoomyAuthPlugin } = await import(pathToFileURL(join(packages, 'loomy/index.mjs')).href));
  ({ TraeCNAuthPlugin, _internal: trae } = await import(pathToFileURL(join(packages, 'trae/index.mjs')).href));
});
afterEach(() => { globalThis.fetch = noNetwork; });
afterAll(async () => {
  globalThis.fetch = realFetch;
  if (temporary) await rm(temporary, { recursive: true, force: true });
});

const batch = (granted, remaining, expiry = future) => ({
  credit_type: 2, granted_amount: granted, remaining_amount: remaining, expire_at_ms: expiry,
});
test('MiniMax retains fractional credit amounts independently of formatted text', () => {
  const window = mini.creditsWindow([batch('100.125', '90.0625')], 0);
  // Manual calculation: 1602/16 granted - 1441/16 left = 161/16 used.
  expect(window.amount).toBe(10.0625);
  expect(window.limit).toBe(100.125);
  expect(window.limit - window.amount).toBe(90.0625);
  expect(window.runsOut).toBe(90.0625);
  expect(window.unit).toBe('credits');
  expect(window.display).toBe('10.06 / 100.13');
  expect(window.runsOutAt).toBe('2100-01-01T00:00:00.000Z');
});

test('MiniMax sums every remaining batch at the same earliest expiry', () => {
  const window = mini.creditsWindow([
    batch('100.125', '90.0625'), batch('20.125', '10.125'),
    batch('40', '8.5', future + 86400000), batch('9', '9', 1),
  ], 2);
  // 1441/16 + 162/16 = 1603/16 = 100.1875 credits lost together.
  expect(window.runsOut).toBe(100.1875);
  expect(window.amount).toBe(51.5625);
  expect(window.limit).toBe(160.25);
  expect(window.limit - window.amount).toBe(108.6875);
  expect(window.runsOutAt).toBe('2100-01-01T00:00:00.000Z');
});

test('MiniMax marks the Credits window free while a check-in batch still has credits left', () => {
  // A check-in batch (credit_type 2) not yet expired with credits left was given
  // for nothing, so a group spending free quota first spends this account first.
  // The exact sums above are kept beside the flag.
  const window = mini.creditsWindow([
    batch('100.125', '90.0625'), batch('20.125', '10.125'),
    batch('40', '8.5', future + 86400000), batch('9', '9', 1),
  ], 2);
  expect(window.free).toBe(true);
  expect(window.runsOut).toBe(100.1875);
  expect(window.amount).toBe(51.5625);
  expect(window.limit).toBe(160.25);
  // A purchased batch (credit_type 1), a spent check-in batch and one that ended say nothing.
  const purchased = { ...batch('100', '50'), credit_type: 1 };
  for (const batches of [[purchased], [batch('100.125', '0')], [batch('9', '9', 1), purchased]]) {
    const w = mini.creditsWindow(batches, 2);
    expect(w.free).toBeUndefined();
    expect('free' in w).toBe(false);
  }
});

test('MiniMax goes on to the credits from 98% of an M Plan window, and only while credits are left', () => {
  const plan = { name: '5 hours', used: 98, resetsAt: '2100-01-01T05:00:00.000Z' };
  const credits = { name: 'Credits', used: 25, amount: 25, limit: 100, unit: 'credits' };
  const video = { name: 'Video · 7 days', used: 100, aside: true };
  // With 75 of 100 credits left, a plan window at 98% or more is used up on the
  // credits (plugins#2214); 97.99% is still the plan's own, and a window already aside is left as it is.
  expect(mini.onCredits([plan, { ...plan, used: 97.99 }, video], credits, true)).toEqual([
    { ...plan, credits: true, aside: true },
    { ...plan, used: 97.99 },
    video,
    { ...credits, aside: true },
  ]);
  // With none left, a plan window used up stops the account, as before.
  const spent = { ...credits, used: 100, amount: 100 };
  expect(mini.onCredits([{ ...plan, used: 100 }], spent, true)).toEqual([{ ...plan, used: 100 }, { ...spent, aside: true }]);
  // Without a plan the credits are the account's own window.
  expect(mini.onCredits([], credits, false)).toEqual([credits]);
});

test('MiniMax M4 keeps verified context and output limits over advertised model config', async () => {
  globalThis.fetch = async (input) => {
    expect(new URL(String(input)).pathname).toBe('/mavis/api/v1/models');
    return Response.json({
      providers: [{
        providerId: 'minimax',
        config: {
          models: {
            'MiniMax-M4': {
              name: 'MiniMax-M4',
              limit: { context: 400000, output: 128000 },
              modalities: { input: ['text', 'image'] },
            },
          },
        },
      }],
    });
  };
  const hooks = await MiniMaxCodeAuthPlugin({ novadesk: true });
  const models = await hooks.provider.models(
    { id: 'minimax-code', models: {} },
    { auth: { ...auth, expires: future } },
  );
  expect(models['MiniMax-M4'].limit).toEqual({ context: 1048536, output: 262144 });
});

test('TRAE CN public usage retains exact credits, not two-decimal amounts', async () => {
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    expect(new URL(String(input)).pathname).toBe('/trae/api/v2/pay/ide_user_ent_usage');
    expect(init.method).toBe('POST');
    calls++;
    return Response.json({ user_entitlement_pack_list: [{
      entitlement_base_info: { entitlement_id: 'fixture', quota: { credits_limit: 100.125 }, end_time: future / 1000 },
      usage: { credits_amount: 10.0625 },
    }] });
  };
  const hooks = await TraeCNAuthPlugin({});
  const usage = await hooks.auth.usage(async () => auth);
  expect(calls).toBe(1);
  expect(usage.windows[0]).toMatchObject({ amount: 10.0625, limit: 100.125, unit: 'credits' });
  expect(usage.windows[0].limit - usage.windows[0].amount).toBe(90.0625);
});

// A credits pack as Trae CN's usage page lists it: the plan it belongs to
// (product_type, 0 being Free) and what was charged for it (charge_amount).
const pack = (productType, charge, end = future / 1000) => ({
  entitlement_base_info: { entitlement_id: 'fixture', product_type: productType, charge_amount: charge, quota: { credits_limit: 100.125 }, end_time: end },
  usage: { credits_amount: 10.0625 },
});
async function traeUsage(packs) {
  globalThis.fetch = async (input, init) => {
    expect(new URL(String(input)).pathname).toBe('/trae/api/v2/pay/ide_user_ent_usage');
    expect(init.method).toBe('POST');
    return Response.json({ user_entitlement_pack_list: packs });
  };
  const hooks = await TraeCNAuthPlugin({});
  return hooks.auth.usage(async () => auth);
}

test('TRAE CN marks the Credits window free only while credits given for nothing are left', async () => {
  // Trae charged nothing for the Free plan's pack: the monthly 每月登录赠送 pack and the
  // reward of each assisted check-in are such (novadesk-plugins#718).
  const free = await traeUsage([pack(0, 0)]);
  expect(free.windows[0]).toMatchObject({ free: true, amount: 10.0625, limit: 100.125 });
  expect(free.windows[0].limit - free.windows[0].amount).toBe(90.0625);
  // One such pack beside a paid plan's own still marks the window free, with exact sums.
  const beside = await traeUsage([pack(0, '0'), pack(1, 0)]);
  expect(beside.windows[0]).toMatchObject({ free: true, amount: 20.125, limit: 200.25 });
  // A paid plan's own pack is never counted free, whatever its charge says; nor is a pack
  // Trae charged for, one without a charge figure, one that ended or one that is used up.
  for (const [packs, amount] of [
    [[pack(1, 0)], 10.0625], [[pack(100, 0)], 10.0625], [[pack(0, 5)], 10.0625], [[pack(0, null)], 10.0625], [[pack(0)], 10.0625],
    [[pack(0, 0, Date.UTC(2020, 0, 1) / 1000)], 10.0625], [[{ ...pack(0, 0), usage: { credits_amount: 100.125 } }], 100.125],
  ]) {
    const usage = await traeUsage(packs);
    expect(usage.windows[0]).toMatchObject({ amount, limit: 100.125 });
    expect('free' in usage.windows[0]).toBe(false);
  }
});

const seatRow = (uid, cost) => ({ ...(uid ? { user_id: uid } : {}), in_seat_detail: { chat_usage_details: [{ total_cost_currency: cost }] } });
const creditsPage = () => ({ user_entitlement_pack_list: [{
  entitlement_base_info: { quota: { credits_limit: 100.125 }, end_time: future / 1000 },
  usage: { credits_amount: 10.0625 },
}] });
const usageArgs = () => ({ credits: trae.credits, round: n => Math.round(n * 100) / 100 });
function enterpriseUsage(site, rows, limit = 800.125) {
  return trae.SITES[site].usage.ent.read({
    quota: { user_model_quota: { user_id: 'seat-a', seat_pool_currency_quota: limit } },
    spent: { user_usage_list: rows },
    core: { Data: { ResetTime: future } },
    credits: creditsPage(),
  }, { uid: 'official-a', name: 'Synthetic' }, 'kept', usageArgs());
}

for (const [site, unit] of [['trae-cn', 'CNY'], ['trae-global', 'usd']]) {
  test(`TRAE enterprise ${site} preserves small seat costs and exact limits`, () => {
    const usage = enterpriseUsage(site, [seatRow('seat-a', 0.0002), seatRow('seat-b', 500)]);
    expect(usage.windows[0]).toMatchObject({ amount: 0.0002, limit: 800.125, unit, resetsAt: '2100-01-01T00:00:00.000Z' });
    // 0.0002 currency units is 1/5000; it must never become zero.
    expect(usage.windows[0].amount * 5000).toBe(1);
    if (site === 'trae-cn') {
      expect(usage.windows[1]).toMatchObject({ amount: 10.0625, limit: 100.125, unit: 'credits', aside: true });
      expect(usage.windows[1].limit - usage.windows[1].amount).toBe(90.0625);
    } else expect(usage.windows).toHaveLength(1);
    expect(enterpriseUsage(site, [], 0).windows[0]).toMatchObject({ amount: 0, limit: 0, used: 0, unit });
  });
}

test('TRAE never assigns ambiguous anonymous enterprise seats to one account', () => {
  const usage = enterpriseUsage('trae-cn', [seatRow('', 100), seatRow('', 500)]);
  expect(usage.windows[0]).toMatchObject({ used: null, limit: 800.125, unit: 'CNY' });
  expect(usage.windows[0].amount).toBeUndefined();
  expect(enterpriseUsage('trae-cn', []).windows[0].amount).toBe(0);
  expect(enterpriseUsage('trae-cn', [seatRow('seat-a', 100), seatRow('seat-b', 500)]).windows[0].amount).toBe(100);
});

// Each seat's use carries both counts; which one is the account's spend is the tenant's product's say.
const tokenSeat = (uid, tokens, cost) => ({ user_id: uid, in_seat_detail: { chat_usage_details: [{ total_token_usage: tokens, total_cost_currency: cost }] } });
function tokenBilledUsage(site, productType, tokenLimit = 5000) {
  return trae.SITES[site].usage.ent.read({
    // a token-billed tenant's quota carries a money figure beside its token pool
    quota: { user_model_quota: { user_id: 'seat-a', seat_pool_currency_quota: 800.125, seat_pool_token_quota: tokenLimit } },
    spent: { user_usage_list: [tokenSeat('seat-a', 1234567, 0.0002), tokenSeat('seat-b', 9000000, 500)] },
    core: { Data: { ResetTime: future } },
    user: { Data: { TenantInfoBase: { ProductType: productType } } },
    credits: creditsPage(),
  }, { uid: 'official-a', name: 'Synthetic' }, 'kept', usageArgs());
}

test('TRAE enterprise seats billed in tokens are counted in tokens, exactly, and only for those tenants', () => {
  for (const [site, unit] of [['trae-cn', 'CNY'], ['trae-global', 'usd']]) {
    // TeamStarter: the console names the pool as 5000 ten-thousands of tokens; 1234567 is this seat's own use
    const { windows, creditBatches } = tokenBilledUsage(site, 210);
    expect(windows[0]).toEqual({
      name: 'Seat Usage', display: '1,234,567 / 50,000,000', limit: 50000000, unit: 'tokens',
      used: 2.47, amount: 1234567, resetsAt: '2100-01-01T00:00:00.000Z',
    });
    // the other seat's 9000000 tokens are not this account's use
    expect(windows[0].limit - windows[0].amount).toBe(48765433);
    // the credits page stays beside the seat where the realm has one
    if (site === 'trae-cn') {
      expect(windows[1]).toMatchObject({ amount: 10.0625, limit: 100.125, unit: 'credits', aside: true });
      expect(creditBatches).toHaveLength(1);
    } else {
      expect(windows).toHaveLength(1);
      expect(creditBatches).toBeUndefined();
    }
    // a token pool of no limit says so and draws no seat window
    const unlimited = tokenBilledUsage(site, 210, 9999999999);
    expect(unlimited.balance).toBe('unlimited');
    expect((unlimited.windows ?? []).some(w => w.name === 'Seat Usage')).toBe(false);
    // a tenant billed in money, or one whose product went unread, keeps its money pool
    for (const productType of [100, undefined]) {
      expect(tokenBilledUsage(site, productType).windows[0]).toMatchObject({ amount: 0.0002, limit: 800.125, unit });
    }
  }
});

async function loomyUsage(data) {
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    expect(new URL(String(input)).pathname).toBe('/api/v2/points/records');
    expect(init.method).toBe('GET');
    calls++;
    return Response.json({ code: '000000', data });
  };
  const hooks = await LoomyAuthPlugin();
  const result = await hooks.auth.usage(async () => auth);
  expect(calls).toBe(1);
  return result;
}

test('Loomy reports spent credits, percentage, and remaining balance in their own fields', async () => {
  const usage = await loomyUsage({ dailyLimitPoints: '50.125', dailyRemainingPoints: '37.59375', balance: '10.0625' });
  const byName = Object.fromEntries(usage.windows.map(w => [w.name, w]));
  // 50.125 - 37.59375 = 12.53125 credits; 12.53125/50.125 = 25%.
  expect(byName['每日赠送积分']).toMatchObject({ amount: 12.53125, limit: 50.125, used: 25, balance: 37.59375, unit: 'credits' });
  expect(byName['永久积分']).toMatchObject({ balance: 10.0625, unit: 'credits', display: '10.0625 credits' });
  expect(byName['永久积分'].used).toBeUndefined();
  expect(byName['永久积分'].limit).toBeUndefined();
  expect(byName['每日赠送积分'].runsOut).toBe(37.59375);
  expect(byName['每日赠送积分'].runsOutAt).toBe(byName['每日赠送积分'].resetsAt);
  expect(byName['每日赠送积分'].aside).toBe(true);
  expect(usage.windows).toHaveLength(3);
  expect(byName['积分合计'].aside).not.toBe(true);
  expect(byName['积分合计'].runsOut).toBe(37.59375);
  expect(byName['积分合计']).toMatchObject({ balance: 47.65625, unit: 'credits' });
});

test('Loomy balance-only wallets keep unknown totals and usage unknown', async () => {
  const usage = await loomyUsage({ dailyBalance: '123.0625', balance: 0 });
  const byName = Object.fromEntries(usage.windows.map(w => [w.name, w]));
  expect(usage.windows).toHaveLength(3);
  expect(byName['每日赠送积分']).toMatchObject({ balance: 123.0625, unit: 'credits', display: '123.0625 credits' });
  expect(byName['永久积分'].balance).toBe(0);
  for (const window of usage.windows) {
    expect(window.used).toBeUndefined();
    expect(window.amount).toBeUndefined();
    expect(window.limit).toBeUndefined();
  }
  expect((await loomyUsage({})).error).toBeTruthy();
});

test('Loomy remaining-only daily reply does not require an unknown limit', async () => {
  const usage = await loomyUsage({ dailyRemainingPoints: '123.0625' });
  expect(usage.windows).toHaveLength(1);
  expect(usage.windows[0]).toMatchObject({ balance: 123.0625, unit: 'credits' });
  expect(usage.windows[0].amount).toBeUndefined();
  expect(usage.windows[0].limit).toBeUndefined();
  expect(usage.windows[0].used).toBeUndefined();
});

// A native host with a preloaded fetch stub, spoken to over its stdio RPC; its
// entry, plugin-auth file and working directory stay in the given directory.
async function startHost(directory, source) {
  const entry = join(directory, 'host.mjs');
  await writeFile(entry, source);
  const child = spawn(process.execPath, [entry], { cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let next = 0, errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line), finish = pending.get(message.id);
    if (!finish) return;
    pending.delete(message.id);
    clearTimeout(finish.timeout);
    if (message.error) finish.reject(new Error(message.error.message)); else finish.resolve(message.result);
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out`)); }, 4000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  return {
    rpc,
    stop: async () => {
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 1500);
      await exited;
      clearTimeout(kill);
      lines.close();
      for (const p of pending.values()) clearTimeout(p.timeout);
    },
    errors: () => errors,
  };
}

test('native host roundtrip preserves Loomy precise balance and percentage', async () => {
  const directory = await mkdtemp(join(temporary, 'host-'));
  const host = await startHost(directory, `
    globalThis.fetch = async (input, init) => {
      if (new URL(String(input)).pathname !== '/api/v2/points/records' || init.method !== 'GET') throw new Error('Network forbidden');
      return Response.json({code:'000000', data:{dailyLimitPoints:50.125,dailyRemainingPoints:37.59375,balance:10.0625}});
    };
    await import(${JSON.stringify(pathToFileURL(join(runtime, 'vendor/novadesk/host.js')).href)});
  `);
  try {
    const rpc = host.rpc;
    const initialized = await rpc('init', { directory, authPath: join(directory, 'plugin-auth.json'), plugins: [{ spec: 'synthetic-loomy', target: join(packages, 'loomy/index.mjs') }] });
    expect(initialized.plugins[0].error).toBeUndefined();
    await rpc('import', { provider: 'loomy', key: 'loomy#synthetic', auth });
    const usage = await rpc('usage', { provider: 'loomy', account: 'loomy#synthetic' });
    const byName = Object.fromEntries(usage.windows.map(w => [w.name, w]));
    expect(byName['积分合计'].balance).toBe(47.65625);
    expect(byName['每日赠送积分']).toMatchObject({ amount: 12.53125, limit: 50.125, used: 25, balance: 37.59375, unit: 'credits' });
    expect(byName['永久积分']).toMatchObject({ balance: 10.0625, unit: 'credits', used: null });
  } finally {
    await host.stop();
  }
  expect(host.errors()).toBe('');
});

test('native host keeps a window\'s free flag beside its exact credits', async () => {
  const directory = await mkdtemp(join(temporary, 'host-'));
  const plugin = join(directory, 'plugin.mjs');
  await writeFile(plugin, `
    export const Fixture = async (_, options) => ({
      config: async c => { c.provider ??= {}; c.provider[options.id] = {name: options.id, models: {one: {name: 'One'}}}; },
      auth: {provider: options.id, methods: [], usage: async () => ({plan: 'Free', windows: [
        {name: 'Credits', used: 10, amount: 10.0625, limit: 100.125, unit: 'credits', free: true},
        {name: 'Purchased', used: 10, amount: 10.0625, limit: 100.125, unit: 'credits'},
      ]})},
    });
  `);
  const host = await startHost(directory, `
    globalThis.fetch = async () => { throw new Error('Network forbidden in native usage tests'); };
    await import(${JSON.stringify(pathToFileURL(join(runtime, 'vendor/novadesk/host.js')).href)});
  `);
  try {
    const initialized = await host.rpc('init', { directory, authPath: join(directory, 'plugin-auth.json'), plugins: [{ spec: 'fixture', target: plugin, options: { id: 'fixture' } }] });
    expect(initialized.plugins[0].error).toBeUndefined();
    await host.rpc('import', { provider: 'fixture', key: 'fixture#synthetic', auth });
    const usage = await host.rpc('usage', { provider: 'fixture', account: 'fixture#synthetic' });
    // What the client and an external NovaDesk read: free as a flag, the amounts as they are.
    expect(usage.windows.map(w => w.free)).toEqual([true, false]);
    expect(usage.windows[0]).toMatchObject({ amount: 10.0625, limit: 100.125 });
    expect(usage.windows[0].limit - usage.windows[0].amount).toBe(90.0625);
  } finally {
    await host.stop();
  }
  expect(host.errors()).toBe('');
});
