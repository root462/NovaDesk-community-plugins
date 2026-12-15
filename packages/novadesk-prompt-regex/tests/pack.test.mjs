// 打包完整性测试：发出去的页面与源码对得上，入口都存在，README 覆盖配置字段。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (p) => readFileSync(join(root, p), "utf8");

test("package.json 声明了中间件、页面与图标，文件都存在", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.novadesk.middleware);
  assert.ok(pkg.novadesk.page.file);
  assert.ok(pkg.novadesk.page.icon);
  for (const f of [pkg.novadesk.middleware, pkg.novadesk.page.file, pkg.novadesk.page.icon]) {
    assert.ok(existsSync(join(root, f)), `${f} 不存在`);
  }
});

test("页面声明了 providers:list 读取权限", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.ok(Array.isArray(pkg.novadesk.permissions));
  assert.ok(pkg.novadesk.permissions.includes("providers:list"));
});

test("默认选项是安全的：默认关闭、没有规则", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.novadesk.options.enabled, false);
  assert.deepEqual(pkg.novadesk.options.rules, []);
});

test("npm test 引用的测试文件全部存在", () => {
  const pkg = JSON.parse(read("package.json"));
  const files = pkg.scripts.test.split(/\s+/).filter((f) => f.endsWith(".mjs"));
  assert.ok(files.length >= 4);
  for (const f of files) assert.ok(existsSync(join(root, f)), `${f} 不存在`);
});

test("package.json 的 files 覆盖中间件、页面、工具与 README", () => {
  const pkg = JSON.parse(read("package.json"));
  for (const f of ["prompt-regex.middleware.js", "page/", "tools/", "README.md"]) {
    assert.ok(pkg.files.includes(f), `files 缺了 ${f}`);
  }
});

test("page/index.html 与 index.src.html + style.css 完全一致", () => {
  const css = read("page/style.css").trimEnd();
  const tpl = read("page/index.src.html");
  const expected = tpl.split("/*INLINE_CSS*/").join(css);
  assert.equal(read("page/index.html"), expected, "page/index.html 过期了，跑 npm run build");
});

test("index.src.html 只有一个样式标记，生成结果不残留标记", () => {
  const tpl = read("page/index.src.html");
  assert.equal(tpl.split("/*INLINE_CSS*/").length - 1, 1);
  assert.ok(!read("page/index.html").includes("/*INLINE_CSS*/"));
});

test("页面引用的脚本都存在，boot.js 排在 page.js 之前", () => {
  const html = read("page/index.html");
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  for (const s of scripts) {
    if (s.startsWith("_novadesk/")) continue;
    assert.ok(existsSync(join(root, "page", s)), `页面引用的 ${s} 不存在`);
  }
  assert.ok(scripts.includes("boot.js"));
  assert.ok(scripts.includes("page.js"));
  assert.ok(html.indexOf("boot.js") < html.indexOf("page.js"));
});

test("页面没有内联脚本（CSP 只允许脚本文件）", () => {
  const html = read("page/index.src.html");
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) {
    assert.match(m[1], /\bsrc=/, "内联脚本会被 NovaDesk 的 CSP 拦掉");
  }
});

test("page.js 引用的每个静态元素在页面里都存在", () => {
  const js = read("page/page.js");
  const html = read("page/index.src.html");
  const used = [...new Set([...js.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]))];
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(used.length > 0);
  for (const id of used) assert.ok(ids.has(id), `page.js 用了 #${id}，但页面里没有`);
});

test("中间件导出 onProvider", async () => {
  const mod = await import("../prompt-regex.middleware.js");
  assert.equal(typeof mod.onProvider, "function");
});

test("README 覆盖了每个选项与规则字段", () => {
  const readme = read("README.md");
  for (const key of [
    "enabled",
    "rules",
    "provider",
    "model",
    "target",
    "pattern",
    "flags",
    "replacement",
  ]) {
    assert.ok(readme.includes(key), `README 没说明 ${key}`);
  }
});

test("每个静态可交互控件都有可访问名称（label 或 aria-label）", () => {
  const html = read("page/index.src.html");
  const ids = [...html.matchAll(/<(input|select|textarea)\b[^>]*id="([^"]+)"/g)].map((m) => m[2]);
  const labelled = new Set();
  for (const l of html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)) {
    for (const m of l[1].matchAll(/<(input|select|textarea)\b[^>]*id="([^"]+)"/g)) {
      labelled.add(m[2]);
    }
  }
  for (const m of html.matchAll(/<(input|select|textarea)\b[^>]*aria-label="[^"]+"[^>]*>/g)) {
    const id = /id="([^"]+)"/.exec(m[0]);
    if (id) labelled.add(id[1]);
  }
  const missing = ids.filter((i) => !labelled.has(i));
  assert.equal(missing.length, 0, `这些控件没有可访问名称：${missing.join(", ")}`);
});

test("一个 label 里不会包着多个控件", () => {
  const html = read("page/index.src.html");
  for (const [, inner] of html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)) {
    const n = [...inner.matchAll(/<(input|select|textarea)\b/g)].length;
    assert.ok(n <= 1, "一个 label 里只应有一个控件");
  }
});
