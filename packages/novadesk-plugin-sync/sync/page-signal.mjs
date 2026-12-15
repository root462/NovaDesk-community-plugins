import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

// NovaDesk's desktop iframe may read images from its own package, but cannot
// fetch localhost. An inert one-pixel GIF reports a live owner without
// putting an API key, a profile path or executable code in the public page.
export function publishReady(port, directory = new URL('../page/.runtime/', import.meta.url)) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = new URL(`ready-${port}.gif`, directory);
  const temp = new URL(`${randomUUID()}.tmp`, directory);
  const fd = openSync(temp, 'wx+', 0o600);
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  let tick = 1;
  try {
    writeSync(fd, gif);
    renameSync(temp, file);
  } catch (e) {
    closeSync(fd);
    try { unlinkSync(temp); } catch {}
    throw e;
  }
  // Only the two-byte logical width changes. No temp files, fsyncs or
  // network calls per tick. A stale image after a crash cannot advance.
  const timer = setInterval(() => {
    tick = tick % 255 + 1;
    gif.writeUInt16LE(tick, 6);
    try { writeSync(fd, gif, 6, 2, 6); }
    catch { close(); }
  }, 1500);
  timer.unref();
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    try {
      const ours = fstatSync(fd), current = lstatSync(file);
      if (current.dev === ours.dev && current.ino === ours.ino) unlinkSync(file);
    } catch {} finally { closeSync(fd); }
    process.off('exit', close);
  }
  process.once('exit', close);
  return close;
}
