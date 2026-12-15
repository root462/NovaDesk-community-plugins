// The embed gate (clickjacking mitigation) and a few small UI fixes that live
// in the wiring rather than a helper. Read-file style like providers-ui tests.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { embedAllowed, hasBootProof } from "../ui/embed-gate.js";

const root = join(import.meta.dir, "..");
const app = readFileSync(join(root, "ui", "app.js"), "utf8");
const boot = readFileSync(join(root, "page", "boot.js"), "utf8");
const html = readFileSync(join(root, "ui", "index.html"), "utf8");
const css = readFileSync(join(root, "ui", "style.css"), "utf8");

test("novadesk's opaque sandbox frame is allowed", () => {
  // Desktop: the launcher's sandboxed document navigates the same iframe to
  // the service page. Both opaque, parent reports "null" on Chromium.
  expect(
    embedAllowed({ top: {}, self: {}, origin: "null", ancestorOrigins: ["null"] }),
  ).toBe(true);
  // A host with no ancestor chain reporting (WebKit) still passes on the two
  // facts it can prove: framed and opaque.
  expect(embedAllowed({ top: {}, self: {}, origin: "null" })).toBe(true);
});

test("a direct top-level open is refused", () => {
  const win = {};
  win.top = win;
  expect(embedAllowed({ top: win, self: win, origin: "null" })).toBe(false);
  expect(embedAllowed({ top: win, self: win, origin: "http://127.0.0.1:3492" })).toBe(false);
});

test("a readable foreign iframe is refused", () => {
  // Without the sandbox the embedded document keeps its own origin, and the
  // parent could read the token straight out of the DOM.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "http://127.0.0.1:3492",
      ancestorOrigins: ["https://evil.test"],
    }),
  ).toBe(false);
});

test("a foreign http(s) parent is refused on Chromium", () => {
  // location.ancestorOrigins is readable even from an opaque document, so a
  // sandboxed evil iframe is caught where the Origin gate cannot help.
  expect(
    embedAllowed({ top: {}, self: {}, origin: "null", ancestorOrigins: ["https://evil.test"] }),
  ).toBe(false);
  // Non-http(s) ancestors (the shell's own scheme) stay allowed.
  expect(
    embedAllowed({ top: {}, self: {}, origin: "null", ancestorOrigins: ["null", "wails://wails"] }),
  ).toBe(true);
});

test("novadesk's Windows WebView2 window is allowed (issue #99)", () => {
  // On Windows the desktop window is a real http origin -- Wails serves it
  // at http://wails.localhost -- and it sits in the ancestor chain. That
  // transport is trusted: no browser resolves the name, only a native
  // webview can be that parent. This is the v0.2.1 regression.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["http://wails.localhost"],
      pageOrigin: "http://127.0.0.1:3492",
    }),
  ).toBe(true);
  // Tauri's twin name is trusted for the same reason; case is normalized.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["null", "HTTPS://wails.localhost"],
      pageOrigin: "http://127.0.0.1:3492",
    }),
  ).toBe(true);
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["http://tauri.localhost"],
      pageOrigin: "http://127.0.0.1:3492",
    }),
  ).toBe(true);
  // But a look-alike is still foreign: anything under *.localhost except
  // the two webview transports stays refused.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["http://evil.localhost"],
      pageOrigin: "http://127.0.0.1:3492",
    }),
  ).toBe(false);
});

test("the novadesk web window is allowed when the parent is our own origin", () => {
  // Under `novadesk web` the window is a real http(s) page and this UI is
  // served through its service prefix, so the parent IS our URL's origin.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["https://novadesk.example.com:8443"],
      pageOrigin: "https://novadesk.example.com:8443",
    }),
  ).toBe(true);
  // A foreign http(s) parent is still refused when the chain names one.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["https://evil.test", "https://novadesk.example.com:8443"],
      pageOrigin: "https://novadesk.example.com:8443",
    }),
  ).toBe(false);
});

test("the gate runs before the app boots and hides the shell", () => {
  expect(app).toContain('import { embedAllowed } from "./embed-gate.js"');
  expect(app).toContain("embedAllowed({");
  expect(app).toContain('document.getElementById("embed-denied")');
  expect(html).toContain('id="embed-denied"');
});

test("the environment progress strip clears outside the preparing phase", () => {
  // A finished or cancelled job used to leave its last "96% · ..." line in
  // the hidden strip, repainted the moment the next prepare began.
  const block = /byId\("environment-progress-bar"\)\.style\.width = `\$\{preparing \? percent : 0\}%`;[\s\S]*?byId\("environment-progress-text"\)\.textContent = preparing[\s\S]*?: "";/.exec(
    app,
  );
  expect(block).not.toBeNull();
});

test("serverErrorText consults the localized key maps before the raw pair", () => {
  const fn = /function serverErrorText\(error\) \{[\s\S]*?\n\}/.exec(app)?.[0] || "";
  expect(fn).toContain("checkErrorKeys[code]");
  expect(fn).toContain("errorKeys[code]");
  // `not_found` is domain-dependent (proxy vs account), so it stays raw.
  expect(fn).toContain('code !== "not_found"');
  // The generic table wins on overlap: "the request failed" is truthful
  // anywhere, while the check dialog's "this check" is not.
  expect(fn.indexOf("errorKeys[code]")).toBeLessThan(fn.indexOf("checkErrorKeys[code]"));
});

test("the proxy form clears its error as the user types and saves on Enter", () => {
  const input = /byId\("proxy-form"\)\.addEventListener\("input",[\s\S]*?\n\}\);/.exec(app)?.[0] || "";
  expect(input).toContain('setFormError("")');
  const keydown = /byId\("proxy-form"\)\.addEventListener\("keydown",[\s\S]*?\n\}\);/.exec(app)?.[0] || "";
  expect(keydown).toContain('event.key !== "Enter"');
  expect(keydown).toContain("saveProxy()");
});

test("the tabs scroll sideways instead of wrapping on a phone", () => {
  const tabs = /\.tabs \{[\s\S]*?\}/.exec(css)?.[0] || "";
  expect(tabs).toContain("flex-wrap: nowrap");
  expect(tabs).toContain("overflow-x: auto");
  const tab = /\.tab \{[\s\S]*?\}/.exec(css)?.[0] || "";
  expect(tab).toContain("white-space: nowrap");
});

test("Firefox clickjacking hardening requires boot=1 proof or trusted http(s) referrer when ancestorOrigins is missing", () => {
  const firefoxUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0";
  const safariUa = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

  expect(hasBootProof("#providers=%7B%7D&boot=1")).toBe(true);
  expect(hasBootProof("#boot=1")).toBe(true);
  expect(hasBootProof("#providers=%7B%7D")).toBe(false);
  expect(hasBootProof("")).toBe(false);
  expect(boot).toContain("&boot=1");

  // Firefox without ancestorOrigins, trusted referrer, or boot=1 proof is refused.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      pageOrigin: "http://127.0.0.1:3492",
      hash: "#providers=%7B%7D",
      referrer: "",
      userAgent: firefoxUa,
    }),
  ).toBe(false);

  // Firefox with empty ancestorOrigins and no proof is also refused.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: [],
      pageOrigin: "http://127.0.0.1:3492",
      hash: "",
      referrer: "wails://wails/",
      userAgent: firefoxUa,
    }),
  ).toBe(false);

  // Firefox with boot=1 hash proof from page/boot.js is allowed.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      pageOrigin: "http://127.0.0.1:3492",
      hash: "#providers=%7B%22v%22%3A1%7D&boot=1",
      referrer: "",
      userAgent: firefoxUa,
    }),
  ).toBe(true);

  // Firefox with a trusted http(s) referrer (wails.localhost, tauri.localhost, or pageOrigin) is allowed.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      pageOrigin: "http://127.0.0.1:3492",
      hash: "",
      referrer: "http://wails.localhost/plugin",
      userAgent: firefoxUa,
    }),
  ).toBe(true);
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      pageOrigin: "https://novadesk.example.com:8443",
      hash: "",
      referrer: "https://novadesk.example.com:8443/app",
      userAgent: firefoxUa,
    }),
  ).toBe(true);

  // Non-Firefox (WebKit/WKWebView) without ancestorOrigins and without boot=1 stays allowed.
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      pageOrigin: "http://127.0.0.1:3492",
      hash: "",
      referrer: "",
      userAgent: safariUa,
    }),
  ).toBe(true);
});

test("an untrusted http(s) referrer is refused on ALL browsers even with boot=1 or trusted ancestors", () => {
  const firefoxUa = "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0";
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      ancestorOrigins: ["http://wails.localhost"],
      pageOrigin: "http://127.0.0.1:3492",
      hash: "#boot=1",
      referrer: "https://evil.test/clickjack.html",
      userAgent: "Mozilla/5.0 Chrome/130.0.0.0",
    }),
  ).toBe(false);
  expect(
    embedAllowed({
      top: {},
      self: {},
      origin: "null",
      pageOrigin: "http://127.0.0.1:3492",
      hash: "#boot=1",
      referrer: "http://evil.localhost/frame",
      userAgent: firefoxUa,
    }),
  ).toBe(false);
});
