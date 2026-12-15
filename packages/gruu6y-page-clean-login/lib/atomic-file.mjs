import { randomUUID } from "node:crypto";
import { chmod, mkdir, open, rename, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const keyedLocks = new Map();

/**
 * Atomically writes `content` to `filePath` via a unique sibling `.tmp` file
 * and `rename`, retrying transient Windows lock errors (`EPERM`, `EACCES`,
 * `EBUSY`) with backoff and never unlinking `filePath` prior to `rename`.
 */
export async function writeFileAtomic(
  filePath,
  content,
  { mode = 0o600, dirMode = 0o700, retries = 8, baseDelayMs = 15, fsOps } = {},
) {
  const customFs = fsOps && typeof fsOps === "object" ? fsOps : null;
  const ops = {
    mkdir,
    open,
    writeFile,
    rename,
    rm,
    unlink,
    chmod,
    ...(customFs ?? {}),
  };

  const parentDir = dirname(filePath);
  const createdDir = await ops.mkdir(parentDir, { recursive: true, mode: dirMode });
  if (createdDir && dirMode != null && typeof ops.chmod === "function") {
    await ops.chmod(parentDir, dirMode).catch(() => {});
  }

  const temp = join(parentDir, `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  const encoding = typeof content === "string" ? "utf8" : undefined;
  const maxRetries = Number.isInteger(retries) && retries >= 0 ? retries : 8;
  const delayBase = Number.isFinite(baseDelayMs) && baseDelayMs >= 0 ? baseDelayMs : 15;

  let handle;
  let renamed = false;
  try {
    if (!customFs || typeof customFs.open === "function" || typeof customFs.writeFile !== "function") {
      handle = await ops.open(temp, "wx", mode);
      await handle.writeFile(content, encoding);
      if (typeof handle.sync === "function") {
        await handle.sync();
      }
      await handle.close();
      handle = undefined;
    } else {
      await ops.writeFile(temp, content, encoding ? { encoding, mode } : { mode });
    }

    if (mode != null && typeof ops.chmod === "function") {
      await ops.chmod(temp, mode).catch(() => {});
    }

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        await ops.rename(temp, filePath);
        renamed = true;
        break;
      } catch (error) {
        if (!RETRYABLE_RENAME_CODES.has(error?.code) || attempt >= maxRetries) {
          throw error;
        }
        const delayMs = delayBase * Math.min(2 ** attempt, 16);
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }

    if (mode != null && typeof ops.chmod === "function") {
      await ops.chmod(filePath, mode).catch(() => {});
    }
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (!renamed) {
      if (customFs && typeof customFs.unlink !== "function" && typeof customFs.rm === "function") {
        await ops.rm(temp, { force: true }).catch(() => {});
      } else if (typeof ops.unlink === "function") {
        await ops.unlink(temp).catch(() => {});
      }
    }
  }
}

/**
 * Serializes concurrent async operations sharing the same `key` in-process
 * without swallowing rejections or stalling subsequent callers.
 */
export async function withKeyedLock(key, fn) {
  const lockKey = String(key ?? "");
  const previous = keyedLocks.get(lockKey) ?? Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  keyedLocks.set(lockKey, tail);

  try {
    await previous;
    return await fn();
  } finally {
    release();
    if (keyedLocks.get(lockKey) === tail) {
      keyedLocks.delete(lockKey);
    }
  }
}
