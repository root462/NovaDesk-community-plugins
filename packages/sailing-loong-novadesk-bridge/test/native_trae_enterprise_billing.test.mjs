import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { TraeCNAuthPlugin } from '../runtime/vendor/plugins/trae/opencode.mjs';
import { _internal as trae } from '../runtime/vendor/plugins/trae/index.mjs';

const enterprise = 'https://console.enterprise.trae.cn';
const personal = 'https://trae-api-cn.mchost.guru';
// an enterprise custom model's own endpoint, as an enterprise list names it
const ownEndpoint = 'https://gateway.example.test/erp/v1/chat/completions';
const ownModel = {
  config_name: 'AI/seat-model', config_source: 2, is_custom_model: true, status: true,
  display_config: { display_name: 'seat-model', is_custom_model: true },
  model_detail_list: [{ model_name: 'seat-model', provider: 'custom_openai_compatible', max_tokens: 4096,
    custom_config: { base_url: ownEndpoint, ak: 'seat-ak', auth_type: 0, status: true } }],
};
const auth = { type: 'oauth', access: 'fixture', uid: 'test-seat', expires: Date.UTC(2100, 0, 1) };
const seat = { ...auth, access: 'seat-access-token', host: enterprise, api: enterprise };
const refusal = { code: 4245, message: 'seat permission denied' };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function events(rows) {
  const body = rows.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

function accepted() {
  return events([['output', { response: 'accepted' }], ['done', {}]]);
}

// an OpenAI chat completion stream, as an enterprise endpoint answers
function completion(text) {
  const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  return new Response(chunk({ role: 'assistant', content: '' }) + chunk({ content: text }) + chunk({}, 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}

async function provider(enterpriseReply, { models, endpointReply } = {}) {
  const chats = [], catalogs = [], saves = [], endpoints = [], endpointHeaders = [], devices = [];
  globalThis.fetch = async (input, init) => {
    const { origin, pathname } = new URL(input);
    if (String(input) === ownEndpoint) {
      endpoints.push(init.body);
      endpointHeaders.push(init.headers);
      return endpointReply();
    }
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      catalogs.push(origin);
      return Response.json({ function_configs: [
        { function: 'chat_v3', config_info_list: models ?? [{ config_name: 'glm-5' }] },
      ] });
    }
    if (pathname !== '/api/agent/v3/llm_utils_chat') throw new Error(`Unexpected request ${pathname}`);
    chats.push(origin);
    devices.push(new Headers(init.headers).get('x-device-id'));
    if (origin === enterprise) return enterpriseReply(devices.at(-1));
    if (origin === personal) return accepted();
    throw new Error(`Unexpected chat origin ${origin}`);
  };
  const client = { auth: { set: async ({ body }) => { saves.push(body); } } };
  const hooks = await TraeCNAuthPlugin({ client });
  async function chat(record, model = 'glm-5') {
    const loader = await hooks.auth.loader(async () => record);
    return loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hello' }] }),
    });
  }
  return { hooks, chat, chats, devices, catalogs, saves, endpoints, endpointHeaders };
}

for (const [name, reject, status] of [
  ['HTTP error', () => Response.json(refusal, { status: 400 }), 400],
  ['business error', () => Response.json(refusal), 502],
  ['stream error', () => events([['error', refusal]]), 502],
]) {
  test(`TRAE CN keeps enterprise billing after a 4245 ${name}`, async () => {
    const p = await provider(reject);
    const record = { ...auth, host: enterprise, api: enterprise };
    for (let i = 0; i < 2; i++) {
      const response = await p.chat(record);
      expect(response.status).toBe(status);
      expect(await response.text()).toContain('4245');
    }
    expect(p.chats).toEqual([enterprise, enterprise]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
  });
}

test('TRAE CN counts an enterprise seat\'s 4011s on the enterprise console: half an hour of them is no short limit', async () => {
  // Upstream 0.2.72 times each account's run of Trae CN's 4011s (novadesk-plugins#2409); here
  // the request loop is LoongPass's, which keeps an enterprise seat on its console.
  const said = 'We\'re sorry, your requests have exceeded the rate limit. Please wait and try again later.';
  const refuse = () => events([['error', { code: 4011, message: said }]]);
  let reply = refuse;
  const p = await provider(() => reply());
  const record = { ...auth, host: enterprise, api: enterprise };
  const ask = async () => {
    const response = await p.chat(record);
    return { status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json() };
  };
  const minute = 60_000, t0 = Date.now();
  try {
    // The first refusal, and those within the half hour: Trae's words, a short rest.
    for (const at of [0, 1, 29]) {
      setSystemTime(new Date(t0 + at * minute));
      const { status, retryAfter, body } = await ask();
      expect(status).toBe(429);
      expect(retryAfter).toBeNull();
      expect(body.error.message).toBe(`Trae CN: ${said} (code 4011)`);
    }
    setSystemTime(new Date(t0 + 31 * minute));
    const long = await ask();
    expect(long.status).toBe(429);
    expect(long.retryAfter).toBe('1800');
    expect(long.body.error.message).toStartWith('Trae CN: every request from this account for 31 minutes was answered 4011');
    expect(long.body.error.message).toContain("isn't a short rate limit");
    // An answer starts the count again: the next refusal gets a short limit's answer.
    reply = accepted; setSystemTime(new Date(t0 + 32 * minute));
    expect((await ask()).status).toBe(200);
    reply = refuse; setSystemTime(new Date(t0 + 33 * minute));
    expect((await ask()).body.error.message).toBe(`Trae CN: ${said} (code 4011)`);
    // The first refusal after half an hour with nothing asked says so at once.
    reply = accepted; setSystemTime(new Date(t0 + 34 * minute));
    expect((await ask()).status).toBe(200);
    reply = refuse; setSystemTime(new Date(t0 + 79 * minute));
    const idle = await ask();
    expect(idle.retryAfter).toBe('1800');
    expect(idle.body.error.message).toStartWith("Trae CN: this account's first request in 45 minutes, and every one since, was answered 4011");
  } finally {
    setSystemTime();
  }
  // Every request stayed on the enterprise console: no fallback to the personal gateway.
  expect(p.chats).toEqual(Array(8).fill(enterprise));
  expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
  expect(p.saves).toEqual([]);
});

// A seat signed in before 0.2.71 keeps its 16-digit device id and 32-hex machine id. Upstream 0.2.73 asks
// such a seat's chat once more as the stable 15/64 device made from them once a 4011 answers the stored
// one, and stays on that device when it answers (novadesk-plugins#2437). The retry is LoongPass's loop's,
// so it has to stay on the seat's console too.
const stored = { ...auth, host: enterprise, api: enterprise, deviceId: '1234567890123456', machineId: 'ab'.repeat(16) };
// resolved inside each case: on a runtime without the switch every case names its own failure
const derivedDevice = () => trae.chatDevice(stored, trae.SITES['trae-cn']);
const limited = { code: 4011, message: 'limited' };

for (const [name, refuse] of [
  ['HTTP error', () => Response.json(limited, { status: 400 })],
  ['business error', () => Response.json(limited)],
  ['stream error', () => events([['error', limited]])],
]) {
  test(`TRAE CN asks an old-shape seat's 4011 ${name} once more as its derived device, on the seat's console`, async () => {
    const derived = derivedDevice();
    let refusing = true;
    const p = await provider((device) => (refusing && device === stored.deviceId ? refuse() : accepted()));
    expect(derived.deviceId).toMatch(/^[1-9]\d{14}$/);
    expect(derived.machineId).toMatch(/^[0-9a-f]{64}$/);
    const first = await p.chat(stored);
    expect(first.status).toBe(200);
    expect((await first.json()).choices[0].message.content).toBe('accepted');
    refusing = false;
    expect((await p.chat(stored)).status).toBe(200);
    expect(p.devices).toEqual([stored.deviceId, derived.deviceId, derived.deviceId]);
    expect(p.chats).toEqual([enterprise, enterprise, enterprise]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
    // the retry never rewrites the sign-in
    expect(stored.deviceId).toBe('1234567890123456');
    expect(stored.machineId).toBe('ab'.repeat(16));
  });
}

test('TRAE CN answers a 1001 on the derived device as the stored 4011, and stops asking that device', async () => {
  const derived = derivedDevice();
  const p = await provider((device) => events([['error', device === stored.deviceId ? limited : { code: 1001, message: 'not signed in' }]]));
  const refusal = await p.chat(stored);
  expect(refusal.status).toBe(429);
  expect(refusal.headers.get('X-NovaDesk-Sign-In')).toBe('kept');
  expect((await refusal.json()).error.message).toBe('Trae CN: limited (code 4011)');
  expect(p.devices).toEqual([stored.deviceId, derived.deviceId]);
  // The next chat asks the stored device first and takes its 4011 at once.
  const again = await p.chat(stored);
  expect(again.status).toBe(429);
  expect(again.headers.get('X-NovaDesk-Sign-In')).toBe('kept');
  expect((await again.json()).error.message).toBe('Trae CN: limited (code 4011)');
  expect(p.devices).toEqual([stored.deviceId, derived.deviceId, stored.deviceId]);
  expect(p.chats).toEqual([enterprise, enterprise, enterprise]);
  expect(p.saves).toEqual([]);
});

// Only a 4011 switches device, and only for the old shape.
const current = { ...auth, host: enterprise, api: enterprise, deviceId: '123456789012345', machineId: 'cd'.repeat(32) };
test('TRAE CN\'s derived device leaves a current-shape seat\'s sign-in as it is', () => {
  expect(trae.chatDevice(current, trae.SITES['trae-cn'])).toBe(current);
  expect(trae.chatDevice(current, trae.SITES['trae-global'])).toBe(current);
});
for (const [name, record, refuse] of [
  ['a current-shape seat after a 4011', current, () => events([['error', limited]])],
  ['an old-shape seat after a 4008', stored, () => events([['error', { code: 4008, message: 'quota exhausted' }]])],
  ['an old-shape seat after a server error', stored, () => new Response('down', { status: 500 })],
]) {
  test(`TRAE CN keeps ${name} on the device it signed in with`, async () => {
    const p = await provider(refuse);
    for (let i = 0; i < 2; i++) expect((await p.chat(record)).status).not.toBe(200);
    expect(p.devices).toEqual([record.deviceId, record.deviceId]);
    expect(p.chats).toEqual([enterprise, enterprise]);
    expect(p.saves).toEqual([]);
  });
}

for (const [name, fields] of [
  ['stored console', { host: enterprise, api: enterprise }],
  ['older host-only record', { host: enterprise }],
]) {
  test(`TRAE CN reads and uses the ${name} despite a legacy fallback marker`, async () => {
    const p = await provider(accepted);
    const record = { ...auth, ...fields, consoleChat: false };
    await p.hooks.provider.models({ models: {} }, { auth: record });
    expect(p.catalogs).toEqual([enterprise]);
    const response = await p.chat(record);
    expect(response.status).toBe(200);
    expect((await response.json()).choices[0].message.content).toBe('accepted');
    expect(p.chats).toEqual([enterprise]);
    expect(p.saves).toEqual([]);
  });
}

test('TRAE CN serves a personal sign-in through its personal gateway', async () => {
  const p = await provider(() => { throw new Error('Unexpected enterprise request'); });
  const response = await p.chat(auth);
  expect(response.status).toBe(200);
  expect((await response.json()).choices[0].message.content).toBe('accepted');
  expect(p.chats).toEqual([personal]);
});

test('TRAE CN asks an enterprise model at its own endpoint, with its key and not the sign-in', async () => {
  const p = await provider(() => { throw new Error('Unexpected llm_utils_chat request'); }, { models: [ownModel], endpointReply: () => completion('own endpoint') });
  await p.hooks.provider.models({ models: {} }, { auth: seat });
  const response = await p.chat(seat, ownModel.config_name);
  expect(response.status).toBe(200);
  expect((await response.json()).choices[0].message.content).toBe('own endpoint');
  expect(p.endpoints.length).toBe(1);
  expect(p.endpointHeaders[0].Authorization).toBe('Bearer seat-ak');
  expect(JSON.stringify(p.endpointHeaders)).not.toContain('seat-access-token');
  expect(p.chats).toEqual([]);
  expect(p.catalogs).toEqual([enterprise]);
});

for (const [name, reply] of [
  ['an error', () => new Response('unavailable', { status: 500 })],
  ['a refusal', () => new Response('denied', { status: 403 })],
]) {
  test(`TRAE CN answers an enterprise model through the enterprise console after ${name} from its endpoint`, async () => {
    const p = await provider(accepted, { models: [ownModel], endpointReply: reply });
    await p.hooks.provider.models({ models: {} }, { auth: seat });
    for (let i = 0; i < 2; i++) {
      const response = await p.chat(seat, ownModel.config_name);
      expect(response.status).toBe(200);
      expect((await response.json()).choices[0].message.content).toBe('accepted');
    }
    expect(p.chats).toEqual([enterprise, enterprise]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
    // a refused key is not asked again until the seat's list gives another
    expect(p.endpoints.length).toBe(name === 'a refusal' ? 1 : 2);
  });
}

test('the free plan sees advertised models separately from callable models', async () => {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const route = new URL(input).pathname;
    // a personal account's list is asked as the site's own client and as the 3.4.x IDE (plugins#2241)
    requests.push(init?.headers?.['x-app-version'] === '3.4.30' ? `${route} as the IDE` : route);
    if (route === '/trae/api/v2/pay/ide_user_ent_usage') {
      return Response.json({user_entitlement_pack_list: []});
    }
    if (route !== '/api/ide/v1/batch_get_detail_param') throw new Error('Unexpected request');
    return Response.json({function_configs:[{function:'chat_v3',config_info_list:[
      {config_name:'deepseek-v4.1-flash',display_config:{display_name:'DeepSeek-V4.1-Flash'}},
      {config_name:'glm-5.4',display_config:{display_name:'GLM-5.4'},display_contact_config:{access:{data:{identity_list:[2]}}}},
    ]}]});
  };
  const hooks = await TraeCNAuthPlugin({client:{}});
  const models = await hooks.provider.models({models:{}},{auth});
  expect(Object.keys(models)).toContain('deepseek-v4.1-flash');
  expect(Object.keys(models)).not.toContain('glm-5.4');
  expect(models[Symbol.for('loongpass.planRestrictedModels')]).toEqual([{id:'glm-5.4',name:'GLM-5.4'}]);
  expect(requests.sort()).toEqual(['/api/ide/v1/batch_get_detail_param','/api/ide/v1/batch_get_detail_param as the IDE','/trae/api/v2/pay/ide_user_ent_usage']);
});

test('TRAE CN keeps its plan restriction on a model only the IDE lists, and asks an IDE-only model as that IDE', async () => {
  const ideOnly = {config_name:'kuka-t',display_config:{display_name:'Kuka-T'}};
  const ideRestricted = {config_name:'glm-5.4',display_config:{display_name:'GLM-5.4'},display_contact_config:{access:{data:{identity_list:[2]}}}};
  const catalogs = [], chats = [];
  globalThis.fetch = async (input, init) => {
    const {pathname} = new URL(input);
    const version = init?.headers?.['x-app-version'];
    if (pathname === '/trae/api/v2/pay/ide_user_ent_usage') return Response.json({user_entitlement_pack_list: []});
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      catalogs.push(version);
      return Response.json({function_configs:[{function:'solo_agent',config_info_list:[
        {config_name:'glm-5'}, ...(version === '3.4.30' ? [ideOnly, ideRestricted] : []),
      ]}]});
    }
    if (pathname !== '/api/agent/v3/llm_utils_chat') throw new Error(`Unexpected request ${pathname}`);
    chats.push([JSON.parse(init.body).model, version]);
    return accepted();
  };
  const hooks = await TraeCNAuthPlugin({client:{}});
  const models = await hooks.provider.models({models:{}},{auth});
  expect(Object.keys(models).sort()).toEqual(['glm-5','kuka-t']);
  expect(models[Symbol.for('loongpass.planRestrictedModels')]).toEqual([{id:'glm-5.4',name:'GLM-5.4'}]);
  expect(catalogs.sort()).toEqual(['0.1.69','3.4.30']);
  const loader = await hooks.auth.loader(async () => auth);
  for (const model of ['glm-5','kuka-t']) {
    const response = await loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST', body: JSON.stringify({model, messages: [{role: 'user', content: 'hello'}]}),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).choices[0].message.content).toBe('accepted');
  }
  // a model the IDE's list alone names is asked as that IDE; Trae answers it 4001 as SOLO
  expect(chats).toEqual([['glm-5','0.1.69'],['kuka-t','3.4.30']]);
});

test('TRAE CN keeps the last list and its plan restrictions when a later list read fails', async () => {
  const fellBack = Symbol.for('novadesk.fellBack');
  let failing = false;
  globalThis.fetch = async (input) => {
    const {pathname} = new URL(input);
    if (pathname === '/trae/api/v2/pay/ide_user_ent_usage')
      // a Pro account (product_type 1); only a Pro+ (2) may use the second model
      return Response.json({user_entitlement_pack_list: [{entitlement_base_info: {product_type: 1, start_time: 1}}]});
    if (pathname === '/api/ide/v1/batch_get_detail_param')
      return Response.json({function_configs: failing ? [] : [{function: 'chat_v3', config_info_list: [
        {config_name: 'glm-5'},
        {config_name: 'kimi-k9', display_name: 'Kimi K9', display_contact_config: {access: {data: {identity_list: [2]}}}},
      ]}]});
    if (pathname === '/api/ide/v1/get_detail_param') return Response.json({config_info_list: []});
    throw new Error(`Unexpected request ${pathname}`);
  };
  const hooks = await TraeCNAuthPlugin({client: {auth: {set: async () => {}}}});
  const list = () => hooks.provider.models({models: {}}, {auth});
  const restricted = [{id: 'kimi-k9', name: 'Kimi K9'}];

  const first = await list();
  expect(Object.keys(first)).toEqual(['glm-5']);
  expect(first[fellBack]).toBeUndefined();
  expect(first[Symbol.for('loongpass.planRestrictedModels')]).toEqual(restricted);

  // the list is read again five minutes on; this time Trae gives none
  failing = true;
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60 * 1000;
  try {
    const second = await list();
    expect(Object.keys(second)).toEqual(['glm-5']);
    expect(second[fellBack]).toBe(true);
    expect(second[Symbol.for('loongpass.planRestrictedModels')]).toEqual(restricted);
  } finally {
    Date.now = realNow;
  }
});
