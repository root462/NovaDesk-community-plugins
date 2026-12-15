// Runs in novadesk's plugin host: keeps the endpoint daemon running and the shell
// profile block (macOS/Linux) or user CLOUD_CODE_URL env var (Windows) in step
// with the agent row. Never writes runtime files inside the plugin folder so
// local-folder hot reload in novadesk is never triggered in a loop.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  NAME, VERSION, HEALTH_PATH, EXIT_PATH, HANDOVER_PATH,
  stateFile, dataDir, pluginsFile, readJSON, writeJSON,
  optionsOf, findPluginOptions, appPathOf, launchRequestOf, connected,
} from './paths.mjs'
import { waitingSuccessor } from './handover.mjs'
import { blockFor, profilesFor, allProfiles, applyBlock } from './shell.mjs'
import { findAntigravity, launchAntigravity, restartAntigravity } from './launcher.mjs'
import { createWinEnvSync } from './winenv.mjs'

const CHECK_EVERY = 30 * 1000
const SPAWN_GAP = 10 * 1000
const LAUNCH_FRESH_MS = 60 * 1000

async function health(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${HEALTH_PATH}`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return { other: true }
    const body = await response.json().catch(() => undefined)
    return body?.name === NAME ? body : { other: true }
  } catch {
    return undefined
  }
}

// -1, 0 or 1 as version a is older than, the same as or newer than b.
export function compareVersions(a, b) {
  const parts = v => String(v).split(/[.-]/).map(n => (Number.isFinite(Number(n)) ? Number(n) : 0))
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1
  }
  return 0
}

function gatewayModeFiles(home) {
  return [
    path.join(home, '.gemini', 'config', 'config.json'),
    path.join(home, '.gemini', 'antigravity-cli', 'settings.json'),
    path.join(home, '.antigravity', 'settings.json'),
  ]
}

function withLocalNoProxy(env) {
  const current = env.NO_PROXY || env.no_proxy || ''
  const parts = current.split(',').map(s => s.trim()).filter(Boolean)
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    if (!parts.includes(host)) parts.push(host)
  }
  const value = parts.join(',')
  return { ...env, NO_PROXY: value, no_proxy: value }
}

export function startSupervisor({
  options: initialRawOptions = {},
  log = () => {},
  env = process.env,
  home = os.homedir(),
  platform = process.platform,
  execPath = process.execPath,
  daemonPath = fileURLToPath(new URL('../daemon.mjs', import.meta.url)),
  pluginDir = fileURLToPath(new URL('..', import.meta.url)),
  useWinEnv = false,
  winEnv = undefined,
  loginShell = env.SHELL || os.userInfo().shell || '',
  checkEvery = CHECK_EVERY,
  launcher = { find: findAntigravity, launch: launchAntigravity, restart: restartAntigravity },
} = {}) {
  if (globalThis.__agyNativeSupervisor) return globalThis.__agyNativeSupervisor
  const file = stateFile(env, home)
  const dir = dataDir(env, home)
  const pluginsPath = pluginsFile(env, home)
  const optionsFile = path.join(dir, 'options.json')
  const lastLaunchFile = path.join(dir, 'last-launch.json')
  const winEnvSync = useWinEnv ? (winEnv || createWinEnvSync()) : undefined
  let lastSpawn = 0
  let running = false
  let again = false
  let warned = ''
  let stopped = false
  let handingOver = ''
  let lastLaunchResult = readJSON(lastLaunchFile, null)
  // If a previous host was killed mid-launch (pending: true) during novadesk's
  // options.set reload, leave lastHandledLaunchTs below it so this host finishes it.
  let lastHandledLaunchTs = lastLaunchResult && !lastLaunchResult.pending ? (Number(lastLaunchResult.ts) || 0) : 0

  function currentRawOptions() {
    const fromPlugins = findPluginOptions(readJSON(pluginsPath, null), { pluginDir })
    return fromPlugins ? { ...initialRawOptions, ...fromPlugins } : { ...initialRawOptions }
  }

  function writeOptions(options) {
    if (JSON.stringify(readJSON(optionsFile, null)) !== JSON.stringify(options)) writeJSON(optionsFile, options)
  }

  function startDaemon(options, what = `the ${NAME} endpoint`) {
    if (Date.now() - lastSpawn < SPAWN_GAP) return
    lastSpawn = Date.now()
    const child = spawn(execPath, [daemonPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: withLocalNoProxy({ ...env, AGY_NATIVE_STATE: file, AGY_NATIVE_DATA: dir }),
    })
    child.unref()
    log('info', `started ${what} (pid ${child.pid}) on 127.0.0.1:${options.port}`)
  }

  function control(port, route) {
    let token = ''
    try {
      token = fs.readFileSync(path.join(dir, 'control.token'), 'utf8').trim()
    } catch {}
    return fetch(`http://127.0.0.1:${port}${route}`, {
      method: 'POST', headers: { 'x-agy-native-token': token }, signal: AbortSignal.timeout(1500),
    }).catch(() => undefined)
  }

  async function ensureDaemon(options) {
    const now = await health(options.port)
    if (now?.other) {
      log('error', `port ${options.port} is used by another program; set "port" in the plugin's options`)
      return now
    }
    if (now && now.version === VERSION && now.optionsKey === JSON.stringify(options)) return now
    if (now && compareVersions(now.version, VERSION) > 0) return now
    if (now?.handover) {
      if (!now.leaving) await control(options.port, HANDOVER_PATH)
      const change = now.version === VERSION ? `${VERSION}, options changed` : `${now.version} → ${VERSION}`
      if (handingOver !== change) {
        handingOver = change
        log('info', `updating the endpoint (${change}): the new one takes over once no request is in flight`)
      }
      if (!waitingSuccessor(dir)) startDaemon(options, 'the new endpoint')
      return now
    }
    if (now) {
      await control(options.port, EXIT_PATH)
      for (let i = 0; i < 20 && (await health(options.port)); i++) await new Promise(r => setTimeout(r, 150))
      log('info', `restarting the endpoint (was ${now.version}, now ${VERSION})`)
      lastSpawn = 0
    }
    startDaemon(options)
    return undefined
  }

  async function waitForHealthy(port, timeoutMs = 5000) {
    const until = Date.now() + timeoutMs
    for (;;) {
      const now = await health(port)
      if (now && !now.other) return now
      if (Date.now() >= until) return now
      await new Promise(r => setTimeout(r, 150))
    }
  }

  function applyShell(on, options) {
    const scope = on ? options.shell : 'off'
    const backups = path.join(dir, 'backups')
    const wanted = scope === 'off' ? [] : profilesFor(home, loginShell, env)
    const keep = new Set(wanted.map(p => p.file))
    for (const p of wanted) {
      try {
        if (applyBlock(p.file, blockFor(p.kind, options.port, scope), backups)) log('info', `CLOUD_CODE_URL block written to ${p.file}`)
      } catch (error) {
        log('error', `could not write ${p.file}: ${error.message}`)
      }
    }
    for (const p of allProfiles(home, env)) {
      if (keep.has(p.file)) continue
      try {
        if (applyBlock(p.file, undefined, backups)) log('info', `CLOUD_CODE_URL block taken out of ${p.file}`)
      } catch (error) {
        log('error', `could not update ${p.file}: ${error.message}`)
      }
    }
  }

  function applyWinEnv(on, options, endpoint) {
    if (!winEnvSync) return
    if (!on || options.shell === 'off' || endpoint?.other) {
      const res = winEnvSync.sync('')
      if (res.changed) log('info', 'CLOUD_CODE_URL removed from Windows user environment')
      if (res.error) log('warn', `could not clear Windows user environment: ${res.error}`)
      return
    }
    if (endpoint && !endpoint.other) {
      const url = `http://127.0.0.1:${options.port}`
      const res = winEnvSync.sync(url)
      if (res.changed) log('info', `CLOUD_CODE_URL set to ${url} in Windows user environment`)
      if (res.error) log('warn', `could not set Windows user environment: ${res.error}`)
    }
  }

  function checkGatewayMode() {
    const on = gatewayModeFiles(home).filter(f => readJSON(f, {})?.gateway?.enabled === true)
    const key = on.join(',')
    if (key && key !== warned) {
      log('warn', `Antigravity is on a gateway (gateway.enabled in ${key}): it then asks Google for nothing, so its own models and ${NAME}'s are not listed. Switch the Antigravity row off on novadesk's Agents page.`)
    }
    warned = key
  }

  async function handleLaunchRequest(raw, options, on) {
    const req = launchRequestOf(raw)
    if (!req || req.ts <= lastHandledLaunchTs) return
    lastHandledLaunchTs = req.ts
    if (Math.abs(Date.now() - req.ts) > LAUNCH_FRESH_MS) {
      lastLaunchResult = { ...(lastLaunchResult || {}), ts: req.ts }
      writeJSON(lastLaunchFile, lastLaunchResult)
      return
    }
    lastLaunchResult = { ts: req.ts, at: Date.now(), ok: false, pending: true }
    writeJSON(lastLaunchFile, lastLaunchResult)

    let result
    if (!on) {
      result = { ok: false, error: '请先在 Agents 页打开「Antigravity · native + novadesk」开关' }
    } else {
      const up = await waitForHealthy(options.port, 5000)
      if (!up || up.other) {
        result = { ok: false, error: `本地端点 127.0.0.1:${options.port} 未就绪，请检查端口占用或稍后重试` }
      } else {
        if (winEnvSync && options.shell !== 'off') winEnvSync.sync(`http://127.0.0.1:${options.port}`)
        const action = launcher.restart || launcher.launch
        result = await action({ port: options.port, appPath: appPathOf(raw), platform, env, home })
      }
    }
    lastLaunchResult = { ts: req.ts, at: Date.now(), pending: false, ...result }
    writeJSON(lastLaunchFile, lastLaunchResult)
    if (result.ok) {
      log('info', `${result.restarted ? 'restarted' : 'launched'} Antigravity (${result.target}, pid ${result.pid}) with CLOUD_CODE_URL=${result.url}`)
    } else {
      log('warn', `could not launch Antigravity: ${result.error}`)
    }
  }

  async function ensure() {
    if (stopped) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const raw = currentRawOptions()
      const options = optionsOf(raw)
      writeOptions(options)
      const on = connected(readJSON(file, {}))
      let endpoint
      if (on) {
        endpoint = await ensureDaemon(options)
        checkGatewayMode()
        if (!endpoint || endpoint.leaving) {
          setTimeout(() => { if (!stopped) ensure() }, 1200).unref?.()
        }
      } else {
        endpoint = await health(options.port)
      }
      if (useWinEnv) applyWinEnv(on, options, endpoint)
      else applyShell(on, options)
      await handleLaunchRequest(raw, options, on)
    } catch (error) {
      log('error', `supervisor: ${error.message}`)
    } finally {
      running = false
      if (again) {
        again = false
        ensure()
      }
    }
  }

  let debounce
  const schedule = () => {
    clearTimeout(debounce)
    debounce = setTimeout(ensure, 200)
  }
  const watchers = []
  const watchTarget = (targetFile) => {
    try {
      const parent = path.dirname(targetFile)
      const base = path.basename(targetFile)
      fs.mkdirSync(parent, { recursive: true })
      const w = fs.watch(parent, (event, name) => {
        if (!name || String(name) === base) schedule()
      })
      w.unref?.()
      watchers.push(w)
    } catch {}
  }
  if (path.dirname(file) === path.dirname(pluginsPath)) {
    const names = new Set([path.basename(file), path.basename(pluginsPath)])
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const w = fs.watch(path.dirname(file), (event, name) => {
        if (!name || names.has(String(name))) schedule()
      })
      w.unref?.()
      watchers.push(w)
    } catch {}
  } else {
    watchTarget(file)
    watchTarget(pluginsPath)
  }
  const timer = setInterval(ensure, checkEvery)
  timer.unref?.()
  const supervisor = {
    ensure,
    stop() {
      stopped = true
      clearInterval(timer)
      clearTimeout(debounce)
      for (const w of watchers) w.close()
      delete globalThis.__agyNativeSupervisor
    },
  }
  globalThis.__agyNativeSupervisor = supervisor
  ensure()
  return supervisor
}
