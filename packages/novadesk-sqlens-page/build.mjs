/**
 * 构建脚本：分别打包 daemon（Node 侧）与 web（浏览器侧）。
 *
 * daemon 保留第三方依赖为 external，运行前需要 npm install；
 * SQLite 与 Elasticsearch 驱动内部使用 require，因此注入 createRequire。
 */
import { build } from "esbuild";
import { mkdirSync } from "node:fs";

const banner = [
  "import { createRequire as __createRequire } from 'node:module';",
  "const require = __createRequire(import.meta.url);",
].join("\n");

async function buildDaemon() {
  await build({
    entryPoints: ["daemon/src/server.ts"],
    outfile: "daemon/dist/server.mjs",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    packages: "external",
    sourcemap: false,
    banner: { js: banner },
    logLevel: "info",
  });
}

async function buildWeb() {
  mkdirSync("web", { recursive: true });
  await build({
    entryPoints: ["web/src/main.js"],
    outfile: "web/app.js",
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2020",
    sourcemap: false,
    logLevel: "info",
  });
}

const target = process.argv[2] || "all";
if (target === "daemon" || target === "all") await buildDaemon();
if (target === "web" || target === "all") await buildWeb();
