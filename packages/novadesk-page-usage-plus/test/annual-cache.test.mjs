import assert from "node:assert/strict";
import test from "node:test";
import { createAnnualCache } from "../lib/annual-cache.mjs";

const cacheDir = "/mock-parent/annual-cache";
const namespace = "gateway-session-configuration-a";

const failure = (code) => Object.assign(new Error(code), { code });
const day = (date, input = 5, extra) => ({ date, input, output: 12, cacheRead: 0, ...extra });

function memoryDisk() {
  const files = new Map();
  const directories = new Set();
  const failures = {};
  const operations = [];
  const failIf = (op) => { if (failures[op]) throw failure(failures[op]); };
  const fs = {
    async lstat(path) {
      const file = files.get(path);
      if (file) return { size: file.size ?? Buffer.byteLength(file.text), isFile: () => !file.link, isDirectory: () => false };
      if (directories.has(path)) return { size: 0, isFile: () => false, isDirectory: () => true };
      throw failure("ENOENT");
    },
    async readFile(path) {
      operations.push(["read", path]);
      failIf("read");
      if (!files.has(path)) throw failure("ENOENT");
      return files.get(path).text;
    },
    async mkdir(path, options) {
      operations.push(["mkdir", path, options]);
      failIf("mkdir");
      if (directories.has(path) || files.has(path)) throw failure("EEXIST");
      directories.add(path);
    },
    async open(path, flags, mode) {
      operations.push(["open", path, flags, mode]);
      failIf("open");
      if (files.has(path)) throw failure("EEXIST");
      const file = { text: "", mode };
      files.set(path, file);
      return {
        async writeFile(text) { file.text = text; },
        async close() {},
      };
    },
    async rename(from, to) {
      operations.push(["rename", from, to]);
      failIf("rename");
      files.set(to, files.get(from));
      files.delete(from);
    },
    async unlink(path) { files.delete(path); },
  };
  return { fs, files, directories, operations, failures };
}

test("annual cache stores only valid aggregate rows under a hashed namespace", async () => {
  const disk = memoryDisk();
  const cache = createAnnualCache(cacheDir, disk);
  assert.deepEqual(await cache.read(2024, namespace), []);
  assert.equal(disk.operations.length, 0);
  assert.equal(await cache.write(2024, namespace, [
    day("2024-02-29", 80, { cacheWrite: 5, cacheUnknownCalls: 3, checkedAt: 100, calls: 0, localSessions: true, session: "private-row", model: "private-model" }),
    day("2024-02-28", 9, { cacheRead: null, cacheUnknownCalls: null, localSessions: false, calls: "invalid count" }),
    day("2024-02-30"),
    day("2023-01-01"),
    day("2024-04-31"),
    day("2024-01-03", -1),
    day("2024-01-04", 4.5),
    day("2024-01-05", Number.MAX_SAFE_INTEGER),
  ]), true);

  const expected = [
    day("2024-02-28", 9, { cacheRead: null }),
    day("2024-02-29", 80, { cacheWrite: 5, cacheUnknownCalls: 3, checkedAt: 100 }),
  ];
  assert.deepEqual(await cache.read(2024, namespace), expected);
  assert.deepEqual(await cache.read(2024, "different gateway or permissions"), []);
  assert.deepEqual(await cache.read(2023, namespace), []);
  const [[path, file]] = disk.files.entries();
  assert.match(path, /annual-v2-2024-[0-9a-f]{64}\.json$/);
  assert.doesNotMatch(path + file.text, /gateway-session-configuration|private-row|private-model/);
  assert.deepEqual(JSON.parse(file.text), { version: 2, year: 2024, days: expected });
  assert.equal(file.mode, 0o600);
  assert.deepEqual(disk.operations[0], ["mkdir", cacheDir, { mode: 0o700 }]);
  assert.deepEqual(disk.operations[1].slice(2), ["wx", 0o600]);
  assert.match(disk.operations[1][1], /\.tmp$/);
  assert.deepEqual(disk.operations[2], ["rename", disk.operations[1][1], path]);
});

test("overlapping partial batches merge by date and preserve prior rows", async () => {
  const disk = memoryDisk();
  const first = createAnnualCache(cacheDir, disk);
  const second = createAnnualCache(cacheDir, disk);
  assert.equal(await first.write(2025, namespace, [day("2025-01-01")]), true);
  assert.deepEqual(await Promise.all([
    first.write(2025, namespace, [day("2025-01-02"), day("2025-01-04", 31, { checkedAt: 100 })]),
    second.write(2025, namespace, [day("2025-01-03"), day("2025-01-04", 2, { checkedAt: 90 })]),
  ]), [true, true]);
  assert.deepEqual(await first.read(2025, namespace), [
    day("2025-01-01"), day("2025-01-02"), day("2025-01-03"), day("2025-01-04", 31, { checkedAt: 100 }),
  ]);
  assert.equal(disk.files.size, 1);
});

test("v1 snapshot days survive a partial v2 refresh and stay eligible for revalidation", async () => {
  const disk = memoryDisk();
  const cache = createAnnualCache(cacheDir, disk);
  const legacy = [day("2025-01-01", 0), day("2025-01-02", 0)];
  assert.equal(await cache.write(2025, namespace, legacy), true);
  const [[currentPath, file]] = disk.files.entries();
  const legacyPath = currentPath.replace("annual-v2-", "annual-v1-");
  disk.files.set(legacyPath, { ...file, text: JSON.stringify({ version: 1, year: 2025, days: legacy }) });
  disk.files.delete(currentPath);

  assert.deepEqual(await cache.read(2025, namespace), legacy);
  const refreshed = day("2025-01-01", 22, { checkedAt: 100 });
  assert.equal(await cache.write(2025, namespace, [refreshed]), true);
  assert.deepEqual(await cache.read(2025, namespace), [refreshed, legacy[1]]);
});

test("ignores stale versions and corrupt, oversized, or non-regular cache files", async () => {
  const disk = memoryDisk();
  const cache = createAnnualCache(cacheDir, disk);
  assert.equal(await cache.write(2025, namespace, [day("2025-01-01")]), true);
  const [[path, current]] = disk.files.entries();

  current.text = "{truncated:";
  assert.deepEqual(await cache.read(2025, namespace), []);
  current.text = JSON.stringify({ version: 0, year: 2025, days: [day("2025-01-01")] });
  assert.deepEqual(await cache.read(2025, namespace), []);
  current.text = JSON.stringify({ version: 2, year: 2025, days: [day("2025-01-02"), day("2025-02-29"), null] });
  assert.deepEqual(await cache.read(2025, namespace), [day("2025-01-02")]);

  const reads = disk.operations.length;
  current.size = 8 * 1024 * 1024;
  assert.deepEqual(await cache.read(2025, namespace), []);
  current.size = undefined;
  current.link = true;
  assert.deepEqual(await cache.read(2025, namespace), []);
  assert.equal(disk.operations.length, reads);

  assert.equal(await cache.write(2025, namespace, [day("2025-01-03")]), true);
  assert.notEqual(disk.files.get(path), current);
  assert.deepEqual(await cache.read(2025, namespace), [day("2025-01-03")]);
});

test("disabled paths, an unmounted parent, and permissions degrade without losing the previous cache", async () => {
  const disk = memoryDisk();
  const disabled = createAnnualCache(undefined, disk);
  const items = [day("2025-01-01")];
  assert.deepEqual(await disabled.read(2025, namespace), []);
  assert.equal(await disabled.write(2025, namespace, items), false);
  assert.equal(disk.operations.length, 0);

  const cache = createAnnualCache(cacheDir, disk);
  disk.failures.mkdir = "ENOENT";
  assert.equal(await cache.write(2025, namespace, items), false);
  assert.deepEqual(disk.operations, [["mkdir", cacheDir, { mode: 0o700 }]]);
  assert.equal(disk.files.size, 0);
  delete disk.failures.mkdir;
  assert.equal(await cache.write(2025, namespace, items), true);
  assert.equal(disk.files.size, 1);

  const newer = [day("2025-01-03")];
  disk.failures.read = "EACCES";
  assert.deepEqual(await cache.read(2025, namespace), []);
  assert.equal(await cache.write(2025, namespace, newer), false);
  delete disk.failures.read;
  assert.deepEqual(await cache.read(2025, namespace), items);

  disk.failures.rename = "EPERM";
  assert.equal(await cache.write(2025, namespace, newer), false);
  assert.equal(disk.files.size, 1);
  assert.deepEqual(await cache.read(2025, namespace), items);
  delete disk.failures.rename;

  assert.equal(await cache.write(2025, namespace, newer), true);
  assert.deepEqual(await cache.read(2025, namespace), [...items, ...newer]);
});
