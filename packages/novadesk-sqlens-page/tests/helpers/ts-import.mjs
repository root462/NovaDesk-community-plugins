/**
 * 测试辅助：把 TypeScript 源码临时打包为 ESM 后导入。
 *
 * daemon 源码使用 TypeScript 与 node: 前缀模块，Node 测试运行器无法直接
 * 加载；这里复用项目已有的 esbuild，按入口打包并缓存结果，避免每个用例
 * 重复编译。
 */

import { build } from "esbuild";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const cache = new Map();

/**
 * 导入一个 TypeScript 模块。
 *
 * @param {string} entry 相对项目根目录的入口文件
 * @returns {Promise<Record<string, unknown>>} 模块命名空间
 */
export async function importTs(entry) {
  const absolute = resolve(entry);
  if (cache.has(absolute)) {
    return cache.get(absolute);
  }
  // 输出目录必须位于项目内，否则 Node 会从系统临时目录向上查找
  // node_modules，导致 mysql2 等外部依赖解析失败。
  const cacheRoot = resolve("node_modules", ".cache", "sqlens-tests");
  mkdirSync(cacheRoot, { recursive: true });
  const dir = mkdtempSync(join(cacheRoot, "run-"));
  const outfile = join(dir, "module.mjs");
  await build({
    entryPoints: [absolute],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    packages: "external",
    logLevel: "silent",
  });
  const loaded = import(`${pathToFileURL(outfile).href}?v=${Date.now()}`);
  cache.set(absolute, loaded);
  return loaded;
}
