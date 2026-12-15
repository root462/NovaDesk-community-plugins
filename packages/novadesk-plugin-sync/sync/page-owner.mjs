import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function read(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function unlink(file) {
  try { unlinkSync(file); } catch {}
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// A retiring Bun host can still be streaming for a different plugin. Only a
// replacement under the same NovaDesk process and profile can ask us to yield.
export function pageOwner(profile, port) {
  const dir = path.join(profile, 'plugin-sync');
  const ownerFile = path.join(dir, `page-owner-${port}.json`);
  const pid = process.pid, parent = process.ppid;
  const requestFile = (id) => path.join(dir, `page-handoff-${port}-${id}.json`);
  return {
    request(expires) {
      const owner = read(ownerFile);
      if (!owner || owner.parent !== parent || owner.pid === pid || !alive(owner.pid) || !/^[a-f0-9-]{36}$/.test(owner.id)) return null;
      const file = requestFile(owner.id), id = randomUUID();
      try {
        // Ignore malformed transient reads while the file is being written.
        writeFileSync(file, JSON.stringify({ id, pid, parent, expires }), { mode: 0o600 });
      } catch { return null; }
      return () => { if (read(file)?.id === id) unlink(file); };
    },
    claim(yieldPage, resumePage) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const id = randomUUID();
      const old = read(ownerFile);
      if (/^[a-f0-9-]{36}$/.test(old?.id)) unlink(requestFile(old.id));
      writeFileSync(ownerFile, JSON.stringify({ id, pid, parent }), { mode: 0o600 });
      const requested = requestFile(id);
      let yielding = false;
      const timer = setInterval(() => {
        const next = read(requested);
        const active = next?.parent === parent && next.expires >= Date.now() && alive(next.pid);
        if (active) yieldPage();
        else if (yielding) resumePage();
        yielding = active;
      }, 200);
      timer.unref();
      function release() {
        clearInterval(timer);
        if (read(ownerFile)?.id === id) unlink(ownerFile);
        unlink(requested);
        process.off('exit', release);
      }
      process.once('exit', release);
      return release;
    },
  };
}
