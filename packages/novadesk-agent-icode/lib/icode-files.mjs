// Small filesystem helpers shared by the Bun entry and the tests.
import fs from "node:fs"
import path from "node:path"

// Distinguishes a missing file from one that exists but failed to parse
// (treated as a write in progress and retried next tick).
export function readJson(file) {
  let text
  try {
    text = fs.readFileSync(file, "utf8")
  } catch (e) {
    if (e && e.code === "ENOENT") return { ok: false, missing: true }
    return { ok: false, missing: false, error: e }
  }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (e) {
    return { ok: false, missing: false, error: e }
  }
}

export function readText(file) {
  try {
    return fs.readFileSync(file, "utf8")
  } catch (e) {
    if (e && e.code === "ENOENT") return null
    throw e
  }
}

export function writeTextAtomic(file, text) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, text, "utf8")
  try {
    fs.renameSync(tmp, file)
  } catch (e) {
    try {
      fs.rmSync(file, { force: true })
      fs.renameSync(tmp, file)
    } catch (e2) {
      try {
        fs.rmSync(tmp, { force: true })
      } catch {
        // nothing else to do
      }
      throw e2
    }
  }
}

export function writeJsonIfChanged(file, value) {
  const next = JSON.stringify(value, null, 2) + "\n"
  if (readText(file) === next) return false
  writeTextAtomic(file, next)
  return true
}
