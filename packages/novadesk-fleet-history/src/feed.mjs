// Reads novadesk's per-call usage ledger: GET /v1/novadesk/usage/requests (cursor form).
import { redact } from "./config.mjs";

export const PAGE_LIMIT = 500;

/**
 * Pages the feed from `cursor` until has_more is false (or maxPages).
 * Calls onPage({rows, deleted, nextCursor}) for each page; if onPage throws,
 * paging stops and the error propagates, so the caller's saved cursor stays put.
 */
export async function pageFeed({ base, cursor = "start", computer = "", onPage, maxPages = 100000, timeoutMs = 60000, fetchImpl = fetch }) {
  let cur = cursor || "start";
  let pages = 0;
  let rows = 0;
  for (;;) {
    const q = new URLSearchParams({ cursor: cur, limit: String(PAGE_LIMIT) });
    if (computer) q.set("computer", computer);
    const url = `${base}/v1/novadesk/usage/requests?${q}`;
    let res;
    try {
      res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
    } catch (e) {
      throw new Error(`usage feed unreachable: ${redact(e && e.message)}`);
    }
    if (!res.ok) throw new Error(`usage feed HTTP ${res.status}: ${redact((await res.text()).slice(0, 200))}`);
    const body = await res.json();
    const pageRows = Array.isArray(body.rows) ? body.rows : [];
    const deleted = Array.isArray(body.deleted) ? body.deleted.filter((x) => typeof x === "string") : [];
    const next = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : cur;
    await onPage({ rows: pageRows.filter((r) => r && typeof r.id === "string"), deleted, nextCursor: next });
    pages++;
    rows += pageRows.length;
    cur = next;
    if (!body.has_more || pages >= maxPages) break;
  }
  return { cursor: cur, pages, rows };
}

/** Epoch ms of a row's `t`, or NaN. */
export function rowTime(r) {
  return Date.parse(r && r.t);
}

/** UTC day (YYYY-MM-DD) of a row; rows without a valid time go to "unknown". */
export function utcDay(r) {
  const ms = rowTime(r);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "unknown";
}
