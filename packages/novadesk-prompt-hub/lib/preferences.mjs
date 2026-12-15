// The plugin's own small preferences file, kept beside prompts.json. It
// deliberately holds only presentation preferences (today: the theme
// override) and never prompt content. A missing file means "follow the
// host"; null is written explicitly when the reader clears an override.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { AppError } from "./errors.mjs";
import { isObject } from "./model.mjs";

const FILE = "preferences.json";
const SCHEMA_VERSION = 1;
const THEMES = new Set(["light", "dark"]);

export function cleanTheme(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !THEMES.has(value)) {
    throw new AppError("invalid_theme", "主题只能是 light、dark 或 null", 400);
  }
  return value;
}

export class PreferencesStore {
  #dir;
  #file;
  #queue = Promise.resolve();

  constructor({ dir, fileName = FILE }) {
    if (!dir) throw new Error("PreferencesStore needs a directory");
    this.#dir = path.resolve(dir);
    this.#file = path.join(this.#dir, fileName);
  }

  get filePath() {
    return this.#file;
  }

  async get() {
    return this.#enqueue(() => this.#read());
  }

  async set(theme) {
    const clean = cleanTheme(theme);
    return this.#enqueue(async () => {
      // Never replace a file we could not read. GET already reports corrupt
      // JSON or an unsupported version; an ordinary PUT must preserve those
      // bytes instead of silently turning them into a valid preference.
      await this.#read();
      await this.#write(clean);
      return { theme: clean };
    });
  }

  #enqueue(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #read() {
    let raw;
    try {
      raw = await fs.readFile(this.#file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return { theme: null };
      throw new AppError(
        "preferences_unreadable",
        `无法读取主题偏好（${this.#file}）：${error.message}`,
        500,
      );
    }

    let parsed;
    try {
      parsed = JSON.parse(raw.replace(/^﻿/, ""));
    } catch {
      throw new AppError(
        "preferences_corrupt",
        `主题偏好文件不是有效的 JSON（${this.#file}）。已保留原文件，当前跟随宿主主题。`,
        500,
      );
    }
    if (!isObject(parsed)) {
      throw new AppError(
        "preferences_corrupt",
        `主题偏好文件格式不正确（${this.#file}）。已保留原文件，当前跟随宿主主题。`,
        500,
      );
    }
    if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== SCHEMA_VERSION) {
      throw new AppError(
        "preferences_version",
        `不支持的主题偏好版本：${String(parsed.schemaVersion)}。已保留原文件，当前跟随宿主主题。`,
        500,
      );
    }
    try {
      return { theme: cleanTheme(parsed.theme ?? null) };
    } catch (error) {
      throw new AppError(
        "preferences_corrupt",
        `主题偏好文件包含无效值。已保留原文件，当前跟随宿主主题。${error.message ? `（${error.message}）` : ""}`,
        500,
      );
    }
  }

  async #write(theme) {
    const data = JSON.stringify({ schemaVersion: SCHEMA_VERSION, theme }, null, 2) + "\n";
    const temp = path.join(
      this.#dir,
      `.preferences.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
    );
    let handle = null;
    try {
      await fs.mkdir(this.#dir, { recursive: true, mode: 0o700 });
      handle = await fs.open(temp, "wx", 0o600);
      await handle.writeFile(data, "utf8");
      try {
        await handle.sync();
      } catch {
        // The rename below still makes the new file visible as a whole.
      }
      await handle.close();
      handle = null;
      await fs.rename(temp, this.#file);
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await fs.rm(temp, { force: true }).catch(() => {});
      throw new AppError("preferences_write_failed", `主题偏好未能保存：${error.message}`, 500);
    }
  }
}
