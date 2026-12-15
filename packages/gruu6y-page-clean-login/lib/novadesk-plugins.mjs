// Second provider-derivation layer: the sign-in methods exposed by the
// provider plugins novadesk has actually installed.
//
// novadesk keeps installed plugins under
//   <NOVADESK_CONFIG_DIR>/plugins/node_modules/<scope>/<package>/
// and EVERY npm scope there is scanned, not a single hardcoded scope, because
// an installed provider can ship under any scope (for example @roadkid). A
// missing node_modules, a missing scope, or a scope with no provider package
// is tolerated and simply contributes nothing.
//
// Each provider package's entry module exports a factory (or several).
// Calling a factory with a minimal stub returns `{ hook }`-style hooks whose
// `auth` field is `{ provider, methods[] }`. That is the only authoritative
// source for how a provider signs in, so this module reads it.
//
// A package may instead export only the shape novadesk and OpenCode load as a
// plugin: `export default { id, server }`, where `server` is the plugin
// function and its return value carries the same `auth` hooks. That shape is
// read too — a named factory still wins when a package ships both, and a
// provider found twice is reported once. Without this an installed plugin that
// only ships the host shape (agy-cli does) contributed no provider at all, so
// its card fell through to the market layer and claimed the plugin was not
// installed while it sat on disk.
//
// This is third-party code: importing it can be slow and a single hung plugin
// import cannot be interrupted inside this process. Everything therefore runs
// in a child process with a hard timeout, and any failure degrades to
// `{ available: false, providers: [] }`. The scan never rejects and it is
// never allowed to break a request.
//
// Nothing here calls a method's `authorize` function. Only its presence and
// the method's own declared fields (label, type, prompts) are inspected, never
// invoked.

import { execFile } from "node:child_process";
import { join } from "node:path";
import { novadeskConfigDir } from "./paths.mjs";

// Labels that describe re-using a sign-in the user already has on this machine
// (the desktop app, the vendor's CLI, a local session) rather than opening a
// browser.
export const LOCAL_HINT = /'s sign-in|desktop|\bCLI\b|桌面端|本地/i;

// Labels that explicitly name a browser/web sign-in. They are still useful
// evidence (the card can say "browser" without any doubt), but they are no
// longer the gate: every runnable oauth method that is not a local-session
// reuse is a browser flow. A device code, a PAT exchange and an enterprise VPC
// flow all end in a page opened in the browser — the plugin returns its URL
// from authorize() — so calling them "kind unconfirmed" was a guess that made
// real sign-ins look unsupported. See classifyMethod.
export const BROWSER_HINT = /\(browser\)|网页登录|浏览器登录|授权页|官方授权页|browser sign[ -]?in|browser login/i;

// Prompt field types that require the user to type something. Their presence in
// an oauth method's `prompts` is evidence of a form the user must fill in (for
// example Kiro's Start URL and region) rather than a flow that opens a browser
// by itself. A `select` alone is NOT enough: ZCode's team method asks the user
// to pick a site and is still a browser sign-in.
const INPUT_PROMPT_TYPES = new Set(["text", "password"]);

// Prompt field types that carry a secret the user pastes in (a PAT, a token).
// Their method is a paste-a-key flow, not a fill-in form.
const SECRET_PROMPT_TYPES = new Set(["password"]);

// The categories a method can carry.
//
//   browser  a known browser sign-in (the label names it)
//   form     a method the user must fill in before it can proceed
//   secret   a method that asks for a pasted secret (a PAT or a token)
//   local    a local-session reuse (the desktop app, the vendor CLI)
//   key      the vendor's API-key type
//   pending  legacy: an oauth method whose kind the scan could not name. No
//            scan produces it any more (a runnable non-local oauth method is a
//            browser flow); it stays in the list so an older scan payload or a
//            stored fixture still round-trips.
//   unknown  nothing classifiable at all (no authorize function, or a type the
//            scan does not know)
export const METHOD_CATEGORIES = Object.freeze([
  "browser",
  "form",
  "key",
  "local",
  "pending",
  "secret",
  "unknown",
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// Project a method's `prompts` into a bounded, public-safe shape: only the
// field type, its key, its message and its options' label/value. Defaults,
// placeholders, entered values and validate/transform functions are dropped, so
// no user input, function or secret can travel into an API response. Pure and
// idempotent, so re-projecting an already-projected array is a no-op.
export function projectPrompts(prompts) {
  if (!Array.isArray(prompts)) return [];
  return prompts.filter(isPlainObject).map((prompt) => ({
    type: typeof prompt.type === "string" ? prompt.type : "",
    key: typeof prompt.key === "string" ? prompt.key : "",
    message: typeof prompt.message === "string" ? prompt.message : "",
    options: Array.isArray(prompt.options)
      ? prompt.options.filter(isPlainObject).map((option) => ({
          label: typeof option.label === "string" ? option.label : "",
          value: typeof option.value === "string" ? option.value : "",
        }))
      : [],
  }));
}

// True when the projected prompts contain a field the user must type into. Used
// by the scan to tell "needs a form" from "just opens a browser".
export function requiresFormInput(prompts) {
  return projectPrompts(prompts).some((prompt) => INPUT_PROMPT_TYPES.has(prompt.type));
}

// True when the projected prompts carry a secret the user pastes in (a PAT or a
// token). Such a method is a paste-a-key flow, which the card names apart from
// a plain fill-in form.
export function requiresSecretInput(prompts) {
  return projectPrompts(prompts).some((prompt) => SECRET_PROMPT_TYPES.has(prompt.type));
}

// Pure, unit-testable classifier for one method. It returns one of the
// categories in METHOD_CATEGORIES:
//
//   local   label matches LOCAL_HINT: it reuses the desktop app's, the
//           vendor CLI's or another local sign-in, so it is not a browser flow.
//   browser oauth + an authorize function + a label that explicitly names a
//           browser/web sign-in (BROWSER_HINT).
//   secret  oauth + an authorize function + a prompt that asks for a secret
//           the user pastes in (a PAT or a token).
//   form    oauth + an authorize function + prompts that ask the user to type
//           something else (for example Kiro's Start URL/region), so a form must
//           be filled before the flow can proceed.
//   key     the vendor's API-key type (type "api" or "key").
//   pending oauth + an authorize function whose label names no kind. The
//           method IS runnable; only its kind is unconfirmed, because the
//           plugin reveals it in authorize()'s return value. The scan never
//           calls authorize(), so it says "pending" rather than guessing
//           "browser" and rather than claiming "nothing was found".
//   unknown everything else.
//
// `browser` stays a boolean for existing consumers and is true exactly when
// the category is "browser". `hasAuthorize` may be passed as a boolean (the
// shape the child process prints), as the `runnable` flag (the shape the scan
// publishes) or as the real function (when a plugin module is inspected
// directly in a test). The returned object also carries the public-safe
// `prompts` projection; no function or entered value ever survives it.
export function classifyMethod(method = {}) {
  const type = typeof method?.type === "string" ? method.type : "";
  const label = typeof method?.label === "string" ? method.label : "";
  const hasAuthorize =
    method?.hasAuthorize === true || method?.runnable === true || typeof method?.authorize === "function";
  const prompts = projectPrompts(method?.prompts);
  let category;
  if (LOCAL_HINT.test(label)) category = "local";
  else if (type === "oauth" && hasAuthorize && BROWSER_HINT.test(label)) category = "browser";
  else if (type === "oauth" && hasAuthorize && requiresSecretInput(prompts)) category = "secret";
  else if (type === "oauth" && hasAuthorize && requiresFormInput(prompts)) category = "form";
  else if (type === "api" || type === "key") category = "key";
  // Every runnable oauth method that is not a local-session reuse ends in a
  // page the browser opens: an authorize URL, a device-confirmation page, a
  // vendor's integrations page for a pasted token. The exact kind (browser
  // page or one-time code) is only knowable from authorize()'s return value,
  // which lib/signin-flow.mjs reports at sign-in time; what the card must not
  // do is present such a method as unconfirmed or unsupported.
  else if (type === "oauth" && hasAuthorize) category = "browser";
  else category = "unknown";
  return { type, label, browser: category === "browser", category, prompts, runnable: hasAuthorize };
}

// The shape every failure degrades to. `error` is a short diagnostic string
// only; it is never rendered verbatim as provider content.
export function unavailableScan(error = null) {
  return { available: false, providers: [], error: error || null };
}

function normalizeMethod(method) {
  // Already-classified methods (from a previous scan or from an injected
  // fixture) pass through untouched so re-normalizing is idempotent.
  if (method && typeof method === "object" && typeof method.browser === "boolean") {
    const prompts = projectPrompts(method.prompts);
    const runnable = method.runnable === true || method.hasAuthorize === true;
    const methodType = typeof method.type === "string" ? method.type : "";
    return {
      type: methodType,
      label: typeof method.label === "string" ? method.label : "",
      browser: method.browser,
      // Fixtures may carry only the legacy boolean; keep a typed category so
      // re-normalizing an already-normalized scan stays idempotent.
      category:
        typeof method.category === "string" && method.category
          ? method.category
          : method.browser
            ? "browser"
            : requiresSecretInput(prompts)
              ? "secret"
              : requiresFormInput(prompts)
                ? "form"
                : methodType === "api" || methodType === "key"
                  ? "key"
                  : runnable
                    ? "pending"
                    : "unknown",
      prompts,
      runnable,
    };
  }
  return classifyMethod(method);
}

const PLUGIN_DIR_FORBIDDEN = /[\u0000-\u001f\u007f:]/;

// Validates and normalizes a scanned plugin's relative directory under
// `node_modules` into a bounded POSIX path, rejecting traversals, absolute
// paths, drive prefixes, control chars, and nested dependency subpaths.
export function normalizePluginDir(value) {
  if (typeof value !== "string" || !value || value.length > 256) return null;
  if (PLUGIN_DIR_FORBIDDEN.test(value)) return null;
  const posix = value.replaceAll("\\", "/");
  if (posix.startsWith("/") || posix.endsWith("/")) return null;
  const segments = posix.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  if (segments.length === 1) {
    return segments[0].startsWith("@") || segments[0].startsWith(".") ? null : posix;
  }
  if (segments.length === 2) {
    return segments[0].startsWith("@") && segments[0].length > 1 && !segments[1].startsWith(".")
      ? posix
      : null;
  }
  return null;
}

// Accepts anything and returns the public-safe scan shape. Never throws and
// never carries a function or an unbounded field into the API response.
export function normalizeScan(raw) {
  if (!raw || typeof raw !== "object" || raw.available !== true || !Array.isArray(raw.providers)) {
    return unavailableScan(typeof raw?.error === "string" ? raw.error : null);
  }
  const seen = new Set();
  const providers = [];
  // A scan that completed can still carry a bounded diagnostic: packages the
  // scan isolated (a hung factory, an escaping rejection, the scan deadline).
  // The UI shows it only when the scan failed, and the issue report quotes it,
  // so it must be short and free of the child program itself.
  const scanError = typeof raw.error === "string" && raw.error ? raw.error.slice(0, 2000) : null;
  for (const entry of raw.providers) {
    if (!entry || typeof entry !== "object") continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!id || id.length > 128 || seen.has(id)) continue;
    seen.add(id);
    const methods = Array.isArray(entry.methods)
      ? entry.methods.map(normalizeMethod)
      : [];
    providers.push({
      id,
      // One package can expose several providers; the registry name is per
      // provider id, so each card keeps its own display name.
      name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim().slice(0, 120) : null,
      // The registry's declared API base. Public on purpose: the page shows the
      // host next to a latency number, and never the credentials or accounts
      // the same registry file also holds.
      api: typeof entry.api === "string" && entry.api.trim() ? entry.api.trim().slice(0, 512) : "",
      package: typeof entry.package === "string" && entry.package ? entry.package : null,
      dir: normalizePluginDir(entry.dir),
      methods,
    });
  }
  const scan = { available: true, providers };
  if (scanError) scan.error = scanError;
  return scan;
}

// Where novadesk's installed plugin packages live. Derived from the same config
// directory resolution the rest of the plugin uses, so an override of
// NOVADESK_CONFIG_DIR / XDG_CONFIG_HOME keeps working. This is the shared
// `node_modules`; the child enumerates every scope inside it.
export function pluginRootDir(env = process.env) {
  return join(novadeskConfigDir(env), "plugins", "node_modules");
}

// The child program. It is passed to the runtime with `-e`, scans every npm
// scope under node_modules, calls each exported factory with a stub, and
// prints progressive JSON snapshots (one per line, latest wins). It must never
// import anything from novadesk and must never call `authorize`.
//
// Three rules keep one bad package from costing the scan (the lesson of the
// scoped-transitive-dependency incident, where 46 non-plugin packages under
// @aws-sdk/@smithy/@earendil-works were imported and one escaping rejection
// wedged the child into a SIGKILL with zero output):
//
//   1. Admission is a POSITIVE test: novadesk's own installed-plugin registry,
//      a direct dependency of plugins/package.json, a `novadesk` manifest field,
//      or an opencode-/novadesk- prefixed package or directory name. Being a
//      scoped package is no longer an automatic pass.
//   2. Async failures that escape the per-package try/catch (an unawaited
//      promise rejecting later, an exception thrown inside a stream) are
//      caught by process-level handlers, attributed to the package being
//      scanned, and never kill the child. Imports and factory calls are raced
//      against a budget, and the whole scan carries a hard deadline that
//      finalizes with whatever has been collected.
//   3. Progress is emitted as newline-delimited snapshots. If third-party
//      handles wedge the event loop past the deadline and the parent has to
//      SIGKILL the child, the partial snapshots already written still yield
//      the providers found before the wedge.
const CHILD_SOURCE = String.raw`
import { readdirSync, readFileSync, existsSync, writeSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.env.CLEAN_LOGIN_PLUGIN_ROOT || "";
const scanBudgetMs = Math.max(1000, Number(process.env.CLEAN_LOGIN_SCAN_BUDGET_MS) || 25000);
const factoryBudgetMs = Math.max(1000, Math.min(8000, Math.floor(scanBudgetMs / 3)));
const client = {
  app: { log: async () => {} },
  auth: { set: async () => {} },
  tui: { showToast: async () => {} },
  config: { get: async () => ({ data: {} }) },
};
const providers = [];
// Isolated third-party failures, kept small and readable: the parent surfaces
// them as the scan error when the scan degrades. Nothing here may carry user
// input or the child program itself.
const faults = [];
let faultText = "";
let currentPackage = null;

function brief(error) {
  const head = String((error && (error.name || "")) || "Error");
  const message = String((error && error.message) || error).split("\n")[0].slice(0, 200);
  return head + ": " + message;
}

function recordFault(pkg, phase, error) {
  if (faults.length >= 24) return;
  const text = brief(error);
  if (faults.some((fault) => fault.package === pkg && fault.error === text)) return;
  faults.push({ package: pkg || null, phase, error: text });
  faultText = faults
    .map((fault) => (fault.package ? fault.package + " " : "") + "(" + fault.phase + "): " + fault.error)
    .join("; ")
    .slice(0, 1200);
}

// Async third-party failures escape the per-package try/catch as soon as the
// factory hands back control: the catch only sees the awaited call, not the
// unawaited promise the module started. Swallowing them here keeps one badly
// written package alive-but-isolated instead of costing the whole scan. They
// are deliberately recorded WITHOUT a package name: the rejection surfaces in
// whatever task happens to be current, so attributing it to currentPackage
// would blame a random innocent plugin.
process.on("uncaughtException", (error) => {
  recordFault(null, "uncaught", error);
});
process.on("unhandledRejection", (reason) => {
  recordFault(null, "rejection", reason);
});

function emit(payload) {
  // Newline-delimited progressive snapshots; the parent parses the LAST line
  // it finds, so every line must be a complete scan-shaped object. Synchronous
  // on purpose: a wedged event loop must not be able to strand the progress
  // already collected.
  try { writeSync(1, JSON.stringify(payload) + "\n"); } catch {}
}

let finalSent = false;
function finalize(error) {
  if (finalSent) return;
  finalSent = true;
  const payload = { available: true, providers };
  if (error) payload.error = String(error).slice(0, 400) + (faultText ? "; " + faultText : "");
  else if (faultText) payload.error = faultText;
  emit(payload);
}

// A third-party module can hold the event loop open forever (an agent loop, a
// stream pump). The deadline finalizes with everything collected so far and
// hard-exits, so the scan can never hang the child into the parent's SIGKILL.
const deadline = setTimeout(() => {
  finalize(faultText ? null : "scan deadline exceeded");
  process.exit(0);
}, scanBudgetMs);

function withTimeout(promise, ms, onTimeout) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      onTimeout();
      resolve(null);
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

// Reduce an install spec to the package directory it lands in. npm specs name
// the package (@scope/name@^1 -> @scope/name, name@latest -> name);
// non-registry specs (git URLs, tarballs, file paths) carry no reliable
// package name, so the basename of the spec text is registered too — the scan
// matches either the manifest name or the directory name against this set.
function specNames(spec) {
  const value = String(spec || "").trim();
  if (!value) return [];
  const names = [];
  const at = value.lastIndexOf("@");
  // npm specs name the package before the final @version (@scope/name@^1,
  // name@latest); a bare name has no usable version tail (at <= 0 skips both
  // "name" and the scope's own leading @). Non-registry specs (user@host:,
  // git urls, file paths) carry # or : before that @ and fall through to the
  // basename.
  if (at > 0 && !/[#:]/.test(value.slice(0, at))) names.push(value.slice(0, at));
  const base = value.replace(/[\\/]+$/, "").split(/[\\/]/).pop().replace(/\.git$/i, "");
  if (base && !names.includes(base)) names.push(base);
  return names;
}

// novadesk's own registry of installed plugins (<config>/plugins.json). Every
// package novadesk installed is admitted by name even when its package and
// directory are custom-named and scoped — exactly the case the transitive
// noise (a plugin's own dependencies) must NOT inherit. A missing or broken
// registry costs nothing by itself: the other admission paths still apply.
const installedSpecs = new Set();
try {
  const registryFile = join(root, "..", "..", "plugins.json");
  if (existsSync(registryFile)) {
    const doc = JSON.parse(readFileSync(registryFile, "utf8"));
    const rows = doc && Array.isArray(doc.plugins) ? doc.plugins : [];
    for (const row of rows) {
      for (const name of specNames(row && row.spec)) installedSpecs.add(name);
    }
  }
} catch {}

// Direct dependencies declared in plugins/package.json help identify custom-named
// provider plugins without importing every transitive dependency.
const directDeps = new Set();
try {
  const pluginPkgFile = join(root, "..", "package.json");
  if (existsSync(pluginPkgFile)) {
    const pluginPkg = JSON.parse(readFileSync(pluginPkgFile, "utf8"));
    for (const section of [pluginPkg?.dependencies, pluginPkg?.optionalDependencies]) {
      if (!section || typeof section !== "object" || Array.isArray(section)) continue;
      for (const depName of Object.keys(section)) directDeps.add(depName);
    }
  }
} catch {}

// Display names live in novadesk's own plugin registry, one level above the
// packages: plugins/node_modules -> novadesk/plugin-providers.json. Only id,
// name and the declared API base are read: that file also carries accounts and
// options, which this scan must never touch. A missing or broken registry
// costs names and probe targets, never cards.
const names = new Map();
const apis = new Map();
try {
  const registry = join(root, "..", "..", "plugin-providers.json");
  if (existsSync(registry)) {
    const rows = JSON.parse(readFileSync(registry, "utf8"));
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (!row || typeof row.id !== "string") continue;
        if (typeof row.name === "string" && row.name) {
          names.set(row.id, row.name);
        }
        if (typeof row.api === "string" && row.api) {
          apis.set(row.id, row.api);
        }
      }
    }
  }
} catch {}

const isDirLike = (entry) => entry.isDirectory() || entry.isSymbolicLink();

try {
  const scopes = existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [];
  const dirs = [];
  for (const scope of scopes) {
    if (!isDirLike(scope) || scope.name.startsWith(".")) continue;
    if (!scope.name.startsWith("@")) {
      const pkgDir = join(root, scope.name);
      if (existsSync(join(pkgDir, "package.json"))) dirs.push(pkgDir);
      continue;
    }
    const scopeDir = join(root, scope.name);
    const entries = existsSync(scopeDir) ? readdirSync(scopeDir, { withFileTypes: true }) : [];
    for (const dirent of entries) {
      if (isDirLike(dirent) && !dirent.name.startsWith(".")) dirs.push(join(scopeDir, dirent.name));
    }
  }
  for (const dir of dirs) {
    // One broken package may contribute zero providers; it may never fail the
    // scan. Reading a package.json, importing its entry and calling its
    // factories are all third-party work and all live inside this try, so a
    // nameless manifest, a module that throws on import or a factory that
    // throws costs exactly one package.
    try {
      const pkgFile = join(dir, "package.json");
      if (!existsSync(pkgFile)) continue;
      let pkg = null;
      try { pkg = JSON.parse(readFileSync(pkgFile, "utf8")); } catch { continue; }
      if (pkg?.novadesk?.page) continue;
      // A manifest without a name is legal (a bundled browser build ships one),
      // so fall back to the directory name. Do NOT reach for dirent here: it
      // only exists inside the scope loop above, and reading it threw a
      // ReferenceError that took the whole scan down.
      const packageName =
        typeof pkg?.name === "string" && pkg.name ? pkg.name : basename(dir);
      const relDir = relative(root, dir).split(sep).join("/");
      // Admission is a positive test, not an exclusion chain. A scoped package
      // must qualify just like an unscoped one: historically the first
      // condition of the old AND chain ("not scoped") made EVERY scoped
      // package pass, so a plugin's own transitive dependencies (AWS SDK,
      // @earendil-works/pi-agent-core, ...) were all imported and every
      // exported function called. One escaping rejection in any of them then
      // wedged the whole scan and every provider card disappeared. Being
      // scoped is not evidence of being a novadesk plugin.
      const baseName = packageName.includes("/") ? packageName.split("/").pop() : packageName;
      const dirName = basename(relDir);
      const admitted =
        installedSpecs.has(packageName) ||
        installedSpecs.has(dirName) ||
        directDeps.has(relDir) ||
        Boolean(pkg?.novadesk) ||
        /^(?:opencode|novadesk)-/.test(packageName) ||
        /^(?:opencode|novadesk)-/.test(baseName) ||
        /^(?:opencode|novadesk)-/.test(dirName);
      if (!admitted) continue;
      currentPackage = packageName;
      const entry = typeof pkg?.main === "string" && pkg.main ? pkg.main : "index.mjs";
      const mainFile = join(dir, entry);
      if (!existsSync(mainFile)) continue;
      // An import that never settles (or one whose side effects throw) costs
      // this package, not the scan: the whole enumeration continues after the
      // per-package budget expires.
      const mod = await withTimeout(
        import(pathToFileURL(mainFile).href).catch((error) => {
          recordFault(packageName, "import", error);
          return null;
        }),
        factoryBudgetMs,
        () => recordFault(packageName, "import", new Error("import did not settle within " + factoryBudgetMs + "ms")),
      );
      if (!mod) continue;
      // Named factories first, then the host shape. The order is explicit
      // rather than left to export ordering, so which export describes a
      // provider never depends on how a package happens to sort its keys.
      const factories = [];
      const hostServers = [];
      for (const key of Object.keys(mod)) {
        const value = mod[key];
        if (typeof value === "function") factories.push(value);
        else if (value && typeof value === "object" && typeof value.server === "function") {
          hostServers.push(value.server);
        }
      }
      for (const factory of [...factories, ...hostServers]) {
        const hooks = await withTimeout(
          (async () => factory({
            client,
            directory: process.cwd(),
            worktree: process.cwd(),
            project: {},
            novadesk: undefined,
          }))().catch((error) => {
            recordFault(packageName, "factory", error);
            return null;
          }),
          factoryBudgetMs,
          () => recordFault(packageName, "factory", new Error("factory did not settle within " + factoryBudgetMs + "ms")),
        );
        const auth = hooks && hooks.auth;
        if (!auth || typeof auth.provider !== "string" || !auth.provider) continue;
        const list = Array.isArray(auth.methods) ? auth.methods : [];
        providers.push({
          id: auth.provider,
          name: names.get(auth.provider) || auth.provider,
          // The provider's own API base, used to measure a proxy against the
          // host an account will really talk to. A registry without it simply
          // means this provider cannot be a probe target.
          api: apis.get(auth.provider) || "",
          package: packageName,
          dir: relDir,
          methods: list.map((method) => ({
            type: typeof method?.type === "string" ? method.type : "",
            label: typeof method?.label === "string" ? method.label : "",
            // Whether the method really carries an authorize function. The scan
            // never calls it; it only sees that it is there, and that is what
            // makes the method runnable at sign-in time.
            runnable: typeof method?.authorize === "function",
            prompts: Array.isArray(method?.prompts)
              ? method.prompts.map((prompt) => ({
                  type: typeof prompt?.type === "string" ? prompt.type : "",
                  key: typeof prompt?.key === "string" ? prompt.key : "",
                  message: typeof prompt?.message === "string" ? prompt.message : "",
                  options: Array.isArray(prompt?.options)
                    ? prompt.options.map((option) => ({
                        label: typeof option?.label === "string" ? option.label : "",
                        value: typeof option?.value === "string" ? option.value : "",
                      }))
                    : [],
                }))
              : [],
          })),
        });
      }
    } catch (error) {
      recordFault(currentPackage, "package", error);
      continue;
    }
    // Progressive snapshot after each admitted package. If a later package
    // wedges the runtime so hard that even the deadline cannot fire, the
    // parent still parses the last snapshot out of the killed child's stdout
    // instead of losing every provider.
    emit({ available: true, providers });
  }
  // Once enumeration is over there is no "current" package any more. An
  // escaping rejection attributed to whichever package happened to be the
  // current one would be a wrong lead; unattributed is honest, and the
  // package name recorded during the scan itself is the reliable one. Give
  // rejections already queued one macrotask to land BEFORE clearing the
  // attribution — fire-and-forget plugin rejects surface one tick after the
  // factory's own await settles, still inside the package's own scan window.
  await new Promise((resolve) => setTimeout(resolve, 50));
  currentPackage = null;
  finalize(null);
} catch (error) {
  // A top-level failure costs the whole scan, but the reason must be the
  // readable message — never the dumped child program that Node's execFile
  // error would otherwise paste into the report.
  const payload = { available: false, providers: [], error: String((error && error.message) || error) };
  if (faultText) payload.error += "; " + faultText;
  emit(payload);
}
process.exit(0);
`;

function parseScanOutput(stdout) {
  const lines = String(stdout ?? "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && "available" in parsed) return parsed;
    } catch {
      // Not the scan line; keep looking upward.
    }
  }
  return null;
}

// A concise, human-readable reason a child exited badly. The stock execFile
// error message starts with "Command failed:" followed by the ENTIRE child
// program — unreadable and useless in a report — so only the exit shape, the
// first line of the original message and a short stderr tail are kept.
export function childExitDiagnostic(error, stderr) {
  const parts = [];
  if (error && typeof error === "object") {
    if (error.killed || error.signal) {
      parts.push("scan child killed by " + String(error.signal || "timeout"));
    } else if (typeof error.code === "number" || typeof error.code === "string") {
      parts.push("scan child exited with " + String(error.code));
    }
  }
  const message = String((error && error.message) || error || "")
    .split("\n")[0]
    .replace(/\s+/g, " ")
    .slice(0, 160);
  // execFile wraps every non-zero exit in "Command failed: <the whole
  // command line>" — with `-e` that first line is the runtime path plus the
  // start of the child program itself, which is noise, not a diagnosis. The
  // structured part (signal or exit code) already says what happened.
  const isExecWrapper = /^command failed:/i.test(message);
  if (message && !isExecWrapper && !parts.some((part) => part.includes(message))) parts.push(message);
  const tail = String(stderr || "").trim().split("\n").slice(-3).join(" | ").slice(0, 300);
  if (tail) parts.push("stderr: " + tail);
  return parts.join("; ").slice(0, 500) || "scan child failed";
}

// Run the child and return the normalized scan. `execFileImpl` is injectable
// so tests never spawn the real runtime and never import a provider plugin.
export async function scanNovaDeskPlugins({
  env = process.env,
  execFile: execFileImpl = execFile,
  execPath = process.execPath,
  timeoutMs = 30_000,
} = {}) {
  const root = pluginRootDir(env);
  const result = await new Promise((resolve) => {
    let child;
    try {
      child = execFileImpl(
        execPath,
        ["-e", CHILD_SOURCE],
        {
          env: {
            ...env,
            CLEAN_LOGIN_PLUGIN_ROOT: root,
            CLEAN_LOGIN_SCAN_BUDGET_MS: String(Math.max(1000, timeoutMs - 2000)),
          },
          timeout: timeoutMs,
          killSignal: "SIGKILL",
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
          encoding: "utf8",
        },
        (error, out, errout) => resolve({ error, out, errout }),
      );
    } catch (error) {
      resolve({ error, out: "", errout: "" });
    }
    if (!child) {
      // An injected execFile that never invokes its callback and never
      // returns a child cannot be waited on; report it rather than hanging.
      resolve({ error: new Error("scan child did not start"), out: "", errout: "" });
    }
  });
  if (!result || !result.error) {
    return normalizeScan(parseScanOutput(result ? result.out : ""));
  }
  // A killed or crashed child can still carry progressive scan snapshots in
  // the stdout it wrote before dying: partial providers are far better than
  // none ("one broken package may contribute zero providers; it may never
  // fail the scan"). Only stdout that parses as a scan snapshot counts.
  const parsed = parseScanOutput(result.out);
  if (parsed) {
    const normalized = normalizeScan(parsed);
    normalized.error = normalized.error || childExitDiagnostic(result.error, result.errout);
    return normalized;
  }
  return unavailableScan(childExitDiagnostic(result.error, result.errout));
}

// Scan cache with a TTL, designed so no request path ever waits on the child.
//
//   get()     returns the last known scan immediately, kicking off a
//             background refresh when the TTL has expired. It never throws.
//   refresh() runs a scan now and resolves with its result.
//   warm()    non-blocking hint used once at startup.
//
// `enabled: false` (also implied by NODE_ENV=test) makes every access a
// no-op unavailable result, so test suites and CI never import third-party
// provider code.
export function createPluginScanner({
  scan = scanNovaDeskPlugins,
  ttlMs = 60_000,
  enabled = typeof process !== "undefined" && process.env
    ? process.env.NODE_ENV !== "test"
    : true,
  now = () => Date.now(),
} = {}) {
  let cache = null;
  let scannedAt = 0;
  let inflight = null;

  const fresh = () => scannedAt > 0 && now() - scannedAt < ttlMs;

  function snapshot(scanning) {
    return {
      available: Boolean(cache && cache.available),
      providers: cache && Array.isArray(cache.providers) ? cache.providers : [],
      scanned: scannedAt > 0,
      stale: !fresh(),
      scanning: Boolean(scanning),
      error: cache && cache.error ? cache.error : null,
    };
  }

  function refresh() {
    if (!enabled) return Promise.resolve(unavailableScan());
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const result = await scan();
        cache = normalizeScan(result);
      } catch (error) {
        cache = unavailableScan(String((error && error.message) || error));
      } finally {
        scannedAt = now();
        inflight = null;
      }
      return cache;
    })();
    return inflight;
  }

  function get() {
    if (!enabled) return { ...unavailableScan(), scanned: false, stale: false, scanning: false };
    if (!fresh() && !inflight) refresh();
    return snapshot(Boolean(inflight));
  }

  function warm() {
    if (!enabled || fresh() || inflight) return;
    refresh();
  }

  return { get, refresh, warm, enabled };
}
