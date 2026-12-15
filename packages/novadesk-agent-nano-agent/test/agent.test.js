import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { agent, connect } from '../agent.js'
import { readFileSync } from 'node:fs'

const gateway = { url: 'http://127.0.0.1:3425', key: 'fixture-only' }
const model = { id: 'codex/example.v1', context: 100000, images: true, efforts: ['low','medium','high'] }
const models = [{ id: 'a/b', native_endpoints: ['/v1/messages'] }, { id: 'b/c' }]

test('agent manifest and model prefix point to the same isolated profile', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(manifest.novadesk.agent, './agent.js')
  assert.equal(agent.config, '~/.nano-agent.yaml')
  const writes = connect({ gateway, model, models })
  assert.deepEqual(Object.keys(writes), ['modelProfiles.novadesk-gateway'])
  const group = writes['modelProfiles.' + agent.prefix.slice(0, -1)]
  assert.equal(group.apiKey, gateway.key)
  assert.equal(group.baseUrl, gateway.url)
  assert.equal(group.defaultModel, model.id)
  assert.equal(group.models[model.id].protocol, 'openai-responses')
  assert.equal(group.models[model.id].inputCapabilities.image, true)
  assert.equal(group.models[model.id].maxContextTokens, 100000)
  assert.equal(group.models[model.id].reasoning.levels.medium, 'medium')
  assert.equal(group.models['a/b'].protocol, 'anthropic-messages')
  assert.equal(group.models['b/c'].protocol, 'openai-chat-completions')
})

test('refresh replaces the catalog and respects advertised endpoints', () => {
  const m = { id: model.id, native_endpoints: ['/v1/chat/completions'] }
  const group = connect({ gateway, model: m })['modelProfiles.novadesk-gateway']
  assert.deepEqual(Object.keys(group.models), [m.id])
  assert.equal(group.models[m.id].protocol, 'openai-chat-completions')
  assert.throws(() => connect({ gateway: {}, model }))
})

test('account helper prints environment references only', () => {
  const text = execFileSync(process.execPath, ['examples/accounts.mjs', 'demo', 'codex/abc', 'example.v1'], {encoding: 'utf8'})
  assert.match(text, /demo-example.v1:/)
  assert.match(text, /apiKeyEnv: NOVADESK_DEMO_KEY/)
  assert.match(text, /X-NovaDesk-Account: codex\/abc/)
  assert.doesNotMatch(text, /apiKey:/)
})
