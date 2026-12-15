import assert from 'node:assert/strict'
import test from 'node:test'
import plugin, { testing } from '../index.mjs'

const { costFrom, credential, declaredModels, localUsageWindow, readLocalUsage, summarizeUsageRecords, usage, usageLogPath } = testing
const costResponse = { data: { usage_summary: { total: 1000, used: 125.5, cost_currency: 'CNY', period_key: 'grant-2026-12' } } }
const noLocalUsage = async () => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 })
const localUsage = async () => ({ calls: 2, input: 500_000, output: 100_000, cacheRead: 100_000, cacheWrite: 0, cost: 0.78 })

test('the plugin declares one Step 5 model and asks for separate model and usage keys', async () => {
  const hooks = await plugin()
  assert.deepEqual(Object.keys(declaredModels()), ['step-5'])
  assert.deepEqual(declaredModels()['step-5'].limit, { context: 1_000_000, output: 64_000 })
  assert.deepEqual(declaredModels()['step-5'].modalities.input, ['text', 'image', 'video'])
  const cfg = { provider: { untouched: { api: 'https://example.invalid' } } }
  await hooks.config(cfg)
  assert.equal(cfg.provider['step5-airouter'].name, 'Step Thesis')
  assert.equal(cfg.provider['step5-airouter'].api, 'https://co.air-outer.com/v1')
  assert.equal(cfg.provider.untouched.api, 'https://example.invalid')
  assert.deepEqual(hooks.auth.methods[0].prompts.map((prompt) => prompt.key), ['apiKey', 'usageApiKey'])
  assert.ok(hooks.auth.methods[0].prompts.every((prompt) => prompt.type === 'password'))
  assert.match(hooks.auth.methods[0].prompts[1].validate(''), /用量查询/)
})

test('sign-in validates the model and dedicated cost key, and stores them separately', async (context) => {
  const calls = []
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.Authorization })
    const isCost = String(url).endsWith('/desk/v2/open/cost')
    return { ok: true, status: 200, text: async () => JSON.stringify(isCost ? costResponse : { data: [{ id: 'step-5' }] }) }
  })
  const hooks = await plugin()
  assert.deepEqual(await hooks.auth.methods[0].authorize({ apiKey: 'model-key', usageApiKey: 'usage-key' }), {
    type: 'success', key: 'model-key', metadata: { usageApiKey: 'usage-key' },
  })
  assert.deepEqual(calls, [
    { url: 'https://co.air-outer.com/v1/models', auth: 'Bearer model-key' },
    { url: 'https://co.air-outer.com/desk/v2/open/cost', auth: 'Bearer usage-key' },
  ])
  assert.equal((await hooks.auth.loader(async () => ({ key: 'model-key', metadata: { usageApiKey: 'usage-key' } }))).apiKey, 'model-key')
})

test('sign-in refuses invalid model and cost keys without exposing secrets', async (context) => {
  const hooks = await plugin()
  assert.equal((await hooks.auth.methods[0].authorize({})).type, 'failed')
  context.mock.method(globalThis, 'fetch', async (url) => String(url).endsWith('/models')
    ? { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'step-5' }] }) }
    : { ok: false, status: 401, text: async () => JSON.stringify({ error: 'denied' }) })
  const result = await hooks.auth.methods[0].authorize({ apiKey: 'model-secret', usageApiKey: 'quota-secret' })
  assert.equal(result.type, 'failed')
  assert.doesNotMatch(result.error, /model-secret|quota-secret/)
})

test('the native card uses exact CNY totals, clamped remaining, and the actual usage percent', () => {
  const card = costFrom(costResponse)
  assert.equal(card.balance, '874.50 CNY')
  assert.equal(card.signIn, 'kept')
  assert.equal(card.windows[0].name, '额度 grant-2026-12')
  assert.equal(card.windows[0].used, 12.6)
  assert.deepEqual([card.windows[0].amount, card.windows[0].limit], [125.5, 1000])
  assert.equal(card.windows[0].unit, 'CNY')
  assert.equal(card.windows[0].display, '125.50 / 1000 CNY · 剩余 874.50 CNY')
  assert.equal(costFrom({ data: { usage_summary: { total: 100, used: 110, cost_currency: 'RMB' } } }).balance, '0 CNY')
  assert.equal(costFrom({ data: { usage_summary: { total: 100, used: 110, cost_currency: 'RMB' } } }).windows[0].used, 100)
})

test('unlimited quota reports actual consumption without inventing a total', () => {
  const card = costFrom({ data: { usage_summary: { unlimited: true, used: 12.345, cost_currency: 'CNY' } } })
  assert.equal(card.windows[0].name, '不限额用量')
  assert.equal(card.windows[0].used, undefined)
  assert.equal(card.windows[0].limit, undefined)
  assert.equal(card.windows[0].display, '不限额 · 已用 12.35 CNY')
})

test('invalid quota data never becomes a fabricated balance', () => {
  for (const payload of [{ data: { usage_summary: { used: 10 } } }, { data: { usage_summary: { total: -1, used: 0 } } }, { data: null }, {}]) {
    assert.throws(() => costFrom(payload))
  }
  assert.throws(() => credential(' \n '))
})

test('usage requests only the documented cost endpoint with the dedicated key and adds local spend', async () => {
  const calls = []
  const card = await usage(async () => ({ key: 'model-key', metadata: { usageApiKey: 'usage-key' } }), null, {
    readLocalUsage: localUsage,
    fetch: async (url, init) => {
      calls.push({ url: String(url), auth: init.headers.Authorization })
      return { ok: true, status: 200, text: async () => JSON.stringify(costResponse) }
    },
  })
  assert.deepEqual(calls, [{ url: 'https://co.air-outer.com/desk/v2/open/cost', auth: 'Bearer usage-key' }])
  assert.equal(card.balance, '874.50 CNY')
  assert.deepEqual(card.windows.map((window) => window.display), ['125.50 / 1000 CNY · 剩余 874.50 CNY', '经 NovaDesk 已用 $0.780000 · 2 次实际调用'])
})

test('an old login without a usage key gets a clear re-login instruction, never a placeholder balance', async () => {
  await assert.rejects(usage(async () => ({ key: 'model-key', metadata: {} }), null, { readLocalUsage: noLocalUsage }), /请重新登录后填写/)
})

test('a local log failure does not hide real server balance', async () => {
  const card = await usage(async () => ({ key: 'model-key', metadata: { usageApiKey: 'usage-key' } }), null, {
    readLocalUsage: async () => { throw new Error('unreadable log') },
    fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(costResponse) }),
  })
  assert.equal(card.balance, '874.50 CNY')
  assert.equal(card.windows.length, 1)
})

test('local usage totals NovaDesk rates and excludes other providers, failures, and connection probes', () => {
  const records = [
    { provider: 'step5-airouter', status: 200, kind: 'chat', in: 500_000, out: 100_000, cache_read: 100_000, cache_write: 1_000_000 },
    { provider: 'step5-airouter', status: 200, in: 1_000_000, out: 1_000_000, cache_read: 1_000_000, cache_write: 0 },
    { provider: 'step5-airouter', status: 200, kind: 'provider_test', in: 100, out: 100 },
    { provider: 'step5-airouter', status: 429, in: 1000, out: 1000 },
    { provider: 'other', status: 200, in: 1000, out: 1000 },
  ]
  const summary = summarizeUsageRecords(records.map((record) => JSON.stringify(record)).concat(['not json', '']), 'step5-airouter')
  assert.equal(summary.calls, 2)
  assert.ok(Math.abs(summary.cost - 4.58) < 1e-12)
  assert.equal(localUsageWindow(summary).display, '经 NovaDesk 已用 $4.580000 · 2 次实际调用')
})

test('local usage streams the log and accepts a missing log as zero usage', async () => {
  const record = JSON.stringify({ provider: 'step5-airouter', status: 200, kind: 'chat', in: 1_000_000, out: 1_000_000, cache_read: 1_000_000, cache_write: 100 })
  const { Readable } = await import('node:stream')
  const summary = await readLocalUsage('step5-airouter', { createReadStream: () => Readable.from([record, '\n']) })
  assert.ok(Math.abs(summary.cost - 3.8) < 1e-12)
  assert.equal((await readLocalUsage('step5-airouter', { path: '/definitely/no/such/novadesk-step5-usage.jsonl' })).cost, 0)
})

test('local usage follows XDG_CONFIG_HOME and no-auth does not read logs', async () => {
  assert.equal(usageLogPath({ XDG_CONFIG_HOME: '/custom/config' }), '/custom/config/novadesk/usage.jsonl')
  assert.equal(usageLogPath({}), `${process.env.HOME}/.config/novadesk/usage.jsonl`)
  const card = await usage(async () => null, null, { readLocalUsage: async () => { throw new Error('must not read') } })
  assert.deepEqual(card, { windows: [] })
})
