import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withKeyedLock, writeFileAtomic } from "../lib/atomic-file.mjs";

const tempDirs = [];

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-atomic-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("writeFileAtomic creates parent dirs, writes content, and leaves no .tmp files", async () => {
  const root = tempDir();
  const target = join(root, "nested", "dir", "state.json");
  await writeFileAtomic(target, '{"ok":true}\n', { mode: 0o600, dirMode: 0o700 });

  expect(readFileSync(target, "utf8")).toBe('{"ok":true}\n');
  const entries = readdirSync(join(root, "nested", "dir"));
  expect(entries).toEqual(["state.json"]);

  if (process.platform !== "win32") {
    expect(statSync(join(root, "nested", "dir")).mode & 0o777).toBe(0o700);
    expect(statSync(target).mode & 0o777).toBe(0o600);
  }
});

test("writeFileAtomic retries transient EPERM/EACCES/EBUSY renames without ever calling rm/unlink on target", async () => {
  const root = tempDir();
  const target = join(root, "config.json");
  writeFileSync(target, '{"v":1}\n', "utf8");

  const codes = ["EPERM", "EACCES", "EBUSY"];
  let renameAttempts = 0;
  let targetDeleted = false;
  const unlinkedPaths = [];

  await writeFileAtomic(target, '{"v":2}\n', {
    retries: 4,
    baseDelayMs: 1,
    fsOps: {
      mkdir,
      open,
      rename: async (src, dst) => {
        renameAttempts += 1;
        if (renameAttempts <= codes.length) {
          throw Object.assign(new Error(`transient ${codes[renameAttempts - 1]}`), {
            code: codes[renameAttempts - 1],
          });
        }
        return rename(src, dst);
      },
      rm: async (p) => {
        if (p === target) targetDeleted = true;
        throw new Error("rm must not be called on target");
      },
      unlink: async (p) => {
        if (p === target) targetDeleted = true;
        unlinkedPaths.push(p);
        return unlink(p);
      },
    },
  });

  expect(renameAttempts).toBe(4);
  expect(targetDeleted).toBe(false);
  expect(unlinkedPaths).toEqual([]);
  expect(readFileSync(target, "utf8")).toBe('{"v":2}\n');
  expect(readdirSync(root)).toEqual(["config.json"]);
});

test("writeFileAtomic cleans up .tmp file when rename exhausts retries or fails non-retryably", async () => {
  const root = tempDir();
  const target = join(root, "fail.json");
  writeFileSync(target, "original", "utf8");

  let attempts = 0;
  await expect(
    writeFileAtomic(target, "updated", {
      retries: 2,
      baseDelayMs: 1,
      fsOps: {
        mkdir,
        open,
        rename: async () => {
          attempts += 1;
          throw Object.assign(new Error("still locked"), { code: "EBUSY" });
        },
        unlink,
      },
    }),
  ).rejects.toMatchObject({ code: "EBUSY" });

  expect(attempts).toBe(3);
  expect(readFileSync(target, "utf8")).toBe("original");
  expect(readdirSync(root)).toEqual(["fail.json"]);

  // Non-retryable error (e.g. EXDEV) throws immediately without retrying and removes .tmp.
  let nonRetryAttempts = 0;
  await expect(
    writeFileAtomic(target, "updated-2", {
      retries: 5,
      baseDelayMs: 1,
      fsOps: {
        mkdir,
        open,
        rename: async () => {
          nonRetryAttempts += 1;
          throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
        },
        unlink,
      },
    }),
  ).rejects.toMatchObject({ code: "EXDEV" });

  expect(nonRetryAttempts).toBe(1);
  expect(readdirSync(root)).toEqual(["fail.json"]);
});

test("writeFileAtomic never exposes an ENOENT window on an existing target during overwrite", async () => {
  const root = tempDir();
  const target = join(root, "watched.json");
  writeFileSync(target, '{"seq":0}\n', "utf8");

  let sawMissing = false;
  let renameCount = 0;
  await writeFileAtomic(target, '{"seq":1}\n', {
    retries: 3,
    baseDelayMs: 1,
    fsOps: {
      mkdir,
      open,
      rename: async (src, dst) => {
        renameCount += 1;
        if (!existsSync(target)) sawMissing = true;
        if (renameCount === 1) {
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        }
        await rename(src, dst);
        if (!existsSync(target)) sawMissing = true;
      },
      unlink,
    },
  });

  expect(sawMissing).toBe(false);
  expect(readFileSync(target, "utf8")).toBe('{"seq":1}\n');
});

test("withKeyedLock serializes same-key operations, runs distinct keys concurrently, and never stalls after rejection", async () => {
  const order = [];
  let releaseFirst;
  const firstBlocked = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const p1 = withKeyedLock("key-a", async () => {
    order.push("a1-start");
    await firstBlocked;
    order.push("a1-end");
    return "r1";
  });

  const p2 = withKeyedLock("key-a", async () => {
    order.push("a2-fail");
    throw new Error("boom-a2");
  });

  const p3 = withKeyedLock("key-a", async () => {
    order.push("a3-ok");
    return "r3";
  });

  // Different key should not wait for key-a.
  const other = await withKeyedLock("key-b", async () => {
    order.push("b1");
    return "rb";
  });
  expect(other).toBe("rb");
  expect(order).toEqual(["a1-start", "b1"]);

  releaseFirst();
  expect(await p1).toBe("r1");
  await expect(p2).rejects.toThrow("boom-a2");
  expect(await p3).toBe("r3");
  expect(order).toEqual(["a1-start", "b1", "a1-end", "a2-fail", "a3-ok"]);
});
