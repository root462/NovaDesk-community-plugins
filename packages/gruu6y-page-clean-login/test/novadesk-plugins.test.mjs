// Second-layer tests: classification, the degraded scan, and the TTL cache.
//
// These tests never import a provider plugin and never spawn a child process.
// `scanNovaDeskPlugins` accepts an injected `execFile`, and `createPluginScanner`
// accepts an injected `scan`, so both are exercised entirely in-process.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_HINT,
  classifyMethod,
  createPluginScanner,
  normalizePluginDir,
  normalizeScan,
  pluginRootDir,
  scanNovaDeskPlugins,
  unavailableScan,
} from "../lib/novadesk-plugins.mjs";

// ---------- classification ----------

test("a browser oauth method is a browser method", () => {
  for (const label of [
    "Cursor (browser)",
    "WorkBuddy account (browser)",
    "WorkBuddy AI account (browser)",
    "Sign in with Example (官方授权页)",
    "网页登录",
  ]) {
    const method = classifyMethod({ type: "oauth", label, authorize: () => {} });
    expect(method.browser).toBe(true);
    expect(method.category).toBe("browser");
  }
});

// Every runnable oauth method that is not a local-session reuse ends in a page
// the browser opens: an authorize URL, a device-confirmation page, a vendor's
// integrations page for a pasted token. The scan cannot name the exact kind from
// a label, and it no longer pretends the kind is unknown — the label is not
// evidence enough to call a real sign-in unsupported.
test("an oauth method whose label names no kind is still a browser flow", () => {
  for (const label of [
    "Kiro (Google, GitHub, AWS Builder ID, IAM Identity Center)",
    "Minimax Code account",
    "Sign in with Qoder PAT",
    "Sign in with Qoder CN Enterprise (VPC)",
    "Sign in with QwenWork",
    "ZCode: Z.ai GLM Coding Plan",
    "Loomy 手机验证码登录（讯飞）",
  ]) {
    const method = classifyMethod({ type: "oauth", label, authorize: () => {} });
    expect(method.category).toBe("browser");
    expect(method.runnable).toBe(true);
  }
});

test("a local-session oauth method is never a browser method", () => {
  for (const label of [
    "cursor-agent's sign-in",
    "Devin CLI's sign-in",
    "Kiro CLI's or Kiro IDE's sign-in",
    "WorkBuddy desktop's sign-in",
    "ZCode app's sign-in",
    "桌面端登录",
    "本地登录",
  ]) {
    expect(LOCAL_HINT.test(label)).toBe(true);
    expect(classifyMethod({ type: "oauth", label, authorize: () => {} }).browser).toBe(false);
  }
});

test("an api method is never a browser method, authorize or not", () => {
  expect(classifyMethod({ type: "api", label: "Cursor API key", authorize: () => {} }).browser).toBe(false);
  expect(classifyMethod({ type: "api", label: "GLM Coding Plan API key" }).browser).toBe(false);
});

test("an oauth method without an authorize function is not a browser method", () => {
  expect(classifyMethod({ type: "oauth", label: "Something account" }).browser).toBe(false);
  // Without an authorize function the method cannot be run at all, so it is
  // unknown rather than pending.
  expect(classifyMethod({ type: "oauth", label: "Something account" }).category).toBe("unknown");
});

test("the child-process boolean form of authorize is honored", () => {
  expect(classifyMethod({ type: "oauth", label: "Account (browser)", hasAuthorize: true }).browser).toBe(true);
  expect(classifyMethod({ type: "oauth", label: "Account (browser)", hasAuthorize: false }).browser).toBe(false);
});

test("junk still yields a shaped method without throwing", () => {
  expect(classifyMethod()).toEqual({
    type: "",
    label: "",
    browser: false,
    category: "unknown",
    prompts: [],
    runnable: false,
  });
  expect(classifyMethod({ type: 42, label: null })).toEqual({
    type: "",
    label: "",
    browser: false,
    category: "unknown",
    prompts: [],
    runnable: false,
  });
});

// ---------- normalization ----------

test("normalizeScan keeps only public, bounded fields", () => {
  const raw = {
    available: true,
    providers: [
      {
        id: "cursor",
        package: "@novadesk-community/opencode-cursor-auth",
        methods: [
          { type: "oauth", label: "Cursor (browser)", hasAuthorize: true, authorize: () => {} },
          { type: "oauth", label: "cursor-agent's sign-in", hasAuthorize: true },
          { type: "api", label: "Cursor API key", hasAuthorize: false },
        ],
      },
    ],
  };
  const scan = normalizeScan(raw);
  expect(scan.available).toBe(true);
  expect(scan.providers).toEqual([
    {
      id: "cursor",
      name: null,
      api: "",
      package: "@novadesk-community/opencode-cursor-auth",
      dir: null,
      methods: [
        { type: "oauth", label: "Cursor (browser)", browser: true, category: "browser", prompts: [], runnable: true },
        { type: "oauth", label: "cursor-agent's sign-in", browser: false, category: "local", prompts: [], runnable: true },
        { type: "api", label: "Cursor API key", browser: false, category: "key", prompts: [], runnable: false },
      ],
    },
  ]);
  // No authorize function survives into the serializable projection.
  expect(JSON.stringify(scan)).not.toContain("authorize");
});

test("normalizeScan keeps the display name each provider declared", () => {
  // One package can expose several providers, so the name travels per provider
  // id, never per package. A blank name is no name, and the field is bounded
  // like every other string in the projection.
  const scan = normalizeScan({
    available: true,
    providers: [
      { id: "workbuddy", name: "WorkBuddy", methods: [] },
      { id: "workbuddy-ai", name: "WorkBuddy AI", methods: [] },
      { id: "zcode", name: "   ", methods: [] },
      { id: "loomy", name: `  ${"L".repeat(400)}  `, methods: [] },
    ],
  });
  expect(scan.providers.map((provider) => provider.name)).toEqual([
    "WorkBuddy",
    "WorkBuddy AI",
    null,
    "L".repeat(120),
  ]);
});

test("normalizeScan deduplicates provider ids and rejects junk", () => {
  const scan = normalizeScan({
    available: true,
    providers: [
      { id: "codex", methods: [] },
      { id: "codex", methods: [{ type: "oauth", label: "second", browser: true }] },
      null,
      42,
    ],
  });
  expect(scan.providers.map((provider) => provider.id)).toEqual(["codex"]);
});

test("normalizeScan is idempotent and preserves an existing browser flag", () => {
  const once = normalizeScan({
    available: true,
    providers: [{ id: "x", methods: [{ type: "oauth", label: "X (browser)", hasAuthorize: true }] }],
  });
  expect(once.providers[0].methods[0].browser).toBe(true);
  expect(once.providers[0].methods[0].category).toBe("browser");
  const twice = normalizeScan(once);
  expect(twice).toEqual(once);
});

test("normalizeScan re-derives a category for a legacy fixture without one", () => {
  // A stored scan entry can carry only the legacy `browser` boolean with no
  // `category`. Re-normalizing used to read an undeclared `type` in that
  // branch and die with a ReferenceError.
  const scan = normalizeScan({
    available: true,
    providers: [
      {
        id: "x",
        methods: [
          { type: "oauth", label: "X sign-in", browser: false },
          { type: "api", label: "X key", browser: false, runnable: false },
          { type: "oauth", label: "X other", browser: false, hasAuthorize: true },
        ],
      },
    ],
  });
  expect(scan.available).toBe(true);
  expect(scan.providers[0].methods.map((method) => method.category)).toEqual([
    "unknown",
    "key",
    "pending",
  ]);
});

test("normalizeScan keeps valid dirs, normalizes backslashes, and rejects unsafe dirs", () => {
  expect(normalizePluginDir("@scope/pkg")).toBe("@scope/pkg");
  expect(normalizePluginDir("opencode-xfyun-maas-auth")).toBe("opencode-xfyun-maas-auth");
  expect(normalizePluginDir("@scope\\pkg")).toBe("@scope/pkg");

  for (const bad of [
    null,
    undefined,
    42,
    "",
    "a".repeat(257),
    "../outside",
    "..\\outside",
    "/etc",
    "\\etc",
    "C:/foo",
    "a/b/c",
    "./pkg",
    "@scope",
    "@/pkg",
    ".hidden",
    "@scope/.hidden",
    "pkg/",
    "foo\u0000bar",
    "foo\nbar",
  ]) {
    expect(normalizePluginDir(bad)).toBeNull();
  }

  const scan = normalizeScan({
    available: true,
    providers: [
      { id: "scoped", dir: "@scope\\pkg", methods: [] },
      { id: "unscoped", dir: "opencode-xfyun-maas-auth", methods: [] },
      { id: "traversal", dir: "../outside", methods: [] },
      { id: "abs", dir: "/etc", methods: [] },
      { id: "drive", dir: "C:/foo", methods: [] },
      { id: "nested", dir: "a/b/c", methods: [] },
    ],
  });
  expect(scan.providers.map((provider) => [provider.id, provider.dir])).toEqual([
    ["scoped", "@scope/pkg"],
    ["unscoped", "opencode-xfyun-maas-auth"],
    ["traversal", null],
    ["abs", null],
    ["drive", null],
    ["nested", null],
  ]);
});

test("anything other than a recognized scan degrades to unavailable", () => {
  for (const raw of [null, undefined, 42, {}, { available: false }, { available: true, providers: "nope" }]) {
    expect(normalizeScan(raw)).toEqual(unavailableScan());
    expect(normalizeScan(raw).available).toBe(false);
  }
});

// ---------- plugin root ----------

test("the plugin root follows NOVADESK_CONFIG_DIR, XDG_CONFIG_HOME, then ~/.config", () => {
  const scope = join("plugins", "node_modules");
  expect(pluginRootDir({ NOVADESK_CONFIG_DIR: join("/tmp", "custom") })).toBe(join("/tmp", "custom", scope));
  expect(pluginRootDir({ XDG_CONFIG_HOME: join("/tmp", "xdg") })).toBe(join("/tmp", "xdg", "novadesk", scope));
  expect(pluginRootDir({})).toBe(join(homedir(), ".config", "novadesk", scope));
});

// ---------- scanNovaDeskPlugins (injected execFile) ----------

function fakeExecFile(impl) {
  const calls = [];
  const fn = (file, args, options, callback) => {
    calls.push({ file, args, options });
    impl(file, args, options, callback);
  };
  fn.calls = calls;
  return fn;
}

test("scanNovaDeskPlugins runs the runtime with -e, a timeout and the resolved root", async () => {
  const output = JSON.stringify({
    available: true,
    providers: [{ id: "cursor", package: "@x/cursor", methods: [{ type: "oauth", label: "Cursor (browser)", hasAuthorize: true }] }],
  });
  const exec = fakeExecFile((_file, _args, _options, callback) => callback(null, `${output}\n`));
  const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: join("/tmp", "novadesk") }, execFile: exec, timeoutMs: 5000 });
  expect(scan.available).toBe(true);
  expect(scan.providers[0].methods[0]).toEqual({
    type: "oauth",
    label: "Cursor (browser)",
    browser: true,
    category: "browser",
    prompts: [],
    runnable: true,
  });
  expect(exec.calls).toHaveLength(1);
  const call = exec.calls[0];
  expect(call.args[0]).toBe("-e");
  expect(call.args[1]).toContain("CLEAN_LOGIN_PLUGIN_ROOT");
  expect(call.args[1]).not.toContain("authorize(");
  expect(call.options.timeout).toBe(5000);
  expect(call.options.killSignal).toBe("SIGKILL");
  expect(call.options.env.CLEAN_LOGIN_PLUGIN_ROOT).toBe(pluginRootDir({ NOVADESK_CONFIG_DIR: join("/tmp", "novadesk") }));
  // Defect 1 regression: the child must enumerate every scope under
  // node_modules, never one hardcoded scope.
  expect(call.args[1]).not.toContain("@novadesk-community");
  expect(call.args[1]).toContain("scopeDir");
});

test("scanNovaDeskPlugins finds providers in every scope under node_modules", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-scan-"));
  try {
    // A custom-named scoped package (no novadesk manifest field, no opencode-/
    // novadesk- prefix) is admitted exactly the way novadesk itself knows it:
    // through the installed-plugin registry <config>/plugins.json that
    // `novadesk plugin add` maintains. Without that evidence the package is
    // indistinguishable from a plugin's own scoped transitive dependency
    // (the @aws-sdk/@smithy/@earendil-works noise of issue #164), so the
    // registry is the admission path this fixture pins.
    writeFileSync(
      join(dir, "plugins.json"),
      JSON.stringify({
        plugins: [
          { spec: "@novadesk-community/pkg-a" },
          { spec: "@roadkid/pkg-b@latest" },
        ],
      }),
    );
    for (const [scope, pkg, id] of [
      ["@novadesk-community", "pkg-a", "alpha"],
      ["@roadkid", "pkg-b", "loomy"],
    ]) {
      const p = join(dir, "plugins", "node_modules", scope, pkg);
      mkdirSync(p, { recursive: true });
      writeFileSync(join(p, "package.json"), JSON.stringify({ name: `${scope}/${pkg}`, type: "module", main: "./index.mjs" }));
      writeFileSync(
        join(p, "index.mjs"),
        `export const F = async () => ({ auth: { provider: ${JSON.stringify(id)}, methods: [{ type: "oauth", label: "Sign in with ${id} PAT", authorize: async () => {} }] } });\n`,
      );
    }
    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 8000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id).sort()).toEqual(["alpha", "loomy"]);
    const loomy = scan.providers.find((provider) => provider.id === "loomy");
    expect(loomy.package).toBe("@roadkid/pkg-b");
    // A runnable oauth method is a browser flow whatever its label says: the
    // exact kind (page, device code, token exchange) is decided by authorize().
    expect(loomy.methods[0]).toEqual({
      type: "oauth",
      label: "Sign in with loomy PAT",
      browser: true,
      category: "browser",
      prompts: [],
      runnable: true,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Regression: the per-package loop used to read `dirent`, which only exists in
// the scope loop's inner block, so a package.json WITHOUT a `name` threw a
// ReferenceError inside the child. That took the whole scan down: the parent
// saw `available:false, providers:[]`, every provider card lost its sign-in
// entry and the page showed nothing but "waiting for verification". One broken
// package may contribute zero providers; it may never fail the scan.
test("a package without a name degrades to itself, never to a failed scan", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-nameless-"));
  try {
    const root = join(dir, "plugins", "node_modules");
    const good = join(root, "@scope", "good-auth");
    mkdirSync(good, { recursive: true });
    writeFileSync(
      join(good, "package.json"),
      JSON.stringify({ name: "@scope/good-auth", type: "module", main: "./index.mjs" }),
    );
    writeFileSync(
      join(good, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "good", methods: [{ type: "oauth", label: "Good (browser)", authorize: async () => {} }] } });\n`,
    );

    // A bundled build can ship a package.json without a name; when placed under
    // a scope it falls back to the directory name instead of crashing.
    const nameless = join(root, "@scope", "browser");
    mkdirSync(nameless, { recursive: true });
    writeFileSync(join(nameless, "package.json"), JSON.stringify({ type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(nameless, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "nameless", methods: [] } });\n`,
    );

    // An ordinary unscoped dependency (for example yaml with yaml/browser)
    // must be skipped AND its subdirectories must never be descended into.
    const badpkg = join(root, "badpkg");
    const badSub = join(badpkg, "browser");
    mkdirSync(badSub, { recursive: true });
    writeFileSync(
      join(badpkg, "package.json"),
      JSON.stringify({ name: "badpkg", type: "module", main: "./index.mjs" }),
    );
    writeFileSync(
      join(badpkg, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "badpkg", methods: [] } });\n`,
    );
    writeFileSync(join(badSub, "package.json"), JSON.stringify({ type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(badSub, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "nested-bad", methods: [] } });\n`,
    );

    // A factory that throws must cost its own package only, never the scan.
    const exploding = join(root, "@scope", "exploding");
    mkdirSync(exploding, { recursive: true });
    writeFileSync(
      join(exploding, "package.json"),
      JSON.stringify({ name: "@scope/exploding", type: "module", main: "./index.mjs" }),
    );
    writeFileSync(
      join(exploding, "index.mjs"),
      `export const F = async () => { throw new Error("factory exploded"); };\n`,
    );

    // The good and nameless packages are custom-named scoped packages, which
    // are indistinguishable from a plugin's transitive dependencies without
    // evidence. novadesk's installed-plugin registry is that evidence: the
    // explosion fixture has no registry entry and no admission shape, so it
    // is never even imported (the strongest isolation possible). A non-npm
    // spec (github:user/browser) carries no reliable package name, so the
    // scan also matches the basename of the spec text — the directory name
    // the package lands in.
    writeFileSync(
      join(dir, "plugins.json"),
      JSON.stringify({
        plugins: [{ spec: "@scope/good-auth" }, { spec: "github:user/browser" }],
      }),
    );

    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.available).toBe(true);
    // A successful scan carries no error at all, so nothing can be shown as a
    // failed scan.
    expect(scan.error).toBeUndefined();
    expect(scan.providers.map((provider) => provider.id).sort()).toEqual(["good", "nameless"]);
    // The nameless package falls back to its directory name, not to a crash.
    const namelessScan = scan.providers.find((provider) => provider.id === "nameless");
    expect(namelessScan.package).toBe("browser");
    expect(namelessScan.dir).toBe("@scope/browser");
    // The good provider keeps its browser method, which is what makes a card
    // signable again.
    const goodScan = scan.providers.find((provider) => provider.id === "good");
    expect(goodScan.methods[0]).toMatchObject({ type: "oauth", category: "browser", runnable: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Regression: the scanner only understood an entry module that exports a
// FACTORY returning `{ auth }`. novadesk and OpenCode also load a plugin as
// `export default { id, server }`, where `server` is the plugin function and
// its return value carries the same auth hooks. A package shipping only that
// shape (agy-cli does) therefore contributed no provider at all: its card fell
// through to the market layer and said "not installed" while the plugin sat on
// disk with a perfectly good sign-in method.
test("a plugin that exports only the host shape still names its provider", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-hostshape-"));
  try {
    const p = join(dir, "plugins", "node_modules", "@novadesk-community", "opencode-agy-cli-auth");
    mkdirSync(p, { recursive: true });
    writeFileSync(join(p, "package.json"), JSON.stringify({ name: "@novadesk-community/opencode-agy-cli-auth", type: "module", main: "./opencode.mjs" }));
    // The host shape: no named factory at all, only the { id, server } default.
    writeFileSync(
      join(p, "index.mjs"),
      `export default { id: "agy-cli", server: async () => ({ auth: { provider: "agy-cli", methods: [{ type: "oauth", label: "Sign in with Google", authorize: async () => {} }] } }) };\n`,
    );
    writeFileSync(join(p, "opencode.mjs"), `export { default } from "./index.mjs";\n`);

    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id)).toEqual(["agy-cli"]);
    const agy = scan.providers[0];
    expect(agy.package).toBe("@novadesk-community/opencode-agy-cli-auth");
    // The method must survive the host shape too: a provider with no method
    // would still have no door on its card.
    expect(agy.methods[0]).toMatchObject({ type: "oauth", category: "browser", runnable: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A package that ships both shapes (devin, loomy) describes its provider twice.
// Only one entry may survive — the parent's normalizeScan drops the duplicate,
// keeping the first — so the named factory has to be tried before the host
// shape. That ordering is the guarantee this test pins: with it the card shows
// the method the package itself named, not the host's fallback.
test("a package that ships both shapes keeps the named factory's provider", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-bothshapes-"));
  try {
    const p = join(dir, "plugins", "node_modules", "@scope", "opencode-devin-auth");
    mkdirSync(p, { recursive: true });
    writeFileSync(join(p, "package.json"), JSON.stringify({ name: "@scope/opencode-devin-auth", type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(p, "index.mjs"),
      [
        `const namedAuth = { provider: "devin", methods: [{ type: "oauth", label: "Devin (browser)", authorize: async () => {} }] };`,
        `const hostAuth = { provider: "devin", methods: [{ type: "oauth", label: "HOST SHAPE WINS", authorize: async () => {} }] };`,
        `export const DevinAuthPlugin = async () => ({ auth: namedAuth });`,
        `export default { id: "devin", setup: () => {}, server: async () => ({ auth: hostAuth }) };`,
        "",
      ].join("\n"),
    );

    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id)).toEqual(["devin"]);
    expect(scan.providers[0].methods[0].label).toBe("Devin (browser)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scanNovaDeskPlugins ignores noise and parses the marked JSON line", async () => {
  const output = JSON.stringify({ available: true, providers: [{ id: "x", methods: [] }] });
  const exec = fakeExecFile((_f, _a, _o, callback) => callback(null, `warn: something\n${output}\n`));
  const scan = await scanNovaDeskPlugins({ execFile: exec });
  expect(scan.providers).toEqual([{ id: "x", name: null, api: "", package: null, dir: null, methods: [] }]);
  expect(exec.calls[0].options.timeout).toBe(30_000);
});

test("scanNovaDeskPlugins discovers unscoped plugins, skips ordinary deps and page plugins without importing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-unscoped-"));
  try {
    const pluginsDir = join(dir, "plugins");
    const root = join(pluginsDir, "node_modules");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(pluginsDir, "package.json"),
      JSON.stringify({
        dependencies: { "listed-dep-plugin": "^1.0.0" },
        optionalDependencies: { "optional-dep-plugin": "^1.0.0" },
      }),
    );

    const addPlugin = (relDir, pkgJson, providerId) => {
      const p = join(root, relDir);
      mkdirSync(p, { recursive: true });
      writeFileSync(join(p, "package.json"), JSON.stringify({ type: "module", main: "./index.mjs", ...pkgJson }));
      writeFileSync(
        join(p, "index.mjs"),
        `export const F = async () => ({ auth: { provider: ${JSON.stringify(providerId)}, methods: [{ type: "oauth", label: "${providerId} (browser)", authorize: async () => {} }] } });\n`,
      );
    };

    // Discovered unscoped plugins across all four admission paths:
    addPlugin("opencode-xfyun-maas-auth", { name: "opencode-xfyun-maas-auth" }, "xfyun");
    addPlugin("novadesk-custom", { name: "novadesk-custom" }, "novadesk-custom");
    addPlugin("custom-meta-plugin", { name: "custom-meta-plugin", novadesk: { auth: true } }, "custom-meta");
    addPlugin("listed-dep-plugin", { name: "listed-dep-plugin" }, "listed-dep");
    addPlugin("optional-dep-plugin", { name: "optional-dep-plugin" }, "optional-dep");
    // GitHub install where directory name differs from package.json name:
    addPlugin("opencode-amazon-quick-auth", { name: "novadesk-amazon-quick" }, "amazon-quick");

    // Skipped without importing: ordinary unscoped dependency & scoped/unscoped page plugins.
    const skippedMarker = join(dir, "should-never-exist.txt");
    const addSkipped = (relDir, pkgJson, providerId) => {
      const p = join(root, relDir);
      mkdirSync(p, { recursive: true });
      writeFileSync(join(p, "package.json"), JSON.stringify({ type: "module", main: "./index.mjs", ...pkgJson }));
      writeFileSync(
        join(p, "index.mjs"),
        [
          `import { writeFileSync } from "node:fs";`,
          `writeFileSync(${JSON.stringify(skippedMarker)}, ${JSON.stringify(relDir)});`,
          `export const F = async () => ({ auth: { provider: ${JSON.stringify(providerId)}, methods: [] } });`,
          "",
        ].join("\n"),
      );
    };

    addSkipped("plain-dep", { name: "plain-dep" }, "plain-dep");
    addSkipped("novadesk-page-unscoped", { name: "novadesk-page-unscoped", novadesk: { page: true } }, "page-unscoped");
    addSkipped(join("@scope", "novadesk-page-scoped"), { name: "@scope/novadesk-page-scoped", novadesk: { page: { id: "p" } } }, "page-scoped");

    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id).sort()).toEqual([
      "amazon-quick",
      "custom-meta",
      "listed-dep",
      "novadesk-custom",
      "optional-dep",
      "xfyun",
    ]);

    const byId = new Map(scan.providers.map((provider) => [provider.id, provider]));
    expect(byId.get("xfyun").dir).toBe("opencode-xfyun-maas-auth");
    expect(byId.get("novadesk-custom").dir).toBe("novadesk-custom");
    expect(byId.get("custom-meta").dir).toBe("custom-meta-plugin");
    expect(byId.get("listed-dep").dir).toBe("listed-dep-plugin");
    expect(byId.get("optional-dep").dir).toBe("optional-dep-plugin");
    expect(byId.get("amazon-quick").package).toBe("novadesk-amazon-quick");
    expect(byId.get("amazon-quick").dir).toBe("opencode-amazon-quick-auth");

    expect(existsSync(skippedMarker)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a child error or timeout degrades to unavailable without throwing", async () => {
  const killed = Object.assign(new Error("Command failed: timeout"), { killed: true, signal: "SIGKILL" });
  for (const error of [new Error("boom"), killed]) {
    const exec = fakeExecFile((_f, _a, _o, callback) => callback(error));
    const scan = await scanNovaDeskPlugins({ execFile: exec });
    expect(scan.available).toBe(false);
    expect(scan.providers).toEqual([]);
    expect(typeof scan.error).toBe("string");
  }
});

// Regression for the diagnosis gap: Node's execFile error starts with
// "Command failed:" followed by the runtime path and the ENTIRE child
// program, which is what used to land in the scan error — completely
// undiagnosable. The scan error must name the exit shape and the child's own
// stderr instead, and must never echo the child source.
test("a child failure reports the exit and stderr, never the child program", async () => {
  const killed = Object.assign(
    new Error("Command failed: C:\\bun.exe -e import { readdirSync } SENTINEL-CHILD-SOURCE"),
    { killed: true, signal: "SIGKILL" },
  );
  const exec = fakeExecFile((_f, _a, _o, callback) => callback(killed, "", "TypeError: undefined is not an object\n    at agentLoop"));
  const scan = await scanNovaDeskPlugins({ execFile: exec });
  expect(scan.available).toBe(false);
  expect(scan.error).toContain("SIGKILL");
  expect(scan.error).toContain("agentLoop");
  expect(scan.error).not.toContain("SENTINEL-CHILD-SOURCE");
  expect(scan.error.length).toBeLessThanOrEqual(500);

  // A spawn-level failure (no exit shape at all) keeps the real message.
  const missing = Object.assign(new Error("spawn C:\\missing\\bun.exe ENOENT"), { code: "ENOENT" });
  const exec2 = fakeExecFile((_f, _a, _o, callback) => callback(missing));
  const scan2 = await scanNovaDeskPlugins({ execFile: exec2 });
  expect(scan2.error).toContain("ENOENT");
});

// Issue #164, root cause one: scoped packages used to pass admission
// unconditionally, so a provider plugin's own transitive dependencies
// (@aws-sdk/*, @smithy/*, @earendil-works/pi-agent-core — 46 non-plugin
// packages on the reporter's machine) were all imported and every exported
// function called as if it were a novadesk factory. Admission is now a positive
// test; a scoped package must carry evidence (novadesk's installed-plugin
// registry, a direct dependency entry, a novadesk manifest field or an
// opencode-/novadesk- name), exactly like an unscoped one.
test("scoped transitive dependencies are never imported", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-scoped-noise-"));
  try {
    const root = join(dir, "plugins", "node_modules");
    const marker = join(dir, "noise-imported.txt");

    // The real provider plugin pi-workbuddy-hub stands in for: custom name,
    // registered in novadesk's plugins.json like every `novadesk plugin add`.
    const hub = join(root, "pi-workbuddy-hub");
    mkdirSync(hub, { recursive: true });
    writeFileSync(join(hub, "package.json"), JSON.stringify({ name: "pi-workbuddy-hub", type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(hub, "index.mjs"),
      `export const Hub = async () => ({ auth: { provider: "workbuddy", methods: [{ type: "oauth", label: "WorkBuddy account (browser)", authorize: async () => {} }] } });\n`,
    );
    writeFileSync(
      join(dir, "plugins.json"),
      JSON.stringify({ plugins: [{ spec: "pi-workbuddy-hub@latest" }] }),
    );

    // Its transitive noise: scoped packages in the same node_modules that are
    // NOT novadesk plugins. Any import writes the marker — a passing scan must
    // leave the marker absent.
    for (const noise of [
      ["@earendil-works", "pi-agent-core"],
      ["@aws-sdk", "client-sso"],
      ["@smithy", "core"],
      ["@anthropic-ai", "sdk"],
    ]) {
      const p = join(root, noise[0], noise[1]);
      mkdirSync(p, { recursive: true });
      writeFileSync(join(p, "package.json"), JSON.stringify({ name: noise.join("/"), type: "module", main: "./index.mjs" }));
      writeFileSync(
        join(p, "index.mjs"),
        [
          `import { writeFileSync } from "node:fs";`,
          `writeFileSync(${JSON.stringify(marker)}, ${JSON.stringify(noise.join("/"))});`,
          `export const agentLoop = async () => { throw new Error("must never be called"); };`,
          "",
        ].join("\n"),
      );
    }

    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id)).toEqual(["workbuddy"]);
    expect(scan.providers[0].methods[0]).toMatchObject({ category: "browser", runnable: true });
    expect(existsSync(marker)).toBe(false);
    // Nothing failed, so nothing may be reported as a scan error.
    expect(scan.error).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Issue #164, root cause two: a rejection thrown in an UNAWAITED async flow
// escapes the per-factory try/catch entirely — that is what killed or wedged
// the child. Process-level handlers now attribute it to the package and let
// the scan finish, so one badly written plugin costs itself at most, never
// the providers already found.
test("a rejection escaping an unawaited factory flow costs only its own plugin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-rejection-"));
  try {
    const root = join(dir, "plugins", "node_modules");

    const good = join(root, "opencode-good-auth");
    mkdirSync(good, { recursive: true });
    writeFileSync(join(good, "package.json"), JSON.stringify({ name: "opencode-good-auth", type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(good, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "good", methods: [{ type: "oauth", label: "Good (browser)", authorize: async () => {} }] } });\n`,
    );

    // The bad plugin resolves valid hooks and then throws out of an unawaited
    // promise — exactly what pi-agent-core's agentLoop did from [eval]:126.
    const bad = join(root, "opencode-bad-auth");
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "package.json"), JSON.stringify({ name: "opencode-bad-auth", type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(bad, "index.mjs"),
      [
        `export const F = async () => {`,
        `  (async () => { throw new TypeError("undefined is not an object (evaluating 'context.messages')"); })();`,
        `  return { auth: { provider: "bad", methods: [] } };`,
        `};`,
        "",
      ].join("\n"),
    );

    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id).sort()).toEqual(["bad", "good"]);
    // The escaping rejection is surfaced as a bounded diagnostic instead of
    // wedging or killing the scan. It fires after the scan moves on, so it
    // cannot be attributed to the bad plugin by name — but it must never
    // blame the good one either, and the failure text itself names the cause.
    expect(scan.error || "").toContain("rejection");
    expect(scan.error || "").toContain("context.messages");
    expect(scan.error || "").not.toContain("opencode-good-auth");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Issue #164, root cause three: a factory whose promise never settles used to
// pin the child before process.exit(0), so the event loop — kept alive by the
// plugin's own streams — never ended and the parent's SIGKILL lost EVERY
// provider. The per-factory budget now isolates the hang and the scan still
// reports the providers it found, including the hung plugin's own hooks when
// they arrived in time (they cannot: a hung factory yields nothing). Here the
// hung plugin is scanned before the good one alphabetically? — directory order
// does not matter: the race, not the ordering, is what unblocks the scan.
test("a factory that never settles times out without losing the other providers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-hang-"));
  try {
    const root = join(dir, "plugins", "node_modules");

    const good = join(root, "novadesk-good");
    mkdirSync(good, { recursive: true });
    writeFileSync(join(good, "package.json"), JSON.stringify({ name: "novadesk-good", type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(good, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "good", methods: [] } });\n`,
    );

    // The hanging factory never settles AND keeps the event loop alive — the
    // exact wedge pi-agent-core produced. The scan budget (timeoutMs - 2s)
    // would fire the deadline; the per-factory budget (budget/3) fires first.
    const hung = join(root, "novadesk-hung");
    mkdirSync(hung, { recursive: true });
    writeFileSync(join(hung, "package.json"), JSON.stringify({ name: "novadesk-hung", type: "module", main: "./index.mjs" }));
    writeFileSync(
      join(hung, "index.mjs"),
      [
        `export const F = () => new Promise(() => { setInterval(() => {}, 1000); });`,
        "",
      ].join("\n"),
    );

    // timeoutMs 6000 -> scan budget 4000ms, factory budget ~1333ms. Without
    // the race the child would hang to 4000 and the deadline would finalize
    // with only the packages scanned before the hang.
    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 6000 });
    expect(scan.available).toBe(true);
    expect(scan.providers.map((provider) => provider.id)).toEqual(["good"]);
    expect(scan.error || "").toContain("novadesk-hung");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Partial results survive a wedged child: progressive snapshots are written
// per package, so even when the parent has to SIGKILL the scan, stdout up to
// the wedge still parses instead of degrading every provider card.
test("a killed child still yields the progressive snapshots it wrote", async () => {
  const snapshot = JSON.stringify({ available: true, providers: [{ id: "cursor", methods: [] }] });
  const killed = Object.assign(new Error("Command failed: -e …"), { killed: true, signal: "SIGKILL" });
  const exec = fakeExecFile((_f, _a, _o, callback) => callback(killed, `${snapshot}\n`, ""));
  const scan = await scanNovaDeskPlugins({ execFile: exec });
  expect(scan.available).toBe(true);
  expect(scan.providers.map((provider) => provider.id)).toEqual(["cursor"]);
  // The kill is still reported — an incomplete scan must not look clean —
  // but the providers it did find are kept.
  expect(scan.error).toContain("SIGKILL");
});

// novadesk's installed-plugin registry also admits a custom-named scoped
// package whose manifest name differs from its directory (a directory-renamed
// install), because both names are matched.
test("a directory-renamed registered scoped plugin is admitted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-renamed-"));
  try {
    const p = join(dir, "plugins", "node_modules", "@vendor", "renamed-dir");
    mkdirSync(p, { recursive: true });
    writeFileSync(
      join(p, "package.json"),
      JSON.stringify({ name: "@vendor/original-name", type: "module", main: "./index.mjs" }),
    );
    writeFileSync(
      join(p, "index.mjs"),
      `export const F = async () => ({ auth: { provider: "renamed", methods: [] } });\n`,
    );
    writeFileSync(
      join(dir, "plugins.json"),
      JSON.stringify({ plugins: [{ spec: "@vendor/original-name@^2" }] }),
    );
    const scan = await scanNovaDeskPlugins({ env: { NOVADESK_CONFIG_DIR: dir }, timeoutMs: 15000 });
    expect(scan.providers.map((provider) => provider.id)).toEqual(["renamed"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unparseable child output degrades to unavailable", async () => {
  const exec = fakeExecFile((_f, _a, _o, callback) => callback(null, "not json at all"));
  const scan = await scanNovaDeskPlugins({ execFile: exec });
  expect(scan).toEqual(unavailableScan());
});

// ---------- createPluginScanner ----------

test("the scanner is a no-op when disabled and never calls scan", async () => {
  let calls = 0;
  const scanner = createPluginScanner({
    enabled: false,
    scan: async () => {
      calls += 1;
      return { available: true, providers: [{ id: "x", methods: [] }] };
    },
  });
  const first = scanner.get();
  expect(first).toMatchObject({ available: false, scanned: false, scanning: false });
  await scanner.refresh();
  scanner.warm();
  expect(calls).toBe(0);
});

test("the first get() starts a background scan and never blocks it", async () => {
  let clock = 1000;
  let calls = 0;
  const scanner = createPluginScanner({
    enabled: true,
    ttlMs: 60_000,
    now: () => clock,
    scan: async () => {
      calls += 1;
      return { available: true, providers: [{ id: "devin", package: "@x/devin", methods: [{ type: "oauth", label: "Devin (browser)", browser: true }] }] };
    },
  });
  const first = scanner.get();
  expect(first.scanned).toBe(false);
  expect(first.scanning).toBe(true);
  expect(scanner.get().available).toBe(false); // still no blocking result
  await scanner.refresh();
  expect(calls).toBe(1);
  const second = scanner.get();
  expect(second.available).toBe(true);
  expect(second.scanned).toBe(true);
  expect(second.stale).toBe(false);
  expect(second.providers[0].id).toBe("devin");
});

test("the TTL keeps a warm cache and refreshes only once it expires", async () => {
  let clock = 1000;
  let calls = 0;
  const scanner = createPluginScanner({
    enabled: true,
    ttlMs: 60_000,
    now: () => clock,
    scan: async () => {
      calls += 1;
      return { available: true, providers: [] };
    },
  });
  await scanner.refresh();
  expect(calls).toBe(1);
  clock = 30_000;
  expect(scanner.get().stale).toBe(false);
  expect(calls).toBe(1);
  clock = 70_000;
  expect(scanner.get().stale).toBe(true);
  await scanner.refresh();
  expect(calls).toBe(2);
});

test("a failing scan degrades to unavailable and reports its error", async () => {
  const scanner = createPluginScanner({
    enabled: true,
    scan: async () => {
      throw new Error("third-party import exploded");
    },
  });
  const result = await scanner.refresh();
  expect(result.available).toBe(false);
  const view = scanner.get();
  expect(view.available).toBe(false);
  expect(view.scanned).toBe(true);
  expect(view.error).toContain("exploded");
});

test("a scan that resolves unavailable is cached as a failure, not retried per request", async () => {
  let clock = 1000;
  let calls = 0;
  const scanner = createPluginScanner({
    enabled: true,
    ttlMs: 60_000,
    now: () => clock,
    scan: async () => {
      calls += 1;
      return unavailableScan("plugin directory missing");
    },
  });
  await scanner.refresh();
  expect(scanner.get().scanned).toBe(true);
  expect(scanner.get().stale).toBe(false);
  expect(calls).toBe(1);
  clock = 70_000;
  scanner.get();
  expect(calls).toBe(2);
});

// The default `enabled` flag is derived from NODE_ENV, so `bun test` must
// never start scanning third-party provider code on import.
test("the default scanner is disabled under the test runner", () => {
  expect(createPluginScanner().enabled).toBe(false);
});
