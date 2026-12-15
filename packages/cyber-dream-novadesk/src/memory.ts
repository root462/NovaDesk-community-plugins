import type { MemoryFragment } from "./types.ts";

/**
 * Cheap, deterministic text helpers shared by the sampler (`store.ts`), the
 * scheduler gates and the prompt builder.
 *
 * Everything in here is pure — no fs, no state, no clock — so the sampling
 * policy can be unit-tested without spinning up a dataDir.
 */

/** Lowercase, collapse whitespace, drop punctuation/symbols, keep CJK + alphanumerics. */
export function normalizeProse(text: string): string {
  if (typeof text !== "string" || !text) return "";
  return text
    .toLowerCase()
    // `\p{L}`/`\p{N}` keep CJK, Latin, digits and nothing else: quotes, commas,
    // arrows and pipes are what makes two traces of the same work look different.
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Number of djb2-relevant characters hashed; long agent prompts share a prefix. */
const FINGERPRINT_CHARS = 120;

/**
 * Stable fingerprint of a request query, used to tell "the same prompt again"
 * (an agent tool loop re-sending its context) from "a new turn in the same
 * conversation". Returns "" for empty input so callers can treat it as unknown.
 */
export function queryFingerprint(text: string): string {
  const normalized = normalizeProse(text);
  if (!normalized) return "";
  const head = normalized.slice(0, FINGERPRINT_CHARS);
  // djb2a: tiny, deterministic, and only ever compared for equality here.
  let hash = 5381;
  for (let i = 0; i < head.length; i++) {
    hash = ((hash * 33) ^ head.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

const ACK_PATTERN =
  /^(ok(ay)?|done|sure|yes|no|thanks|好的|好|收到|明白|完成|已(修改|修复|更新|提交)|可以|行|嗯)[。.!！?？~]*$/i;

/**
 * Does this text carry any narrative value at all?
 *
 * Gateway responses are full of turns that are technically prose but describe
 * nothing: the agent's own JSON verdicts, plugin pipeline banners, and bare
 * acknowledgements. Those must never become a memory fragment — they are the
 * reason a single conversation used to fill the whole buffer.
 */
export function isLowSignalTrace(text: string): boolean {
  if (typeof text !== "string") return true;
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Machine payloads, e.g. `{ "worth": false, "title": "…" }` or a bare array.
  const first = trimmed[0];
  if (first === "{" || first === "[") return true;

  // Internal pipeline templates that reach the gateway as "assistant text".
  if (/Session sess_[0-9a-f]/i.test(trimmed)) return true;
  if (/"worth"\s*:/i.test(trimmed)) return true;
  // The activity analyzer's two-field summary (`Duration: 42s … Apps: …`).
  if (/Duration:\s*\d+s/i.test(trimmed) && /Apps:/i.test(trimmed)) return true;

  // Pure acknowledgement: a turn, not a memory.
  if (trimmed.length < 20 && ACK_PATTERN.test(trimmed)) return true;

  // Nothing but punctuation/symbols left once prose is normalized.
  if (normalizeProse(trimmed).replace(/\s+/g, "").length < 8) return true;

  return false;
}

/**
 * Token set used for Jaccard similarity. Latin words split on whitespace, and
 * CJK runs additionally emit bigrams so two Chinese sentences about the same
 * work can overlap without being byte-identical.
 */
function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const word of normalizeProse(text).split(" ")) {
    if (!word) continue;
    if (!/[\u4e00-\u9fff]/.test(word)) {
      tokens.add(word);
      continue;
    }
    const chars = Array.from(word);
    if (chars.length === 1) {
      tokens.add(word);
      continue;
    }
    for (let i = 0; i + 1 < chars.length; i++) {
      tokens.add(chars[i] + chars[i + 1]);
    }
  }
  return tokens;
}

/** Token Jaccard similarity in [0, 1]; 0 when either side has no tokens. */
export function similarity(a: string, b: string): number {
  const left = tokenize(a);
  const right = tokenize(b);
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection++;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Distinct conversations in the buffer; legacy fragments (no key) stand alone. */
export function distinctSessionCount(fragments: MemoryFragment[]): number {
  const keys = new Set<string>();
  for (const fragment of fragments) keys.add(fragment.sessionKey ?? fragment.id);
  return keys.size;
}

/** Gateway responses folded into the buffer, counting each fragment's `samples`. */
export function totalSamples(fragments: MemoryFragment[]): number {
  let total = 0;
  for (const fragment of fragments) total += fragment.samples ?? 1;
  return total;
}

/** Oldest recorded sample in the buffer, or null when there is nothing datable. */
export function earliestSampleAt(fragments: MemoryFragment[]): number | null {
  let earliest: number | null = null;
  for (const fragment of fragments) {
    const at = Date.parse(fragment.timestamp);
    if (!Number.isFinite(at)) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest;
}

/**
 * Wall-clock width of the buffer: furthest `lastSeenAt` minus the oldest
 * `timestamp`. Two fragments recorded in the same minute are not "a day".
 */
export function bufferSpanMs(fragments: MemoryFragment[]): number {
  if (fragments.length < 2) return 0;
  const earliest = earliestSampleAt(fragments);
  if (earliest === null) return 0;
  let latest: number | null = null;
  for (const fragment of fragments) {
    const at = Date.parse(fragment.lastSeenAt ?? fragment.timestamp);
    if (!Number.isFinite(at)) continue;
    if (latest === null || at > latest) latest = at;
  }
  if (latest === null) return 0;
  return Math.max(0, latest - earliest);
}
