import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findAntigravity, launchAntigravity, restartAntigravity } from '../lib/launcher.mjs'
import { createWinEnvSync, readWinUserEnv } from '../lib/winenv.mjs'
import { findPluginOptions, optionsOf, appPathOf, launchRequestOf } from '../lib/paths.mjs'

test('findAntigravity resolves Windows default path, custom path and missing custom path', () => {
  const expected = 'C:\\Users\\demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe'
  const found = findAntigravity({
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
    exists: p => p === expected,
  })
  assert.equal(found.ok, true)
  assert.equal(found.target, expected)
  assert.equal(found.source, 'auto')

  const custom = findAntigravity({
    platform: 'win32',
    appPath: '"D:\\Portable\\Antigravity.exe"',
    exists: p => p === 'D:\\Portable\\Antigravity.exe',
  })
  assert.equal(custom.ok, true)
  assert.equal(custom.target, 'D:\\Portable\\Antigravity.exe')
  assert.equal(custom.source, 'custom')

  const missing = findAntigravity({
    platform: 'win32',
    appPath: 'D:\\Missing\\Antigravity.exe',
    exists: () => false,
  })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /不存在/)
})

test('launchAntigravity injects CLOUD_CODE_URL per-process without touching caller env', () => {
  const calls = []
  let unrefCalled = false
  const env = { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local', EXISTING: '1' }
  const target = 'C:\\Users\\demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe'
  const res = launchAntigravity({
    port: 48123,
    platform: 'win32',
    env,
    exists: p => p === target,
    spawnFn(cmd, args, opts) {
      calls.push({ cmd, args, opts })
      return { pid: 4321, unref() { unrefCalled = true } }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(res.pid, 4321)
  assert.equal(res.url, 'http://127.0.0.1:48123')
  assert.equal(unrefCalled, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, target)
  assert.equal(calls[0].opts.env.CLOUD_CODE_URL, 'http://127.0.0.1:48123')
  assert.equal(calls[0].opts.env.EXISTING, '1')
  assert.equal('CLOUD_CODE_URL' in env, false)
})

test('launchAntigravity uses open -a on macOS .app bundles', () => {
  const calls = []
  const res = launchAntigravity({
    port: 47390,
    platform: 'darwin',
    env: {},
    home: '/Users/demo',
    exists: p => p === '/Applications/Antigravity.app',
    spawnFn(cmd, args, opts) {
      calls.push({ cmd, args, opts })
      return { pid: 99, unref() {} }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(calls[0].cmd, 'open')
  assert.deepEqual(calls[0].args, ['-a', '/Applications/Antigravity.app'])
  assert.equal(calls[0].opts.env.CLOUD_CODE_URL, 'http://127.0.0.1:47390')
})

test('findPluginOptions matches local folder and npm specs, and optionsOf ignores _launch/appPath', () => {
  const plugins = {
    plugins: [
      { spec: '@novadesk-community/page-free-tokens@latest', options: { foo: 1 } },
      { spec: '@novadesk-community/agent-agy-native@latest', options: { port: 47399, appPath: ' D:\\A.exe ', _launch: { ts: 123456 } } },
    ],
  }
  const found = findPluginOptions(plugins, { pluginDir: '/some/other/dir', packageName: '@novadesk-community/agent-agy-native' })
  assert.equal(found.port, 47399)
  assert.equal(appPathOf(found), 'D:\\A.exe')
  assert.deepEqual(launchRequestOf(found), { ts: 123456 })

  const daemonOptsA = optionsOf({ port: 47399 })
  const daemonOptsB = optionsOf(found)
  assert.deepEqual(daemonOptsB, daemonOptsA, 'page-only fields must not change the daemon optionsKey')
})

test('restartAntigravity closes a running Windows instance before relaunching', async () => {
  const target = 'C:\\Users\\demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe'
  let running = true
  const execCalls = []
  const spawnCalls = []
  const res = await restartAntigravity({
    port: 47390,
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
    exists: p => p === target,
    async execFn(file, args) {
      execCalls.push({ file, args })
      if (file === 'tasklist.exe') {
        return { ok: true, stdout: running ? 'Antigravity.exe  1234 Console  1  90,000 K\n' : 'INFO: No tasks are running\n', stderr: '' }
      }
      if (file === 'taskkill.exe') running = false
      return { ok: true, stdout: '', stderr: '' }
    },
    async sleepFn() {},
    spawnFn(cmd, args, opts) {
      spawnCalls.push({ cmd, args, opts })
      return { pid: 8888, unref() {} }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(res.restarted, true)
  assert.equal(res.pid, 8888)
  assert.ok(execCalls.some(c => c.file === 'taskkill.exe'))
  assert.equal(spawnCalls.length, 1)
  assert.equal(spawnCalls[0].opts.env.CLOUD_CODE_URL, 'http://127.0.0.1:47390')
})

test('createWinEnvSync writes only on changes and clears cleanly', () => {
  let stored = ''
  const writes = []
  const syncer = createWinEnvSync({
    readFn: () => stored,
    writeFn: (name, value) => {
      writes.push({ name, value })
      stored = value || ''
    },
  })
  assert.deepEqual(syncer.sync('http://127.0.0.1:47390'), { changed: true, active: true, value: 'http://127.0.0.1:47390' })
  assert.deepEqual(syncer.sync('http://127.0.0.1:47390'), { changed: false, active: true, value: 'http://127.0.0.1:47390' })
  assert.deepEqual(syncer.sync(''), { changed: true, active: false, value: '' })
  assert.deepEqual(syncer.sync(''), { changed: false, active: false, value: '' })
  assert.deepEqual(writes, [
    { name: 'CLOUD_CODE_URL', value: 'http://127.0.0.1:47390' },
    { name: 'CLOUD_CODE_URL', value: null },
  ])

  const parsed = readWinUserEnv('CLOUD_CODE_URL', () => '\r\nHKEY_CURRENT_USER\\Environment\r\n    CLOUD_CODE_URL    REG_SZ    http://127.0.0.1:47390\r\n')
  assert.equal(parsed, 'http://127.0.0.1:47390')
})
