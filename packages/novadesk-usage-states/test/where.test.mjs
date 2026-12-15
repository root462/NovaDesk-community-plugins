import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const PKG = JSON.parse(read("../package.json"));
// The page's script is a plain one, as the window loads it: loaded the same way here
const BOOT = (() => { vm.runInThisContext(read("../page/where.js"), { filename: "where.js" }); return globalThis.UsageStatesBoot; })();

const PAGE = "http://127.0.0.1:3430/_novadesk/plugin/abc123/page/index.html";
// as the window names it (/api/plugin-pages): under the page's own token, beside its files
const SERVICE = "http://127.0.0.1:3430/_novadesk/plugin/abc123/_novadesk/service/";
// the bridge as the window gives it: its theme, the plugin's options, and in novadesk web the service's address
const bridge = (theme, options, service = "") => ({ ready: Promise.resolve(theme), options: { get: async () => options }, service });

test("in novadesk web the frame goes through novadesk, with the window's language and theme", async () => {
  const { url, words } = await BOOT.where(bridge({ lang: "zh", dark: true }, {}, SERVICE), PAGE);
  assert.equal(url, SERVICE + "?lang=zh&theme=dark");
  assert.equal(words.title, "用量状态");
  assert.ok(words.say && words.hint);
});

test("in the desktop window it goes to this computer, at the plugin's port", async () => {
  assert.equal((await BOOT.where(bridge({ lang: "en", dark: false }, {}), PAGE)).url, `http://127.0.0.1:${BOOT.DEFAULT_PORT}/?lang=en&theme=light`);
  assert.equal((await BOOT.where(bridge({ lang: "en", dark: false }, { port: 3500 }), PAGE)).url, "http://127.0.0.1:3500/?lang=en&theme=light", "the port the user set in the plugin's options");
  assert.equal(BOOT.DEFAULT_PORT, PKG.novadesk.page.service.port, "the same default port the package declares");
  assert.equal((await BOOT.where(bridge({ lang: "en", dark: false }, {}, "javascript:alert(1)"), PAGE)).url, `http://127.0.0.1:${BOOT.DEFAULT_PORT}/?lang=en&theme=light`);
});

test("the window's colours go along, for the page to draw in the accent its reader chose", async () => {
  const tokens = { bg: "#f4f4f6", accent: "#2563eb", "accent-soft": "#dbeafe", font: '-apple-system, "Segoe UI", sans-serif', pane: "#ffffff" };
  const url = new URL((await BOOT.where(bridge({ lang: "en", dark: false, tokens }, {}), PAGE)).url);
  assert.equal(url.searchParams.get("accent"), "#2563eb");
  assert.equal(url.searchParams.get("font"), '-apple-system, "Segoe UI", sans-serif');
  assert.equal(url.searchParams.has("pane"), false, "what the page doesn't draw with isn't sent");
  const odd = new URL((await BOOT.where(bridge({ lang: "en", tokens: { accent: "", muted: 7, bg: "x".repeat(401), red: "#f00" } }, {}), PAGE)).url);
  assert.deepEqual([...odd.searchParams.keys()].filter((k) => k !== "lang"), ["red"], "an empty one, a number or too long a one is left to the stylesheet");
});

test("zh-TW is Chinese too; a theme not told is left to the page", async () => {
  assert.equal((await BOOT.where(bridge({ lang: "zh-TW" }, {}), PAGE)).words.title, "用量状态");
  assert.equal((await BOOT.where(bridge({ lang: "de" }, {}), PAGE)).url, `http://127.0.0.1:${BOOT.DEFAULT_PORT}/?lang=en`);
});

test("a bridge that doesn't answer in time, or none at all, still gets there", async () => {
  const silent = { ready: new Promise(() => {}), options: { get: () => new Promise(() => {}) } };
  const got = await Promise.race([
    BOOT.where(silent, PAGE, "zh-CN"),
    new Promise((done) => setTimeout(() => done("still waiting"), 5000)),
  ]);
  assert.equal(got.url, `http://127.0.0.1:${BOOT.DEFAULT_PORT}/?lang=zh`, "the browser's language says which, when the window hasn't");
  const none = await BOOT.where(undefined, PAGE, "en-US");
  assert.equal(none.url, `http://127.0.0.1:${BOOT.DEFAULT_PORT}/?lang=en`);
  assert.equal(none.words.title, "Usage states");
  assert.equal((await BOOT.where({ ready: Promise.reject(new Error("no window")), options: {} }, PAGE)).url, `http://127.0.0.1:${BOOT.DEFAULT_PORT}/?lang=en`);
  const port = async (n) => (await BOOT.where(bridge({ lang: "en" }, { port: n }), PAGE)).url;
  assert.match(await port("3600"), /:3600\//, "a port sent as text is a port");
  assert.match(await port(70000), new RegExp(`:${BOOT.DEFAULT_PORT}/`));
  assert.match(await port(0), new RegExp(`:${BOOT.DEFAULT_PORT}/`));
});
