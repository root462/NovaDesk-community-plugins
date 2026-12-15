import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { bulkState } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Search = require("../app/search.cjs");

const categories = [
  { id: "c1", name: "写作" },
  { id: "c2", name: "编程" },
];

const prompts = [
  {
    id: "p1",
    title: "Hello 世界",
    body: "写一段中文摘要\n保留 Markdown",
    categoryId: "c1",
    tags: ["摘要", "中文"],
    favorite: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
  },
  {
    id: "p2",
    title: "Code review",
    body: "Review this TypeScript function",
    categoryId: "c2",
    tags: ["代码"],
    favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "p3",
    title: "未分类提示",
    body: "没有分类的记录",
    categoryId: null,
    tags: [],
    favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
];

test("标题、正文、分类名和标签都参与搜索", () => {
  assert.deepEqual(Search.filterPrompts(prompts, categories, { query: "hello" }).map((p) => p.id), ["p1"]);
  assert.deepEqual(Search.filterPrompts(prompts, categories, { query: "中文摘要" }).map((p) => p.id), ["p1"]);
  assert.deepEqual(Search.filterPrompts(prompts, categories, { query: "编程" }).map((p) => p.id), ["p2"]);
  assert.deepEqual(Search.filterPrompts(prompts, categories, { query: "代码" }).map((p) => p.id), ["p2"]);
});

test("多个词必须同时匹配，英文忽略大小写，中文支持子串", () => {
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { query: "HELLO 摘要" }).map((p) => p.id),
    ["p1"],
  );
  assert.deepEqual(Search.filterPrompts(prompts, categories, { query: "hello 不存在" }), []);
  assert.deepEqual(Search.filterPrompts(prompts, categories, { query: "中文" }).map((p) => p.id), ["p1"]);
});

test("分类、标签和收藏筛选可叠加", () => {
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { categoryId: "c1" }).map((p) => p.id),
    ["p1"],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { categoryId: false }).map((p) => p.id),
    ["p3"],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { tag: "代码" }).map((p) => p.id),
    ["p2"],
  );
  // A real tag or category id named "all"/"none" is not a sentinel.
  const edgePrompts = [
    { ...prompts[0], id: "edge-tag", tags: ["all"] },
    { ...prompts[1], id: "edge-category", categoryId: "none" },
  ];
  assert.deepEqual(
    Search.filterPrompts(edgePrompts, categories, { tag: "all" }).map((p) => p.id),
    ["edge-tag"],
  );
  assert.deepEqual(
    Search.filterPrompts(edgePrompts, categories, { categoryId: "none" }).map((p) => p.id),
    ["edge-category"],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { favoriteOnly: true }).map((p) => p.id),
    ["p1"],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, {
      query: "review",
      categoryId: "c2",
      tag: "代码",
      favoriteOnly: false,
    }).map((p) => p.id),
    ["p2"],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { query: "hello", categoryId: "c2" }),
    [],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { tags: ["摘要", "中文"] }).map((p) => p.id),
    ["p1"],
  );
  assert.deepEqual(
    Search.filterPrompts(prompts, categories, { tags: ["摘要", "代码"] }),
    [],
  );
});

test("排序按更新时间倒序，时间相同时按 id 稳定排序", () => {
  assert.deepEqual(Search.sortPrompts(prompts).map((p) => p.id), ["p1", "p2", "p3"]);
  const tied = [
    { id: "b", updatedAt: "2026-01-01T00:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "a", updatedAt: "2026-01-01T00:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z" },
  ];
  assert.deepEqual(Search.sortPrompts(tied).map((p) => p.id), ["a", "b"]);
});

test("列表摘要折叠空白，但不改动存储的正文", () => {
  const body = "第一行\n\n   第二行   第三行";
  assert.equal(Search.snippet(body), "第一行 第二行 第三行");
  assert.equal(body, "第一行\n\n   第二行   第三行");
});

test("300 条记录的关键词与组合筛选", () => {
  const state = bulkState(300);
  assert.equal(
    Search.filterPrompts(state.prompts, state.categories, { query: "提示词 150" }).length,
    1,
  );
  assert.equal(
    Search.filterPrompts(state.prompts, state.categories, { query: "第 150 条" }).length,
    1,
  );
  const filtered = Search.filterPrompts(state.prompts, state.categories, {
    categoryId: "category-1",
    tag: "标签0",
    favoriteOnly: true,
  });
  assert.ok(filtered.length > 0);
  for (const prompt of filtered) {
    assert.equal(prompt.categoryId, "category-1");
    assert.ok(prompt.tags.includes("标签0"));
    assert.equal(prompt.favorite, true);
  }
});
