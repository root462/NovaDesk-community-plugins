import { PAGE_SIZE, type StoredMonths } from "./journalModel.ts";

/**
 * Journal view state that survives a reload: which months have ever been shown,
 * which are open, and how far the "load more" window has been pulled.
 *
 * Storage is best-effort. Private mode, a disabled quota, or a hand-edited
 * entry must never take the journal down — every read is validated and every
 * write is swallowed.
 */
const STORAGE_KEY = "cyber-dream.journal.v1";
const VERSION = 1;

export interface JournalPrefs extends StoredMonths {
  /** How many plates the incremental window currently spans. */
  limit: number;
}

const DEFAULT_PREFS: JournalPrefs = { seen: [], expanded: null, limit: PAGE_SIZE };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function keyList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((k): k is string => typeof k === "string") : [];
}

export function readJournalPrefs(): JournalPrefs {
  const store = storage();
  if (!store) return { ...DEFAULT_PREFS };

  let parsed: unknown;
  try {
    parsed = JSON.parse(store.getItem(STORAGE_KEY) || "null");
  } catch {
    return { ...DEFAULT_PREFS };
  }
  if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PREFS };

  const raw = parsed as { v?: unknown; seen?: unknown; expanded?: unknown; limit?: unknown };
  // A future shape is not something to guess at; drop it and start over.
  if (raw.v !== VERSION) return { ...DEFAULT_PREFS };

  // `null` (never saved) and `[]` (everything collapsed) mean different things:
  // the first lets the journal pick a default, the second is a user decision.
  const expanded = Array.isArray(raw.expanded) ? keyList(raw.expanded) : null;
  const limit =
    typeof raw.limit === "number" && Number.isFinite(raw.limit) && raw.limit >= PAGE_SIZE
      ? Math.floor(raw.limit)
      : PAGE_SIZE;

  return { seen: keyList(raw.seen), expanded, limit };
}

export function writeJournalPrefs(prefs: JournalPrefs): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        v: VERSION,
        seen: prefs.seen,
        expanded: prefs.expanded,
        limit: prefs.limit,
      }),
    );
  } catch {
    // Quota or private mode: the session still works, it just won't remember.
  }
}
