import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PromptStore } from "../lib/store.mjs";
import { bulkState, cleanup, sample, tempDir } from "./helpers.mjs";

test("创建提示词，正文按原样保存，重新打开后仍在", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));

  const body = "中文第一行\n\n  保留前导空格\n\tTab\n- [ ] Markdown  \r\n结束";
  const store = new PromptStore({ dir });
  const created = await store.createPrompt(sample({ title: "  标题  ", body }));
  assert.equal(created.title, "标题");
  assert.equal(created.body, body);

  const reopened = new PromptStore({ dir });
  const state = await reopened.state();
  assert.equal(state.prompts.length, 1);
  assert.equal(state.prompts[0].body, body);
  assert.equal(state.prompts[0].title, "标题");
  assert.match(state.prompts[0].createdAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("只改元数据时，未编辑的正文不被改写", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));

  const body = "行一\r\n行二\r\n  三";
  const store = new PromptStore({ dir });
  const created = await store.createPrompt(sample({ body }));
  const updated = await store.updatePrompt(created.id, { title: "新标题", favorite: true });
  assert.equal(updated.body, body);
  assert.equal(updated.favorite, true);
  assert.notEqual(updated.updatedAt, created.updatedAt);

  const state = await new PromptStore({ dir }).state();
  assert.equal(state.prompts[0].body, body);
});

test("允许同名提示词，使用稳定 id 更新和删除", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));

  const store = new PromptStore({ dir });
  const first = await store.createPrompt(sample({ title: "同名" }));
  const second = await store.createPrompt(sample({ title: "同名" }));
  assert.notEqual(first.id, second.id);

  await store.updatePrompt(second.id, { body: "只改第二条" });
  let state = await store.state();
  assert.equal(state.prompts.find((prompt) => prompt.id === first.id).body, sample().body);
  assert.equal(state.prompts.find((prompt) => prompt.id === second.id).body, "只改第二条");

  await store.deletePrompt(first.id);
  state = await store.state();
  assert.deepEqual(state.prompts.map((prompt) => prompt.id), [second.id]);
});

test("并发写入串行落盘，不丢记录", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));

  const store = new PromptStore({ dir });
  const created = await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      store.createPrompt({ title: `并发 ${index}`, body: `正文 ${index}` }),
    ),
  );
  assert.equal(new Set(created.map((prompt) => prompt.id)).size, 40);

  const state = await new PromptStore({ dir }).state();
  assert.equal(state.prompts.length, 40);
  assert.equal(new Set(state.prompts.map((prompt) => prompt.id)).size, 40);
});

test("分类新增、重命名、删除；删除后提示词归入未分类", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));

  const store = new PromptStore({ dir });
  const work = await store.createCategory("工作");
  const prompt = await store.createPrompt(sample({ categoryId: work.id }));

  await assert.rejects(store.createCategory("工作"), (error) => error.code === "duplicate_category");

  const renamed = await store.renameCategory(work.id, "项目");
  assert.equal(renamed.name, "项目");

  const result = await store.deleteCategory(work.id);
  assert.equal(result.affected, 1);
  const state = await store.state();
  assert.equal(state.categories.length, 0);
  assert.equal(state.prompts.find((entry) => entry.id === prompt.id).categoryId, null);
});

test("编辑目标已被修改时报告冲突，并带回当前记录", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));

  const store = new PromptStore({ dir });
  const prompt = await store.createPrompt(sample());
  const stale = prompt.updatedAt;
  await store.updatePrompt(prompt.id, { title: "第一次修改" });

  await assert.rejects(
    store.updatePrompt(prompt.id, { title: "第二次修改", expectedUpdatedAt: stale }),
    (error) => {
      assert.equal(error.code, "conflict");
      assert.equal(error.current.title, "第一次修改");
      return true;
    },
  );
  const state = await store.state();
  assert.equal(state.prompts[0].title, "第一次修改");
});

test("损坏的 JSON 或未知版本不会被覆盖", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const file = path.join(dir, "prompts.json");

  await fs.writeFile(file, "{ not json", "utf8");
  const corrupt = new PromptStore({ dir });
  await assert.rejects(corrupt.state(), (error) => error.code === "data_corrupt");
  await assert.rejects(corrupt.createPrompt(sample()), (error) => error.code === "data_corrupt");
  assert.equal(await fs.readFile(file, "utf8"), "{ not json");

  const unknown = JSON.stringify({ schemaVersion: 99, categories: [], prompts: [] });
  await fs.writeFile(file, unknown, "utf8");
  const future = new PromptStore({ dir });
  await assert.rejects(future.state(), (error) => error.code === "data_invalid");
  assert.equal(await fs.readFile(file, "utf8"), unknown);
});

test("写入失败时保留原文件", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("以 root 运行时无法用权限位模拟写入失败");
    return;
  }
  const dir = await tempDir();
  t.after(async () => {
    await fs.chmod(dir, 0o700).catch(() => {});
    await cleanup(dir);
  });

  const store = new PromptStore({ dir });
  await store.createPrompt(sample());
  const before = await fs.readFile(path.join(dir, "prompts.json"), "utf8");

  await fs.chmod(dir, 0o500);
  await assert.rejects(
    store.createPrompt(sample({ title: "写不进去" })),
    (error) => error.code === "storage_write_failed",
  );
  await fs.chmod(dir, 0o700);
  assert.equal(await fs.readFile(path.join(dir, "prompts.json"), "utf8"), before);
  assert.equal((await store.state()).prompts.length, 1);
});

test("300 条记录可加载并保留正文", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const state = bulkState(300);
  await fs.writeFile(path.join(dir, "prompts.json"), JSON.stringify(state, null, 2), "utf8");

  const store = new PromptStore({ dir });
  const loaded = await store.state();
  assert.equal(loaded.prompts.length, 300);
  assert.equal(loaded.categories.length, 5);
  assert.equal(loaded.prompts[149].body, state.prompts[149].body);
});
