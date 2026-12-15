// UI tests for the second layer: the card shows the derived sign-in methods
// and where the card's names came from, and it offers the add entry straight
// from a browser method plus the installed plugin entry id.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listProviders } from "../lib/provider-registry.mjs";
import { mergeProviderSources } from "../lib/provider-sources.mjs";
import { providerCanSignIn } from "../ui/provider-state.js";
import { LOCALES, messages } from "../ui/i18n/index.js";

const root = join(import.meta.dir, "..");
const app = readFileSync(join(root, "ui", "app.js"), "utf8");
const html = readFileSync(join(root, "ui", "index.html"), "utf8");

test("provider cards render the derived methods and the list source", () => {
  expect(app).toContain("provider.authMethods");
  expect(app).toContain("methodCategory(method)");
  expect(app).toContain("methodTagText(category)");
  for (const key of [
    "providerMethodUnknownTag",
    "providerMethodPendingTag",
    "providerMethodFormTag",
    "providerMethodSecretTag",
    "providerMethodNote",
    "providerMethodBrowserTag",
    "providerMethodDeviceTag",
  ]) {
    for (const lang of LOCALES) {
      expect(typeof messages[lang][key]).toBe("string");
      expect(messages[lang][key].length).toBeGreaterThan(0);
    }
  }
  expect(app).toContain("provider.pluginPackage");
  expect(app).toContain("text.providerMethodsHeading");
  expect(app).toContain("text.providerSourceLineHeading");
  expect(app).toContain("pluginScanNote");
});

test("the provider card renders the add entry for a browser method", () => {
  const card = /function providerCard\(provider\) \{[\s\S]*?\n\}/.exec(app)?.[0] || "";
  expect(card).toContain("providerCanSignIn(provider)");
  expect(card).toContain("createElement(\"button\")");
  expect(card).toContain("text.addAccount");
  expect(card).toContain("provider-methods");
  expect(card).toContain("provider-source-line");

  const providersArea = /<div class="empty" id="providers-empty">[\s\S]*?<\/section>/.exec(html)?.[0] || "";
  expect(providersArea).toContain('id="providers-list"');
});

test("the page follows a scan that is still running instead of asking for a reload", () => {
  // Root cause 2: the first provider-sources read answers "scanning", so the
  // page must make its own bounded follow-up reads and re-render the cards
  // once the scan settles.
  expect(app).toContain("shouldPollPluginScan");
  expect(app).toContain("PLUGIN_SCAN_POLL_MAX_ATTEMPTS");
  expect(app).toContain("PLUGIN_SCAN_POLL_INTERVAL_MS");
  expect(app).toContain('api("api/provider-sources"');
  // Never stack a request on an in-flight one, and never scan while hidden.
  expect(app).toContain("pluginScanPoll.inflight");
  expect(app).toContain("document.hidden");
  // Giving up leaves an honest note instead of a forever "scanning" banner,
  // and a scan that failed is named as a failure, in all four languages.
  expect(app).toContain("providerPluginsScanTimedOut");
  for (const lang of LOCALES) {
    expect(typeof messages[lang].providerPluginsFailed).toBe("string");
    expect(messages[lang].providerPluginsFailed.length).toBeGreaterThan(0);
    expect(typeof messages[lang].providerPluginsScanTimedOut).toBe("string");
    expect(messages[lang].providerPluginsScanTimedOut.length).toBeGreaterThan(0);
  }
});

test("a merged card with a browser method can sign in, a key-only card cannot", () => {
  const view = mergeProviderSources({
    local: listProviders(),
    novadesk: ["codex", "cursor"],
    plugins: {
      available: true,
      providers: [
        { id: "codex", package: "@x/codex", methods: [{ type: "oauth", label: "Codex (browser)", browser: true }] },
        { id: "cursor", package: "@x/cursor", methods: [{ type: "api", label: "Cursor key", browser: false, category: "key" }] },
      ],
    },
  });
  const codex = view.providers.find((provider) => provider.id === "codex");
  const cursor = view.providers.find((provider) => provider.id === "cursor");
  expect(codex.browserMethod).toBe(true);
  expect(codex.signInProvider).toBe("codex");
  expect(providerCanSignIn(codex)).toBe(true);
  expect(cursor.browserMethod).toBe(false);
  expect(providerCanSignIn(cursor)).toBe(false);
});
