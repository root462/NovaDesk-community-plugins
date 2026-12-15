import assert from 'node:assert/strict'
import test from 'node:test'
import plugin, { testing } from '../index.mjs'

const { authCredentials, credential, fromModelList, fromQuota, safeUrl, teamId } = testing
const weekly = { window: 'week', spent_usd: 31.234, limit_usd: 500, resets_at: '2026-12-04T07:19:25Z' }
const hourly = { window: '5h', spent_usd: 3, limit_usd: 500, resets_at: '2026-11-28T18:00:00Z' }
const model = { id: 'provider/model', display_name: 'Model One', context_window: 200000, input_modalities: ['text', 'image'], capabilities: { attachment: true, reasoning: true }, supported_reasoning_efforts: ['low', 'medium', 'high'] }
const account = { key: 'model-one', metadata: { teamId: 'team-one', platformApiKey: 'platform-one' } }

test('only the default export is a plugin entry', async () => {
  const module = await import('../index.mjs')
  assert.deepEqual(Object.entries(module).filter(([, value]) => typeof value === 'function').map(([name]) => name), ['default'])
  const hooks = await module.default()
  assert.equal(hooks.auth.single, undefined)
  assert.equal(hooks.auth.provider, 'openmath-quota')
  assert.match(hooks.auth.icon, /^data:image\/svg\+xml;base64,/)
  assert.equal(hooks.auth.methods[0].keyless, true)
  assert.deepEqual(hooks.auth.methods[0].prompts.map(({ key }) => key), ['modelApiKey', 'platformApiKey', 'teamId'])
  assert.match(hooks.auth.methods[0].prompts[0].validate(''), /Model API key/)
  assert.equal(hooks.auth.methods[0].prompts[2].condition({ platformApiKey: '' }), false)
})

test('the weekly quota keeps used share, USD amounts and reset minutes', () => {
  assert.deepEqual(fromQuota({ windows: [hourly, weekly] }), {
    user: 'Open Math', signIn: 'kept', windows: [{
      name: '周额度', used: 6.2468, amount: 31.23, limit: 500,
      unit: 'USD', resetsAt: '2026-12-04T07:19:25.000Z', span: 604800,
    }],
  })
  for (const payload of [{ windows: [hourly] }, { windows: [{ ...weekly, spent_usd: 'bad' }] }, {}]) assert.ok(fromQuota(payload).error)
})

test('model discovery maps capabilities and reasoning levels', () => {
  const models = fromModelList({ data: [model, { id: 'plain', name: 'Plain', context_length: 4096, input: ['text'], supported_reasoning_efforts: [] }] })
  assert.deepEqual(models['provider/model'].modalities, { input: ['text', 'image'], output: ['text'] })
  assert.deepEqual(Object.keys(models['provider/model'].variants), ['low', 'medium', 'high'])
  assert.equal(models['provider/model'].reasoning, true)
  assert.equal(models['provider/model'].attachment, true)
  assert.equal(models['provider/model'].limit.context, 200000)
  assert.equal(models.plain.limit.context, 4096)
  assert.deepEqual(models.plain.variants, {})
  assert.equal(models.plain.reasoning, false)
})

test('an empty official weekly window has quota even without a reset time', () => {
  for (const resets_at of [null, undefined]) {
    const card = fromQuota({ windows: [hourly, { ...weekly, spent_usd: 0, resets_at }] })
    assert.equal(card.error, undefined)
    assert.equal(card.windows[0].used, 0)
    assert.equal(card.windows[0].amount, 0)
    assert.equal(card.windows[0].limit, 500)
    assert.equal(Object.hasOwn(card.windows[0], 'resetsAt'), false)
  }
})

test('nullable limits show spending without inventing a percentage or reset', () => {
  for (const limit_usd of [null, undefined]) {
    const window = fromQuota({ windows: [{ ...weekly, limit_usd, resets_at: null }] }).windows[0]
    assert.equal(window.amount, 31.23)
    assert.equal(window.display, '已用 31.23 USD（无上限）')
    assert.equal(Object.hasOwn(window, 'used'), false)
    assert.equal(Object.hasOwn(window, 'limit'), false)
  }
  const zero = fromQuota({ windows: [{ ...weekly, limit_usd: 0, spent_usd: 0 }] }).windows[0]
  assert.equal(zero.used, 100)
  assert.equal(zero.limit, 0)
})

test('malformed amounts and non-null reset times still fail without fabricating quota', () => {
  for (const invalid of [
    { spent_usd: null }, { spent_usd: undefined }, { spent_usd: -1 },
    { spent_usd: NaN }, { spent_usd: Infinity }, { limit_usd: Infinity },
    { limit_usd: -1 }, { limit_usd: 'bad' }, { resets_at: '' },
    { resets_at: 'bad' }, { resets_at: 0 },
  ]) assert.ok(fromQuota({ windows: [{ ...weekly, ...invalid }] }).error)
})

test('login initialization fails without a saved account instead of throwing', async () => {
  const hooks = await plugin()
  const result = await hooks.auth.methods[0].authorize({})
  assert.equal(result.type, 'failed')
  assert.match(result.error, /Model API key/)
})

test('one login validates both services and returns separate credentials', async () => {
  const hooks = await plugin()
  const calls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, key: init.headers.Authorization })
    return { ok: true, json: async () => url.endsWith('/models') ? { data: [model] } : { windows: [hourly, weekly] } }
  }
  try {
    const result = await hooks.auth.methods[0].authorize({ modelApiKey: 'model-secret', platformApiKey: 'platform-secret', teamId: 'team-secret' })
    assert.deepEqual(result, { type: 'success', key: 'model-secret', metadata: { teamId: 'team-secret', platformApiKey: 'platform-secret' } })
    assert.deepEqual(calls.map((call) => call.key), ['Bearer model-secret', 'Bearer platform-secret'])
  } finally { globalThis.fetch = originalFetch }
})

test('each multi-account loader and model request uses only its model key', async () => {
  const hooks = await plugin()
  const first = await hooks.auth.loader(async () => account)
  const second = await hooks.auth.loader(async () => ({ key: 'model-two', metadata: { teamId: 'team-two', platformApiKey: 'platform-two' } }))
  assert.equal(first.apiKey, 'model-one')
  assert.equal(second.apiKey, 'model-two')
  assert.equal(first.baseURL, 'https://os.openmathmodel.org/v1')
  const originalFetch = globalThis.fetch
  const authorization = []
  globalThis.fetch = async (_url, init) => { authorization.push(init.headers.Authorization); return { ok: true, json: async () => ({ data: [model] }) } }
  try {
    await hooks.provider.models({}, { auth: { key: 'model-one' } })
    await hooks.provider.models({}, { auth: { key: 'model-two' } })
  } finally { globalThis.fetch = originalFetch }
  assert.deepEqual(authorization, ['Bearer model-one', 'Bearer model-two'])
})

test('inference-only login keeps quota credentials optional', async () => {
  const hooks = await plugin()
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: [model] }) })
  try {
    const result = await hooks.auth.methods[0].authorize({ modelApiKey: 'model-secret' })
    assert.deepEqual(result, { type: 'success', key: 'model-secret', metadata: {} })
    assert.deepEqual(await hooks.auth.usage(async () => ({ key: result.key, metadata: result.metadata })), { windows: [] })
  } finally { globalThis.fetch = originalFetch }
})

test('the sign-in finds a single team and requires a choice for multiple teams', async (context) => {
  const hooks = await plugin()
  const inputs = { modelApiKey: 'model-one', platformApiKey: 'platform-one', teamId: '' }
  let teams = [{ id: 'team-one' }]
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [model] }) }
    assert.equal(init.headers.Authorization, 'Bearer platform-one')
    if (url.endsWith('/orgs')) return { ok: true, json: async () => ({ orgs: teams }) }
    assert.deepEqual(JSON.parse(init.body), { team: 'team-one' })
    return { ok: true, json: async () => ({ windows: [weekly] }) }
  })
  const signedIn = await hooks.auth.methods[0].authorize(inputs)
  assert.equal(signedIn.metadata.teamId, 'team-one')
  teams = [...teams, { id: 'team-two' }]
  const failed = await hooks.auth.methods[0].authorize(inputs)
  assert.equal(failed.type, 'failed')
  assert.match(failed.error, /choose which team/)
})

test('model and quota sign-in errors identify the rejected inputs', async (context) => {
  const hooks = await plugin()
  const inputs = { modelApiKey: 'model-one', platformApiKey: 'platform-one', teamId: 'team-one' }
  let modelAccepted = false
  context.mock.method(globalThis, 'fetch', async (url) => url.endsWith('/models') && modelAccepted
    ? { ok: true, json: async () => ({ data: [model] }) }
    : { ok: false, status: 401 })
  assert.match((await hooks.auth.methods[0].authorize(inputs)).error, /Model API key.*401/)
  modelAccepted = true
  const failed = await hooks.auth.methods[0].authorize(inputs)
  assert.match(failed.error, /Platform API key and team UUID.*401/)
  assert.doesNotMatch(failed.error, /model-one|platform-one|team-one/)
})

test('manual and automatic UUID login use the same canonical team and accept null resets', async (context) => {
  const hooks = await plugin()
  const uuid = 'abcdef01-2345-4678-9abc-def012345678'
  const team = `o-${uuid}`
  const requests = []
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [model] }) }
    if (url.endsWith('/orgs')) return { ok: true, json: async () => ({ orgs: [{ id: team }], next: null }) }
    const body = JSON.parse(init.body)
    requests.push(body)
    // The service rejects the unprefixed UUID, as the live endpoint does.
    if (body.team !== team) return { ok: false, status: 404 }
    return { ok: true, json: async () => ({ windows: [{ ...weekly, spent_usd: 0, resets_at: null }] }) }
  })
  for (const value of ['', team, uuid, `  ${uuid.toUpperCase()}  `, team.toUpperCase()]) {
    assert.equal(hooks.auth.methods[0].prompts[2].validate(value), undefined)
    const result = await hooks.auth.methods[0].authorize({ modelApiKey: 'model-one', platformApiKey: 'platform-one', teamId: value })
    assert.equal(result.type, 'success')
    assert.equal(result.metadata.teamId, team)
  }
  assert.deepEqual(requests, Array.from({ length: 5 }, () => ({ team })))
})

test('a saved bare UUID is normalized on refresh without signing in again', async () => {
  const hooks = await plugin()
  const uuid = 'abcdef01-2345-4678-9abc-def012345678'
  const auth = { ...account, metadata: { ...account.metadata, teamId: uuid } }
  const card = await hooks.auth.usage(async () => auth, null, { fetch: async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body), { team: `o-${uuid}` })
    return { ok: true, json: async () => ({ windows: [{ ...weekly, spent_usd: 0, resets_at: null }] }) }
  } })
  assert.equal(card.windows[0].used, 0)
})

test('quota requests use Platform keys, not the inference or display-name fields', async () => {
  const hooks = await plugin()
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, key: init.headers.Authorization, body: JSON.parse(init.body) })
    return { ok: true, status: 200, json: async () => ({ windows: [hourly, weekly] }) }
  }
  const first = await hooks.auth.usage(async () => account, null, { fetch })
  const second = await hooks.auth.usage(async () => ({ key: 'model-two', accountId: 'display', metadata: { accountId: 'team-two', platformApiKey: 'platform-two' } }), null, { fetch })
  assert.equal(first.windows.length, 1)
  assert.equal(second.windows.length, 1)
  assert.deepEqual(calls.map((call) => call.key), ['Bearer platform-one', 'Bearer platform-two'])
  assert.deepEqual(calls.map((call) => call.body), [{ team: 'team-one' }, { team: 'team-two' }])
  assert.ok(calls.every((call) => call.url === 'https://os.openmathmodel.org/v1/org_model_usage'))
})

test('inference and quota failures contain no credentials', async () => {
  const hooks = await plugin()
  const failure = await hooks.auth.usage(async () => account, null, { fetch: async () => ({ ok: false, status: 401 }) })
  assert.equal(failure.signIn, undefined)
  assert.match(failure.error, /Platform API key and team UUID/)
  for (const secret of Object.values(authCredentials(account))) assert.doesNotMatch(failure.error, new RegExp(secret))
})

test('user input and request destinations are validated', () => {
  assert.equal(teamId(' custom_team-123 '), 'custom_team-123')
  for (const value of ['', 'team=team', 'team\nother', '../secret']) assert.throws(() => teamId(value))
  for (const value of ['', 'bad secret', ' \n ']) assert.throws(() => credential(value, 'test key'))
  const insecure = ['http://localhost:8792/v1', 'https://example.invalid/#private']
  insecure.push('https://user:' + 'pass' + '@example.invalid')
  for (const base of insecure) assert.throws(() => safeUrl(base, 'models'))
})

test('config supplies OpenAI-compatible inference through NovaDesk', async () => {
  const hooks = await plugin()
  const cfg = { provider: { keep: { api: 'https://unchanged.example.invalid' } } }
  await hooks.config(cfg)
  const id = ['openmath', 'quota'].join('-')
  assert.deepEqual(cfg.provider[id], { name: 'Open Math', npm: '@ai-sdk/openai-compatible', api: 'https://os.openmathmodel.org/v1', models: {} })
  assert.equal(cfg.provider.keep.api, 'https://unchanged.example.invalid')
})
