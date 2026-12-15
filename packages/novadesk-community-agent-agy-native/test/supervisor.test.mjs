// The supervisor in a home of its own: it starts the real daemon and writes the
// shell block while the row is on, and takes the block out when it goes off.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { startSupervisor, compareVersions } from '../lib/supervisor.mjs'

test('compareVersions orders plugin versions', () => {
  assert.equal(compareVersions('0.1.1', '0.1.0'), 1)
  assert.equal(compareVersions('0.1.0', '0.1.10'), -1)
  assert.equal(compareVersions('0.2.0', '0.2.0'), 0)
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1)
})

const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

async function waitFor(check, ms = 8000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 100))
  }
}

const health = port => fetch(`http://127.0.0.1:${port}/__agy-native/health`).then(r => r.json()).catch(() => undefined)

test('the row switched on starts the endpoint and the block; switched off takes the block out', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const zshrc = path.join(home, '.zshrc')
  fs.writeFileSync(zshrc, '# mine\n')
  const state = path.join(home, '.config', 'novadesk', 'agy-native.json')
  const data = path.join(home, '.config', 'novadesk', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [{ id: 'a/b', name: 'B' }] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data }
  const logs = []
  const supervisor = startSupervisor({
    options: { port, upstream: 'http://127.0.0.1:9' }, env, home, loginShell: '/bin/zsh',
    execPath: process.execPath, checkEvery: 200, log: (level, message) => logs.push(`${level} ${message}`),
  })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })

  const up = await waitFor(() => health(port))
  assert.equal(up.connected, true)
  assert.equal(up.models, 1)
  await waitFor(() => fs.readFileSync(zshrc, 'utf8').includes(`export CLOUD_CODE_URL=http://127.0.0.1:${port}`))
  assert.ok(fs.existsSync(path.join(data, 'backups', 'zshrc.' + path.basename(home) + '.before-agy-native')))

  fs.writeFileSync(state, '{}')
  await supervisor.ensure()
  await waitFor(() => fs.readFileSync(zshrc, 'utf8') === '# mine\n')
  assert.equal((await health(port)).connected, false, 'the endpoint stays up for language servers started before')

  // a second supervisor (another plugin host) finds the endpoint there and starts no other
  const token = fs.readFileSync(path.join(data, 'control.token'), 'utf8').trim()
  const bye = await fetch(`http://127.0.0.1:${port}/__agy-native/exit`, { method: 'POST', headers: { 'x-agy-native-token': token } })
  assert.equal(bye.status, 204)
  await waitFor(async () => !(await health(port)))
  assert.ok(logs.some(line => line.includes('started the novadesk-agy-native endpoint')), logs.join('\n'))
})

test('options changed: the endpoint hands over to a new one instead of being stopped', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const state = path.join(home, '.config', 'novadesk', 'agy-native.json')
  const data = path.join(home, '.config', 'novadesk', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data }
  const logs = []
  const start = options => startSupervisor({
    options, env, home, loginShell: '/bin/zsh', execPath: process.execPath, checkEvery: 200,
    log: (level, message) => logs.push(`${level} ${message}`),
  })
  let supervisor = start({ port, upstream: 'http://127.0.0.1:9', shell: 'off' })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })
  const first = await waitFor(() => health(port))
  supervisor.stop()

  // the plugin host comes back with other options
  supervisor = start({ port, upstream: 'http://127.0.0.1:9', shell: 'off', maxEntries: 50 })
  const next = await waitFor(async () => {
    const now = await health(port)
    return now && now.pid !== first.pid && now
  }, 15000)
  assert.match(next.optionsKey, /"maxEntries":50/)
  assert.ok(logs.some(line => line.includes('updating the endpoint') && line.includes('options changed')), logs.join('\n'))
  assert.ok(!logs.some(line => line.includes('restarting the endpoint')), logs.join('\n'))
})

test('a launch request in plugins.json starts Antigravity once and keeps the daemon running', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const state = path.join(home, '.config', 'novadesk', 'agy-native.json')
  const data = path.join(home, '.config', 'novadesk', 'agy-native')
  const pluginsPath = path.join(home, '.config', 'novadesk', 'plugins.json')
  const pluginDir = path.join(home, 'plugin-dir')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [{ id: 'a/b', name: 'B' }] }))
  const port = await freePort()
  const staleTs = Date.now() - 5 * 60 * 1000
  fs.writeFileSync(pluginsPath, JSON.stringify({
    plugins: [{ spec: pluginDir, options: { port, upstream: 'http://127.0.0.1:9', shell: 'off', _launch: { ts: staleTs } } }],
  }))
  const env = { PATH: process.env.PATH, HOME: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_PLUGINS: pluginsPath }
  const launched = []
  const supervisor = startSupervisor({
    options: { port, upstream: 'http://127.0.0.1:9', shell: 'off' },
    env, home, pluginDir,
    execPath: process.execPath, checkEvery: 200,
    launcher: {
      find: () => ({ ok: true, target: '/fake/Antigravity', source: 'auto' }),
      restart: async ({ port: p, appPath }) => {
        launched.push({ port: p, appPath })
        return { ok: true, restarted: true, pid: 7777, target: '/fake/Antigravity', url: `http://127.0.0.1:${p}` }
      },
    },
  })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })

  const first = await waitFor(() => health(port))
  assert.equal(launched.length, 0, 'stale launch timestamps from before startup are ignored')

  const freshTs = Date.now()
  fs.writeFileSync(pluginsPath, JSON.stringify({
    plugins: [{ spec: pluginDir, options: { port, upstream: 'http://127.0.0.1:9', shell: 'off', appPath: '/custom/agy', _launch: { ts: freshTs } } }],
  }))
  await supervisor.ensure()
  await supervisor.ensure()
  assert.equal(launched.length, 1, 'a launch timestamp fires strictly once')
  assert.equal(launched[0].port, port)
  assert.equal(launched[0].appPath, '/custom/agy')
  assert.equal((await health(port)).pid, first.pid, 'launching Antigravity does not restart the daemon')
  const savedLaunch = JSON.parse(fs.readFileSync(path.join(data, 'last-launch.json'), 'utf8'))
  assert.equal(savedLaunch.ts, freshTs)
  assert.equal(savedLaunch.ok, true)
})

test('useWinEnv sets CLOUD_CODE_URL when connected and clears it when switched off', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const state = path.join(home, '.config', 'novadesk', 'agy-native.json')
  const data = path.join(home, '.config', 'novadesk', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data }
  const synced = []
  let current = ''
  const supervisor = startSupervisor({
    options: { port, upstream: 'http://127.0.0.1:9' },
    env, home, useWinEnv: true,
    winEnv: {
      sync(want) {
        if (current === want) return { changed: false, active: Boolean(want), value: want }
        current = want
        synced.push(want)
        return { changed: true, active: Boolean(want), value: want }
      },
    },
    execPath: process.execPath, checkEvery: 200,
  })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })

  await waitFor(() => health(port))
  await supervisor.ensure()
  assert.deepEqual(synced, [`http://127.0.0.1:${port}`])

  fs.writeFileSync(state, '{}')
  await supervisor.ensure()
  assert.deepEqual(synced, [`http://127.0.0.1:${port}`, ''])
})
