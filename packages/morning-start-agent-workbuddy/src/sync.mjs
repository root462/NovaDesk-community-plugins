// The sync: read what novadesk wrote for this agent, and make WorkBuddy's
// models.json carry the same catalogue.
//
// Runs in the package's Bun module (index.mjs), so Node APIs are fine here.
// Nothing is written unless something changed, models.json is written whole but
// rebuilt from what is in it (every entry this plugin did not make is kept as it
// was), and a models.json that does not parse is left untouched rather than
// replaced with an empty one.
import fs from 'node:fs'
import path from 'node:path'
import { buildEntry, isEntry } from './entry.mjs'
import { planSync } from './plan.mjs'
import { fingerprint } from './hash.mjs'
import { workbuddyPaths } from './paths.mjs'

export { workbuddyPaths }

const STATE = {
  connected: 'connected',
  disconnected: 'disconnected',
  unreadable: 'models_unreadable',
}

/** One sync, start to finish. Returns the status it wrote (and the files it touched). */
export function syncOnce({ home, paths = workbuddyPaths(home), now = new Date() } = {}) {
  const read = readJson(paths.connection)
  const connection = read.value && typeof read.value === 'object' ? read.value : null
  const baseURL = typeof connection?.baseURL === 'string' ? connection.baseURL : ''
  const gatewayKey = typeof connection?.gatewayKey === 'string' ? connection.gatewayKey : ''
  const offered = Array.isArray(connection?.models) ? connection.models : []
  const connected = !!(baseURL && gatewayKey)

  const gateway = { v1: baseURL, key: gatewayKey }
  const desired = connected
    ? offered.map(model => buildEntry(model, gateway)).filter(Boolean)
    : []

  const doc = readModels(paths.models)
  if (doc.error) {
    return writeStatus(paths, {
      at: now.toISOString(),
      state: STATE.unreadable,
      baseURL,
      offered: desired.length,
      error: doc.error,
    })
  }

  const ledger = readJson(paths.ledger).value
  const plan = planSync({ desired, existing: doc.list, ledger, baseURL })
  // models.json is an array. A file that is {"models": […]}, or one that is not
  // JSON at all, is read as far as it can be; the write always leaves the array
  // WorkBuddy's own writer makes.
  const changed = doc.wrapped === true || fingerprint(plan.entries) !== fingerprint(doc.list)
  // WorkBuddy may have written the file while this sync was being planned: then
  // nothing is written and the ledger is left as it was, so the next tick plans
  // again against the file WorkBuddy just made.
  const applied = changed ? applyPlan({ paths, doc, plan }) : true
  if (applied && (changed || fingerprint(plan.ledger) !== fingerprint(ledger))) {
    writeJson(paths.ledger, plan.ledger)
  }

  return writeStatus(paths, {
    at: now.toISOString(),
    state: connected ? STATE.connected : STATE.disconnected,
    baseURL,
    offered: desired.length,
    entries: plan.entries.length,
    written: changed && applied,
    busy: !applied,
    added: plan.added,
    updated: plan.updated,
    removed: plan.removed,
    skipped: plan.skipped,
    kept: plan.kept,
  })
}

/**
 * Write the planned entries, unless models.json changed since it was read.
 * Returns whether the file was written.
 */
export function applyPlan({ paths, doc, plan }) {
  if (doc.stamp !== stampOf(paths.models)) return false
  if (doc.wrapped === true || fingerprint(plan.entries) !== fingerprint(doc.list)) {
    writeJson(paths.models, plan.entries)
  }
  return true
}

/** models.json as it is now, with the stamp applyPlan compares against. */
export function inspectModels(paths) {
  return readModels(paths.models)
}

/**
 * Take every entry this plugin made back out of models.json, putting back what
 * an entry replaced. Run by `novadesk-workbuddy restore` when the row was never
 * switched off (an uninstall, say).
 */
export function restoreOnce({ home, paths = workbuddyPaths(home), now = new Date() } = {}) {
  const doc = readModels(paths.models)
  if (doc.error) return { state: STATE.unreadable, error: doc.error }
  const ledger = readJson(paths.ledger).value
  const plan = planSync({ desired: [], existing: doc.list, ledger, baseURL: '' })
  const changed = doc.wrapped === true || fingerprint(plan.entries) !== fingerprint(doc.list)
  const applied = changed ? applyPlan({ paths, doc, plan }) : true
  if (!applied) {
    return writeStatus(paths, {
      at: now.toISOString(),
      state: STATE.disconnected,
      baseURL: '',
      offered: 0,
      written: false,
      busy: true,
      error: `${path.basename(paths.models)} changed while restoring; run restore again`,
    })
  }
  if (changed || fingerprint(plan.ledger) !== fingerprint(ledger)) {
    writeJson(paths.ledger, plan.ledger)
  }
  return writeStatus(paths, {
    at: now.toISOString(),
    state: STATE.disconnected,
    baseURL: '',
    offered: 0,
    entries: plan.entries.length,
    written: changed,
    added: [],
    updated: [],
    removed: plan.removed,
    skipped: [],
    kept: plan.kept,
  })
}

/**
 * Keep syncing until stop(). A connection novadesk writes again is picked up on
 * the next tick, and so is an entry removed or edited inside WorkBuddy.
 */
export function startSync({ home, intervalMs = 5000, log = message => console.log(`[workbuddy-local] ${message}`) } = {}) {
  const paths = workbuddyPaths(home)
  let last = ''
  let timer = null
  let stopped = false

  const tick = () => {
    if (stopped) return
    let status
    try {
      status = syncOnce({ paths })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== last) log(`sync failed: ${message}`)
      last = message
      return
    }
    const summary = `${status.state} · ${status.offered ?? 0} offered`
    if (summary !== last) log(summary)
    last = summary
  }

  tick()
  timer = setInterval(tick, Math.max(1000, intervalMs))

  return {
    paths,
    tick,
    stop() {
      stopped = true
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}

// --- files ----------------------------------------------------------------

function readJson(file) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    return { missing: error.code === 'ENOENT', value: null }
  }
  // A byte order mark is not JSON, but Notepad and PowerShell put one there.
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  try {
    return { text: body, value: JSON.parse(body) }
  } catch (error) {
    return { text: body, value: null, error }
  }
}

// models.json is an array of entries. WorkBuddy also accepts {"models": [...]},
// so one is read without losing its entries, but a write always makes it the
// array again. A file that does not parse is reported, never overwritten.
// stamp is what applyPlan re-checks just before writing.
function readModels(file) {
  const read = readJson(file)
  if (read.error) return { list: [], error: `${path.basename(file)} is not valid JSON` }
  if (read.missing || read.value == null) return { list: [], missing: true, stamp: stampOf(file) }
  if (Array.isArray(read.value)) return { list: read.value.filter(isEntry), stamp: stampOf(file) }
  if (Array.isArray(read.value.models)) {
    return { list: read.value.models.filter(isEntry), wrapped: true, stamp: stampOf(file) }
  }
  return { list: [], error: `${path.basename(file)} is neither a list nor {"models": [...]}` }
}

// Modification time and size are enough to notice WorkBuddy writing the file
// while this sync was planning; content hashing would read it twice for nothing.
function stampOf(file) {
  try {
    const stat = fs.statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return 'missing'
  }
}

function writeJson(file, value) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', 'utf8')
  fs.renameSync(temporary, file)
}

// The status file is only rewritten when it changes, so a 5 second tick does not
// churn a file in the user's home.
function writeStatus(paths, status) {
  const before = readJson(paths.status).text
  const text = JSON.stringify(status, null, 2) + '\n'
  if (before !== text) {
    try {
      writeJson(paths.status, status)
    } catch {
      // A read-only home is not a reason to fail the sync that already happened.
    }
  }
  return status
}