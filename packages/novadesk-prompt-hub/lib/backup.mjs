// Backup snapshots and the merge that an import performs. Both are pure
// functions over the state, so a bad file can be refused before anything
// is written.
import { randomUUID } from "node:crypto";
import { AppError, invalidData } from "./errors.mjs";
import {
  LIMITS,
  SCHEMA_VERSION,
  cleanBody,
  cleanCategoryName,
  cleanId,
  cleanTags,
  cleanTimestamp,
  cleanTitle,
  clone,
  isObject,
  normalizeName,
  validateState,
} from "./model.mjs";

export function buildBackup(state, now = new Date().toISOString()) {
  return {
    schemaVersion: SCHEMA_VERSION,
    app: "novadesk-prompt-hub",
    exportedAt: now,
    categories: clone(state.categories),
    prompts: clone(state.prompts),
  };
}

// Read a backup without trusting any of it. Missing optional fields get
// the same defaults the UI uses; bodies are never trimmed.
export function parseBackup(raw) {
  if (!isObject(raw)) throw new AppError("invalid_backup", "备份文件不是 JSON 对象", 400);
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new AppError(
      "unsupported_version",
      `不支持的备份版本：${String(raw.schemaVersion)}`,
      422,
    );
  }
  if (!Array.isArray(raw.categories)) throw invalidData("备份缺少 categories 数组", "invalid_backup");
  if (!Array.isArray(raw.prompts)) throw invalidData("备份缺少 prompts 数组", "invalid_backup");
  if (raw.categories.length > LIMITS.categories) throw invalidData("备份中的分类过多", "invalid_backup");
  if (raw.prompts.length > LIMITS.prompts) throw invalidData("备份中的提示词过多", "invalid_backup");

  try {
    const categories = raw.categories.map((category) => {
      if (!isObject(category)) throw invalidData("备份中有分类不是对象", "invalid_backup");
      return {
        id: cleanId(category.id, "分类 id"),
        name: cleanCategoryName(category.name),
      };
    });
    const prompts = raw.prompts.map((prompt) => {
      if (!isObject(prompt)) throw invalidData("备份中有提示词不是对象", "invalid_backup");
      // Missing favorite is an old-backup default; an explicit value must
      // be a real boolean, not a string that would silently become false.
      if (prompt.favorite !== undefined && typeof prompt.favorite !== "boolean") {
        throw invalidData("备份中的 favorite 必须是布尔值", "invalid_backup");
      }
      return {
        id: cleanId(prompt.id, "提示词 id"),
        title: cleanTitle(prompt.title),
        body: cleanBody(prompt.body),
        categoryId:
          prompt.categoryId === undefined || prompt.categoryId === null || prompt.categoryId === ""
            ? null
            : cleanId(prompt.categoryId, "分类 id"),
        tags: cleanTags(prompt.tags),
        favorite: prompt.favorite === true,
        createdAt: cleanTimestamp(prompt.createdAt, "createdAt"),
        updatedAt: cleanTimestamp(prompt.updatedAt, "updatedAt"),
      };
    });

    const state = { schemaVersion: SCHEMA_VERSION, categories, prompts };
    validateState(state, { source: "备份" });
    return state;
  } catch (error) {
    if (error instanceof AppError && (error.code === "invalid_backup" || error.code === "unsupported_version")) {
      throw error;
    }
    throw new AppError("invalid_backup", error.message, 400);
  }
}

// Merge a validated backup into a local state. Prompts are matched by
// stable id and skipped when already present, so importing the same
// backup twice adds nothing. Categories are matched by normalized name;
// an incoming id that would collide with a different local category gets
// a new id, and the prompts that referenced it are remapped.
export function mergeBackupState(local, incoming) {
  const next = clone(local);
  const summary = {
    promptsAdded: 0,
    promptsSkipped: 0,
    categoriesAdded: 0,
    categoriesReused: 0,
  };

  const byName = new Map(next.categories.map((category) => [normalizeName(category.name), category]));
  const incomingToLocal = new Map();
  for (const category of incoming.categories) {
    const normalized = normalizeName(category.name);
    const existing = byName.get(normalized);
    if (existing) {
      incomingToLocal.set(category.id, existing.id);
      summary.categoriesReused += 1;
      continue;
    }
    let id = category.id;
    if (next.categories.some((candidate) => candidate.id === id)) id = randomUUID();
    const added = { id, name: category.name };
    next.categories.push(added);
    byName.set(normalized, added);
    incomingToLocal.set(category.id, id);
    summary.categoriesAdded += 1;
  }

  const knownIds = new Set(next.prompts.map((prompt) => prompt.id));
  for (const prompt of incoming.prompts) {
    if (knownIds.has(prompt.id)) {
      summary.promptsSkipped += 1;
      continue;
    }
    knownIds.add(prompt.id);
    next.prompts.push({
      id: prompt.id,
      title: prompt.title,
      body: prompt.body,
      categoryId: prompt.categoryId ? incomingToLocal.get(prompt.categoryId) ?? null : null,
      tags: [...prompt.tags],
      favorite: prompt.favorite,
      createdAt: prompt.createdAt,
      updatedAt: prompt.updatedAt,
    });
    summary.promptsAdded += 1;
  }

  // The merged totals can exceed limits even when the backup alone was
  // valid. Refuse before the caller shows a confirmation or writes a file
  // that the next load would reject.
  validateState(next, { source: "合并后的数据" });
  return { state: next, summary };
}
