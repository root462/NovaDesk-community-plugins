/**
 * Unified serialized JSONL event log for pool calls and scheduled sweeps.
 *
 * All writers share one process-wide write queue so concurrent image calls and
 * quota sweeps never race on rotation. Only slot hashes and sanitized status
 * codes are written — never emails, tokens, passwords, or URLs.
 */
import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { poolDir } from "./pool-vault.mjs";

const EVENTS_FILE = "pool-events.jsonl";
const MAX_EVENTS_BYTES = 2 * 1024 * 1024;

let eventsFileOverride;
let eventQueue = Promise.resolve();

export function defaultEventsFile() {
  return join(poolDir(), EVENTS_FILE);
}

export function setPoolEventsFile(file) {
  eventsFileOverride = file === null ? null : file;
}

/**
 * Append one structured JSON line to the pool event log. Never throws.
 *
 * When `file` is omitted, uses `eventsFileOverride` (if set) or the default
 * `poolDir()/pool-events.jsonl`. Under `node --test` without an explicit file
 * or override, logging is skipped so tests never pollute the user's log.
 */
export function recordEvent(entry, { file = undefined } = {}) {
  let target;
  if (file === false || file === null) {
    return Promise.resolve();
  }
  if (file !== undefined) {
    target = file;
  } else if (eventsFileOverride !== undefined) {
    target = eventsFileOverride;
  } else if (process.env.NODE_TEST_CONTEXT) {
    return Promise.resolve();
  } else {
    target = defaultEventsFile();
  }
  if (!target) return Promise.resolve();

  const line = JSON.stringify({ t: new Date().toISOString(), ...entry }) + "\n";
  eventQueue = eventQueue.then(async () => {
    try {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 }).catch(() => {});
      let size = 0;
      try { size = (await stat(target)).size; } catch {}
      if (size > MAX_EVENTS_BYTES) {
        await rename(target, target + ".1").catch(() => {});
      }
      await appendFile(target, line, { mode: 0o600 });
    } catch {
      // An unwritable log must never break pool requests or sweeps.
    }
  }, () => {});
  return eventQueue;
}
