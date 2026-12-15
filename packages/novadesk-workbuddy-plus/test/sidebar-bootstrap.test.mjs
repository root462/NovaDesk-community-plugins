import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { test } from "node:test";

const html = () => readFileSync(new URL("../page/index.html", import.meta.url), "utf8");
function bootstrapName(document) {
  const match = document.match(/<script src="(bootstrap(?:-[a-f0-9]{12})?\.js)" defer><\/script>/);
  assert.ok(match, "bootstrap must be a local classic script without a query");
  return match[1];
}
const source = () => readFileSync(new URL("../page/" + bootstrapName(html()), import.meta.url), "utf8");
const fingerprint = bytes => createHash("sha256").update(bytes).digest("hex").slice(0, 12);
const versionedName = bytes => `bootstrap-${fingerprint(bytes)}.js`;
const scripts = ["board.js", "usage.js", "requests.js", "app.js"];
const styles = ["board.css", "style.css", "usage.css"];
const entry = "wails://localhost/page/index.html?_o=fixture&wb-build=";
async function boot(href, { failData = false, clock = 12345, cache = new Map(), server = "A", loader = source(), order = scripts } = {}) {
  const seen = [], elements = [], errors = [], actual = [];
  const context = vm.createContext({ URL, Date: { now: () => clock }, location: { href },
    console: { error: (...args) => errors.push(args) },
    document: { createElement: tag => ({ tag }), head: { append(node) {
      elements.push(node);
      const url = new URL(node.href || node.src, href);
      seen.push(url.href);
      if (url.pathname.endsWith("data.js")) return;
      if (!cache.has(url.href)) cache.set(url.href, server);
      actual.push(cache.get(url.href));
    } } }
  });
  const completed = vm.runInContext(loader, context);
  assert.equal(elements.length, 4, "only CSS and the snapshot are loaded initially");
  assert.ok(elements[3].src.startsWith("data.js?t="));
  (failData ? elements[3].onerror : elements[3].onload)();
  for (const [i, name] of order.entries()) {
    await setImmediate();
    assert.equal(elements.length, i + 5, "load the next script only after the previous load completes");
    assert.equal(new URL(elements.at(-1).src, href).pathname, "/page/" + name);
    elements.at(-1).onload();
  }
  await completed;
  assert.deepEqual(errors, []);
  return { seen, actual, marker: context.wbBootstrapFixture };
}

test("entry query does not inherit into relative asset URLs; bootstrap separates A/B/C cache keys", async () => {
  assert.equal(new URL("app.js", entry + "A").href, new URL("app.js", entry + "B").href);
  const cache = new Map();
  for (const build of ["A", "B", "C"]) {
    const result = await boot(entry + build, { cache, server: build });
    assert.deepEqual(result.actual, Array(7).fill(build));
    for (const name of [...styles, ...scripts]) assert.ok(result.seen.includes(`wails://localhost/page/${name}?wb-build=${build}`));
  }
  assert.equal(cache.size, 21);
});

test("unmarked cold start and missing snapshot still load all assets in order", async () => {
  const result = await boot("http://localhost/page/index.html#wb-tab=tasks", { failData: true });
  for (const name of [...styles, ...scripts]) assert.ok(result.seen.includes(`http://localhost/page/${name}?wb-build=startup-12345`));
  assert.equal(result.seen.length, 8);
});

// Cache the actual entry script, not just the assets it happens to request.
// Simulate an old host/cache that can serve a fresh HTML document alongside
// a still-fresh external script; the current Web host may inline it instead.
function release(marker, extra = false) {
  const document = html(), name = bootstrapName(document);
  let loader = `globalThis.wbBootstrapFixture = ${JSON.stringify(marker)};\n` + source();
  if (extra) {
    const before = '"requests.js", "app.js"';
    assert.ok(loader.includes(before));
    loader = loader.replace(before, '"requests.js", "fixture-extra.js", "app.js"');
  }
  // Preserve the repository's entry naming convention in synthetic releases.
  const next = name === "bootstrap.js" ? name : versionedName(loader);
  return { document: document.replace(`src="${name}"`, `src="${next}"`), loader };
}
async function openRelease(build, fixture, cache, order = scripts) {
  const href = entry + build;
  const url = new URL(bootstrapName(fixture.document), href).href;
  if (!cache.has(url)) cache.set(url, fixture.loader);
  return boot(href, { loader: cache.get(url), order, server: build });
}

test("entry bootstrap filename matches its content and stays inlineable by NovaDesk", () => {
  const name = bootstrapName(html());
  const bytes = readFileSync(new URL("../page/" + name, import.meta.url));
  assert.equal(name, versionedName(bytes));
});

test("bootstrap-only upgrade must execute the new loader even with a warm URL cache", async () => {
  const cache = new Map();
  assert.equal((await openRelease("A", release("A"), cache)).marker, "A");
  assert.equal((await openRelease("B", release("B"), cache)).marker, "B");
});

test("continuous upgrades load new dependency before app without stale bootstrap", async () => {
  const cache = new Map();
  for (const build of ["A", "B"]) await openRelease(build, release(build), cache);
  const order = [...scripts.slice(0, -1), "fixture-extra.js", "app.js"];
  const result = await openRelease("C", release("C", true), cache, order);
  assert.equal(result.marker, "C");
  assert.ok(result.seen.includes("wails://localhost/page/fixture-extra.js?wb-build=C"));
  assert.equal((await openRelease("C", release("C", true), cache, order)).marker, "C");
});
