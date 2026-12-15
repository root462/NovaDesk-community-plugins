// In-process guard plus a lock file, so two syncs never run at once
// (the page service and the hooks may load the module in one process or two).
// A run that finds the lock held is skipped, not queued: the next timer tick retries.
import fs from "node:fs";
import path from "node:path";

const held = new Set();
const PROC = "/proc";

/**
 * Where /proc exists (Linux): what `pid` really is. `tgid` differs from `pid` for a thread
 * of another process; `start` (clock ticks since boot) changes when the number is reused.
 * null elsewhere (macOS, Windows) or when the number is free.
 */
export function procIdentity(pid, procRoot = PROC) {
  try {
    const status = fs.readFileSync(path.join(procRoot, String(pid), "status"), "utf8");
    const stat = fs.readFileSync(path.join(procRoot, String(pid), "stat"), "utf8");
    const tgid = Number((status.match(/^Tgid:\s*(\d+)/m) || [])[1]);
    const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] || null; // field 22, starttime
    return { tgid, start };
  } catch {
    return null;
  }
}

export async function withLock(dataDir, name, fn, { staleMs = 30 * 60 * 1000, procRoot = PROC } = {}) {
  const file = path.join(dataDir, `${name}.lock`);
  if (held.has(file)) return { skipped: true, reason: "busy" };
  held.add(file);
  try {
    const fd = acquireFile(file, staleMs, procRoot);
    if (fd === null) return { skipped: true, reason: "locked" };
    try {
      return await fn();
    } finally {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(file); } catch {}
    }
  } finally {
    held.delete(file);
  }
}

function acquireFile(file, staleMs, procRoot) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let i = 0; i < 3; i++) {
    try {
      const fd = fs.openSync(file, "wx", 0o600);
      const me = procIdentity(process.pid, procRoot);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), ...(me?.start ? { start: me.start } : {}) }));
      return fd;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let age;
      try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { continue; }
      // A lock left by a process that is gone (host restarted mid-run) is taken over at once.
      // Our own pid with no in-process hold means a previous host that reused the pid (containers).
      if (age <= staleMs && ownerAlive(file, procRoot)) return null;
      try { fs.unlinkSync(file); } catch {}
    }
  }
  return null;
}

function ownerAlive(file, procRoot) {
  let pid, start;
  try { ({ pid, start } = JSON.parse(fs.readFileSync(file, "utf8"))); pid = Number(pid); } catch { return true; }
  if (!Number.isInteger(pid) || pid <= 0) return true;
  if (pid === process.pid) return false;
  // After a container restart the owner's number can come back as someone else: a thread
  // of the new novadesk (a live pid to kill(0)), or another process. Neither holds our lock.
  const who = procIdentity(pid, procRoot);
  if (who && (who.tgid !== pid || (start && who.start && String(start) !== who.start))) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
