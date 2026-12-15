// Where our files live and how novadesk's own files are read.
//
// The config folder comes from novadesk (`input.directory`, which is
// settings.Dir(): ~/.config/novadesk, XDG_CONFIG_HOME/novadesk, or the portable
// data folder). We never guess it from HOME: on Windows, and in a portable
// install, ~/.config/novadesk is the wrong place.
//
// Reads never throw: a missing or unreadable file degrades to a safe empty
// value, so the plugin loads even mid-upgrade. Writes are 0600 and atomic,
// and retry the rename on Windows, where a file being read refuses the move
// for a moment (EPERM/EBUSY/EACCES).

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  chmodSync,
} from "node:fs"
import { join } from "node:path"

let tmpSeq = 0
const RENAME_RETRY = 50

export function paths(cfgDir) {
  return {
    cfgDir,
    auth: join(cfgDir, "plugin-auth.json"),
    authBak: join(cfgDir, "plugin-auth.json.bak"),
    logins: join(cfgDir, "logins.json"),
    providers: join(cfgDir, "plugin-providers.json"),
    plugins: join(cfgDir, "plugins.json"),
    home: join(cfgDir, "logins-sync"),
    status: join(cfgDir, "logins-sync", "status.json"),
    lastPush: join(cfgDir, "logins-sync", "last-push.json"),
    log: join(cfgDir, "logins-sync", "sync.log"),
  }
}

export function readJsonFile(file) {
  try {
    const text = readFileSync(file, "utf8")
    if (text.trim() === "") return null
    return JSON.parse(text)
  } catch {
    return null
  }
}

function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

// The live login store. A readable object wins, else the last-good .bak, else
// {}. Never throws and never overwrites a readable file.
export function readAuth(cfgDir) {
  const p = paths(cfgDir)
  const main = readJsonFile(p.auth)
  if (isObject(main)) return main
  const bak = readJsonFile(p.authBak)
  if (isObject(bak)) return bak
  return {}
}

export function readStatus(cfgDir) {
  const v = readJsonFile(paths(cfgDir).status)
  return isObject(v) ? v : {}
}

export function readLastPush(cfgDir) {
  const v = readJsonFile(paths(cfgDir).lastPush)
  return isObject(v) ? v : null
}

export function readProviders(cfgDir) {
  const v = readJsonFile(paths(cfgDir).providers)
  return Array.isArray(v) ? v : []
}

export function readPluginSpecs(cfgDir) {
  const v = readJsonFile(paths(cfgDir).plugins)
  if (!isObject(v) || !Array.isArray(v.plugins)) return []
  return v.plugins.map((e) => (isObject(e) ? e.spec : undefined)).filter((s) => typeof s === "string")
}

// writeFile0600 writes `text` to dir/name atomically and durably enough for
// this use: temp file in the same folder, then rename. On Windows the rename
// is retried, as novadesk's own durable writer does.
export function writeFile0600(dir, name, text) {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, name)
  const tmp = join(dir, `.${name}.${process.pid}.${Date.now()}.${tmpSeq++}.tmp`)
  try {
    writeFileSync(tmp, text, { mode: 0o600 })
    try {
      chmodSync(tmp, 0o600) // force 0600 regardless of umask; a no-op on Windows
    } catch {}
    renameWithRetry(tmp, target)
  } catch (err) {
    try {
      unlinkSync(tmp)
    } catch {}
    throw err
  }
  return target
}

function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      const code = e?.code
      if (i >= RENAME_RETRY || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw e
      sleep(10)
    }
  }
}

// Bun has no Atomics.wait on the main thread in some builds; a busy wait for
// a few milliseconds is acceptable here and cannot deadlock.
function sleep(ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    /* spin */
  }
}

export function writeStatus(cfgDir, status) {
  return writeFile0600(paths(cfgDir).home, "status.json", JSON.stringify(status, null, 2) + "\n")
}

export function writeLastPush(cfgDir, lastPush) {
  return writeFile0600(paths(cfgDir).home, "last-push.json", JSON.stringify(lastPush, null, 2) + "\n")
}

export function appendLog(cfgDir, line) {
  const p = paths(cfgDir)
  try {
    mkdirSync(p.home, { recursive: true })
    const stamp = new Date().toISOString()
    writeFileSync(p.log, `${stamp} ${line}\n`, { flag: "a", mode: 0o600 })
  } catch {
    // a log that cannot be written must never stop a sync
  }
}

export function exists(p) {
  try {
    return existsSync(p) && statSync(p).isFile()
  } catch {
    return false
  }
}
