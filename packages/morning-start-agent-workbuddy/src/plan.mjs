// What a sync should do to models.json, and what the ledger should say after it.
// Pure: no file is read or written here, so every rule below is a unit test.
import { fingerprint } from './hash.mjs'
import { isEntry } from './entry.mjs'

export const LEDGER_VERSION = 1

/**
 * Plan one sync.
 *
 * The ledger is the only claim this plugin has on an entry. An entry with no
 * ledger record belongs to someone else — novadesk's own WorkBuddy row writes the
 * same file, and so does the user by hand — and is never changed or taken out,
 * even when its id is one novadesk offers: it already works, and two owners
 * rewriting one entry would fight each other.
 *
 * An entry the ledger knows but that no longer hashes to what was written was
 * edited in WorkBuddy: the user's version stays, and it is dropped from the
 * ledger, so a later switch-off does not undo that work.
 *
 * @param {{
 *   desired?: Array<object>,   entries the gateway's catalogue says should be there
 *   existing?: Array<object>,  models.json as it is now
 *   ledger?: object|null,      { entries: { [id]: { written: fingerprint } } }
 *   baseURL?: string,          the gateway address the catalogue came from
 * }} input
 */
export function planSync({ desired = [], existing = [], ledger = null, baseURL = '' } = {}) {
  const managed = ledger && typeof ledger === 'object' && ledger.entries && typeof ledger.entries === 'object' ? ledger.entries : {}
  const entries = (Array.isArray(existing) ? existing : []).filter(isEntry).map(entry => ({ ...entry }))
  const index = new Map(entries.map((entry, at) => [entry.id, at]))
  const next = {}
  const added = []
  const updated = []
  const removed = []
  const skipped = []
  const kept = []
  const wanted = new Set()
  const dead = new Set()

  for (const wantedEntry of desired) {
    if (!isEntry(wantedEntry) || wanted.has(wantedEntry.id)) continue
    wanted.add(wantedEntry.id)
    const written = fingerprint(wantedEntry)
    const at = index.get(wantedEntry.id)

    if (at === undefined) {
      index.set(wantedEntry.id, entries.length)
      entries.push({ ...wantedEntry })
      added.push(wantedEntry.id)
      next[wantedEntry.id] = { written }
      continue
    }

    const record = managed[wantedEntry.id]
    if (!record || typeof record !== 'object') {
      skipped.push(wantedEntry.id)
      continue
    }
    if (fingerprint(entries[at]) !== record.written) {
      kept.push(wantedEntry.id)
      continue
    }
    if (fingerprint(entries[at]) === written) {
      next[wantedEntry.id] = { written }
      continue
    }
    entries[at] = { ...wantedEntry }
    updated.push(wantedEntry.id)
    next[wantedEntry.id] = { written }
  }

  for (const [id, record] of Object.entries(managed)) {
    if (wanted.has(id)) continue
    const at = index.get(id)
    if (at === undefined) continue
    if (!record || typeof record !== 'object' || fingerprint(entries[at]) !== record.written) {
      // Gone, or edited by hand: there is nothing of ours left to take out.
      if (record && typeof record === 'object') kept.push(id)
      continue
    }
    dead.add(at)
    removed.push(id)
  }

  return {
    entries: entries.filter((_, at) => !dead.has(at)),
    ledger: { version: LEDGER_VERSION, baseURL, entries: next },
    added,
    updated,
    removed,
    skipped,
    kept,
  }
}