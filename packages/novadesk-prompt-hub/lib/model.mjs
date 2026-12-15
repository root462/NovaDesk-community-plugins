// The stored shape and the rules every write goes through. Nothing here
// touches the disk or the network, so the rules can be tested alone.
import { randomUUID } from "node:crypto";
import { AppError, invalidData, invalidInput } from "./errors.mjs";

export const SCHEMA_VERSION = 1;

export const LIMITS = Object.freeze({
  categories: 2000,
  prompts: 20000,
  id: 128,
  title: 500,
  body: 2_000_000,
  tags: 100,
  tag: 100,
  categoryName: 100,
});

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Category names are matched for import and duplicates after NFKC and
// case folding, so "工作 " and "工作" are the same category.
export function normalizeName(value) {
  return String(value).normalize("NFKC").trim().toLowerCase();
}

function requireString(value, field) {
  if (typeof value !== "string") throw invalidInput(`${field}必须是文本`);
  return value;
}

export function cleanId(value, field = "id") {
  const id = requireString(value, field).trim();
  if (!id) throw invalidInput(`${field}不能为空`);
  if (id.length > LIMITS.id) throw invalidInput(`${field}过长`);
  return id;
}

export function cleanTitle(value) {
  const title = requireString(value, "标题").trim();
  if (!title) throw invalidInput("标题不能为空");
  if (title.length > LIMITS.title) throw invalidInput(`标题不能超过 ${LIMITS.title} 个字符`);
  return title;
}

// The body is kept exactly as given: leading spaces, blank lines and
// Markdown are part of the prompt.
export function cleanBody(value) {
  const body = requireString(value, "正文");
  if (!body.trim()) throw invalidInput("正文不能为空");
  if (body.length > LIMITS.body) throw invalidInput("正文过长");
  return body;
}

export function cleanCategoryName(value) {
  const name = requireString(value, "分类名称").trim();
  if (!name) throw invalidInput("分类名称不能为空");
  if (name.length > LIMITS.categoryName) throw invalidInput(`分类名称不能超过 ${LIMITS.categoryName} 个字符`);
  return name;
}

export function cleanTags(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalidInput("标签必须是数组");
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const tag = requireString(raw, "标签").trim();
    if (!tag) continue;
    if (tag.length > LIMITS.tag) throw invalidInput(`单个标签不能超过 ${LIMITS.tag} 个字符`);
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length > LIMITS.tags) throw invalidInput(`标签不能超过 ${LIMITS.tags} 个`);
  }
  return out;
}

export function cleanTimestamp(value, field) {
  const text = requireString(value, field);
  if (!Number.isFinite(Date.parse(text))) throw invalidInput(`${field}不是有效时间`);
  return text;
}

export function cleanCategoryId(value, categories) {
  if (value === undefined || value === null || value === "") return null;
  const id = cleanId(value, "分类 id");
  if (!categories.some((c) => c.id === id)) throw invalidInput("所选分类不存在");
  return id;
}

export function emptyState() {
  return { schemaVersion: SCHEMA_VERSION, categories: [], prompts: [] };
}

// Validate a state read from disk or an import. The caller decides how to
// report a failure; this only says what is wrong.
export function validateState(raw, { source = "数据" } = {}) {
  if (!isObject(raw)) throw invalidData(`${source}不是 JSON 对象`);
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new AppError(
      "unsupported_version",
      `${source}的 schemaVersion 不是 ${SCHEMA_VERSION}`,
      422,
    );
  }
  if (!Array.isArray(raw.categories)) throw invalidData(`${source}缺少 categories 数组`);
  if (!Array.isArray(raw.prompts)) throw invalidData(`${source}缺少 prompts 数组`);
  if (raw.categories.length > LIMITS.categories) throw invalidData(`${source}的分类过多`);
  if (raw.prompts.length > LIMITS.prompts) throw invalidData(`${source}的提示词过多`);

  const categoryIds = new Set();
  const categoryNames = new Set();
  for (const category of raw.categories) {
    if (!isObject(category)) throw invalidData(`${source}中有分类不是对象`);
    const id = cleanId(category.id, "分类 id");
    if (categoryIds.has(id)) throw invalidData(`分类 id 重复：${id}`);
    categoryIds.add(id);
    const name = cleanCategoryName(category.name);
    const normalized = normalizeName(name);
    if (categoryNames.has(normalized)) throw invalidData(`分类名称重复：${name}`);
    categoryNames.add(normalized);
  }

  const promptIds = new Set();
  for (const prompt of raw.prompts) {
    if (!isObject(prompt)) throw invalidData(`${source}中有提示词不是对象`);
    const id = cleanId(prompt.id, "提示词 id");
    if (promptIds.has(id)) throw invalidData(`提示词 id 重复：${id}`);
    promptIds.add(id);
    cleanTitle(prompt.title);
    cleanBody(prompt.body);
    if (prompt.categoryId !== null && prompt.categoryId !== undefined) {
      const categoryId = cleanId(prompt.categoryId, "分类 id");
      if (!categoryIds.has(categoryId)) throw invalidData(`提示词 ${id} 引用了不存在的分类`);
    }
    cleanTags(prompt.tags);
    if (typeof prompt.favorite !== "boolean") throw invalidData(`提示词 ${id} 的 favorite 必须是布尔值`);
    cleanTimestamp(prompt.createdAt, "createdAt");
    cleanTimestamp(prompt.updatedAt, "updatedAt");
  }
  return raw;
}

export function buildPrompt(input, state, now = new Date().toISOString()) {
  if (!isObject(input)) throw invalidInput("请求内容必须是对象");
  return {
    id: randomUUID(),
    title: cleanTitle(input.title),
    body: cleanBody(input.body),
    categoryId: cleanCategoryId(input.categoryId, state.categories),
    tags: cleanTags(input.tags),
    favorite: input.favorite === true,
    createdAt: now,
    updatedAt: now,
  };
}

// Two edits in the same millisecond must still be distinguishable, so a
// later edit always sorts after the one it followed.
export function nextTimestamp(previous) {
  const now = Date.now();
  const before = previous ? Date.parse(previous) : NaN;
  return new Date(Number.isFinite(before) && before >= now ? before + 1 : now).toISOString();
}

export function clone(value) {
  return structuredClone(value);
}
