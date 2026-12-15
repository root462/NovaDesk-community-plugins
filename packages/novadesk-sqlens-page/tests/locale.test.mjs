import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const localeSource = await readFile(new URL("../web/src/locale.js", import.meta.url), "utf8");
const htmlSource = await readFile(new URL("../web/index.html", import.meta.url), "utf8");
const bridgeSource = await readFile(new URL("../web/src/panel-bridge.js", import.meta.url), "utf8");
const mainSource = await readFile(new URL("../web/src/main.js", import.meta.url), "utf8");
const assistantSource = await readFile(new URL("../web/src/assistant.js", import.meta.url), "utf8");
const apiSource = await readFile(new URL("../web/src/api.js", import.meta.url), "utf8");
const markdownSource = await readFile(new URL("../web/src/markdown.js", import.meta.url), "utf8");
const i18nSource = await readFile(new URL("../webview-ui/src/i18n/index.ts", import.meta.url), "utf8");
const aiActivitySource = await readFile(new URL("../webview-ui/src/panels/AiActivity/AiActivityView.tsx", import.meta.url), "utf8");
const bootSource = await readFile(new URL("../page/boot.js", import.meta.url), "utf8");

const CJK = /[\u3400-\u9fff]/;
const WEB_SOURCES = [mainSource, assistantSource, bridgeSource, apiSource, markdownSource];

/** 在隔离作用域内加载统一语言模块。 */
async function loadLocaleModule() {
  const moduleUrl = new URL("../web/src/locale.js", import.meta.url);
  return await import(moduleUrl.href);
}

/** 读取单双引号字符串字面量，便于统计 t() 的实际调用键。 */
function unquote(raw) {
  if (raw.startsWith('"')) { return JSON.parse(raw); }
  return raw.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, "\\");
}

/** 收集源码中 t("...") 的字符串键；模板插值交由其他用例覆盖。 */
function collectCallKeys(source) {
  const keys = new Set();
  const callPattern = /\bt\(([^)]*)\)/gs;
  let call;
  while ((call = callPattern.exec(source))) {
    const literalPattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    let literal;
    while ((literal = literalPattern.exec(call[1]))) {
      const raw = literal[1];
      if (raw.includes("${")) { continue; }
      keys.add(unquote(raw));
    }
  }
  return keys;
}

/** 收集静态外壳 data-i18n 系列属性的值。 */
function collectShellKeys(source) {
  const keys = new Set();
  const pattern = /data-i18n(?:-placeholder|-title|-aria-label)?="([^"]*)"/g;
  let match;
  while ((match = pattern.exec(source))) { keys.add(match[1]); }
  return keys;
}

/** 递归读取 React 源码文件。 */
async function reactSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") { files.push(...await reactSourceFiles(full)); }
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

test("语言代码按语言包精确匹配，缺少语言包时回退英文", async () => {
  const locale = await loadLocaleModule();
  assert.equal(locale.normalizeLocale("zh-CN"), "zh");
  assert.equal(locale.normalizeLocale("en-US"), "en");
  assert.equal(locale.normalizeLocale("ja-JP"), "en");
  assert.equal(locale.normalizeLocale(""), "en");
});

test("只维护一套字典，React 面板直接复用主页面语言模块", () => {
  assert.match(localeSource, /export const messages = Object\.freeze\(\{/);
  assert.doesNotMatch(localeSource, /export const translations = \{/);
  assert.match(i18nSource, /from '\.\.\/\.\.\/\.\.\/web\/src\/locale\.js'/);
  assert.doesNotMatch(i18nSource, /const zh: Record<string, string>/);
});

test("英文环境可将主页面中文原文反查为英文", async () => {
  const locale = await loadLocaleModule();
  locale.setLocale("en");
  assert.equal(locale.t("连接"), "Connections");
  assert.equal(locale.t("Redis 命令行"), "Redis CLI");
  assert.equal(locale.t("执行中"), "Running");
  assert.equal(locale.t("行"), "Ln");
  assert.equal(locale.t("，"), ", ");
  assert.equal(locale.t("「"), '"');
  assert.equal(locale.t("关闭其他页签"), "Close Other Tabs");
});

test("中文环境可将 React 英文键与占位符翻译为中文", async () => {
  const locale = await loadLocaleModule();
  locale.setLocale("zh");
  assert.equal(locale.t("Connections"), "连接");
  assert.equal(locale.t("Clear"), "清空");
  assert.equal(locale.t("{0} rows affected", 3), "影响 3 行");
  assert.equal(locale.t("Chart · {0}", "orders"), "图表 · orders");
});

test("主页面与静态外壳的调用键全部有译文", async () => {
  const locale = await loadLocaleModule();
  locale.setLocale("en");
  const keys = new Set();
  for (const source of WEB_SOURCES) {
    for (const key of collectCallKeys(source)) { keys.add(key); }
  }
  for (const key of collectShellKeys(htmlSource)) { keys.add(key); }
  const missing = [...keys].filter(key => {
    if (key in locale.messages || key in locale.sourceAliases) { return false; }
    return locale.t(key) === key;
  });
  assert.deepEqual(missing, []);
});

test("React 面板调用键全部收录在统一字典", async () => {
  const locale = await loadLocaleModule();
  const root = new URL("../webview-ui/src", import.meta.url).pathname;
  const files = await reactSourceFiles(root);
  const keys = new Set();
  for (const file of files) {
    const source = await readFile(file, "utf8");
    for (const key of collectCallKeys(source)) { keys.add(key); }
  }
  const missing = [...keys].filter(key => !(key in locale.messages));
  assert.deepEqual(missing, []);
});

test("MCP 工具描述在中文环境下均有译文", async () => {
  const locale = await loadLocaleModule();
  const sources = [
    await readFile(new URL("../daemon/src/tools.ts", import.meta.url), "utf8"),
    await readFile(new URL("../lib/tools.mjs", import.meta.url), "utf8"),
  ];
  const descriptions = new Set();
  for (const source of sources) {
    for (const [pattern, decode] of [
      [/name:\s*'[\w]+',\s*description:\s*'((?:[^'\\]|\\.)*)'/gs, raw => raw.replace(/\\'/g, "'").replace(/\\\\/g, "\\")],
      [/name:\s*"[\w]+",\s*description:\s*"((?:[^"\\]|\\.)*)"/gs, raw => JSON.parse(`"${raw}"`)],
    ]) {
      let match;
      while ((match = pattern.exec(source))) {
        descriptions.add(decode(match[1]));
      }
    }
  }
  assert.ok(descriptions.size >= 11);
  locale.setLocale("zh");
  const missing = [...descriptions].filter(description => locale.t(description) === description);
  assert.deepEqual(missing, []);
});

test("静态外壳接入 data-i18n 并在启动时翻译", () => {
  assert.match(htmlSource, /data-i18n="发送"/);
  assert.match(htmlSource, /data-i18n-placeholder="筛选连接、表与收藏"/);
  assert.match(mainSource, /function translateStaticShell\(\)/);
  assert.match(mainSource, /translateStaticShell\(\);/);
});

test("页面默认语言为英文，并从 hash 注入 React 面板语言", () => {
  assert.match(htmlSource, /<html lang="en">/);
  assert.match(htmlSource, /get\('lang'\) \|\| 'en'/);
  assert.match(htmlSource, /window\.__LOCALE__ = requestedLocale/);
});

test("桥接层使用统一语言模块", () => {
  assert.match(bridgeSource, /import \{ localeFromHash, setLocale, t \} from "\.\/locale\.js"/);
  assert.match(bridgeSource, /setLocale\(localeFromHash\(\)\)/);
});

test("AI 活动面板的可见文案统一走翻译入口", () => {
  assert.match(aiActivitySource, /\{t\('Clear'\)\}/);
  assert.match(aiActivitySource, /t\('Connection'\)/);
  assert.match(aiActivitySource, /t\('\{0\} entries · click a row to expand SQL'/);
});

test("启动页按宿主语言切换中英文文案", () => {
  assert.match(bootSource, /Database workbench/);
  assert.match(bootSource, /数据库工作台/);
  assert.match(bootSource, /indexOf\("zh"\) === 0 \? "zh" : "en"/);
});
