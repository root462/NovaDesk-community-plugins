import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const NAME = 'novadesk-agy-native'
export const PACKAGE_NAME = pkg.name
export const VERSION = pkg.version
export const DEFAULT_PORT = 47390
export const DEFAULT_UPSTREAM = 'https://daily-cloudcode-pa.googleapis.com'
export const HEALTH_PATH = '/__agy-native/health'
export const EXIT_PATH = '/__agy-native/exit'
export const HANDOVER_PATH = '/__agy-native/handover'

// The file novadesk writes when the agent row is switched on (agent.js `config`),
// and the folder the plugin keeps its own files in. Overridable for tests.
export function stateFile(env = process.env, home = os.homedir()) {
  return env.AGY_NATIVE_STATE || path.join(home, '.config', 'novadesk', 'agy-native.json')
}

export function dataDir(env = process.env, home = os.homedir()) {
  return env.AGY_NATIVE_DATA || path.join(home, '.config', 'novadesk', 'agy-native')
}

export function pluginsFile(env = process.env, home = os.homedir()) {
  return env.AGY_NATIVE_PLUGINS || path.join(path.dirname(stateFile(env, home)), 'plugins.json')
}

export function readJSON(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))
    return value ?? fallback
  } catch {
    return fallback
  }
}

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])

// Atomic write via temp file + rename, resilient to transient Windows file locks.
export function writeFileAtomic(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    fs.writeFileSync(tmp, content, { mode })
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        fs.renameSync(tmp, file)
        return
      } catch (error) {
        if (!RETRY_CODES.has(error?.code) || attempt === 3) {
          if (RETRY_CODES.has(error?.code)) {
            fs.writeFileSync(file, content, { mode })
            try { fs.unlinkSync(tmp) } catch {}
            return
          }
          throw error
        }
        // Brief sync pause so a concurrent reader releases the handle on Windows.
        const until = Date.now() + 20 * (attempt + 1)
        while (Date.now() < until) {}
      }
    }
  } catch (error) {
    try { fs.unlinkSync(tmp) } catch {}
    throw error
  }
}

export function writeJSON(file, value, mode = 0o600) {
  writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n', mode)
}

function sameDir(a, b) {
  if (!a || !b) return false
  const ra = path.resolve(a)
  const rb = path.resolve(b)
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb
}

// Finds this plugin's entry in novadesk's plugins.json and returns its options object.
export function findPluginOptions(pluginsJson, { pluginDir = '', packageName = PACKAGE_NAME } = {}) {
  const list = Array.isArray(pluginsJson?.plugins) ? pluginsJson.plugins : []
  const match = list.find(entry => {
    const spec = typeof entry?.spec === 'string' ? entry.spec.trim() : ''
    if (!spec) return false
    if (pluginDir && sameDir(spec, pluginDir)) return true
    if (packageName && (spec === packageName || spec.startsWith(`${packageName}@`))) return true
    return spec === NAME || spec.startsWith(`${NAME}@`) || spec.endsWith(`/${NAME}`) || spec.endsWith(`\\${NAME}`)
  })
  return match?.options && typeof match.options === 'object' ? match.options : undefined
}

export function appPathOf(raw = {}) {
  return typeof raw?.appPath === 'string' ? raw.appPath.trim() : ''
}

export function launchRequestOf(raw = {}) {
  const ts = Number(raw?._launch?.ts)
  return Number.isInteger(ts) && ts > 0 ? { ts } : undefined
}

// The options the plugin's row in novadesk sets, with their defaults.
export function optionsOf(raw = {}) {
  const port = Number(raw.port)
  const maxEntries = Number(raw.maxEntries)
  return {
    port: Number.isInteger(port) && port > 1024 && port < 65536 ? port : DEFAULT_PORT,
    upstream: typeof raw.upstream === 'string' && /^https?:\/\/[^/]+\/?$/.test(raw.upstream.trim())
      ? raw.upstream.trim().replace(/\/$/, '') : DEFAULT_UPSTREAM,
    proxy: typeof raw.proxy === 'string' ? raw.proxy.trim() : '',
    maxEntries: Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : undefined,
    apiProvider: typeof raw.apiProvider === 'string' && /^API_PROVIDER_[A-Z_]+$/.test(raw.apiProvider) ? raw.apiProvider : undefined,
    // "all": every interactive shell gets CLOUD_CODE_URL, so agy in a terminal is
    // served too; "app": only the environment Antigravity's app reads; "off": none.
    shell: ['all', 'app', 'off'].includes(raw.shell) ? raw.shell : 'all',
    // Which Orchestrator roles novadesk's models are offered for: both the orchestrator
    // (planner) and the executors, executors only, or neither.
    orchestrator: ['both', 'executors', 'off'].includes(raw.orchestrator) ? raw.orchestrator : 'both',
  }
}

export function connected(state) {
  return Boolean(state && typeof state.gatewayKey === 'string' && state.gatewayKey && typeof state.gatewayUrl === 'string' && state.gatewayUrl) && state.enabled !== false
}

// Local time, as the user reads it beside Antigravity's own logs.
export function localStamp(date = new Date()) {
  const pad = (n, width = 2) => String(n).padStart(width, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

export function makeLogger(dir, { echo = false } = {}) {
  const file = path.join(dir, 'daemon.log')
  return (level, message) => {
    const line = `${localStamp()} ${level} ${message}\n`
    if (echo) process.stderr.write(line)
    try {
      fs.mkdirSync(dir, { recursive: true })
      try {
        if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + '.1')
      } catch {}
      fs.appendFileSync(file, line, { mode: 0o600 })
    } catch {}
  }
}
