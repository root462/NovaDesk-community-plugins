import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';

// The host grants the entry page images from its own package. A versioned,
// advancing image communicates state without connecting the entry to localhost.
export function pageSignal(version) {
  const directory = new URL('../page/.runtime/', import.meta.url);
  const file = new URL(`vane-${version}.gif`, directory);
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  let state, fd, timer, tick = 0;
  function advance() {
    tick = (tick + 1) % 32;
    gif.writeUInt16LE(state + tick, 6);
    writeSync(fd, gif, 6, 2, 6);
  }
  function close() {
    clearInterval(timer);
    if (fd !== undefined) closeSync(fd);
    fd = undefined;
  }
  return next => {
    if (state === next && fd !== undefined) return;
    close();
    state = next;
    const temporary = new URL(`${randomUUID()}.tmp`, directory);
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      fd = openSync(temporary, 'wx+', 0o600);
      gif.writeUInt16LE(state + tick, 6);
      writeSync(fd, gif);
      renameSync(temporary, file);
      timer = setInterval(() => {
        try { advance(); } catch { close(); }
      }, 600);
      timer.unref();
    } catch {
      close();
      try { unlinkSync(temporary); } catch {}
    }
  };
}
