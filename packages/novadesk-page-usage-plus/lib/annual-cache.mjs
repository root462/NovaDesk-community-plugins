import { createHash, randomUUID } from "node:crypto";
import * as disk from "node:fs/promises";
import { join } from "node:path";

const VERSION = 2;
const MAX_BYTES = 128 * 1024;
const pendingWrites = new Map();
const count = (value) => Number.isSafeInteger(value) && value >= 0;

function dailyRow(entry, year) {
  const { date, input, output, cacheRead, cacheWrite, cacheUnknownCalls, checkedAt } = entry || {};
  const prefix = String(year).padStart(4, "0");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(`${prefix}-`)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return null;
  if (!count(input) || !count(output)) return null;

  const row = { date, input, output, cacheRead: count(cacheRead) ? cacheRead : null };
  if (count(cacheWrite)) row.cacheWrite = cacheWrite;
  if (!Number.isSafeInteger(input + output + (row.cacheRead ?? 0) + (row.cacheWrite ?? 0))) return null;
  if (cacheUnknownCalls > 0 && count(cacheUnknownCalls)) row.cacheUnknownCalls = cacheUnknownCalls;
  if (count(checkedAt)) row.checkedAt = checkedAt;
  return row;
}

function rowsFor(entries, year) {
  if (!Array.isArray(entries)) return [];
  const byDate = new Map();
  for (const entry of entries) {
    const row = dailyRow(entry, year);
    if (row && (row.checkedAt ?? -1) >= (byDate.get(row.date)?.checkedAt ?? -1)) byDate.set(row.date, row);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function createAnnualCache(cacheDir, { fs = disk } = {}) {
  function pathFor(year, namespace, version = VERSION) {
    if (typeof cacheDir !== "string" || !cacheDir || !Number.isInteger(year) || year < 1 || year > 9999 || typeof namespace !== "string" || !namespace) return "";
    const key = createHash("sha256").update(namespace).digest("hex");
    return join(cacheDir, `annual-v${version}-${year}-${key}.json`);
  }

  async function readFile(file, year, version, forWrite = false) {
    if (!file) return [];
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > MAX_BYTES) return [];
      const data = JSON.parse(await fs.readFile(file, "utf8"));
      return data?.version === version && data.year === year ? rowsFor(data.days, year) : [];
    } catch (error) {
      if (forWrite && error?.code && error.code !== "ENOENT") throw error;
      return [];
    }
  }

  async function readSaved(file, year, namespace, forWrite = false) {
    const days = await readFile(file, year, VERSION, forWrite);
    // V1 days have no check time. Keep them available while fetching V2 data.
    return days.length ? days : readFile(pathFor(year, namespace, 1), year, 1);
  }

  async function writeBatch(file, year, namespace, rows) {
    const temp = `${file}.${randomUUID()}.tmp`;
    let created = false;
    try {
      // The caller decides which dates are final. Merge only those rows so a
      // partial gateway response never removes the dates already saved.
      const days = rowsFor([...(await readSaved(file, year, namespace, true)), ...rows], year);
      try {
        // Do not recreate a missing mount or any other parent directories.
        await fs.mkdir(cacheDir, { mode: 0o700 });
      } catch (error) {
        if (error?.code !== "EEXIST" || !(await fs.lstat(cacheDir)).isDirectory()) throw error;
      }
      const handle = await fs.open(temp, "wx", 0o600);
      created = true;
      try {
        await handle.writeFile(JSON.stringify({ version: VERSION, year, days }));
      } finally {
        await handle.close();
      }
      await fs.rename(temp, file);
      return true;
    } catch {
      if (created) await fs.unlink(temp).catch(() => {});
      return false;
    }
  }

  return {
    read: (year, namespace) => readSaved(pathFor(year, namespace), year, namespace),
    async write(year, namespace, entries) {
      const file = pathFor(year, namespace);
      if (!file) return false;
      const rows = rowsFor(entries, year);
      if (!rows.length) return false;

      // Serialize the read/merge/rename sequence for a shared cache file.
      const previous = pendingWrites.get(file) || Promise.resolve();
      const pending = previous.then(() => writeBatch(file, year, namespace, rows));
      pendingWrites.set(file, pending);
      try {
        return await pending;
      } finally {
        if (pendingWrites.get(file) === pending) pendingWrites.delete(file);
      }
    },
  };
}
