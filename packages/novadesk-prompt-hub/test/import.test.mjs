import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { buildBackup, mergeBackupState, parseBackup } from "../lib/backup.mjs";
import { PromptStore } from "../lib/store.mjs";
import { bulkState, cleanup, sample, tempDir } from "./helpers.mjs";

function prompt(overrides = {}) {
  return {
    id: "p1",
    title: "导入的提示词",
    body: "第一行\n\n  保留空格",
    categoryId: null,
    tags: ["导入"],
    favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

function backup(overrides = {}) {
  return {
    schemaVersion: 1,
    categories: [],
    prompts: [],
    ...overrides,
  };
}

test("有效备份被接受，正文原样保留", () => {
  const parsed = parseBackup(backup({ prompts: [prompt()] }));
  assert.equal(parsed.prompts[0].body, "第一行\n\n  保留空格");
  assert.deepEqual(parsed.prompts[0].tags, ["导入"]);
});

test("无效备份被拒绝", () => {
  assert.throws(() => parseBackup(null), (error) => error.code === "invalid_backup");
  assert.throws(
    () => parseBackup({ schemaVersion: 2, categories: [], prompts: [] }),
    (error) => error.code === "unsupported_version",
  );
  assert.throws(
    () => parseBackup({ schemaVersion: 1, prompts: [] }),
    (error) => error.code === "invalid_backup",
  );
  assert.throws(
    () => parseBackup(backup({ prompts: [prompt(), prompt()] })),
    (error) => error.code === "invalid_backup",
  );
  assert.throws(
    () => parseBackup(backup({ categories: [{ id: "c1", name: "A" }, { id: "c1", name: "B" }] })),
    (error) => error.code === "invalid_backup",
  );
  assert.throws(
    () => parseBackup(backup({ prompts: [prompt({ categoryId: "missing" })] })),
    (error) => error.code === "invalid_backup",
  );
  assert.throws(
    () => parseBackup(backup({ prompts: [prompt({ body: "   " })] })),
    (error) => error.code === "invalid_backup",
  );
  assert.throws(
    () => parseBackup(backup({ prompts: [prompt({ createdAt: "not a date" })] })),
    (error) => error.code === "invalid_backup",
  );
});

test("合并按 id 跳过已有提示词，分类按名称匹配，id 冲突时重映射", () => {
  const local = {
    schemaVersion: 1,
    categories: [{ id: "c1", name: "工作" }],
    prompts: [prompt({ id: "p-existing", title: "本地已有" })],
  };
  const incoming = {
    schemaVersion: 1,
    categories: [
      { id: "c1", name: "生活" },
      { id: "c2", name: "工作" },
    ],
    prompts: [
      prompt({ id: "p-existing", title: "备份里的同名记录" }),
      prompt({ id: "p-new", title: "新记录", categoryId: "c1" }),
    ],
  };

  const { state, summary } = mergeBackupState(local, incoming);
  assert.deepEqual(summary, {
    promptsAdded: 1,
    promptsSkipped: 1,
    categoriesAdded: 1,
    categoriesReused: 1,
  });
  const life = state.categories.find((category) => category.name === "生活");
  assert.ok(life);
  assert.notEqual(life.id, "c1");
  assert.equal(state.prompts.find((entry) => entry.id === "p-new").categoryId, life.id);
  assert.equal(
    state.prompts.find((entry) => entry.id === "p-existing").title,
    "本地已有",
  );
});

test("重复导入同一备份不会重复新增", () => {
  const incoming = {
    schemaVersion: 1,
    categories: [{ id: "c1", name: "工作" }],
    prompts: [prompt({ id: "p1", categoryId: "c1" })],
  };
  const first = mergeBackupState({ schemaVersion: 1, categories: [], prompts: [] }, incoming);
  assert.equal(first.summary.promptsAdded, 1);
  const second = mergeBackupState(first.state, incoming);
  assert.equal(second.summary.promptsAdded, 0);
  assert.equal(second.summary.promptsSkipped, 1);
  assert.equal(second.state.prompts.length, 1);
});

test("坏备份不会改动已存储的数据", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const store = new PromptStore({ dir });
  await store.createPrompt(sample());
  const before = await fs.readFile(path.join(dir, "prompts.json"), "utf8");

  const bad = backup({ prompts: [prompt({ categoryId: "missing" })] });
  assert.throws(() => parseBackup(bad), (error) => error.code === "invalid_backup");
  assert.equal(await fs.readFile(path.join(dir, "prompts.json"), "utf8"), before);
  assert.equal((await store.state()).prompts.length, 1);
});

test("300 条记录导出、校验并合并到空库", async (t) => {
  const sourceDir = await tempDir();
  const targetDir = await tempDir();
  t.after(() => Promise.all([cleanup(sourceDir), cleanup(targetDir)]));

  const original = bulkState(300);
  await fs.writeFile(path.join(sourceDir, "prompts.json"), JSON.stringify(original, null, 2), "utf8");
  const source = new PromptStore({ dir: sourceDir });
  const snapshot = buildBackup(await source.state());
  const parsed = parseBackup(JSON.parse(JSON.stringify(snapshot)));
  assert.equal(parsed.prompts.length, 300);
  assert.equal(parsed.prompts[149].body, original.prompts[149].body);

  const target = new PromptStore({ dir: targetDir });
  const summary = await target.mergeBackup(parsed);
  assert.equal(summary.promptsAdded, 300);
  assert.equal(summary.promptsSkipped, 0);
  assert.equal(summary.categoriesAdded, 5);

  const restored = await new PromptStore({ dir: targetDir }).state();
  assert.equal(restored.prompts.length, 300);
  assert.equal(restored.prompts[149].body, original.prompts[149].body);

  const again = await target.mergeBackup(parsed);
  assert.equal(again.promptsAdded, 0);
  assert.equal(again.promptsSkipped, 300);
  assert.equal((await target.state()).prompts.length, 300);
});
