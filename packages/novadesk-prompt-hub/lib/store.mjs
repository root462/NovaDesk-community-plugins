// The prompt store: one versioned JSON file, read before every change and
// written whole through a temporary file. A per-process queue serializes
// calls, and a lock file in the data directory coordinates separate store
// instances and separate processes (the dev entry, a host reload, or two
// NovaDesk windows). The state is re-read while holding the lock, so a stale
// in-memory copy can never overwrite a record another writer just saved.
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { mergeBackupState } from "./backup.mjs";
import { AppError, invalidInput } from "./errors.mjs";
import {
  SCHEMA_VERSION,
  buildPrompt,
  cleanBody,
  cleanCategoryId,
  cleanCategoryName,
  cleanTags,
  cleanTitle,
  clone,
  emptyState,
  nextTimestamp,
  normalizeName,
  validateState,
} from "./model.mjs";

const DATA_FILE = "prompts.json";
const LOCK_TIMEOUT_MS = 10_000;
const LOCK_STALE_MS = 2 * 60_000;
const LOCK_RETRY_MS = 25;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class PromptStore {
  #dir;
  #file;
  #backupFile;
  #lockFile;
  #queue = Promise.resolve();
  #lockTimeoutMs;
  #lockStaleMs;
  #lockRetryMs;

  constructor({
    dir,
    fileName = DATA_FILE,
    lockTimeoutMs = LOCK_TIMEOUT_MS,
    lockStaleMs = LOCK_STALE_MS,
    lockRetryMs = LOCK_RETRY_MS,
  }) {
    if (!dir) throw new Error("PromptStore needs a directory");
    this.#dir = path.resolve(dir);
    this.#file = path.join(this.#dir, fileName);
    const stem = fileName.replace(/\.json$/i, "");
    this.#backupFile = path.join(this.#dir, `${stem}.json.bak`);
    this.#lockFile = path.join(this.#dir, `${stem}.json.lock`);
    this.#lockTimeoutMs = lockTimeoutMs;
    this.#lockStaleMs = lockStaleMs;
    this.#lockRetryMs = lockRetryMs;
  }

  get dataDir() {
    return this.#dir;
  }

  get filePath() {
    return this.#file;
  }

  // A snapshot safe to hand to the API layer. The file is read fresh so a
  // second window or process sees what was just written.
  async state() {
    return this.#enqueue(() => this.#readState());
  }

  async createPrompt(input) {
    return this.#mutate((state) => {
      const now = new Date().toISOString();
      const prompt = buildPrompt(input, state, now);
      state.prompts.push(prompt);
      return { changed: true, value: clone(prompt) };
    });
  }

  async updatePrompt(id, patch) {
    const promptId = String(id || "");
    if (!patch || typeof patch !== "object") throw invalidInput("请求内容必须是对象");
    return this.#mutate((state) => {
      const index = state.prompts.findIndex((prompt) => prompt.id === promptId);
      if (index < 0) throw new AppError("not_found", "提示词不存在", 404);
      const current = state.prompts[index];
      if (patch.expectedUpdatedAt && patch.expectedUpdatedAt !== current.updatedAt) {
        throw new AppError("conflict", "该提示词已在别处修改，请刷新后再试", 409, {
          current: clone(current),
        });
      }

      const next = { ...current };
      let changed = false;
      if (Object.prototype.hasOwnProperty.call(patch, "title")) {
        const title = cleanTitle(patch.title);
        if (title !== next.title) {
          next.title = title;
          changed = true;
        }
      }
      // A body that was not edited is left out of the request entirely,
      // so a textarea's newline normalization cannot rewrite it.
      if (Object.prototype.hasOwnProperty.call(patch, "body")) {
        const body = cleanBody(patch.body);
        if (body !== next.body) {
          next.body = body;
          changed = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, "categoryId")) {
        const categoryId = cleanCategoryId(patch.categoryId, state.categories);
        if (categoryId !== next.categoryId) {
          next.categoryId = categoryId;
          changed = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, "tags")) {
        const tags = cleanTags(patch.tags);
        if (JSON.stringify(tags) !== JSON.stringify(next.tags)) {
          next.tags = tags;
          changed = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, "favorite")) {
        if (typeof patch.favorite !== "boolean") throw invalidInput("favorite 必须是布尔值");
        if (patch.favorite !== next.favorite) {
          next.favorite = patch.favorite;
          changed = true;
        }
      }

      if (!changed) return { changed: false, value: clone(current) };
      next.updatedAt = nextTimestamp(current.updatedAt);
      state.prompts[index] = next;
      return { changed: true, value: clone(next) };
    });
  }

  async deletePrompt(id) {
    const promptId = String(id || "");
    return this.#mutate((state) => {
      const index = state.prompts.findIndex((prompt) => prompt.id === promptId);
      if (index < 0) throw new AppError("not_found", "提示词不存在", 404);
      const [removed] = state.prompts.splice(index, 1);
      return { changed: true, value: clone(removed) };
    });
  }

  async createCategory(name) {
    return this.#mutate((state) => {
      const clean = cleanCategoryName(name);
      const normalized = normalizeName(clean);
      if (state.categories.some((category) => normalizeName(category.name) === normalized)) {
        throw new AppError("duplicate_category", `分类「${clean}」已存在`, 409);
      }
      const category = { id: randomUUID(), name: clean };
      state.categories.push(category);
      return { changed: true, value: clone(category) };
    });
  }

  async renameCategory(id, name) {
    const categoryId = String(id || "");
    return this.#mutate((state) => {
      const category = state.categories.find((candidate) => candidate.id === categoryId);
      if (!category) throw new AppError("not_found", "分类不存在", 404);
      const clean = cleanCategoryName(name);
      const normalized = normalizeName(clean);
      if (
        state.categories.some(
          (candidate) => candidate.id !== categoryId && normalizeName(candidate.name) === normalized,
        )
      ) {
        throw new AppError("duplicate_category", `分类「${clean}」已存在`, 409);
      }
      if (category.name === clean) return { changed: false, value: clone(category) };
      category.name = clean;
      return { changed: true, value: clone(category) };
    });
  }

  // Deleting a category keeps its prompts: they become uncategorized.
  async deleteCategory(id) {
    const categoryId = String(id || "");
    return this.#mutate((state) => {
      const index = state.categories.findIndex((category) => category.id === categoryId);
      if (index < 0) throw new AppError("not_found", "分类不存在", 404);
      const [removed] = state.categories.splice(index, 1);
      let affected = 0;
      for (const prompt of state.prompts) {
        if (prompt.categoryId === categoryId) {
          prompt.categoryId = null;
          prompt.updatedAt = nextTimestamp(prompt.updatedAt);
          affected += 1;
        }
      }
      return { changed: true, value: { removed: clone(removed), affected } };
    });
  }

  // Merge a validated backup. The whole merged state is written only
  // after every record has been accepted and the final totals validate.
  async mergeBackup(backup) {
    return this.#mutate((state) => {
      const merged = mergeBackupState(state, backup);
      const changed = merged.summary.promptsAdded > 0 || merged.summary.categoriesAdded > 0;
      if (!changed) return { changed: false, value: merged.summary };
      return { changed: true, value: merged.summary, next: merged.state };
    });
  }

  // Write a fresh snapshot without changing what is stored.
  async writeSnapshot(snapshot) {
    await this.#enqueue(() =>
      this.#withLock(async () => {
        await this.#write(snapshot);
      }),
    );
  }

  #enqueue(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  #mutate(change) {
    return this.#enqueue(() =>
      this.#withLock(async () => {
        const state = await this.#readState();
        const draft = clone(state);
        const result = await change(draft);
        if (result.changed) {
          await this.#write(result.next ?? draft);
        }
        return result.value;
      }),
    );
  }

  async #withLock(task) {
    const release = await this.#acquireLock();
    try {
      return await task();
    } finally {
      await release();
    }
  }

  async #acquireLock() {
    try {
      await fs.mkdir(this.#dir, { recursive: true, mode: 0o700 });
    } catch (error) {
      throw new AppError("storage_write_failed", `保存失败：${error.message}`, 500);
    }
    const deadline = Date.now() + this.#lockTimeoutMs;
    for (;;) {
      try {
        const handle = await fs.open(this.#lockFile, "wx", 0o600);
        try {
          await handle.writeFile(
            JSON.stringify({ pid: process.pid, at: new Date().toISOString() }),
            "utf8",
          );
        } catch {
          // The lock exists; its contents are diagnostic only.
        }
        await handle.close().catch(() => {});
        let released = false;
        return async () => {
          if (released) return;
          released = true;
          await fs.rm(this.#lockFile, { force: true }).catch(() => {});
        };
      } catch (error) {
        if (error.code !== "EEXIST") {
          // A read-only directory cannot hold the lock or the data file;
          // report it as a save failure and leave the original untouched.
          if (["EACCES", "EPERM", "EROFS"].includes(error.code)) {
            throw new AppError("storage_write_failed", `保存失败：${error.message}`, 500);
          }
          throw new AppError("storage_lock_failed", `无法创建写入锁：${error.message}`, 500);
        }
        await this.#clearStaleLock();
        if (Date.now() >= deadline) {
          throw new AppError(
            "storage_busy",
            "另一个窗口或进程正在保存，请稍后重试",
            503,
          );
        }
        await delay(this.#lockRetryMs + Math.floor(Math.random() * 20));
      }
    }
  }

  async #clearStaleLock() {
    try {
      const stat = await fs.stat(this.#lockFile);
      if (Date.now() - stat.mtimeMs > this.#lockStaleMs) {
        await fs.rm(this.#lockFile, { force: true });
      }
    } catch {
      // The lock disappeared between the open and this check.
    }
  }

  async #readState() {
    let raw;
    try {
      raw = await fs.readFile(this.#file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return emptyState();
      throw new AppError(
        "storage_unreadable",
        `无法读取数据文件（${this.#file}）：${error.message}`,
        500,
      );
    }

    let parsed;
    try {
      parsed = JSON.parse(raw.replace(/^﻿/, ""));
    } catch {
      throw new AppError(
        "data_corrupt",
        `数据文件不是有效的 JSON（${this.#file}）。为避免覆盖，已停止读写；请先备份并修复该文件。`,
        500,
      );
    }
    try {
      validateState(parsed);
    } catch (error) {
      throw new AppError(
        "data_invalid",
        `数据文件格式不正确：${error.message}。为避免覆盖，已停止读写；请先备份并修复该文件。`,
        500,
      );
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      categories: parsed.categories,
      // Records written by hand may leave these out; the rest of the app
      // can then rely on them being present.
      prompts: parsed.prompts.map((prompt) => ({
        ...prompt,
        categoryId: prompt.categoryId ?? null,
        tags: Array.isArray(prompt.tags) ? prompt.tags : [],
      })),
    };
  }

  async #write(next) {
    // Validate the final state before touching the disk. Without this a
    // write could succeed and leave a file that the next read rejects.
    try {
      validateState(next);
    } catch (error) {
      throw new AppError("storage_limit", `无法保存：${error.message}`, 409);
    }

    const data = JSON.stringify(next, null, 2) + "\n";
    const temp = path.join(
      this.#dir,
      `.prompts.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
    );
    let handle = null;
    try {
      await fs.mkdir(this.#dir, { recursive: true, mode: 0o700 });
      handle = await fs.open(temp, "wx", 0o600);
      await handle.writeFile(data, "utf8");
      try {
        await handle.sync();
      } catch {
        // Not every runtime implements FileHandle.sync; the rename below
        // still makes the new file visible as a whole.
      }
      await handle.close();
      handle = null;
      // Keep the previous version beside the file. A failure to do so is
      // a failure to save: the original stays as it was.
      await fs.copyFile(this.#file, this.#backupFile).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      await fs.rename(temp, this.#file);
      await this.#syncDir();
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await fs.rm(temp, { force: true }).catch(() => {});
      if (error instanceof AppError) throw error;
      throw new AppError("storage_write_failed", `保存失败：${error.message}`, 500);
    }
  }

  async #syncDir() {
    let handle = null;
    try {
      handle = await fs.open(this.#dir, "r");
      await handle.sync();
    } catch {
      // Not every platform lets a directory be opened and synced; the
      // rename above has already made the new file visible.
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }
}
