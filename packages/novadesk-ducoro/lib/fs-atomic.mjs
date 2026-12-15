import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Write a file atomically via a unique sibling temporary file and optional fsync.
 */
export async function writeFileAtomic(
  file,
  body,
  { mode = 0o600, dirMode = 0o700, sync = true, syncDir = false } = {},
) {
  await mkdir(dirname(file), { recursive: true, mode: dirMode });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', mode);
    try {
      await handle.writeFile(body);
      if (sync) await handle.sync();
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temp, file);
        break;
      } catch (error) {
        if (
          process.platform !== 'win32' ||
          !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) ||
          attempt >= 4
        ) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
      }
    }
    if (syncDir && process.platform !== 'win32') {
      try {
        const dir = await open(dirname(file), 'r');
        try {
          await dir.sync();
        } finally {
          await dir.close();
        }
      } catch (error) {
        if (!['EISDIR', 'EINVAL', 'EPERM', 'EACCES', 'EROFS', 'EBADF', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(error?.code)) {
          throw error;
        }
      }
    }
  } finally {
    await unlink(temp).catch(() => {});
  }
}
