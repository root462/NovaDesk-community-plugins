import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..");
const pageDir = join(dir, "page");
const read = (base, file) => readFileSync(join(base, file), "utf8");
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

test("the launcher reads nothing of novadesk and reaches no network", () => {
  assert.deepEqual(pkg.novadesk.permissions ?? [], []);
  const reads = new Set();
  for (const file of readdirSync(pageDir).filter((f) => f.endsWith(".js"))) {
    const source = read(pageDir, file);
    for (const match of source.matchAll(/novadesk\.read\(\s*"([^"]+)"/g)) reads.add(match[1]);
    // 页面的 CSP 是 connect-src 'none'，novadesk 也会拒绝这些调用。
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts/);
  }
  assert.deepEqual([...reads], []);
});

test("the launcher navigates instead of probing", () => {
  const boot = read(pageDir, "boot.js");
  assert.match(boot, /window\.novadesk\?\.service/);
  assert.match(boot, /location\.replace/);
  assert.doesNotMatch(boot, /\bfetch\(/);
});

test("plugin metadata speaks Chinese and English", () => {
  assert.equal(pkg.novadesk.name, "Model Quota");
  assert.equal(pkg.novadesk.page.titles.zh, "模型剩余额度");
  assert.equal(pkg.novadesk.page.titles.en, "Model Quota");
  assert.match(pkg.novadesk.summary.zh, /额度窗口/);
  assert.match(pkg.novadesk.summary.en, /quota window/);
  assert.match(pkg.description, /A page in NovaDesk's window/);
  const readme = read(dir, "README.md");
  assert.match(readme, /novadesk plugin add @novadesk-community\/page-model-quota/);
  assert.match(readme, /## 中文说明/);
});

test("the declared port is the one the page falls back to", () => {
  const boot = read(pageDir, "boot.js");
  const declared = pkg.novadesk.page.service.port;
  assert.equal(pkg.novadesk.options.port, declared);
  assert.match(boot, new RegExp(`const DEFAULT_PORT = ${declared}`));
});
