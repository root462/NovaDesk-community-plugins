import { expect, test } from 'bun:test'
import { agent, connect } from './workbuddy.agent.js'
import { buildEntry, isEntry, VENDOR } from './src/entry.mjs'
import { planSync } from './src/plan.mjs'
import { fingerprint } from './src/hash.mjs'

const gateway = { url: 'http://127.0.0.1:3425', v1: 'http://127.0.0.1:3425/v1', key: 'novadesk-workbuddy' }
const deepseek = {
  id: 'deepseek/deepseek-chat',
  name: 'DeepSeek Chat',
  context: 131072,
  output: 8192,
  images: true,
  efforts: ['none', 'low', 'high', 'max'],
}

// --- the agent descriptor --------------------------------------------------

test('the row is a switch: no model key, and connect() writes the catalogue', () => {
  expect(agent.id).toMatch(/^[a-z0-9._-]+$/)
  expect(agent.id).not.toBe('workbuddy') // novadesk ships its own; a plugin adds one
  expect(agent.model).toBeUndefined()
  expect(typeof connect).toBe('function')
})

test('the connection file lives in WorkBuddy data folder, which is also how it is found', () => {
  expect(agent.dir).toBe('~/.workbuddy')
  expect(agent.config).toBe('~/.workbuddy/novadesk-local.json')
  expect(agent.format).toBe('json')
})

test('the Library wiring points at the files WorkBuddy reads', () => {
  expect(agent.library.mcp).toBe('~/.workbuddy/mcp.json')
  expect(agent.library.mcpFormat).toBe('claude')
  expect(agent.library.skills).toBe('~/.workbuddy/skills')
})

test('connect writes the gateway and every model novadesk offers', () => {
  const keys = connect({ gateway, models: [deepseek, { id: 'group/fast', name: 'Fast', efforts: ['low', 'high'] }] })
  expect(keys.baseURL).toBe(gateway.v1)
  expect(keys.gatewayKey).toBe(gateway.key)
  expect(keys.models.map(model => model.id)).toEqual(['deepseek/deepseek-chat', 'group/fast'])
  expect(keys.models[0]).toEqual({
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek Chat',
    efforts: ['none', 'low', 'high', 'max'],
    context: 131072,
    output: 8192,
    images: true,
  })
})

test('connect drops what it cannot use instead of writing it', () => {
  const keys = connect({
    gateway,
    models: [{ id: 'a/one' }, { name: 'no id' }, null, { id: 'a/one' }, { id: 'b/two' }, { id: '' }],
  })
  expect(keys.models.map(model => model.id)).toEqual(['a/one', 'b/two'])
  expect(keys.models[0]).toEqual({ id: 'a/one' })
})

test('connect refuses a gateway with no key', () => {
  expect(() => connect({ gateway: { v1: 'http://127.0.0.1:3425/v1', key: '' }, models: [] })).toThrow()
  expect(() => connect({ gateway: null, models: [] })).toThrow()
})

// --- one models.json entry -------------------------------------------------

test('an entry is what WorkBuddy validates', () => {
  const entry = buildEntry(deepseek, gateway)
  expect(entry.id).toBe('deepseek/deepseek-chat')
  expect(entry.vendor).toBe(VENDOR)
  expect(entry.url).toBe(gateway.v1)
  expect(entry.apiKey).toBe(gateway.key)
  // WorkBuddy appends /chat/completions to url unless useCustomProtocol is true.
  expect(entry.useCustomProtocol).toBe(false)
  for (const key of ['name', 'vendor', 'url', 'apiKey']) expect(typeof entry[key]).toBe('string')
  for (const key of ['maxInputTokens', 'maxOutputTokens']) expect(typeof entry[key]).toBe('number')
  for (const key of ['supportsToolCall', 'supportsImages', 'supportsReasoning', 'useCustomProtocol']) {
    expect(typeof entry[key]).toBe('boolean')
  }
  expect(typeof entry.reasoning).toBe('object')
  expect(entry.reasoning.supportedEfforts).toEqual(['low', 'high', 'max'])
  expect(entry.reasoning.defaultEffort).toBe('high')
  expect(entry.reasoning.canDisableThinking).toBe(true)
})

test('a model with no efforts is marked as not reasoning, with nothing to pick', () => {
  const entry = buildEntry({ id: 'plain/model', name: 'Plain' }, gateway)
  expect(entry.supportsReasoning).toBe(false)
  expect(entry.reasoning).toBeUndefined()
  expect(entry.supportsImages).toBe(false)
  // Unknown is left out, never written as 0: WorkBuddy then uses its own default.
  expect('maxInputTokens' in entry).toBe(false)
  expect('maxOutputTokens' in entry).toBe(false)
})

test('isEntry is WorkBuddy’s rule: an object with an id', () => {
  expect(isEntry({ id: 'a/b' })).toBe(true)
  expect(isEntry({ name: 'x' })).toBe(false)
  expect(isEntry(null)).toBe(false)
  expect(isEntry([])).toBe(false)
})

// --- retiring an entry: novadesk models changed --------------------------------
test('a catalogue change updates the entry this plugin wrote', () => {
  const before = buildEntry(deepseek, gateway)
  const ledger = { version: 1, baseURL: gateway.v1, entries: { [before.id]: { origin: 'created', written: fingerprint(before) } } }
  const after = buildEntry({ ...deepseek, context: 262144 }, gateway)
  const plan = planSync({ desired: [after], existing: [before, { id: 'user/own', name: 'Mine', vendor: 'Custom' }], ledger, baseURL: gateway.v1 })
  expect(plan.updated).toEqual([before.id])
  expect(plan.entries.find(entry => entry.id === before.id).maxInputTokens).toBe(262144)
  // The user's own entry is not touched and never claimed.
  expect(plan.skipped).toEqual([])
  expect(plan.entries.find(entry => entry.id === 'user/own')).toEqual({ id: 'user/own', name: 'Mine', vendor: 'Custom' })
  expect(plan.ledger.entries['user/own']).toBeUndefined()
})

test('an entry edited in WorkBuddy is left as the user wrote it, and no longer claimed', () => {
  const mine = buildEntry(deepseek, gateway)
  const ledger = { version: 1, baseURL: gateway.v1, entries: { [mine.id]: { origin: 'created', written: fingerprint(mine) } } }
  const edited = { ...mine, name: 'My name for it' }
  const plan = planSync({ desired: [buildEntry({ ...deepseek, context: 262144 }, gateway)], existing: [edited], ledger, baseURL: gateway.v1 })
  expect(plan.updated).toEqual([])
  expect(plan.kept).toEqual([mine.id])
  expect(plan.entries[0].name).toBe('My name for it')
  expect(plan.ledger.entries[mine.id]).toBeUndefined()
})

test('an entry this plugin did not write is skipped: novadesk’s own WorkBuddy row keeps its models', () => {
  const foreign = { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', vendor: 'novadesk', apiKey: 'novadesk-workbuddy' }
  const plan = planSync({ desired: [buildEntry(deepseek, gateway)], existing: [foreign], ledger: null, baseURL: gateway.v1 })
  expect(plan.skipped).toEqual([foreign.id])
  expect(plan.entries).toEqual([foreign])
  expect(plan.ledger.entries).toEqual({})
})

// --- retiring an entry: the row is switched off -----------------------------
test('switching the row off takes out what it made, and keeps everything else', () => {
  const created = buildEntry(deepseek, gateway)
  const usersOwn = { id: 'qwen/turbo', name: 'My turbo', vendor: 'Custom', url: 'http://elsewhere/v1', apiKey: 'sk-old' }
  const ledger = { version: 1, baseURL: gateway.v1, entries: { [created.id]: { written: fingerprint(created) } } }
  const plan = planSync({ desired: [], existing: [created, usersOwn], ledger, baseURL: gateway.v1 })
  expect(plan.removed).toEqual([created.id])
  expect(plan.entries).toEqual([usersOwn])
  expect(plan.ledger.entries).toEqual({})
})

test('an entry already in models.json under a novadesk id is never taken over', () => {
  const foreign = { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', vendor: 'novadesk', apiKey: 'novadesk-workbuddy' }
  const ledger = { version: 1, baseURL: gateway.v1, entries: {} }
  const plan = planSync({ desired: [buildEntry(deepseek, gateway)], existing: [foreign], ledger, baseURL: gateway.v1 })
  expect(plan.skipped).toEqual([foreign.id])
  expect(plan.added).toEqual([])
  expect(plan.entries[0].apiKey).toBe('novadesk-workbuddy')
})