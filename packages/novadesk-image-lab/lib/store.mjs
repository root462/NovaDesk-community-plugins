// 记录与设置都存在 novadesk 配置目录的 image-lab/ 下：
//
//   settings.json    上次用的模型与参数
//   records.json     生成记录（新的在前，最多 MAX_RECORDS 条）
//   images/          每张出图一个文件
//   refs/            每条记录的参考图副本（复用参数时用得上）
//
// 图片自己存：网关回的 b64 只在内存里过一遍，界面从本地文件读。

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configDir } from "./gateway.mjs";

const MAX_RECORDS = 300;

const DEFAULTS = {
  model: "",
  quality: "auto",
  size: "1024x1024",
  count: 1,
  background: "",
};

const EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2));
}

export function createStore(dir = configDir()) {
  const root = join(dir, "image-lab");
  const legacy = join(dir, "image-studio");
  // 旧版存在 image-studio/ 下：第一次启动时改个名字，记录和出图都还在
  if (!existsSync(root) && existsSync(legacy)) {
    try {
      renameSync(legacy, root);
    } catch {
      /* 改不了就新建，旧数据原样留着 */
    }
  }
  const images = join(root, "images");
  const refs = join(root, "refs");
  for (const d of [root, images, refs]) if (!existsSync(d)) mkdirSync(d, { recursive: true });

  const settingsPath = join(root, "settings.json");
  const recordsPath = join(root, "records.json");

  let records = readJson(recordsPath, null);
  if (!Array.isArray(records)) records = [];

  const state = {
    settings: cleanSettings(readJson(settingsPath, {})),
    records,
  };

  function cleanSettings(raw) {
    const s = { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
    return {
      model: String(s.model || ""),
      quality: ["auto", "low", "medium", "high"].includes(s.quality) ? s.quality : "auto",
      size: String(s.size || "1024x1024"),
      count: Math.min(Math.max(Number(s.count) || 1, 1), 10),
      background: s.background === "transparent" ? "transparent" : "",
    };
  }

  function saveSettings(patch) {
    state.settings = cleanSettings({ ...state.settings, ...(patch || {}) });
    writeJson(settingsPath, state.settings);
    return state.settings;
  }

  function saveRecords() {
    writeJson(recordsPath, state.records);
  }

  function trim() {
    while (state.records.length > MAX_RECORDS) {
      const gone = state.records.pop();
      dropFiles(gone);
    }
  }

  function dropFiles(record) {
    const files = [...(record?.images || []), ...(record?.references || [])].map((i) => i && i.file).filter(Boolean);
    for (const file of files) {
      try {
        rmSync(join(root, file), { force: true });
      } catch {
        /* 文件已经不在了 */
      }
    }
  }

  // 一次生成的产物落盘：图片、参考图副本、记录。
  function add({ prompt, model, size, quality, background, pictures, references, revised, usage, ms }) {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const saved = pictures.map((pic, i) => {
      const file = join("images", id + "-" + i + (EXT[pic.mime] || ".png"));
      writeFileSync(join(root, file), pic.data);
      return { file, mime: pic.mime };
    });
    const refFiles = (references || []).map((ref, i) => {
      // 本来就是网址的参考图不下载，记下网址就是
      if (!ref.data) return { url: ref.url, mime: ref.mime || "" };
      const file = join("refs", id + "-" + i + (EXT[ref.mime] || ".png"));
      writeFileSync(join(root, file), Buffer.from(String(ref.data), "base64"));
      return { file, mime: ref.mime || "image/png" };
    });
    const record = {
      id,
      prompt: String(prompt || ""),
      model: String(model || ""),
      size: String(size || ""),
      quality: String(quality || ""),
      background: String(background || ""),
      createdAt: new Date().toISOString(),
      ms: Number(ms) || 0,
      revised: String(revised || ""),
      usage: usage || null,
      images: saved,
      references: refFiles,
    };
    state.records.unshift(record);
    trim();
    saveRecords();
    return record;
  }

  function remove(id) {
    const i = state.records.findIndex((r) => r.id === id);
    if (i < 0) return false;
    dropFiles(state.records[i]);
    state.records.splice(i, 1);
    saveRecords();
    return true;
  }

  function clear() {
    for (const r of state.records) dropFiles(r);
    state.records = [];
    saveRecords();
  }

  // 记录里只留界面要的字段，图片按 id 与序号取。
  function list() {
    return state.records.map((r) => ({
      ...r,
      images: r.images.map((x, i) => ({ index: i, mime: x.mime })),
      references: r.references.map((x, i) => (x.url ? { index: i, mime: x.mime || "", url: x.url } : { index: i, mime: x.mime })),
    }));
  }

  function image(id, index, from = "images") {
    const r = state.records.find((x) => x.id === id);
    const item = r?.[from === "refs" ? "references" : "images"]?.[Number(index)];
    return item ? join(root, item.file) : "";
  }

  // 磁盘上有、记录里没有的散图（记录被手工删过）一并收掉
  function sweep() {
    const keep = new Set();
    for (const r of state.records) {
      for (const f of [...r.images, ...r.references]) if (f.file) keep.add(f.file.split("/").pop());
    }
    for (const [folder, dirPath] of [["images", images], ["refs", refs]]) {
      for (const name of readdirSync(dirPath)) if (!keep.has(name)) rmSync(join(dirPath, name), { force: true });
    }
  }
  sweep();

  return { root, settings: () => state.settings, saveSettings, add, remove, clear, list, image };
}
