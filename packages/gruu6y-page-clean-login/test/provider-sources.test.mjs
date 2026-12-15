// Pure normalization and merge tests. No network and no novadesk runtime: the
// real payload shape of `providers:list` has NOT been verified on this machine,
// so these tests pin down the tolerant behavior the code claims instead.

import { expect, test } from "bun:test";
import { listProviders, publicProvider } from "../lib/provider-registry.mjs";
import { providerCanSignIn, signInDoor } from "../ui/provider-state.js";
import {
  NOVADESK_PROVIDERS_READ,
  NATIVE_ACCOUNT_AGENTS,
  PROVIDER_PRESENCES,
  mergeProviderSources,
  nativeAgentId,
  normalizeNovaDeskProviders,
} from "../lib/provider-sources.mjs";

const LOCAL = listProviders();

function ids(items) {
  return items.map((item) => item.id);
}

test("the read name is the one novadesk declares", () => {
  expect(NOVADESK_PROVIDERS_READ).toBe("providers:list");
});

// Regression test for a real defect: the local registry used to call Google
// Antigravity `google-antigravity` while novadesk's own id is `antigravity`, so
// the merge reported a provider novadesk really has as "not in novadesk". Feeding
// novadesk's actual id list now has to land every local provider in `both`.
// The list below is novadesk's own `providers.json` id set at the time of
// writing; a future rename upstream will fail this test on purpose.
test("every local provider id lines up with novadesk's own ids", () => {
  const novadeskIds = [
    "workbuddy",
    "cursor",
    "antigravity",
    "codex",
    "zcode",
    "grok",
    "mimo-app",
    "llama-local",
    "devin",
    "yeta",
    "minimax-code",
    "workbuddy-ai",
    "qoder",
    "qoder-cn",
    "loomy",
  ];
  const view = mergeProviderSources({ local: LOCAL, novadesk: novadeskIds });
  const byId = Object.fromEntries(view.providers.map((provider) => [provider.id, provider]));
  expect(byId.antigravity.presence).toBe("both");
  expect(byId.codex.presence).toBe("both");
  // Claude is not one of novadesk's provider ids (novadesk signs in to Claude by
  // importing a token through POST /api/signin/claude-token), so it stays
  // local-only and the card says so.
  expect(byId.claude.presence).toBe("local-only");
  // The registry's specialized notices survive the merge, while codex stays clear.
  expect(byId.codex.notice).toEqual({});
  expect(byId.codex.noticeTone).toBeNull();
  expect(byId.claude.notice["zh-Hans"]).toContain("claude-cage");
  expect(byId.claude.noticeTone).toBe("danger");
  expect(byId.antigravity.notice["zh-Hans"]).toContain("未实付的账号无法通过本插件缓解你的封禁焦虑");
  expect(byId.antigravity.noticeTone).toBe("warn");
});

test("normalization accepts a bare string array", () => {
  const read = normalizeNovaDeskProviders(["antigravity", "codex"]);
  expect(read.available).toBe(true);
  expect(ids(read.items)).toEqual(["antigravity", "codex"]);
});

test("normalization accepts an array of { id, name } objects", () => {
  const read = normalizeNovaDeskProviders([
    { id: "codex", name: "Codex" },
    { id: "claude", name: "Claude" },
  ]);
  expect(read.available).toBe(true);
  expect(read.items).toEqual([
    { id: "codex", name: "Codex" },
    { id: "claude", name: "Claude" },
  ]);
});

test("normalization accepts a { providers: [...] } wrapper", () => {
  const read = normalizeNovaDeskProviders({ providers: [{ name: "Google Antigravity" }] });
  expect(read.available).toBe(true);
  // An entry carrying only a display name keys on the slug of that name, which
  // is NOT our registry id. That is why mergeProviderSources matches on both
  // the id and the name slug instead of comparing ids alone.
  expect(read.items).toEqual([{ id: "google-antigravity", name: "Google Antigravity" }]);
});

test("a name-only novadesk entry still lines up with our registry id", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: [{ name: "Google Antigravity" }] });
  const byId = Object.fromEntries(view.providers.map((provider) => [provider.id, provider]));
  expect(byId.antigravity.presence).toBe("both");
  // It matched, so it must not also appear a second time as a novadesk-only card.
  expect(view.counts.both).toBe(1);
  expect(view.counts.novadeskOnly).toBe(0);
  expect(view.counts.total).toBe(LOCAL.length);
});

test("normalization accepts a single string or object", () => {
  expect(normalizeNovaDeskProviders("codex")).toEqual({
    available: true,
    items: [{ id: "codex", name: "codex" }],
  });
  expect(normalizeNovaDeskProviders({ id: "codex", name: "Codex" })).toEqual({
    available: true,
    items: [{ id: "codex", name: "Codex" }],
  });
});

test("normalization deduplicates by id", () => {
  const read = normalizeNovaDeskProviders(["codex", { id: "codex", name: "Codex again" }]);
  expect(read.items).toEqual([{ id: "codex", name: "codex" }]);
});

test("normalization treats null, undefined and junk as unavailable", () => {
  for (const value of [null, undefined, 42, true, {}, { nope: [] }]) {
    expect(normalizeNovaDeskProviders(value).available).toBe(false);
    expect(normalizeNovaDeskProviders(value).items).toEqual([]);
  }
});

test("normalization understands the boot envelope", () => {
  expect(normalizeNovaDeskProviders({ v: 1, ok: false }).available).toBe(false);
  expect(normalizeNovaDeskProviders({ v: 1, ok: true, value: [] }).available).toBe(true);
  expect(normalizeNovaDeskProviders({ v: 1, ok: true, value: null }).available).toBe(false);
  expect(normalizeNovaDeskProviders({ v: 1, ok: true, value: ["codex"] }).items).toEqual([
    { id: "codex", name: "codex" },
  ]);
});

test("an empty novadesk list still counts as derived from novadesk", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: [] });
  expect(view.source).toBe("novadesk");
  expect(view.novadesk).toEqual({ available: true, count: 0 });
  expect(view.counts.total).toBe(LOCAL.length);
  expect(view.counts.both).toBe(0);
  expect(view.counts.localOnly).toBe(LOCAL.length);
  expect(view.counts.novadeskOnly).toBe(0);
});

test("case a: a provider in both sources is normal and carries the local sign-in mode", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: ["antigravity", "codex", "claude"] });
  expect(view.source).toBe("novadesk");
  expect(view.counts).toEqual({ total: 3, both: 3, localOnly: 0, novadeskOnly: 0, pluginOnly: 0, catalogOnly: 0 });
  for (const provider of view.providers) {
    expect(provider.presence).toBe("both");
    expect(provider.presenceNote).toBeNull();
    expect(provider.sources).toEqual({ local: true, novadesk: true });
    // The sign-in mechanism is always the local declaration.
    const local = LOCAL.find((item) => item.id === provider.id);
    expect(provider.signInMode).toBe(local.signInMode);
  }
});

test("claude (token-import) and uninstalled antigravity keep nativeSignIn false even when novadesk lists them", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: ["antigravity", "codex", "claude"] });
  const byId = Object.fromEntries(view.providers.map((provider) => [provider.id, provider]));
  expect(byId.antigravity.nativeSignIn).toBe(false);
  expect(byId.codex.nativeSignIn).toBe(true);
  expect(byId.claude.nativeSignIn).toBe(false);
  expect(providerCanSignIn(byId.claude)).toBe(false);
  expect(signInDoor(byId.claude)).toBe("none");
});

test("NATIVE_ACCOUNT_AGENTS and nativeAgentId gate native sign-in to built-in CLI agents", () => {
  expect([...NATIVE_ACCOUNT_AGENTS]).toEqual([
    "codex",
    "copilot",
    "gemini",
  ]);
  expect(nativeAgentId("  Gemini ")).toBe("gemini");
  expect(nativeAgentId("codex")).toBe("codex");
  expect(nativeAgentId("copilot")).toBe("copilot");
  for (const retired of ["claude", "antigravity", "zed", "factory", "mimo", "mystery-ai", "xfyun", "", null]) {
    expect(nativeAgentId(retired)).toBeNull();
  }

  const customLocal = [{ ...LOCAL[0], id: "custom-oauth", agentId: "custom-oauth", name: "Custom OAuth" }];
  const view = mergeProviderSources({ local: customLocal, novadesk: ["custom-oauth"] });
  expect(view.providers[0].nativeSignIn).toBe(false);
  expect(providerCanSignIn(view.providers[0])).toBe(false);
});

test("case b: a novadesk-only card distinguishes built-in agents from custom providers and prints no paragraph", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: ["codex", "gemini", "mystery-ai"] });
  const builtin = view.providers.find((provider) => provider.id === "gemini");
  expect(builtin).toBeTruthy();
  expect(builtin.presence).toBe("novadesk-only");
  expect(builtin.sources).toEqual({ local: false, novadesk: true });
  expect(builtin.nativeSignIn).toBe(true);
  expect(providerCanSignIn(builtin)).toBe(true);
  expect(builtin.description).toEqual({});
  expect(builtin.capability.reason).toEqual({});
  expect(builtin.notice).toBeNull();
  expect(builtin.presenceNote).toBeNull();

  const custom = view.providers.find((provider) => provider.id === "mystery-ai");
  expect(custom).toBeTruthy();
  expect(custom.presence).toBe("novadesk-only");
  expect(custom.sources).toEqual({ local: false, novadesk: true });
  expect(custom.capability.state).toBe("pending");
  // Without an installed plugin, a custom non-built-in provider does not get a
  // dead `novadesk accounts add` door, and still prints no prose.
  expect(custom.nativeSignIn).toBe(false);
  expect(providerCanSignIn(custom)).toBe(false);
  expect(custom.description).toEqual({});
  expect(custom.capability.reason).toEqual({});
  expect(custom.notice).toBeNull();
  expect(custom.presenceNote).toBeNull();
  // It carries none of the local capabilities, so nothing can be promoted.
  expect(custom.agentId).toBe("mystery-ai");
  expect(custom.authHosts).toEqual([]);
  expect(custom.callbackPort).toBeNull();
  expect(view.counts).toEqual({ total: 5, both: 1, localOnly: 2, novadeskOnly: 2, pluginOnly: 0, catalogOnly: 0 });
});

test("case c: a local provider novadesk omits is annotated, not removed", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: ["codex"] });
  const card = view.providers.find((provider) => provider.id === "claude");
  expect(card.presence).toBe("local-only");
  expect(card.sources).toEqual({ local: true, novadesk: false });
  // One line, and it is the registry's own reminder: the card sits in the
  // other-providers list, where the tag and the source line already say where
  // it came from, so the description and the "novadesk does not list it" note
  // were two more paragraphs around one sentence.
  expect(card.description).toEqual({});
  expect(card.presenceNote).toBeNull();
  for (const lang of ["en", "zh-Hans", "zh-Hant", "ja"]) {
    expect(card.notice[lang]).toBeTruthy();
  }
  expect(card.notice["zh-Hans"]).toContain("claude-cage");
  expect(card.noticeTone).toBe("danger");
  expect(view.counts).toEqual({ total: 3, both: 1, localOnly: 2, novadeskOnly: 0, pluginOnly: 0, catalogOnly: 0 });
});

test("an unavailable novadesk list degrades to the local registry without false claims", () => {
  for (const novadesk of [undefined, null, { v: 1, ok: false }, 42]) {
    const view = mergeProviderSources({ local: LOCAL, novadesk });
    expect(view.source).toBe("local");
    expect(view.novadesk.available).toBe(false);
    expect(view.counts).toEqual({ total: LOCAL.length, both: 0, localOnly: 0, novadeskOnly: 0, pluginOnly: 0, catalogOnly: 0 });
    for (const provider of view.providers) {
      expect(provider.presence).toBe("local-unknown");
      // We must not claim novadesk lacks a provider when we never read the list.
      expect(provider.presenceNote).toBeNull();
    }
  }
});

test("an unreadable novadesk list cannot take away a built-in provider's sign-in entry", () => {
  // Regression for the card that showed only "report a problem": the native
  // door was gated on `inNovaDesk`, so a failed `providers:list` handover removed
  // the only entry codex has. That door is `novadesk accounts add <agent>`,
  // which never reads the list, so the entry has to survive the failed read.
  const view = mergeProviderSources({ local: LOCAL, novadesk: undefined });
  const byId = Object.fromEntries(view.providers.map((provider) => [provider.id, provider]));
  expect(byId.codex.nativeSignIn).toBe(true);
  expect(providerCanSignIn(byId.codex)).toBe(true);
  expect(signInDoor(byId.codex)).toBe("native");
  // Uninstalled antigravity and token-import claude do not receive a native door.
  expect(byId.antigravity.nativeSignIn).toBe(false);
  expect(byId.claude.nativeSignIn).toBe(false);
  // The card still says honestly that novadesk's list was never read.
  expect(byId.codex.presence).toBe("local-unknown");
  expect(byId.codex.presenceNote).toBeNull();
});

test("a novadesk list that WAS read keeps the final say over the native door", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: ["workbuddy"] });
  const byId = Object.fromEntries(view.providers.map((provider) => [provider.id, provider]));
  expect(byId.codex.nativeSignIn).toBe(false);
  expect(providerCanSignIn(byId.codex)).toBe(false);
  expect(byId.codex.presence).toBe("local-only");
});

test("an installed plugin still wins over the native door when the list is unreadable", () => {
  const view = mergeProviderSources({
    local: LOCAL,
    novadesk: undefined,
    plugins: {
      available: true,
      providers: [
        { id: "antigravity", package: "@x/antigravity", methods: [{ type: "oauth", label: "Antigravity (browser)", category: "browser", runnable: true }] },
      ],
    },
  });
  const card = view.providers.find((provider) => provider.id === "antigravity");
  expect(card.nativeSignIn).toBe(false);
  expect(signInDoor(card)).toBe("plugin");
});

test("signInProvider carries the installed plugin entry id the service loads", () => {
  const plugins = {
    available: true,
    providers: [
      { id: "workbuddy", package: "@x/workbuddy", methods: [{ type: "oauth", label: "WorkBuddy (browser)", category: "browser" }] },
      { id: "google-antigravity", package: "@x/antigravity", methods: [{ type: "oauth", label: "Antigravity (browser)", category: "browser" }] },
      { id: "kiro", package: "@x/kiro", methods: [{ type: "oauth", label: "Kiro (browser)", category: "browser" }] },
    ],
  };
  const view = mergeProviderSources({
    local: LOCAL,
    novadesk: ["workbuddy", { name: "Google Antigravity" }],
    plugins,
  });
  const byId = Object.fromEntries(view.providers.map((provider) => [provider.id, provider]));

  // novadesk-only: the card id and the installed plugin entry id line up.
  expect(byId.workbuddy.presence).toBe("novadesk-only");
  expect(byId.workbuddy.signInProvider).toBe("workbuddy");

  // Matched by the slug of the display name: the local card id is
  // `antigravity` while the installed plugin entry (and therefore the id the
  // service passes to defaultLoadProvider) is `google-antigravity`.
  expect(byId.antigravity.presence).toBe("both");
  expect(byId.antigravity.signInProvider).toBe("google-antigravity");

  // plugin-only: the card is the plugin entry itself.
  expect(byId.kiro.presence).toBe("plugin-only");
  expect(byId.kiro.signInProvider).toBe("kiro");

  // No matched plugin entry: nothing is fabricated.
  expect(byId.claude.pluginPackage).toBeNull();
  expect(byId.claude.signInProvider).toBeNull();
});

test("the merged projection stays public and leak-free", () => {
  const view = mergeProviderSources({ local: LOCAL, novadesk: ["codex", "mystery-ai"] });
  expect(JSON.stringify(view)).not.toMatch(
    /client[_-]?secret|client[_-]?id|access[_-]?token|refresh[_-]?token|api[_-]?key|password/i,
  );
  for (const provider of view.providers) {
    expect(PROVIDER_PRESENCES).toContain(provider.presence);
  }
  // The local projection used here is exactly the public one.
  expect(LOCAL).toEqual(listProviders());
  expect(LOCAL[0]).toEqual(publicProvider(LOCAL[0]));
});

// The catalogue layer is what makes "scan the user's novadesk" true: the cards
// come from files on the user's machine, so a provider novadesk adds later shows
// up without a release. What it must never do is offer a sign-in entry for a
// provider whose plugin is not installed.
test("catalogue providers novadesk offers but nothing can sign into become catalog cards", () => {
  const merged = mergeProviderSources({
    local: LOCAL,
    novadesk: { ok: true, value: ["Antigravity", "Codex"] },
    plugins: { available: true, providers: [{ id: "workbuddy-ai", name: "WorkBuddy AI", package: "@novadesk-community/opencode-workbuddy-auth", methods: [{ kind: "browser" }] }] },
    catalog: {
      available: true,
      providers: [
        { id: "workbuddy-ai", name: "WorkBuddy AI", package: "@novadesk-community/opencode-workbuddy-auth" },
        { id: "opencode-zen-free", name: "OpenCode Zen Free", package: "@novadesk-community/opencode-zen-auth" },
      ],
    },
  });
  const catalogCards = merged.providers.filter((item) => item.presence === "catalog");
  expect(ids(catalogCards)).toEqual(["opencode-zen-free"]);
  expect(merged.counts.catalogOnly).toBe(1);
  // An already covered provider must not be listed twice.
  expect(ids(merged.providers).filter((id) => id === "workbuddy-ai")).toHaveLength(1);
});

test("a catalog card offers no sign-in entry and prints no paragraph about it", () => {
  const merged = mergeProviderSources({
    local: [],
    novadesk: { ok: true, value: [] },
    plugins: { available: true, providers: [] },
    catalog: { available: true, providers: [{ id: "solo", name: "Solo", package: "pkg" }] },
  });
  const card = merged.providers[0];
  expect(card.presence).toBe("catalog");
  expect(card.signInProvider).toBeNull();
  expect(card.authMethods).toEqual([]);
  expect(card.browserMethod).toBe(false);
  expect(card.linkOnly).toBe(true);
  expect(card.pluginPackage).toBe("pkg");
  // The 未安装 tag and the market source line carry the whole story. A
  // paragraph repeating "the plugin is not installed" was three lines of noise
  // on a card whose only action is 报告问题.
  expect(card.description).toEqual({});
  expect(card.notice).toBeNull();
  expect(card.capability.reason).toEqual({});
  expect(card.sources).toEqual({ local: false, novadesk: false, market: true });
});

test("an unavailable catalog adds nothing rather than an empty claim", () => {
  const merged = mergeProviderSources({
    local: LOCAL,
    novadesk: { ok: true, value: [] },
    plugins: { available: true, providers: [] },
    catalog: { available: false, providers: [] },
  });
  expect(merged.providers.every((item) => item.presence !== "catalog")).toBe(true);
  expect(merged.counts.catalogOnly).toBe(0);
  expect(merged.catalog).toEqual({ available: false, count: 0 });
});

test("Google AGY and Claude family notices apply across novadesk-only, plugin-only and catalog cards while keeping sign-in open", () => {
  const oauthMethod = [{ type: "oauth", label: "Sign in", browser: true, category: "browser", runnable: true }];
  const merged = mergeProviderSources({
    local: LOCAL,
    novadesk: [
      { id: "agy-cli", name: "Antigravity (local agy)" },
      { id: "claude-code", name: "Claude Code" },
      "codex",
      "gemini",
      "anthropic",
    ],
    plugins: {
      available: true,
      providers: [
        { id: "agy-cli", package: "@novadesk-community/opencode-agy-cli-auth", methods: oauthMethod },
        { id: "claude-code", package: "@novadesk-community/opencode-claude-code-auth", methods: oauthMethod },
        { id: "agy-extra", name: "AGY Extra", package: "@example/opencode-agy-extra", methods: oauthMethod },
        { id: "claudecode", name: "ClaudeCode", package: "@example/opencode-claudecode", methods: oauthMethod },
      ],
    },
    catalog: {
      available: true,
      providers: [
        { id: "antigravity-pro", name: "Antigravity Pro", package: "@novadesk-community/opencode-antigravity-pro" },
        { id: "claude-max", name: "Claude Max", package: "@novadesk-community/opencode-claude-max" },
        { id: "cursor", name: "Cursor", package: "@novadesk-community/opencode-cursor-auth" },
      ],
    },
  });
  const byId = Object.fromEntries(merged.providers.map((provider) => [provider.id, provider]));

  // AGY family across novadesk-only, plugin-only and catalog cards.
  for (const id of ["agy-cli", "agy-extra", "antigravity-pro"]) {
    expect(byId[id], id).toBeTruthy();
    expect(byId[id].noticeTone, id).toBe("warn");
    expect(byId[id].notice["zh-Hans"], id).toContain("未实付的账号无法通过本插件缓解你的封禁焦虑");
    expect(byId[id].notice["zh-Hans"], id).toContain("暂时不建议通过 novadesk 使用 agy 供应商");
    expect(byId[id].notice.en, id).toBeTruthy();
  }
  expect(byId["agy-cli"].presence).toBe("novadesk-only");
  expect(providerCanSignIn(byId["agy-cli"])).toBe(true);
  expect(byId["agy-extra"].presence).toBe("plugin-only");
  expect(providerCanSignIn(byId["agy-extra"])).toBe(true);
  expect(byId["antigravity-pro"].presence).toBe("catalog");

  // Claude family across novadesk-only, plugin-only and catalog cards.
  for (const id of ["claude-code", "claudecode", "claude-max"]) {
    expect(byId[id], id).toBeTruthy();
    expect(byId[id].noticeTone, id).toBe("danger");
    expect(byId[id].notice["zh-Hans"], id).toContain("请不要通过本插件来使用 Claude");
    expect(byId[id].notice["zh-Hans"], id).toContain("claude-cage");
    expect(byId[id].notice.en, id).toContain("claude-cage");
  }
  expect(byId["claude-code"].presence).toBe("novadesk-only");
  expect(providerCanSignIn(byId["claude-code"])).toBe(true);
  expect(byId.claudecode.presence).toBe("plugin-only");
  expect(providerCanSignIn(byId.claudecode)).toBe(true);
  expect(byId["claude-max"].presence).toBe("catalog");

  // Codex, Gemini, Anthropic and Cursor remain free of specialized warnings.
  expect(byId.codex.notice).toEqual({});
  expect(byId.codex.noticeTone).toBeNull();
  for (const id of ["gemini", "anthropic", "cursor"]) {
    expect(byId[id].notice, id).toBeNull();
    expect(byId[id].noticeTone, id).toBeNull();
  }
});

test("mergeProviderSources preserves raw pluginProviderId alongside slugged card id", () => {
  const oauthMethod = [{ type: "oauth", label: "Sign in", browser: true, category: "browser", runnable: true }];
  const merged = mergeProviderSources({
    local: LOCAL,
    novadesk: ["My_NovaDesk_Provider"],
    plugins: {
      available: true,
      providers: [
        { id: "My_Plugin_Provider", name: "My Plugin Provider", package: "@x/my-plugin", methods: oauthMethod },
        { id: "My_NovaDesk_Provider", package: "@x/my-novadesk", methods: oauthMethod },
      ],
    },
  });
  const byId = Object.fromEntries(merged.providers.map((p) => [p.id, p]));

  expect(byId["my-plugin-provider"]).toBeTruthy();
  expect(byId["my-plugin-provider"].presence).toBe("plugin-only");
  expect(byId["my-plugin-provider"].id).toBe("my-plugin-provider");
  expect(byId["my-plugin-provider"].pluginProviderId).toBe("My_Plugin_Provider");
  expect(byId["my-plugin-provider"].signInProvider).toBe("My_Plugin_Provider");

  expect(byId["my-novadesk-provider"]).toBeTruthy();
  expect(byId["my-novadesk-provider"].presence).toBe("novadesk-only");
  expect(byId["my-novadesk-provider"].id).toBe("my-novadesk-provider");
  expect(byId["my-novadesk-provider"].pluginProviderId).toBe("My_NovaDesk_Provider");
  expect(byId["my-novadesk-provider"].signInProvider).toBe("My_NovaDesk_Provider");
});

test("uninstalled antigravity populates pluginPackage and sources.market from matching catalog entry", () => {
  for (const catalogProvider of [
    { id: "antigravity", name: "Google Antigravity", package: "@novadesk-community/opencode-antigravity-auth" },
    { id: "agy", name: "AGY", package: "@novadesk-community/opencode-agy-auth" },
  ]) {
    const view = mergeProviderSources({
      local: LOCAL,
      novadesk: ["antigravity", "codex"],
      plugins: { available: true, providers: [] },
      catalog: { available: true, providers: [catalogProvider] },
    });
    const agy = view.providers.find((p) => p.id === "antigravity");
    expect(agy.nativeSignIn).toBe(false);
    expect(agy.pluginPackage).toBe(catalogProvider.package);
    expect(agy.sources).toEqual({ local: true, novadesk: true, market: true });
    expect(view.providers.filter((p) => p.presence === "catalog")).toHaveLength(0);
  }

  // When an installed plugin covers antigravity, the installed plugin wins.
  const installed = mergeProviderSources({
    local: LOCAL,
    novadesk: ["antigravity"],
    plugins: {
      available: true,
      providers: [
        {
          id: "antigravity",
          package: "@installed/antigravity",
          methods: [{ type: "oauth", label: "Antigravity (browser)", category: "browser", runnable: true }],
        },
      ],
    },
    catalog: {
      available: true,
      providers: [{ id: "agy", name: "AGY", package: "@novadesk-community/opencode-agy-auth" }],
    },
  });
  const agyInstalled = installed.providers.find((p) => p.id === "antigravity");
  expect(agyInstalled.pluginPackage).toBe("@installed/antigravity");
  expect(agyInstalled.sources).toEqual({ local: true, novadesk: true });
  expect(signInDoor(agyInstalled)).toBe("plugin");
});
