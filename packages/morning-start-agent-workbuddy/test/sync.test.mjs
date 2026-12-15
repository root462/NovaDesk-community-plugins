// End to end: a temporary home, a connection file as novadesk writes it, and
// WorkBuddy's own models.json. No WorkBuddy and no novadesk needed.
import { expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applyPlan, inspectModels, restoreOnce, startSync, syncOnce, workbuddyPaths } from '../src/sync.mjs'
import { buildEntry } from '../src/entry.mjs'
import { planSync } from '../src/plan.mjs'

const GATEWAY = 'http://127.0.0.1:3425/v1'
const KEY = 'novadesk-workbuddy'

function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-workbuddy-'))
  const paths = workbuddyPaths(home)
  fs.mkdirSync(paths.dir, { recursive: true })
  return { home, paths }
}

function connect(paths, models) {
  fs.writeFileSync(
    paths.connection,
    JSON.stringify({ version: 1, baseURL: GATEWAY, gatewayKey: KEY, models }, null, 2),
  )
}

function readModels(paths) {
  return JSON.parse(fs.readFileSync(paths.models, 'utf8'))
}

const catalogue = [
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', context: 131072, output: 8192, efforts: ['low', 'high'] },
  { id: 'group/fast', name: 'Fast group', efforts: ['low', 'medium', 'high'] },
]

test('a connected row puts novadesk’s catalogue in WorkBuddy’s models.json', () => {
  const { paths } = tempHome()
  fs.writeFileSync(paths.models, JSON.stringify([{ id: 'mine/own', name: 'Mine', vendor: 'Custom' }]))
  connect(paths, catalogue)

  const status = syncOnce({ paths })
  expect(status.state).toBe('connected')
  expect(status.added.sort()).toEqual(['deepseek/deepseek-chat', 'group/fast'])

  const models = readModels(paths)
  expect(Array.isArray(models)).toBe(true)
  // The user's own entry stays, in place, and ours follow.
  expect(models.map(entry => entry.id)).toEqual(['mine/own', 'deepseek/deepseek-chat', 'group/fast'])
  expect(models[1]).toMatchObject({
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek Chat',
    vendor: 'Custom',
    url: GATEWAY,
    apiKey: KEY,
    useCustomProtocol: false,
    supportsToolCall: true,
    maxInputTokens: 131072,
    maxOutputTokens: 8192,
  })

  const ledger = JSON.parse(fs.readFileSync(paths.ledger, 'utf8'))
  expect(Object.keys(ledger.entries).sort()).toEqual(['deepseek/deepseek-chat', 'group/fast'])
  expect(ledger.entries['mine/own']).toBeUndefined()
})

test('a second sync writes nothing when nothing changed', () => {
  const { paths } = tempHome()
  connect(paths, catalogue)
  syncOnce({ paths })
  const before = fs.readFileSync(paths.models, 'utf8')
  const stat = fs.statSync(paths.models)
  const status = syncOnce({ paths })
  expect(status.written).toBe(false)
  expect(fs.readFileSync(paths.models, 'utf8')).toBe(before)
  expect(fs.statSync(paths.models).mtimeMs).toBe(stat.mtimeMs)
})

test('a model novadesk changes updates the entry it wrote', () => {
  const { paths } = tempHome()
  connect(paths, catalogue)
  syncOnce({ paths })
  connect(paths, [{ ...catalogue[0], context: 262144 }, catalogue[1]])
  const status = syncOnce({ paths })
  expect(status.updated).toEqual(['deepseek/deepseek-chat'])
  expect(readModels(paths).find(entry => entry.id === 'deepseek/deepseek-chat').maxInputTokens).toBe(262144)
})

test('a model novadesk stops offering is taken out', () => {
  const { paths } = tempHome()
  connect(paths, catalogue)
  syncOnce({ paths })
  connect(paths, [catalogue[0]])
  const status = syncOnce({ paths })
  expect(status.removed).toEqual(['group/fast'])
  expect(readModels(paths).map(entry => entry.id)).toEqual(['deepseek/deepseek-chat'])
})

test('switching the row off takes this plugin’s entries back out and leaves the rest', () => {
  const { paths } = tempHome()
  fs.writeFileSync(paths.models, JSON.stringify([{ id: 'mine/own', name: 'Mine', vendor: 'Custom' }]))
  connect(paths, catalogue)
  syncOnce({ paths })

  fs.writeFileSync(paths.connection, JSON.stringify({ version: 1 }))
  const status = syncOnce({ paths })
  expect(status.state).toBe('disconnected')
  expect(status.removed.sort()).toEqual(['deepseek/deepseek-chat', 'group/fast'])
  expect(readModels(paths)).toEqual([{ id: 'mine/own', name: 'Mine', vendor: 'Custom' }])
  expect(JSON.parse(fs.readFileSync(paths.ledger, 'utf8')).entries).toEqual({})
})

test('a models.json that does not parse is reported, never overwritten', () => {
  const { paths } = tempHome()
  fs.writeFileSync(paths.models, '{"models": [ broken')
  connect(paths, catalogue)
  const status = syncOnce({ paths })
  expect(status.state).toBe('models_unreadable')
  expect(fs.readFileSync(paths.models, 'utf8')).toBe('{"models": [ broken')
})

test('models.json is an array, also after reading a {"models": […]} file', () => {
  const { paths } = tempHome()
  fs.writeFileSync(paths.models, JSON.stringify({ version: 2, models: [{ id: 'mine/own', name: 'Mine' }] }))
  connect(paths, catalogue)
  syncOnce({ paths })
  const doc = JSON.parse(fs.readFileSync(paths.models, 'utf8'))
  expect(Array.isArray(doc)).toBe(true)
  // The entries in the wrapped file are kept; the wrapper is not.
  expect(doc.map(entry => entry.id)).toEqual(['mine/own', 'deepseek/deepseek-chat', 'group/fast'])
})

test('an entry edited in WorkBuddy keeps the edit and is no longer claimed', () => {
  const { paths } = tempHome()
  connect(paths, catalogue)
  syncOnce({ paths })
  const models = readModels(paths)
  models[0] = { ...models[0], name: 'Renamed by me' }
  fs.writeFileSync(paths.models, JSON.stringify(models))

  connect(paths, [{ ...catalogue[0], context: 262144 }, catalogue[1]])
  const status = syncOnce({ paths })
  expect(status.kept).toEqual(['deepseek/deepseek-chat'])
  const after = readModels(paths)
  expect(after[0].name).toBe('Renamed by me')
  expect(after[0].maxInputTokens).toBe(131072)
})

test('novadesk’s own WorkBuddy row may hold the same ids: they are left alone', () => {
  const { paths } = tempHome()
  const own = [{ id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', vendor: 'novadesk', apiKey: 'novadesk-workbuddy' }]
  fs.writeFileSync(paths.models, JSON.stringify(own))
  connect(paths, catalogue)
  const status = syncOnce({ paths })
  expect(status.skipped).toEqual(['deepseek/deepseek-chat'])
  expect(readModels(paths)[0]).toEqual(own[0])
  // The other model is still added.
  expect(readModels(paths).map(entry => entry.id)).toContain('group/fast')
})

test('restore does by hand what switching off does on its own', () => {
  const { paths } = tempHome()
  connect(paths, catalogue)
  syncOnce({ paths })
  const status = restoreOnce({ paths })
  expect(status.removed.sort()).toEqual(['deepseek/deepseek-chat', 'group/fast'])
  expect(readModels(paths)).toEqual([])
})

test('a byte order mark is not a broken file', () => {
  const { paths } = tempHome()
  fs.writeFileSync(paths.models, '\uFEFF[]')
  connect(paths, catalogue)
  const status = syncOnce({ paths })
  expect(status.state).toBe('connected')
  expect(readModels(paths).map(entry => entry.id)).toEqual(['deepseek/deepseek-chat', 'group/fast'])
})

// --- constraints of the host and of WorkBuddy's own file -------------------

test('a write WorkBuddy made while a sync was planning is never clobbered', () => {
  const { paths } = tempHome()
  connect(paths, catalogue)
  syncOnce({ paths })
  // What a running sync would have planned against…
  const doc = inspectModels(paths)
  // …and what WorkBuddy writes in the meantime.
  const typedInTheApp = [{ id: 'workbuddy/typed-in-the-app', name: 'Typed in WorkBuddy', vendor: 'Custom' }]
  fs.writeFileSync(paths.models, JSON.stringify(typedInTheApp, null, 2) + '\n')
  const plan = planSync({ desired: [buildEntry(catalogue[0], { v1: GATEWAY, key: KEY })], existing: doc.list, ledger: null })

  expect(applyPlan({ paths, doc, plan })).toBe(false)
  expect(JSON.parse(fs.readFileSync(paths.models, 'utf8'))).toEqual(typedInTheApp)
})

test('applyPlan writes when models.json still holds what was read', () => {
  const { paths } = tempHome()
  fs.writeFileSync(paths.models, '[]')
  const doc = inspectModels(paths)
  const plan = planSync({ desired: [buildEntry(catalogue[0], { v1: GATEWAY, key: KEY })], existing: doc.list, ledger: null })
  expect(applyPlan({ paths, doc, plan })).toBe(true)
  expect(readModels(paths).map(entry => entry.id)).toEqual(['deepseek/deepseek-chat'])
})

test('a data folder that cannot be written never breaks the plugin load', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-workbuddy-'))
  fs.writeFileSync(path.join(home, '.workbuddy'), 'not a folder')
  const logs = []
  const sync = startSync({ home, intervalMs: 60000, log: message => logs.push(message) })
  expect(() => sync.tick()).not.toThrow()
  expect(logs.length).toBeGreaterThan(0)
  sync.stop()
})

test('a home with no WorkBuddy folder gets one, with the connection from novadesk', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'novadesk-workbuddy-'))
  const paths = workbuddyPaths(home)
  expect(fs.existsSync(paths.dir)).toBe(false)
  connect2(paths)
  const status = syncOnce({ paths })
  expect(status.state).toBe('connected')
  expect(fs.existsSync(paths.models)).toBe(true)
})

function connect2(paths) {
  fs.mkdirSync(paths.dir, { recursive: true })
  fs.writeFileSync(paths.connection, JSON.stringify({ baseURL: GATEWAY, gatewayKey: KEY, models: catalogue }))
}