import { closeSync, openSync, statSync, unlinkSync } from 'node:fs';
import { dlopen, ptr } from 'bun:ffi';

let native;
function lockHandle(file) {
  if (process.platform === 'win32') {
    native ??= dlopen('kernel32.dll', {
      CreateFileW: { args: ['ptr','u32','u32','ptr','u32','u32','ptr'], returns: 'i64' },
      LockFileEx: { args: ['i64','u32','u32','u32','u32','ptr'], returns: 'i32' },
      CloseHandle: { args: ['i64'], returns: 'i32' },
    });
    const filename = Buffer.from(file + '\0', 'utf16le');
    const handle = native.symbols.CreateFileW(ptr(filename), 0xc0000000, 3, null, 4, 0x80, null);
    if (handle === -1n) throw Error('无法打开 NovaDesk 文件锁');
    const overlapped = new Uint8Array(32);
    return { tryLock: () => native.symbols.LockFileEx(handle, 3, 0, 1, 0, ptr(overlapped)), close: () => native.symbols.CloseHandle(handle) };
  }
  native ??= dlopen(process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6', {
    flock: { args: ['i32','i32'], returns: 'i32' },
  });
  const fd = openSync(file, 'a+', 0o600);
  return { tryLock: () => native.symbols.flock(fd, 6) === 0, close: () => closeSync(fd) };
}

export async function withHostLock(file, auth, change) {
  const lock = file + '.lock';
  const deadline = performance.now() + 1800;
  const handle = auth ? null : lockHandle(lock);
  try {
    do {
      if (handle) {
        if (handle.tryLock()) return await change();
      } else {
        let owned = false;
        try {
          closeSync(openSync(lock, 'wx', 0o600));
          owned = true;
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          // Match the host's ten-second stale age. A live lock stays put.
          try { if (Date.now() - statSync(lock).mtimeMs > 10000) unlinkSync(lock); }
          catch (err) { if (err.code !== 'ENOENT') throw err; }
        }
        if (owned) {
          try { return await change(); } finally { unlinkSync(lock); }
        }
      }
      await Bun.sleep(25);
    } while (performance.now() < deadline);
    throw Error('NovaDesk 正在更新配置，请稍后重试');
  } finally { handle?.close(); }
}
