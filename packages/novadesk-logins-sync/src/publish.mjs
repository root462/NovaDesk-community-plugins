// Publishing status back to the page.
//
// A plugin page can read only `novadesk.options.get()` — it cannot read files,
// cannot reach the network, and cannot call the plugin. So the one channel
// from the plugin back to the page is the options block of our own entry in
// plugins.json, which the page reads with `novadesk.options.get()`.
//
// Writing it is the same thing novadesk's own POST /api/settings/plugin-option
// does (plugin.SetOptions: set this entry's Options, then restart the host),
// except we do it from the plugin side:
//
//   - re-read plugins.json immediately before writing, so a plugin the user
//     just added or removed is not dropped;
//   - change only our own entry's `options`;
//   - write a sibling temp file and rename, retrying on Windows;
//   - never write when nothing changed, so a reload cannot loop.
//
// novadesk notices the change (checkList) and restarts the host once. On that
// restart `action` is empty, so nothing runs again.

import { readFileSync, renameSync, unlinkSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const MARKER = "logins-sync"

const here = dirname(fileURLToPath(import.meta.url))
const selfDir = here.endsWith("src") ? dirname(here) : here

function sleep(ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    /* spin */
  }
}

function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      if (i >= 50 || !["EPERM", "EACCES", "EBUSY"].includes(e?.code)) throw e
      sleep(10)
    }
  }
}

// ownPackageName is our package.json's name, used to find our entry when the
// user added us as an npm package or a git path.
function ownPackageName() {
  try {
    const pkg = JSON.parse(readFileSync(join(selfDir, "package.json"), "utf8"))
    return typeof pkg?.name === "string" ? pkg.name : ""
  } catch {
    return ""
  }
}

// isOurEntry: by marker (after the page or us has written it), els by the
// spec naming this package or this folder.
function isOurEntry(entry, name) {
  const opts = entry?.options
  if (opts && typeof opts === "object" && opts.marker === MARKER) return true
  const spec = String(entry?.spec ?? "")
  if (!spec) return false
  if (name && (spec === name || spec.startsWith(name + "@"))) return true
  const tail = basename(selfDir)
  const stripped = spec.replace(/^(github:|git\+https?:\/\/|file:\/\/)/, "").replace(/[#?].*$/, "")
  if (stripped === tail) return true
  try {
    if (resolve(stripped) === resolve(selfDir)) return true
  } catch {}
  return false
}

// publishOptions merges `patch` into our entry's options and writes the file
// only when something changed. Returns the options now published.
export function publishOptions(cfgDir, patch) {
  const file = join(cfgDir, "plugins.json")
  let list
  try {
    list = JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return null // no plugins.json (never installed through novadesk): nothing to write
  }
  if (!list || !Array.isArray(list.plugins)) return null

  const name = ownPackageName()
  const i = list.plugins.findIndex((e) => isOurEntry(e, name))
  if (i < 0) return null

  const before = list.plugins[i].options && typeof list.plugins[i].options === "object" ? list.plugins[i].options : {}
  const after = { ...before, ...patch, marker: MARKER }
  // Compare without our own write timestamp, so an unchanged status is a no-op.
  const a = JSON.stringify({ ...before, marker: MARKER })
  const b = JSON.stringify(after)
  if (a === b) return after

  list.plugins[i].options = after
  const text = JSON.stringify(list, null, 2) + "\n"
  const tmp = join(dirname(file), `.plugins.json.${process.pid}.${Date.now()}.tmp`)
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, text, { mode: 0o600 })
    try {
      copyFileSync(file, file + ".logins-sync.bak")
    } catch {}
    renameWithRetry(tmp, file)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {}
    throw e
  }
  return after
}

// publishStatus folds a status object into our options. The page reads it as
// `options.status`.
export function publishStatus(cfgDir, status) {
  return publishOptions(cfgDir, { status, action: "" })
}
