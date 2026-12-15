// Aggregator role: import the archive repo (changed blobs only) and the local
// feed (all computers) into the store, then rebuild the deduplicated calls.
import os from "node:os";
import { pageFeed } from "./feed.mjs";
import { importArchiveFile, importFeedPage, kvGet, kvSet, rebuildCalls, upsertDevice } from "./store.mjs";

const DAY_FILE = /^([0-9a-f]{8,64})\/(\d{4}|unknown)\/(\d{4}-\d{2}-\d{2}|unknown)\.jsonl$/;
const META_FILE = /^([0-9a-f]{8,64})\/meta\.json$/;

export function parseJsonl(text) {
  const rows = [];
  let bad = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { bad++; }
  }
  return { rows, bad };
}

export async function importArchive({ db, gh, prefix, log = () => {} }) {
  const blobs = await gh.listBlobs(prefix);
  const known = new Map(db.query("SELECT path, sha FROM files").all().map((r) => [r.path, r.sha]));
  let files = 0;
  let rows = 0;
  for (const [p, sha] of blobs) {
    const rel = p.slice(prefix.length + 1);
    const meta = META_FILE.exec(rel);
    if (meta) {
      if (known.get(p) === sha) continue;
      try {
        const m = JSON.parse(await gh.readBlob(sha));
        upsertDevice(db, meta[1], typeof m.deviceName === "string" ? m.deviceName.slice(0, 64) : null, m);
        db.query("INSERT INTO files(path,sha,rows,imported_at) VALUES(?,?,0,?) ON CONFLICT(path) DO UPDATE SET sha=excluded.sha, imported_at=excluded.imported_at").run(p, sha, new Date().toISOString());
      } catch (e) {
        log(`skip ${p}: ${e.message}`);
      }
      continue;
    }
    const day = DAY_FILE.exec(rel);
    if (!day || known.get(p) === sha) continue;
    const { rows: r, bad } = parseJsonl(await gh.readBlob(sha));
    if (bad) log(`${p}: ${bad} unreadable lines skipped`);
    importArchiveFile(db, { computer: day[1], path: p, sha, rows: r });
    files++;
    rows += r.length;
  }
  return { files, rows };
}

export async function importFeed({ db, base, selfId, fetchImpl }) {
  const cursorKey = "feedCursor";
  let rows = 0;
  const res = await pageFeed({
    base,
    cursor: kvGet(db, cursorKey) || "start",
    fetchImpl,
    onPage: (p) => {
      importFeedPage(db, { selfId, rows: p.rows, deleted: p.deleted, cursorKey, nextCursor: p.nextCursor });
      rows += p.rows.length + p.deleted.length;
    },
  });
  return { rows, pages: res.pages };
}

/** One aggregator run. Each part fails on its own; calls are rebuilt when anything changed. */
export async function runAggregator({ db, gh, prefix, base, identity, fetchImpl, hostAliases = {}, hostName = os.hostname(), log = () => {}, now = () => new Date() }) {
  const out = { archive: null, feed: null, errors: [] };
  upsertDevice(db, identity.id, identity.name, null);
  if (gh) {
    try { out.archive = await importArchive({ db, gh, prefix, log }); } catch (e) { out.errors.push(`archive: ${e.message}`); }
  }
  try { out.feed = await importFeed({ db, base, selfId: identity.id, fetchImpl }); } catch (e) { out.errors.push(`feed: ${e.message}`); }
  const selfHosts = hostName ? { [hostName]: identity.id } : {};
  const aliasKey = JSON.stringify([Object.entries(hostAliases).sort(), selfHosts]);
  const changed = (out.archive?.files || 0) + (out.feed?.rows || 0) > 0 || !kvGet(db, "builtAt") || kvGet(db, "aliasKey") !== aliasKey;
  if (changed) {
    rebuildCalls(db, hostAliases, selfHosts);
    kvSet(db, "aliasKey", aliasKey);
    kvSet(db, "builtAt", now().toISOString());
  }
  kvSet(db, "lastRunAt", now().toISOString());
  kvSet(db, "lastError", out.errors.length ? `${now().toISOString()} ${out.errors.join("; ")}` : null);
  return out;
}
