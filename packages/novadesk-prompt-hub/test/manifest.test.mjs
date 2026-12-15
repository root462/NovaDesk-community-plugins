import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function read(relative) {
  return fs.readFile(path.join(root, relative), "utf8");
}

test("package.json 是可加载的 NovaDesk 页面插件清单", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.equal(pkg.main, "./index.mjs");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.novadesk.page.file, "page/index.html");
  assert.equal(pkg.novadesk.page.icon, "page/icon.svg");
  assert.deepEqual(pkg.novadesk.page.service, { port: 3487, option: "port" });
  assert.equal(pkg.novadesk.options.port, 3487);
  assert.ok(pkg.files.includes("index.mjs"));
  assert.ok(pkg.files.includes("page"));
  assert.ok(pkg.files.includes("app"));
  assert.ok(pkg.files.includes("lib"));
  assert.ok(!pkg.files.includes("docs"));
  assert.ok(!pkg.files.some((entry) => entry.startsWith("test")));

  for (const file of [
    "index.mjs",
    "page/index.html",
    "page/boot.js",
    "page/icon.svg",
    "app/index.html",
    "app/app.js",
    "app/style.css",
    "app/search.cjs",
    "README.md",
    "LICENSE",
  ]) {
    await fs.access(path.join(root, file));
  }
});

test("宿主入口只导出 OpenCode v1 的 { id, server } 且不向插件目录写 runtime 文件", async () => {
  const plugin = await import("../index.mjs");
  assert.equal(plugin.default.id, "novadesk-prompt-hub");
  assert.equal(typeof plugin.default.server, "function");
  assert.deepEqual(Object.keys(plugin.default).sort(), ["id", "server"]);

  const entry = await read("index.mjs");
  assert.match(entry, /portSpan:\s*1/);
  assert.match(entry, /runtimeFile:\s*null/);
});

test("启动页只加载文件脚本，不探测网络，也不带令牌", async () => {
  const page = await read("page/index.html");
  assert.match(page, /_novadesk\/bridge\.js/);
  assert.match(page, /boot\.js/);
  for (const match of page.matchAll(/<script\b([^>]*)>/g)) {
    assert.match(match[1], /\bsrc=/, "启动页不能使用内联脚本");
  }

  const boot = await read("page/boot.js");
  assert.match(boot, /location\.replace/);
  // The boot page loads the service's port from its own folder; it never
  // fetches loopback and never carries the API token.
  assert.match(boot, /runtime\.js/);
  assert.match(boot, /_novadesk\/service\//);
  assert.match(boot, /__PROMPT_HUB_RUNTIME__/);
  assert.ok(!/\bfetch\s*\(/.test(boot));
  assert.ok(!/XMLHttpRequest/.test(boot));
  assert.ok(!/X-Prompt-Hub-Token|__PROMPT_HUB_TOKEN__/.test(boot));
});

test("服务页面使用文件脚本和相对路径（兼容 _novadesk/service 代理），令牌只出现在 meta 中", async () => {
  const page = await read("app/index.html");
  const appJs = await read("app/app.js");
  assert.match(page, /name="prompt-hub-token" content="__PROMPT_HUB_TOKEN__"/);
  assert.match(page, /name="prompt-hub-max-import" content="__PROMPT_HUB_MAX_IMPORT__"/);
  for (const match of page.matchAll(/<script\b([^>]*)>/g)) {
    assert.match(match[1], /\bsrc=/, "服务页面不能使用内联脚本");
  }
  assert.ok(!/<style\b/.test(page), "样式应来自外部文件");
  assert.ok(!/(?:src|href)=["']\/(?!\/)/.test(page), "静态资源应使用相对路径以兼容 _novadesk/service 代理");
  assert.ok(!/\bapi\(\s*["'`]\/api\//.test(appJs), "前端 API 请求应使用相对路径 api/... 以兼容 _novadesk/service 代理");
});

test("沙箱页面不依赖原生 form submit，且 hidden 属性不被按钮样式覆盖", async () => {
  const html = await read("app/index.html");
  const appJs = await read("app/app.js");
  const css = await read("app/style.css");

  assert.ok(!/type\s*=\s*["']submit["']/i.test(html), "HTML 不能使用 type=submit 按钮（NovaDesk 沙箱无 allow-forms）");
  assert.ok(!/\.type\s*=\s*["']submit["']/i.test(appJs), "JS 不能动态创建 type=submit 按钮");
  assert.ok(!/createElement\(\s*["']form["']\s*\)/i.test(appJs), "JS 不能依赖原生 form 提交流程");
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});
