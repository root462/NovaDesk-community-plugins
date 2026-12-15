import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PreferencesStore } from "../lib/preferences.mjs";
import { cleanup, tempDir } from "./helpers.mjs";

test("主题偏好默认跟随，可保存浅色/深色并清除", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const store = new PreferencesStore({ dir });

  assert.deepEqual(await store.get(), { theme: null });
  assert.deepEqual(await store.set("dark"), { theme: "dark" });
  assert.deepEqual(await store.get(), { theme: "dark" });
  const file = JSON.parse(await fs.readFile(store.filePath, "utf8"));
  assert.deepEqual(file, { schemaVersion: 1, theme: "dark" });

  const reopened = new PreferencesStore({ dir });
  assert.deepEqual(await reopened.get(), { theme: "dark" });
  assert.deepEqual(await reopened.set(null), { theme: null });
  assert.deepEqual(await store.get(), { theme: null });
  assert.deepEqual(await store.set("light"), { theme: "light" });
});

test("主题偏好只接受 null、light、dark", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const store = new PreferencesStore({ dir });
  for (const value of ["sepia", "system", true, 0, [], {}]) {
    await assert.rejects(
      store.set(value),
      (error) => error.code === "invalid_theme" && error.status === 400,
      String(value),
    );
  }
  assert.deepEqual(await store.get(), { theme: null });
});

test("损坏、未知版本或非法值的偏好文件不会被当成有效设置", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const file = path.join(dir, "preferences.json");
  await fs.mkdir(dir, { recursive: true });

  await fs.writeFile(file, "{ broken", "utf8");
  await assert.rejects(
    new PreferencesStore({ dir }).get(),
    (error) => error.code === "preferences_corrupt",
  );
  assert.equal(await fs.readFile(file, "utf8"), "{ broken");

  await fs.writeFile(file, JSON.stringify({ schemaVersion: 2, theme: "dark" }), "utf8");
  await assert.rejects(
    new PreferencesStore({ dir }).get(),
    (error) => error.code === "preferences_version",
  );

  await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, theme: "sepia" }), "utf8");
  await assert.rejects(
    new PreferencesStore({ dir }).get(),
    (error) => error.code === "preferences_corrupt",
  );

  // A hand-written file without schemaVersion/theme still means "follow".
  await fs.writeFile(file, JSON.stringify({}), "utf8");
  assert.deepEqual(await new PreferencesStore({ dir }).get(), { theme: null });
});

test("损坏或未知版本的偏好文件不会被普通写入覆盖", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const file = path.join(dir, "preferences.json");
  await fs.mkdir(dir, { recursive: true });
  const store = new PreferencesStore({ dir });

  const cases = [
    ["{ broken", "preferences_corrupt"],
    [JSON.stringify({ schemaVersion: 2, theme: "dark" }), "preferences_version"],
  ];
  for (const [content, code] of cases) {
    await fs.writeFile(file, content, "utf8");
    for (const theme of ["light", null]) {
      await assert.rejects(
        store.set(theme),
        (error) => error.code === code,
        `${code} / ${String(theme)}`,
      );
      assert.equal(await fs.readFile(file, "utf8"), content);
    }
  }
});

test("写入失败返回错误并保留旧偏好", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("以 root 运行时无法用权限位模拟写入失败");
    return;
  }
  const dir = await tempDir();
  t.after(async () => {
    await fs.chmod(dir, 0o700).catch(() => {});
    await cleanup(dir);
  });
  const store = new PreferencesStore({ dir });
  await store.set("dark");
  const before = await fs.readFile(store.filePath, "utf8");
  await fs.chmod(dir, 0o500);
  await assert.rejects(
    store.set("light"),
    (error) => error.code === "preferences_write_failed" && error.status === 500,
  );
  await fs.chmod(dir, 0o700);
  assert.equal(await fs.readFile(store.filePath, "utf8"), before);
  assert.deepEqual(await store.get(), { theme: "dark" });
});

test("同一实例的快速写入按调用顺序落盘", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const store = new PreferencesStore({ dir });
  await Promise.all([store.set("dark"), store.set("light"), store.set("dark")]);
  assert.deepEqual(await store.get(), { theme: "dark" });
  const files = await fs.readdir(dir);
  assert.deepEqual(files, ["preferences.json"]);
});
