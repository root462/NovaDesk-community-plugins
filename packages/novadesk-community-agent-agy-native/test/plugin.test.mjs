// The parts novadesk loads: the agent row (agent.js, run in novadesk's own engine),
// the plugin entry (index.mjs, run in its Bun host) and the package fields.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { agent, connect } from '../agent.js'
import * as entry from '../index.mjs'
import { VERSION, localStamp } from '../lib/paths.mjs'

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

test('the agent row is a switch whose file holds novadesk’s key', () => {
  assert.equal(agent.id, 'agy-native')
  assert.equal(agent.config, '~/.config/novadesk/agy-native.json')
  assert.equal(agent.format, 'json')
  assert.equal('model' in agent, false, 'models are picked in Antigravity, so the row has no model field')
  const out = connect({
    gateway: { url: 'http://127.0.0.1:3425', v1: 'http://127.0.0.1:3425/v1', key: 'mk-agent' },
    models: [{ id: 'acme/gpt-6.2-sol', name: 'GPT-6.2 Sol', context: 922000, output: 128000, images: true, efforts: ['low'], pricing: { prompt: '0.1' }, native_endpoints: [] }],
  })
  assert.deepEqual(out, {
    enabled: true,
    gatewayUrl: 'http://127.0.0.1:3425',
    gatewayKey: 'mk-agent',
    models: [{ id: 'acme/gpt-6.2-sol', name: 'GPT-6.2 Sol', context: 922000, output: 128000, images: true, efforts: ['low'] }],
  })
  assert.deepEqual(connect({ gateway: { url: 'u', key: 'k' } }).models, [])
})

test('agent.js uses nothing novadesk’s engine lacks', () => {
  const source = read('agent.js')
  assert.doesNotMatch(source, /^\s*import\s/m)
  assert.doesNotMatch(source, /\brequire\(|\bprocess\.|\bsetTimeout\(|\bfetch\(/)
})

test('the entry exports the plugin function alone, which serves no provider', () => {
  const exported = Object.entries(entry)
  assert.equal(exported.length, 1)
  assert.equal(typeof exported[0][1], 'function')
})

test('package.json declares the agent, page and entry', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.version, VERSION)
  assert.equal(pkg.main, './index.mjs')
  assert.equal(pkg.novadesk.agent, './agent.js')
  assert.equal(pkg.novadesk.page.file, 'page/index.html')
  assert.equal(pkg.novadesk.page.icon, 'page/icon.svg')
  for (const file of ['index.mjs', 'agent.js', 'daemon.mjs', 'page/']) assert.ok(pkg.files.includes(file))
  assert.ok(!pkg.files.some(f => f.endsWith('.cmd')), 'no platform .cmd scripts should be packaged')
})

test("the plugin's icon is icon.svg, in the form novadesk takes", () => {
  const pkg = JSON.parse(read('package.json'))
  const svg = fs.readFileSync(new URL('../icon.svg', import.meta.url))
  const pageSvg = fs.readFileSync(new URL('../page/icon.svg', import.meta.url))
  assert.equal(pkg.novadesk.icon, 'data:image/svg+xml;base64,' + svg.toString('base64'))
  assert.ok(pkg.novadesk.icon.length < 1024 * 1024, 'novadesk takes an icon of 1 MB at most')
  assert.ok(pkg.files.includes('icon.svg'))
  assert.equal(pageSvg.equals(svg), true, 'page/icon.svg stays identical to icon.svg')
  assert.equal(agent.icon, pkg.novadesk.icon, "the agent row's picture is the same, given in agent.js since a row takes none from package.json")
})

test('the log is stamped in local time', () => {
  assert.equal(localStamp(new Date(2026, 10, 29, 15, 7, 3, 9)), '2026-11-29 15:07:03.009')
})
