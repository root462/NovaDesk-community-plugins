import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

export const STATE_SCHEMA = 1

export function emptyState() {
  return { schema: STATE_SCHEMA, applied: null, lastError: "" }
}

export function readState(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"))
    if (!parsed || typeof parsed !== "object") return emptyState()
    return { ...emptyState(), ...parsed }
  } catch {
    return emptyState()
  }
}

export function writeState(path, state) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...emptyState(), ...state }, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}
