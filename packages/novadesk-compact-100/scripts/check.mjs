import assert from "node:assert/strict";
import { readFile, readdir, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { buildOptions } from "./build.mjs";
import { icons } from "../ui/icons.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
assert.equal(pkg.main, undefined, "must stay a gateway-only package");
assert.equal(pkg.exports, undefined, "must stay a gateway-only package");
assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0, "no runtime dependencies");
const files = [];
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (["node_modules", ".git", "artifacts"].includes(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else files.push(path);
  }
}
await collect(root);
for (const path of files.filter(path => /\.(?:mjs|js)$/.test(path))) {
  const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, `${relative(root, path)}: ${result.stderr}`);
}
assert.equal(pkg.novadesk.hooks, undefined, "no external summary service or Bun hook");
for (const path of [pkg.novadesk.middleware, pkg.novadesk.page.file, pkg.novadesk.page.icon,
  ...pkg.novadesk.panels.map(panel => panel.file)]) await access(resolve(root, path));
for (const path of [pkg.novadesk.page.file, ...pkg.novadesk.panels.map(panel => panel.file)]) {
  const dom = new JSDOM(await readFile(resolve(root, path), "utf8"));
  const scripts = [...dom.window.document.scripts];
  assert.ok(scripts.some(script => script.getAttribute("src") === "_novadesk/bridge.js"));
  assert.ok(scripts.every(script => script.src && !script.textContent.trim() && script.type !== "module"), "sandbox pages require external classic scripts");
  assert.equal(dom.window.document.querySelectorAll("[onclick], [onload], form").length, 0);
  dom.window.close();
}
const compiled = await build({ ...buildOptions, write: false });
assert.equal(await readFile(resolve(root, "ui/page.js"), "utf8"), compiled.outputFiles[0].text, "Run npm run build to refresh the bundled page.");
assert.equal(await readFile(resolve(root, "ui/icon.svg"), "utf8"), icons.compact + "\n", "Run npm run build to refresh the Lucide manifest icon.");
assert.equal(await readFile(resolve(root, "ui/THIRD-PARTY-NOTICES.txt"), "utf8"),
  await readFile(resolve(root, "node_modules/lucide/LICENSE"), "utf8"), "The bundled icons must retain their library license.");
console.log(`Checked ${files.length} files: JavaScript syntax, manifest entries, sandbox pages, zero runtime dependencies and current UI bundle.`);
