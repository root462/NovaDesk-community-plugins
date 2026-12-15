// Reporter role: mirror this machine's own ledger (computer=this, back to its
// first call) into <prefix>/<computerId>/<YYYY>/<YYYY-MM-DD>.jsonl in the archive repo.
//
// Local state lives in <dataDir>/reporter.db: every own row (upsert by id,
// higher seq wins), the feed cursor, and which day files are dirty. The cursor
// is saved in the same transaction as the rows, so a failed push loses nothing:
// the dirty days are pushed on the next run.
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { pageFeed, utcDay } from "./feed.mjs";
import { gitBlobSha } from "./github.mjs";
import { VERSION, ensureDir } from "./config.mjs";

export const MAX_FILES_PER_COMMIT = 100;
export const MAX_BYTES_PER_COMMIT = 25 * 1024 * 1024;
// meta.json is refreshed at least this often, so an idle but healthy machine is not shown as stale.
export const META_HEARTBEAT_MS = 2 * 3600 * 1000;

export function openReporterDb(dataDir) {
  ensureDir(dataDir);
  const db = new Database(path.join(dataDir, "reporter.db"), { create: true });
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS rows(id TEXT PRIMARY KEY, seq INTEGER, day TEXT NOT NULL, t TEXT, json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS rows_day ON rows(day);
    CREATE TABLE IF NOT EXISTS days(day TEXT PRIMARY KEY, dirty INTEGER NOT NULL DEFAULT 1, pushed_sha TEXT);
    CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);`);
  return db;
}

const kvGet = (db, k) => db.query("SELECT v FROM kv WHERE k=?").get(k)?.v ?? null;
const kvSet = (db, k, v) => db.query("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, v == null ? null : String(v));

/** Apply one feed page (rows + deleted ids) and the next cursor atomically. Returns touched-day count. */
export function applyPage(db, { rows, deleted, nextCursor }) {
  const get = db.query("SELECT seq, day FROM rows WHERE id=?");
  const put = db.query("INSERT INTO rows(id,seq,day,t,json) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq, day=excluded.day, t=excluded.t, json=excluded.json");
  const del = db.query("DELETE FROM rows WHERE id=?");
  const dirty = db.query("INSERT INTO days(day,dirty) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET dirty=1");
  let touched = 0;
  db.transaction(() => {
    const days = new Set();
    for (const r of rows) {
      const old = get.get(r.id);
      const seq = Number.isFinite(Number(r.seq)) ? Number(r.seq) : 0;
      if (old && Number(old.seq) > seq) continue;
      const day = utcDay(r);
      put.run(r.id, seq, day, r.t ?? null, JSON.stringify(r));
      days.add(day);
      if (old && old.day !== day) days.add(old.day);
    }
    for (const id of deleted) {
      const old = get.get(id);
      if (!old) continue;
      del.run(id);
      days.add(old.day);
    }
    for (const d of days) dirty.run(d);
    kvSet(db, "cursor", nextCursor);
    touched = days.size;
  })();
  return touched;
}

/** JSONL for a day: rows ordered by time then id, one raw row per line. */
export function dayContent(db, day) {
  const lines = db.query("SELECT json FROM rows WHERE day=? ORDER BY t, id").all(day).map((r) => r.json);
  return lines.length ? lines.join("\n") + "\n" : "";
}

export function dayPath(prefix, computerId, day) {
  const year = /^\d{4}-/.test(day) ? day.slice(0, 4) : "unknown";
  return `${prefix}/${computerId}/${year}/${day}.jsonl`;
}

/** Read the local feed into reporter.db from the saved cursor. */
export async function collect({ db, base, fetchImpl }) {
  const cursor = kvGet(db, "cursor") || "start";
  let touched = 0;
  const res = await pageFeed({
    base,
    cursor,
    computer: "this",
    fetchImpl,
    onPage: (p) => { touched += applyPage(db, p); },
  });
  return { ...res, touchedDays: touched };
}

/** Push dirty days (only those whose content differs from what was last pushed) in batched commits. */
export async function pushDirty({ db, gh, prefix, identity, log = () => {} }) {
  const dirty = db.query("SELECT day, pushed_sha FROM days WHERE dirty=1 ORDER BY day").all();
  const markClean = db.query("UPDATE days SET dirty=0, pushed_sha=? WHERE day=?");
  let batch = [];
  let bytes = 0;
  let commits = 0;
  let files = 0;
  const flush = async () => {
    if (!batch.length) return;
    const days = batch.map((b) => b.day);
    const msg = `usage: ${identity.name || identity.id} ${days[0]}${days.length > 1 ? `..${days[days.length - 1]}` : ""} (${days.length} files)`;
    await gh.commitFiles(batch.map(({ path, content }) => ({ path, content })), msg);
    db.transaction(() => { for (const b of batch) markClean.run(b.sha, b.day); })();
    commits++;
    files += batch.length;
    log(`pushed ${batch.length} day files`);
    batch = [];
    bytes = 0;
  };
  for (const { day, pushed_sha } of dirty) {
    const content = dayContent(db, day);
    const sha = gitBlobSha(content);
    if (sha === pushed_sha) { markClean.run(sha, day); continue; }
    const size = Buffer.byteLength(content);
    if (batch.length && (batch.length >= MAX_FILES_PER_COMMIT || bytes + size > MAX_BYTES_PER_COMMIT)) await flush();
    batch.push({ day, path: dayPath(prefix, identity.id, day), content, sha });
    bytes += size;
  }
  await flush();
  return { commits, files };
}

export function reporterSummary(db) {
  const s = db.query("SELECT count(*) n, min(t) first, max(t) last FROM rows").get();
  const d = db.query("SELECT count(*) days, sum(dirty) dirty FROM days").get();
  return {
    rows: s.n,
    firstCall: s.first,
    lastCall: s.last,
    days: d.days,
    dirtyDays: d.dirty || 0,
    lastPushAt: kvGet(db, "lastPushAt"),
    lastCollectAt: kvGet(db, "lastCollectAt"),
    lastError: kvGet(db, "lastError"),
  };
}

/** One reporter run: collect, then (when a repo is configured) push dirty days and meta.json. */
export async function runReporter({ db, base, gh, prefix, identity, fetchImpl, log = () => {}, now = () => new Date() }) {
  const c = await collect({ db, base, fetchImpl });
  kvSet(db, "lastCollectAt", now().toISOString());
  const result = { collected: c.rows, touchedDays: c.touchedDays, commits: 0, files: 0 };
  if (!gh) return result;
  try {
    const p = await pushDirty({ db, gh, prefix, identity, log });
    result.commits = p.commits;
    result.files = p.files;
    const s = reporterSummary(db);
    const lastMeta = kvGet(db, "metaPushedAt");
    const hostName = os.hostname();
    const metaStamp = `${VERSION} ${hostName}`;
    const metaDue = p.files > 0 || !lastMeta || now() - new Date(lastMeta) > META_HEARTBEAT_MS || kvGet(db, "metaStamp") !== metaStamp;
    if (metaDue) {
      const meta = {
        computerId: identity.id,
        deviceName: identity.name,
        hostName,
        identitySource: identity.source,
        plugin: "novadesk-fleet-history",
        version: VERSION,
        rows: s.rows,
        firstCall: s.firstCall,
        lastCall: s.lastCall,
        days: s.days,
        lastPushAt: now().toISOString(),
      };
      await gh.commitFiles([{ path: `${prefix}/${identity.id}/meta.json`, content: JSON.stringify(meta, null, 2) + "\n" }], `usage: ${identity.name || identity.id} meta`);
      kvSet(db, "metaPushedAt", now().toISOString());
      kvSet(db, "metaStamp", metaStamp);
    }
    kvSet(db, "lastPushAt", now().toISOString());
    kvSet(db, "lastError", null);
  } catch (e) {
    kvSet(db, "lastError", `${now().toISOString()} ${e.message}`);
    throw e;
  }
  return result;
}
