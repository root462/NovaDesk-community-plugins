// 决定数据写到哪个 page 目录。
//
// 关键约束：NovaDesk 加载的是 ~/.config/novadesk/plugins/node_modules/novadesk-context 那一份，
// 而用户跑 `npx novadesk-context sync` 时可能执行在 npm 的临时副本里（npx 的缓存目录）。
// 若只按 __dirname 写，数据会落进临时目录，novadesk 那边永远是空的 —— 用户看不到任何效果。
//
// 解析顺序：
//   1. NOVADESK_CONTEXT_PAGE_DIR —— 显式指定（CI / 测试 / 自定义安装位置）
//   2. NovaDesk 插件目录里那份已安装的副本（存在且不是自己）——最常见情况
//   3. 自己所在插件的 page/ ——本地开发（novadesk plugin add <本地路径>）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SELF_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** NovaDesk 的插件安装目录（跟随 NOVADESK_CONFIG_DIR，默认 ~/.config/novadesk） */
export function novadeskPluginsDir() {
  const configDir = process.env.NOVADESK_CONFIG_DIR || path.join(os.homedir(), ".config", "novadesk");
  return path.join(configDir, "plugins", "node_modules", "novadesk-context");
}

function isContextPlugin(dir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    return pkg && pkg.name === "novadesk-context" && !!(pkg.novadesk && pkg.novadesk.page);
  } catch {
    return false;
  }
}

function realOrSelf(dir) {
  try { return fs.realpathSync(dir); } catch { return path.resolve(dir); }
}

/**
 * 返回 { pageDir, source } —— source 用于 doctor 输出，说明为什么选了这个路径。
 */
export function resolvePageDir() {
  const override = process.env.NOVADESK_CONTEXT_PAGE_DIR;
  if (override && override.trim()) {
    return { pageDir: path.join(path.resolve(override.trim()), ""), source: "NOVADESK_CONTEXT_PAGE_DIR" };
  }

  const installed = novadeskPluginsDir();
  if (isContextPlugin(installed) && realOrSelf(installed) !== realOrSelf(SELF_ROOT)) {
    return { pageDir: path.join(installed, "page"), source: "NovaDesk 已安装的插件" };
  }

  return { pageDir: path.join(SELF_ROOT, "page"), source: "当前插件目录" };
}