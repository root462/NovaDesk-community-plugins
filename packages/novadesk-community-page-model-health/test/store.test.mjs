import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore, cleanSettings } from "../lib/store.mjs";

test("settings are clamped and persisted across store instances", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "model-health-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createStore(dir);
  await store.saveSettings({ timeoutMs: 1, concurrency: 100, favorites: ["a/1", "a/1"] });
  const loaded = await createStore(dir).settings();
  assert.equal(loaded.timeoutMs, 3000);
  assert.equal(loaded.concurrency, 8);
  assert.deepEqual(loaded.favorites, ["a/1"]);
});

test("history is bounded to twenty newest runs", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "model-health-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createStore(dir);
  for (let i = 0; i < 22; i++) await store.saveRun({ id: String(i) });
  const history = await store.history();
  assert.equal(history.length, 20);
  assert.equal(history[0].id, "21");
  assert.equal(history.at(-1).id, "2");
});

test("settings defaults contain no implicit network behavior", () => {
  const settings = cleanSettings({});
  assert.equal(settings.concurrency, 3);
  assert.equal(settings.timeoutMs, 20000);
  assert.deepEqual(settings.favorites, []);
});
