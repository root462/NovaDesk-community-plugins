import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function tempDir(prefix = "prompt-hub-test-") {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function cleanup(dir) {
  await fs.rm(dir, { recursive: true, force: true });
}

export function sample(overrides = {}) {
  return {
    title: "示例提示词",
    body: "第一行\n\n  保留空格 **Markdown**\n第二行",
    categoryId: null,
    tags: ["写作"],
    favorite: false,
    ...overrides,
  };
}

// A valid state with `count` prompts, written straight to the data file so
// a test can start from a large library without 300 round trips.
export function bulkState(count = 300) {
  const categories = Array.from({ length: 5 }, (_, index) => ({
    id: `category-${index + 1}`,
    name: `分类 ${index + 1}`,
  }));
  const prompts = Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, "0");
    const category = categories[index % categories.length];
    return {
      id: `prompt-${number}`,
      title: `提示词 ${number}`,
      body: `第 ${index + 1} 条正文\n\n关键词 ${index % 7}\n**Markdown** 保留`,
      categoryId: category.id,
      tags: [`标签${index % 4}`, index % 2 === 0 ? "常用" : "备用"],
      favorite: index % 10 === 0,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 0, 2, 0, 0, index)).toISOString(),
    };
  });
  return { schemaVersion: 1, categories, prompts };
}
