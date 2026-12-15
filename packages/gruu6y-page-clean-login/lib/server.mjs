import { createServer } from "node:http";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pluginDataDir, novadeskConfigDir } from "./paths.mjs";
import {
  PROXY_BULK_LIMIT,
  createProxyStore,
  parseBulkProxies,
  proxyConnectionKey,
  publicProxy,
  validateCreate,
  validateProbe,
  validateUpdate,
  ProxyInputError,
} from "./proxies.mjs";
import {
  AssetInputError,
  createAssetStore,
  normalizeAssetAccount,
  publicAsset,
  validateCreate as validateAssetCreate,
  validateUpdate as validateAssetUpdate,
} from "./asset-registry.mjs";
import { testProxy, proxyTestEndpoint } from "./proxy-test.mjs";
import { providerTargets, resolveProxyTarget } from "./proxy-target.mjs";
import { listProviders } from "./provider-registry.mjs";
import { mergeProviderSources } from "./provider-sources.mjs";
import { readMarketCatalog, readProviderState } from "./novadesk-catalog.mjs";
import {
  USER_ICON_NAME,
  USER_ICON_URL_BASE,
  providerLogo,
  readIconRefs,
  userIcon,
  userIconType,
} from "./provider-icons.mjs";
import { createPluginScanner, scanNovaDeskPlugins } from "./novadesk-plugins.mjs";
import { MarketInstallError, createMarketInstaller } from "./market-install.mjs";
import { RenewHostingError, createRenewHosting, offView } from "./renew-hosting.mjs";
import { buildIssueRequest, isAllowedIssueUrl } from "./issue-report.mjs";
import { openExternal, OpenExternalError } from "./open-external.mjs";
import { EXECUTABLE_ENV, createEnvironmentManager, EnvironmentError } from "./browser-environment.mjs";
import { SIGNIN_TERMINAL_STATES, createSignInFlow, SignInFlowError } from "./signin-flow.mjs";
import { sanitizeSubmittedInputs } from "./method-inputs.mjs";
import { createNativeSignIn, NativeSignInError, normalizeAgent } from "./native-signin.mjs";
import { launchSignInBrowser, SignInBrowserError } from "./browser-launcher.mjs";
import { AccountBrowserError, createAccountBrowserController } from "./account-browser.mjs";
import { createProxyScore, ProxyScoreError } from "./proxy-score.mjs";
import {
  AccountRecordError,
  accountExtras,
  loginSnapshot,
  normalizeNote,
  withCheck,
  withExit,
  withLogin,
  withNote,
} from "./account-records.mjs";
import { readFingerprintSummary } from "./account-summary.mjs";
import { IdentityCheckError, createIdentityCheck, idleCheckJob } from "./identity-check.mjs";
import { emptyPruneReport, pruneOrphanAccounts } from "./account-prune.mjs";
import { readAuthKeysResult } from "./account-keys.mjs";
import { readNativeLoginsResult, readNativeLoginKeys } from "./novadesk-logins.mjs";
import { planImportFromDisk, importAccounts } from "./account-import.mjs";
import {
  IDENTITY_FILE,
  accountDir,
  accountProfileDir,
  accountsRootDir,
  ensureIdentity,
  listAccountDirsWithMeta,
  readAccountMeta,
  reconcileAccountDir,
  removeAccountDir,
  rotateIdentity,
  writeAccountMeta,
} from "./account-identity.mjs";
import {
  createAccountProxySync,
  proxyUrlFor,
  readAccountExit,
  withAccountMetaLock,
  writeAccountExit,
} from "./account-proxies.mjs";
import {
  accountExitProjection,
  buildProxyUrlMap,
  exitDisplayUrl,
  lookupProxyByUrl,
  readProvidersSnapshot,
  resolveAccountProxyName,
  resolveEffectiveAccountExit,
} from "./account-exit.mjs";
import { readAuthEntries, readAuthExpiries, signInKey } from "./signin-writeback.mjs";
import { createProviderRegistration } from "./provider-registration.mjs";
import {
  agentDigest,
  clampWait,
  isSettledEnvironmentJob,
  isSettledJob,
  isSettledNativeSignIn,
  isSettledSignIn,
  waitForSettled,
} from "./agent-surface.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PACKAGE_ROOT = normalize(join(HERE, ".."));
const UI_ROOT = join(PACKAGE_ROOT, "ui");
const ASSET_ROOT = join(PACKAGE_ROOT, "assets");
const TOKEN_HEADER = "x-clean-login-token";
const CLIENT_HEADER = "x-clean-login-client";
const STATE_CHANGING_METHODS = new Set(["POST", "PATCH", "DELETE", "PUT"]);
const TOKEN_PLACEHOLDER = "__CLEAN_LOGIN_TOKEN__";
const SERVICE_FILE_NAME = "service.json";
const MAX_BODY = 64 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

let version = "0.0.0";
try {
  const pkg = JSON.parse(await readFile(join(PACKAGE_ROOT, "package.json"), "utf8"));
  version = pkg.version || version;
} catch {
  // The package metadata is shipped beside the service. A missing version
  // should not stop the page from loading.
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

function inside(root, path) {
  const full = normalize(join(root, path));
  return full === root || full.startsWith(root + sep);
}

// The only name `/provider-icon/` answers for: novadesk's hash form, spelled out
// of the path. A percent-encoding that is not a plain name is refused instead
// of resolved, and nothing outside that shape is ever opened.
function decodeUserIconName(raw) {
  let value = String(raw || "");
  try {
    value = decodeURIComponent(value);
  } catch {
    return "";
  }
  return USER_ICON_NAME.test(value) ? value : "";
}

function tokenMatches(got, want) {
  const a = Buffer.from(String(got || ""));
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function originAllowed(origin, ownOrigins) {
  return origin === undefined || origin === "null" || ownOrigins.has(origin);
}

function json(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

// Both import routes refuse a store they could not read, with the same code
// the reader produced. `logins_missing` is deliberately absent: a novadesk with
// no login ledger has no built-in accounts, which the read path already
// states in the plan's `sources`. Everything else here is "cannot answer".
function importReadFailure(error) {
  const code = String(error?.code ?? "");
  if (/^(auth_(missing|unreadable|invalid)|logins_(unreadable|invalid))$/.test(code)) {
    return new HttpError(409, code, error?.message ?? code);
  }
  if (code === "model_missing") {
    return new HttpError(503, code, error?.message ?? code);
  }
  return error;
}

function methodNotAllowed(res, allow) {
  res.writeHead(405, {
    allow,
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify({ error: "method_not_allowed", message: "Method not allowed." }));
}

// novadesk embeds this UI in <iframe sandbox="allow-scripts"> with no
// allow-same-origin, so the document has an opaque origin and every module
// fetch and API call is cross-origin (with `Origin: null`). Echo the caller's
// Origin, or `*` when the caller sent none, and vary on it. This only ever
// makes an already-allowed response readable; the foreign-Origin gate below
// still runs first and rejects other sites with a bare 403.
function applyCors(res, origin) {
  res.setHeader("access-control-allow-origin", origin ?? "*");
  res.setHeader("vary", "Origin");
}

async function readJson(req, { optional = false, maxBytes = MAX_BODY } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new HttpError(413, "payload_too_large", "Request body is too large.");
    }
    chunks.push(chunk);
  }
  if (!size) {
    if (optional) return null;
    throw new HttpError(400, "invalid_body", "Request body must be a JSON object.");
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
  }
}

function sendError(res, error) {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (
    error instanceof ProxyInputError ||
    error instanceof AssetInputError ||
    error instanceof HttpError ||
    error instanceof EnvironmentError ||
    error instanceof SignInFlowError ||
    error instanceof NativeSignInError ||
    error instanceof SignInBrowserError ||
    error instanceof ProxyScoreError ||
    error instanceof AccountRecordError ||
    error instanceof IdentityCheckError ||
    error instanceof OpenExternalError ||
    error instanceof MarketInstallError ||
    error instanceof RenewHostingError ||
    error instanceof AccountBrowserError
  ) {
    json(res, error.status, { error: error.code, message: error.message });
    return;
  }
  // Deliberately do not log request bodies or error stacks: proxy credentials
  // travel through this service and must never reach a log line.
  json(res, 500, {
    error: "internal",
    message: "The local service could not complete this request.",
  });
}

// Exit-leg failures that prove the proxy itself is unusable, so the provider
// leg is skipped instead of burning a second full timeout on a dead proxy.
// These are the codes `describeError()` in lib/proxy-test.mjs really emits
// for a failure reaching or negotiating with the proxy: `timeout`,
// `refused` and `dns` (the proxy host), `proxy_auth` (HTTP 407),
// `socks_auth`, `socks_refused` and `socks_general` (the SOCKS5 handshake).
// Codes that can be specific to the probed endpoint stay non-fatal so the
// provider is still probed: `proxy_tunnel` (CONNECT refused for one host),
// `socks_host`, `reset`, `tls`, `endpoint_*`, `invalid_endpoint`, `unknown`.
// The older names below are kept so an injected tester that still reports
// them keeps short-circuiting.
export const PROXY_FATAL_ERRORS = new Set([
  "timeout",
  "refused",
  "dns",
  "proxy_auth",
  "socks_auth",
  "socks_refused",
  "socks_general",
  "proxy_refused",
  "proxy_connect",
  "proxy_dns",
  "socks_error",
  "connect_error",
]);

function sameConnection(a, b) {
  return (
    a.type === b.type &&
    a.host === b.host &&
    a.port === b.port &&
    (a.username || "") === (b.username || "") &&
    (a.password || "") === (b.password || "")
  );
}

function hasPinnedIdentityOnDisk(env) {
  const root = accountsRootDir(env);
  if (!existsSync(root)) return false;
  let providers;
  try {
    providers = readdirSync(root, { withFileTypes: true });
  } catch {
    return true;
  }
  for (const providerEntry of providers) {
    if (!providerEntry.isDirectory()) continue;
    const providerDir = join(root, providerEntry.name);
    let keys;
    try {
      keys = readdirSync(providerDir, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const keyEntry of keys) {
      if (!keyEntry.isDirectory()) continue;
      if (existsSync(join(providerDir, keyEntry.name, IDENTITY_FILE))) {
        return true;
      }
    }
  }
  return false;
}

// account.json read-modify-write cycles are serialized per account directory:
// two requests editing one ledger at once (a note PATCH next to a recorded
// check) must not lose one side of the update. The chain is the one shared
// with the sign-in flow's ledger write and the account import
// (`withAccountMetaLock` in account-proxies.mjs), so those writers cannot
// interleave with the HTTP routes either.
function serializedMeta(dir, work) {
  return withAccountMetaLock(dir, work);
}

// `/api/assets/<id>`. Only a single segment is matched, so the collection
// routes and any future sub-route stay distinct; the id is URL-decoded the
// same way proxy ids are.
function assetIdFromPath(path) {
  const match = /^\/api\/assets\/([^/]+)$/.exec(path);
  if (!match) return null;
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw new HttpError(400, "invalid_id", "Asset id is invalid.");
  }
  if (!id || id.length > 128) throw new HttpError(400, "invalid_id", "Asset id is invalid.");
  return { id };
}

function proxyIdFromPath(path) {
  const match = /^\/api\/proxies\/([^/]+)(\/test|\/score)?$/.exec(path);
  if (!match) return null;
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw new HttpError(400, "invalid_id", "Proxy id is invalid.");
  }
  if (!id || id.length > 128) throw new HttpError(400, "invalid_id", "Proxy id is invalid.");
  return { id, test: match[2] === "/test", score: match[2] === "/score" };
}

// `/api/accounts/<provider>/<key>`. Both segments are URL-encoded, so a key
// like `workbuddy#ab12` arrives as `workbuddy%23ab12` and is decoded here. The
// two-segment shape deliberately does not match `/api/accounts` or
// `/api/accounts/prune`.
function accountKeyFromPath(path) {
  const match = /^\/api\/accounts\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return null;
  try {
    return { provider: decodeURIComponent(match[1]), key: decodeURIComponent(match[2]) };
  } catch {
    throw new HttpError(400, "invalid_account", "The account path is invalid.");
  }
}

// `/api/accounts/<provider>/<key>/check` and its `/cancel` suffix. Handled
// BEFORE `accountKeyFromPath`: both segments are URL-encoded exactly as the
// account routes are, and the extra path segment keeps the ownership ledger
// and the check job clearly apart.
function accountCheckFromPath(path) {
  const match = /^\/api\/accounts\/([^/]+)\/([^/]+)\/check(\/cancel)?$/.exec(path);
  if (!match) return null;
  try {
    return {
      provider: decodeURIComponent(match[1]),
      key: decodeURIComponent(match[2]),
      cancel: match[3] === "/cancel",
    };
  } catch {
    throw new HttpError(400, "invalid_account", "The account path is invalid.");
  }
}

// Hosting routes follow the same shape as the check routes: the extra segment
// keeps the per-account policy clearly apart from an account key.
function accountHostingFromPath(path) {
  const match = /^\/api\/accounts\/([^/]+)\/([^/]+)\/hosting(\/run|\/cancel)?$/.exec(path);
  if (!match) return null;
  try {
    return {
      provider: decodeURIComponent(match[1]),
      key: decodeURIComponent(match[2]),
      action: match[3] === "/run" ? "run" : match[3] === "/cancel" ? "cancel" : null,
    };
  } catch {
    throw new HttpError(400, "invalid_account", "The account path is invalid.");
  }
}

// `/api/accounts/<provider>/<key>/exit`: the account's fixed exit inside
// novadesk's providers.json. Like the check and hosting matchers, this is
// resolved BEFORE `accountKeyFromPath` so the three-segment path is never
// swallowed by the two-segment account matcher.
function accountExitFromPath(path) {
  const match = /^\/api\/accounts\/([^/]+)\/([^/]+)\/exit$/.exec(path);
  if (!match) return null;
  try {
    return { provider: decodeURIComponent(match[1]), key: decodeURIComponent(match[2]) };
  } catch {
    throw new HttpError(400, "invalid_account", "The account path is invalid.");
  }
}

// `/api/accounts/<provider>/<key>/browser`: open, inspect, or close the
// account's standalone fingerprint browser. Resolved BEFORE `accountKeyFromPath`
// so the three-segment path is never swallowed as an account key.
function accountBrowserFromPath(path) {
  const match = /^\/api\/accounts\/([^/]+)\/([^/]+)\/browser$/.exec(path);
  if (!match) return null;
  try {
    return { provider: decodeURIComponent(match[1]), key: decodeURIComponent(match[2]) };
  } catch {
    throw new HttpError(400, "invalid_account", "The account path is invalid.");
  }
}

// Human-readable companions to the exit writer's machine reasons. The HTTP
// error code stays the reason itself, so the page can tailor its hint.
const EXIT_WRITE_MESSAGES = {
  account_name_unknown: "The account has no user name to map in novadesk.",
  provider_missing: "The provider is not listed in novadesk's providers.json.",
  providers_missing: "novadesk's providers.json does not exist yet.",
  providers_unreadable: "novadesk's providers.json could not be read.",
  providers_invalid: "novadesk's providers.json is malformed.",
  invalid_mode: "The exit mode must be inherit, direct or custom.",
  invalid_url: "The exit address is not a usable URL.",
  verify_failed: "The exit could not be verified after writing providers.json.",
};

// The service's port is fixed: the page reads it from `window.novadesk.options`
// and has no fallback, so it cannot simply move to a free one. novadesk reloads a
// plugin in a fresh host process after an update, and the host it replaces keeps
// its loopback listener until it exits -- a bind attempted inside that handover
// fails with EADDRINUSE. That failure used to be final: the plugin was recorded
// as not loaded and the page had no service until novadesk restarted.
//
// Waiting a moment and binding again rides out that handover. The window is
// bounded, and it stays well under the 20s novadesk allows one plugin to load, so
// a port that really is owned by something else still fails the load visibly
// instead of hanging.
function portInUse(error) {
  return (
    error?.code === "EADDRINUSE" ||
    // A runtime that reports the condition only in the message: Bun's is
    // "Failed to start server. Is port 3492 in use?".
    /is port \d+ in use|EADDRINUSE|address already in use/i.test(String(error?.message ?? ""))
  );
}

// One bind attempt. `server.listen(port, host, callback)` registers the callback
// as an implicit `listening` listener that a failed bind never removes, and the
// `error` listener was only removed on success -- thirteen retries therefore
// accumulated eleven listeners and Bun logged
// `MaxListenersExceededWarning: 11 listening listeners added to [Server]`.
// Both listeners are named here and always removed, on success and on failure.
function listenOnce(server, port) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      server.off("error", onError);
      server.off("listening", onListening);
    };
    const onError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onListening = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    try {
      server.listen(port, "127.0.0.1");
    } catch (error) {
      onError(error);
    }
  });
}

function listenAbortError() {
  const error = new Error("Server listen aborted.");
  error.name = "AbortError";
  error.code = "ABORT_ERR";
  return error;
}

function sleepWithSignal(ms, signal) {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
  if (signal.aborted) return Promise.reject(listenAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(listenAbortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// Atomically publish the active loopback port for local discovery (CLI /
// diagnostics). NEVER writes the per-process page token: loopback HTML token
// fetch remains the security boundary.
async function writeServiceRecord(dataDir, record) {
  const file = join(dataDir, SERVICE_FILE_NAME);
  const payload = `${JSON.stringify(record, null, 2)}\n`;
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  try {
    await chmod(dataDir, 0o700);
  } catch {
    // Windows and some filesystems do not implement POSIX modes.
  }
  const temp = join(dataDir, `.${SERVICE_FILE_NAME}.${process.pid}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temp, "wx", 0o600);
    await handle.writeFile(payload, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await chmod(temp, 0o600);
    } catch {
      // Non-POSIX filesystem.
    }
    try {
      await rename(temp, file);
    } catch (error) {
      if (!["EEXIST", "EPERM", "EACCES", "ENOTEMPTY"].includes(error?.code)) throw error;
      await rm(file, { force: true });
      await rename(temp, file);
    }
    try {
      await chmod(file, 0o600);
    } catch {
      // Non-POSIX filesystem.
    }
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

// Remove `<dataDir>/service.json` on shutdown ONLY when it still belongs to
// this exact `{ pid, port }` instance so a closing older instance cannot
// clobber a newer instance's record during hot reload.
async function removeServiceRecord(dataDir, { pid, port }) {
  const file = join(dataDir, SERVICE_FILE_NAME);
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  if (parsed.pid !== pid || parsed.port !== port) return;
  try {
    await rm(file, { force: true });
  } catch {
    // Best effort cleanup on shutdown.
  }
}

async function runCleanup(fn) {
  try {
    await fn();
  } catch {
    // Best effort: every resource gets a chance to tear down even if one fails.
  }
}

// The previous plugin host owns the port until it exits. Bind failures are
// retried within a bounded window, or without a deadline when `windowMs` is not
// finite. The page still points at the same loopback port, so the service must
// keep that port rather than silently moving to a random one no caller knows.
export async function listenWithPortRetry(server, port, { windowMs = 0, log, signal } = {}) {
  const deadline = Number.isFinite(windowMs)
    ? Date.now() + Math.max(0, windowMs)
    : Number.POSITIVE_INFINITY;
  let wait = 100;
  // An unbounded retry must not write one line per second into novadesk's app.log
  // for as long as the port stays taken. Every attempt is still reported while
  // the handover is happening; after that only one line per LOG_EVERY_MS.
  const LOG_EVERY_MS = 30_000;
  let lastLogAt = 0;
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted) throw listenAbortError();
    try {
      await listenOnce(server, port);
      if (signal?.aborted) {
        await new Promise((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        });
        throw listenAbortError();
      }
      return;
    } catch (error) {
      const left = deadline - Date.now();
      if (!portInUse(error) || left <= 0) throw error;
      if (signal?.aborted) throw listenAbortError();
      const delay = Math.min(wait, left);
      const now = Date.now();
      if (attempt < 5 || now - lastLogAt >= LOG_EVERY_MS) {
        log?.(`port ${port} is in use; retrying in ${delay}ms (attempt ${attempt + 1})`);
        lastLogAt = now;
      }
      await sleepWithSignal(delay, signal);
      wait = Math.min(wait * 2, 1000);
    }
  }
}

export async function startServer({
  port = 3492,
  // How long a bind may keep retrying while the previous instance of this
  // plugin releases the port. Bound by novadesk plugin host's `loadWait`
  // (20s) so we never exceed the host-side load budget. See `listenWithPortRetry`.
  portRetryMs = 18_000,
  // Optional AbortSignal to cancel an unbounded listen retry cleanly (e.g.
  // during in-process hot reload).
  signal,
  // `env` must be destructured before `dataDir` so its default can follow the
  // caller's environment. `pluginDataDir()` defaults to `process.env`, which
  // would silently ignore an isolated `env` and write probes into the real
  // config directory.
  env,
  dataDir = pluginDataDir(env),
  proxyEndpoint,
  proxyTimeoutMs,
  proxyTester = testProxy,
  environment: environmentManager,
  pluginScanner: pluginScannerOption,
  // Installs one of novadesk's market plugins through novadesk's command line.
  // Tests inject a fake, so no test ever runs `novadesk plugin add`.
  marketInstaller: marketInstallerOption,
  client,
  novadesk,
  pluginInput,
  signIn: signInOption,
  // The native-signin controller (tests inject a fake one), so no test ever
  // starts a real `novadesk accounts add`.
  nativeSignIn: nativeSignInOption,
  nativeSignInSpawn,
  nativeBrowserLauncher,
  proxyScore: proxyScoreOption,
  // The seam the scoring browser is launched through, so the package's own
  // tests can drive the real controller without opening a browser.
  scoreLauncher,
  // The identity-check controller (tests inject a fake one) and the launcher
  // seam the real controller opens its browser through.
  identityCheck: identityCheckOption,
  checkLauncher,
  // The per-account proxy synchronizer, keeping novadesk's `accountProxies` map
  // in step with the exits accounts use. Injected by tests to intercept writes.
  accountProxySync: accountProxySyncOption,
  // Completes novadesk's provider registration when the first sign-in happened
  // here. Tests inject a fake so no real `novadesk provider add` ever runs.
  providerRegistration: providerRegistrationOption,
  // The hosted-renewal controller (tests inject a fake one) so no test ever
  // opens a background browser or touches a real credential.
  renewHosting: renewHostingOption,
  // The standalone account-browser controller (tests inject a fake one) and
  // the launcher seam the real controller opens its browser through.
  accountBrowser: accountBrowserOption,
  accountBrowserLauncher,
} = {}) {
  const token = randomBytes(32).toString("hex");
  const effectiveEnv = env ?? process.env;
  const store = createProxyStore({ dataDir });
  // The asset registry shares the plugin's private data directory but keeps
  // its own file, so it never has to migrate the proxy store's shape.
  const assetStore = createAssetStore({ dataDir });
  // `env` is the caller's contract: no factory below may fall back to
  // process.env when an env was handed in (the environment root and the
  // plugin scan root both derive from it).
  const environment = environmentManager || createEnvironmentManager({ env });
  // Keeps novadesk's providers.json in step with the exits accounts signed in
  // through, so each account really runs through the exit the user picked.
  const accountProxySync =
    accountProxySyncOption ||
    createAccountProxySync({
      env: env ?? process.env,
      store,
      dataDir,
    });
  // The installed-plugin scan is third-party code and may take seconds. It is
  // cached with a TTL and warmed in the background only after the service is
  // listening, so it can never delay startup. `createPluginScanner` disables
  // itself under NODE_ENV=test unless a scanner is injected.
  const scannerEnv = env ?? process.env;
  const pluginScanner = pluginScannerOption || createPluginScanner({
    scan: () => scanNovaDeskPlugins({ env: scannerEnv }),
    enabled: scannerEnv.NODE_ENV !== "test",
  });
  const providerRegistration =
    providerRegistrationOption ||
    createProviderRegistration({ env: env ?? process.env, pluginScanner });
  // Installing a market plugin is the one card action that changes the
  // machine, and it goes through novadesk's own command line because the page
  // cannot reach novadesk's API (see lib/market-install.mjs). The controller is
  // stateless: what it knows lives in its state file, so a host restart
  // during an install costs nothing.
  const marketInstaller =
    marketInstallerOption || createMarketInstaller({ env: env ?? process.env, dataDir });
  // The sign-in controller lives for the service's lifetime: its flow state,
  // and therefore the callback closure, is process memory, not disk.
  const signIn =
    signInOption ||
    createSignInFlow({
      client,
      novadesk,
      env,
      environment,
      pluginScanner,
      pluginInput,
      syncAccountProxy: async ({ provider, accountId, email = null, proxy }) => {
        const sync = await accountProxySync.syncSignIn({ provider, accountId, email, proxy });
        // Credential and ledger are already safe. This is best effort too: a
        // CLI failure must not turn a successful sign-in into an error.
        const registration = await providerRegistration.ensure(provider);
        return { ...sync, registration };
      },
    });
  async function resolveBrowserExecutable() {
    if (environment?.status) {
      try {
        const status = await environment.status();
        if (typeof status?.executablePath === "string" && status.executablePath) {
          return status.executablePath;
        }
      } catch {
        // Fall through to the environment override.
      }
    }
    return effectiveEnv?.[EXECUTABLE_ENV] || process.env[EXECUTABLE_ENV] || null;
  }

  // A provider novadesk signs in itself (a built-in: codex, copilot, gemini…)
  // has no plugin method to run, and a page plugin cannot reach novadesk's own
  // `/api/signin` (the frame is sandboxed with `connect-src 'none'` and
  // `noFramedAPI` turns away every `/api/` request a frame sends). The door is
  // novadesk's command line, which prints the link instead of opening it while
  // Settings › Privacy › Sign-in pages is off — the setting a fingerprint
  // browser user keeps. The link is opened in Camoufox with the account's own
  // pinned fingerprint, proxy exit, and callback auto-capture.
  const nativeFlowContexts = new Map();
  const launchNativeBrowser = nativeBrowserLauncher || launchSignInBrowser;
  const nativeSignIn =
    nativeSignInOption ||
    createNativeSignIn({
      env: effectiveEnv,
      ...(nativeSignInSpawn ? { spawn: nativeSignInSpawn } : {}),
      openBrowser: async ({ url, agent, proxy, account, onCallback }) => {
        const executablePath = await resolveBrowserExecutable();
        if (!executablePath) {
          throw new NativeSignInError(
            "browser_missing",
            "The login browser is not installed; prepare it on the Providers page first.",
            503,
          );
        }
        const beforeKeys = readNativeLoginKeys(effectiveEnv);
        let key =
          account && typeof account.key === "string" && account.key
            ? account.key
            : null;
        if (!key) {
          const taken = new Set(beforeKeys);
          try {
            for (const entry of await listAccountDirsWithMeta(effectiveEnv)) {
              if (entry?.provider === agent && entry?.meta && entry?.key) {
                taken.add(entry.key);
              }
            }
          } catch {
            // Best-effort retired-key union.
          }
          key = signInKey(agent, "new", taken);
        }
        const dir = accountDir(effectiveEnv, agent, key);
        const rotatePin = account?.rotate === true;
        const { identity } = rotatePin
          ? await rotateIdentity(dir)
          : await ensureIdentity(dir);
        const handle = await launchNativeBrowser({
          executablePath,
          url,
          profileDir: accountProfileDir(dir),
          identity,
          proxy,
          callbackCapture: true,
          onCallback,
        });
        nativeFlowContexts.clear();
        nativeFlowContexts.set(key, { dir, beforeKeys, rotated: rotatePin });
        return {
          ...handle,
          accountKey: key,
        };
      },
      onSuccess: async ({ agent, proxy, proxyMeta, accountKey }) => {
        const ctx = accountKey ? nativeFlowContexts.get(accountKey) ?? null : null;
        if (accountKey) nativeFlowContexts.delete(accountKey);
        const logins = readNativeLoginsResult(effectiveEnv);
        let matchedEntry = null;
        if (logins.ok) {
          if (accountKey) {
            matchedEntry = logins.entries.find((entry) => entry.key === accountKey) ?? null;
          }
          if (!matchedEntry && ctx?.beforeKeys) {
            const prefix = `${agent}#`;
            for (const entry of logins.entries) {
              if (entry.key.startsWith(prefix) && !ctx.beforeKeys.has(entry.key)) {
                matchedEntry = entry;
              }
            }
          }
        }
        const finalKey = matchedEntry?.key || accountKey || null;
        let finalDir = finalKey ? accountDir(effectiveEnv, agent, finalKey) : null;
        const hasAccountDir =
          Boolean(ctx) ||
          Boolean(finalDir && (await readAccountMeta(finalDir)));
        if (hasAccountDir && finalKey) {
          if (ctx && accountKey && finalKey !== accountKey) {
            try {
              await reconcileAccountDir(effectiveEnv, agent, accountKey, finalKey);
            } catch {
              // Best-effort reconciliation.
            }
          }
          finalDir = accountDir(effectiveEnv, agent, finalKey);
          try {
            const signedAt = new Date().toISOString();
            await serializedMeta(finalDir, async () => {
              const existingMeta = await readAccountMeta(finalDir);
              const carried = {};
              if (existingMeta && typeof existingMeta.note === "string") {
                carried.note = existingMeta.note;
              }
              if (!ctx?.rotated && existingMeta && Array.isArray(existingMeta.checks)) {
                carried.checks = existingMeta.checks;
              }
              if (existingMeta && Array.isArray(existingMeta.loginHistory)) {
                carried.loginHistory = existingMeta.loginHistory;
              }
              const accountEmail =
                matchedEntry?.email ??
                (typeof existingMeta?.email === "string" && existingMeta.email
                  ? existingMeta.email
                  : null);
              await writeAccountMeta(
                finalDir,
                withLogin(
                  {
                    version: 1,
                    provider: agent,
                    key: finalKey,
                    accountId: matchedEntry?.accountId ?? existingMeta?.accountId ?? null,
                    uid: matchedEntry?.uid ?? existingMeta?.uid ?? null,
                    ...(accountEmail ? { email: accountEmail } : {}),
                    signedInAt: signedAt,
                    ...carried,
                  },
                  loginSnapshot(proxyMeta ?? null, signedAt),
                ),
              );
            });
          } catch {
            // Best-effort ledger update.
          }
        }
        if (proxy) {
          try {
            await accountProxySync.syncSignIn({
              provider: agent,
              accountId: matchedEntry?.email ?? matchedEntry?.accountId ?? null,
              email: matchedEntry?.email ?? null,
              proxy,
            });
          } catch {
            // Best-effort proxy sync.
          }
        }
      },
    });
  // The trust-score controller lives for the service's lifetime: one check at
  // a time, its window held open between requests. It persists through the
  // proxy store, applying a result only to the revision that was measured.
  const proxyScore =
    proxyScoreOption ||
    createProxyScore({
      env: env ?? process.env,
      dataDir,
      environment,
      ...(scoreLauncher ? { launchBrowser: scoreLauncher } : {}),
      onScore: (result) =>
        store.applyScoreResult(result.proxyId, result, result.expectedUpdatedAt),
    });
  // The identity-check controller lives for the service's lifetime. It is the
  // only writer of the account's `checks` history, through `onCheck`; a failed
  // or cancelled check never reaches that callback and therefore never
  // overwrites the last verdict or appends a record.
  const identityCheck =
    identityCheckOption ||
    createIdentityCheck({
      env: env ?? process.env,
      dataDir,
      environment,
      ...(checkLauncher ? { launchBrowser: checkLauncher } : {}),
      onCheck: (check) => recordCheck(check),
    });

  // Hosted renewal watches the credentials it has been explicitly enabled for
  // and re-runs those accounts' own sign-in, headless, through the exit they
  // logged in with. It shares the sign-in controller, so a hosted renewal and
  // an interactive login can never run at the same time. The account-browser
  // guard uses a lazy wrapper so renewHosting and accountBrowser never deadlock
  // on mutual initialization.
  let accountBrowser = null;
  const renewHosting =
    renewHostingOption ||
    createRenewHosting({
      env: effectiveEnv,
      dataDir,
      signIn,
      store,
      identityCheck,
      accountBrowser: {
        isOpen: (provider, key) => accountBrowser?.isOpen?.(provider, key) === true,
      },
    });

  // Standalone account-browser controller: lets the user open an account's own
  // pinned Camoufox profile through its live effective exit without mutating
  // identity or exit state.
  accountBrowser =
    accountBrowserOption ||
    createAccountBrowserController({
      env: effectiveEnv,
      store,
      signIn,
      renewHosting,
      resolveExecutable: resolveBrowserExecutable,
      ...(accountBrowserLauncher ? { launchBrowser: accountBrowserLauncher } : {}),
    });

  // A single account object, used both by the list and by the PATCH response.
  // Optional fields are whitelisted projections of the ledger; the fingerprint
  // is a short digest, never the identity object or the directory path.
  // `hostingById` lets the list read the policy file once for every row; a
  // single-account response reads just its own entry.
  async function accountView(entry, keys, hostingById = null, liveExit = undefined, authContext = null) {
    const hosting = hostingById
      ? hostingById.get(`${entry.provider}\u0000${entry.key}`) ?? offView(entry.provider, entry.key)
      : await renewHosting.viewOf(entry.provider, entry.key);
    const extras = accountExtras(entry.meta);
    // novadesk's providers.json is the single source of truth for the account's
    // current exit. Whenever providers.json authoritatively resolves this
    // account, its credential-free projection overrides any stale ledger
    // snapshot (`extras.exit`).
    if (liveExit !== undefined) extras.exit = liveExit;
    const runtimeEnv = env ?? process.env;
    const authEntries = authContext?.authEntries ?? readAuthEntries(runtimeEnv);
    const authExpiries = authContext?.authExpiries ?? readAuthExpiries(runtimeEnv);
    const email =
      (typeof entry.meta.email === "string" && entry.meta.email) ||
      (typeof authEntries?.[entry.key]?.email === "string" && authEntries[entry.key].email) ||
      null;
    const methodLabel =
      typeof entry.meta.methodLabel === "string" && entry.meta.methodLabel
        ? entry.meta.methodLabel
        : null;
    const expiresAt = authExpiries?.[entry.key] ?? hosting?.expiresAt ?? null;
    const browser =
      typeof accountBrowser?.status === "function"
        ? await accountBrowser.status(
            entry.provider,
            entry.key,
            authContext?.liveResolved ? { liveResolved: authContext.liveResolved } : {},
          )
        : { open: false, openedAt: null, exit: null, exitChanged: false };
    return {
      provider: entry.provider,
      key: entry.key,
      accountId: entry.meta.accountId ?? null,
      uid: entry.meta.uid ?? null,
      ...(email ? { email } : {}),
      ...(methodLabel ? { methodLabel } : {}),
      signedInAt: entry.meta.signedInAt ?? null,
      ...(expiresAt ? { expiresAt } : {}),
      signedIn: keys.has(entry.key),
      ...extras,
      fingerprint: await readFingerprintSummary(entry.dir),
      hosting,
      browser,
    };
  }

  async function recordCheck(check) {
    try {
      const dir = accountDir(env ?? process.env, check.provider, check.key);
      // Only the whitelisted display fields are stored: no proxy credentials,
      // no host/port, no path and no full verdict object.
      await serializedMeta(dir, async () => {
        const meta = await readAccountMeta(dir);
        if (!meta) return;
        await writeAccountMeta(
          dir,
          withCheck(meta, {
            at: check.checkedAt,
            grade: check.grade,
            proxyId: check.proxyId,
            proxyName: check.proxyName,
            region: check.region,
            exposure: check.exposure,
            summary: Array.isArray(check.summary) ? check.summary : [],
          }),
        );
      });
    } catch {
      // A ledger write failure must not change the reported job.
    }
  }
  let actualPort = port;
  let allowedHosts = new Set();
  let ownOrigins = new Set();

  // The account orphan sweep: one run per process at startup, plus an on-demand
  // run from POST /api/accounts/prune. The last report is summarized on
  // /api/health. It is fire-and-forget and never throws.
  let lastAccountPrune = null;
  let lastAccountPruneAt = null;
  let pruneRun = null;

  // "Is this key still signed in?" has to consult both of novadesk's stores. A
  // built-in account exists only in `logins.json`, so a plugin-auth-only key
  // set calls it signed out -- and the sweep then retires its directory, the
  // table shows it as retired, and DELETE happily removes the pin of an
  // account novadesk still holds a credential for.
  //
  // The three-way answer is preserved: ok, `auth_missing` (both stores absent,
  // a real "nothing signed in"), or cannot tell. A missing login ledger simply
  // contributes no built-in keys; an unreadable or malformed one is "cannot
  // tell", because guessing there is what deletes live pins.
  function liveAccountKeySet() {
    const native = readNativeLoginsResult(effectiveEnv);
    if (!native.ok && native.reason !== "logins_missing") return native;
    const auth = readAuthKeysResult(effectiveEnv);
    if (!auth.ok && auth.reason !== "auth_missing") return auth;
    if (!auth.ok && !native.ok) {
      // Both stores absent on a genuinely fresh install (no pinned
      // `identity.json` directories on disk) is a real empty state so startup
      // prune can reclaim abandoned pre-allocations. Once pinned identities
      // exist on disk, both stores disappearing at once is indistinguishable
      // from a missing/mispointed novadesk config dir, so fail closed as
      // `auth_missing` rather than treating pinned accounts as signed out.
      if (hasPinnedIdentityOnDisk(effectiveEnv)) {
        return { ok: false, reason: "auth_missing" };
      }
      return { ok: true, keys: new Set() };
    }
    const keys = new Set(auth.ok ? auth.keys : []);
    for (const key of native.ok ? native.keys : []) keys.add(key);
    return { ok: true, keys };
  }

  // The tolerant projection, for views that only label a row: an unreadable
  // store shows the row as not signed in rather than failing the whole table.
  function liveAccountKeys() {
    const result = readAuthKeysResult(effectiveEnv);
    const keys = new Set(result.ok ? result.keys : []);
    for (const key of readNativeLoginKeys(effectiveEnv)) keys.add(key);
    return keys;
  }

  // The directory of the sign-in that is still running, if any. Its marker
  // is only an age hint; the live flow is the authority, so a flow that sits
  // in `waiting-code` past the marker's window still keeps its directory.
  function inFlightAccountDirs() {
    const dirs = new Set();
    let flow = null;
    try {
      flow = signIn.status?.() ?? null;
    } catch {
      flow = null;
    }
    const state = flow?.state ?? "idle";
    if (state !== "idle" && !SIGNIN_TERMINAL_STATES.has(state) && flow?.provider && flow?.key) {
      dirs.add(accountDir(effectiveEnv, flow.provider, flow.key));
    }
    try {
      const nativeFlow = nativeSignIn.status?.() ?? null;
      const nativeState = nativeFlow?.state ?? "idle";
      if (
        nativeState !== "idle" &&
        nativeState !== "done" &&
        nativeState !== "error" &&
        nativeState !== "cancelled" &&
        nativeFlow?.agent &&
        nativeFlow?.accountKey
      ) {
        dirs.add(accountDir(effectiveEnv, nativeFlow.agent, nativeFlow.accountKey));
      }
    } catch {
      // Best effort.
    }
    try {
      for (const open of accountBrowser?.listOpen?.() ?? []) {
        if (open?.provider && open?.key) {
          dirs.add(accountDir(effectiveEnv, open.provider, open.key));
        }
      }
    } catch {
      // Best effort.
    }
    return dirs;
  }

  async function runStartupPrune() {
    const report = await pruneOrphanAccounts({
      env: effectiveEnv,
      readKeySet: () => liveAccountKeySet(),
      inFlightDirs: inFlightAccountDirs(),
      log: (message) => console.log(`[clean-login] ${message}`),
    });
    lastAccountPrune = report;
    lastAccountPruneAt = new Date().toISOString();
    console.log(
      `[clean-login] accounts: ${report.kept.length} kept, ${report.retired.length} retired, ${report.removed.length} pruned, ${report.failed.length} failed`,
    );
    return report;
  }

  function runPrune() {
    if (!pruneRun) {
      pruneRun = runStartupPrune()
        .catch(() => emptyPruneReport())
        .finally(() => {
          pruneRun = null;
        });
    }
    return pruneRun;
  }

  // How many accounts are signed in and how many are retired, read now.
  // A sweep report describes the moment it ran; a caller asking for the
  // current state must not be answered with that snapshot, because a sign-out
  // or a sign-in since then would leave the numbers wrong until the next
  // sweep. Returns `live: false` with null counts when the answer cannot be
  // known (the auth file or the account directory is unreadable), so an
  // unreadable state never reads as "no accounts".
  async function countAccountsNow() {
    let dirs;
    try {
      dirs = await listAccountDirsWithMeta(effectiveEnv);
    } catch {
      return { live: false, signedIn: null, retired: null };
    }
    const keyResult = liveAccountKeySet();
    let keys;
    if (keyResult.ok) {
      keys = keyResult.keys;
    } else if (keyResult.reason === "auth_missing") {
      // novadesk writes plugin-auth.json on the first sign-in, so a missing file
      // means "no account is signed in" rather than "unknown". Counting is
      // read-only, so this cannot be confused with the sweep's decision to
      // treat a missing file as "touch nothing".
      keys = new Set();
    } else {
      // Unreadable or malformed: the answer is unknown, not zero.
      return { live: false, signedIn: null, retired: null };
    }
    let signedIn = 0;
    let retired = 0;
    for (const entry of dirs) {
      // Only an attributed directory is an account. A directory without a
      // ledger is either a sign-in in flight or an abandoned pre-allocation,
      // and neither is a signed-in or a retired account yet.
      if (!entry.meta) continue;
      if (keys.has(entry.key)) signedIn += 1;
      else retired += 1;
    }
    return { live: true, signedIn, retired };
  }

  // Counts and a short skip reason only: /api/health stays a secretless
  // liveness probe and never carries an account key, a provider or a path.
  //
  // `kept` and `retired` are read at request time (`live` says whether that
  // read succeeded); `pruned`, `skippedLive`, `failed` and `skipped` are facts
  // about the last sweep and stay as they are, with `sweptAt` naming when that
  // sweep ran.
  async function accountPruneSummary() {
    const report = lastAccountPrune;
    const now = await countAccountsNow();
    return {
      ran: report !== null,
      live: now.live,
      kept: now.signedIn,
      // Accounts kept because they carry an ownership ledger (signed out, not
      // deleted). A count only: /api/health never carries a key or a path.
      retired: now.retired,
      pruned: report?.removed.length ?? 0,
      skippedLive: report?.skippedLive.length ?? 0,
      failed: report?.failed.length ?? 0,
      skipped: report?.skipped ?? null,
      sweptAt: lastAccountPruneAt,
    };
  }

  // The read-only plan and the write path must speak the same report, so
  // they share one classifier. Only the installed-plugin scan can prove a
  // plugin re-login method; novadesk's built-ins are reached through its own
  // command line; everything else degrades to the honest "none" (planImport
  // supplies the reason). A classifier is only a hint and never blocks a plan.
  const nativeProviders = new Set(
    listProviders().filter((provider) => provider.linkOnly).map((provider) => provider.id),
  );
  function classifyImport(entry) {
    const provider = String(entry?.key ?? "").split("#")[0];
    // A record novadesk itself holds a login for is re-loginable through novadesk's
    // own command line, whether or not this plugin's registry lists the agent.
    // Without this, a built-in agent outside the registry (grok, ...) would be
    // reported as having no re-login path at all.
    if (entry?.source === "logins") return { relogin: "native" };
    const scan = pluginScanner.get();
    const plugin = Array.isArray(scan?.providers)
      ? scan.providers.find((item) => item?.id === provider)
      : null;
    const methods = Array.isArray(plugin?.methods) ? plugin.methods : [];
    if (methods.some((method) => method?.runnable === true && method?.category !== "local")) {
      return { relogin: "plugin" };
    }
    if (nativeProviders.has(provider)) return { relogin: "native" };
    return { relogin: "none" };
  }

  async function liveAccountExit(entry, { authEntries, nativeEntries, providersDoc, proxyByUrl } = {}) {
    const resolved = await resolveEffectiveAccountExit({
      env: effectiveEnv,
      provider: entry.provider,
      key: entry.key,
      meta: entry.meta,
      store,
      authEntries,
      nativeEntries,
      providersDoc,
      proxyByUrl,
      // When the account's standalone browser is open, match open()'s
      // fallbackToLedger: true resolution so exitChanged stays accurate even
      // when providers.json is absent; accountExitProjection still only
      // overrides `account.exit` for authoritative providers.json sources.
      fallbackToLedger: accountBrowser?.isOpen?.(entry.provider, entry.key) === true,
    });
    return {
      exit: accountExitProjection(resolved, accountExtras(entry.meta).exit),
      resolved,
    };
  }

  // Every known account with its ownership ledger fields and whether its key
  // is signed in. No path and no credential is ever returned. Shared by
  // GET /api/accounts and the compact /api/agent digest, so the two can never
  // disagree about which accounts exist. `signedInAt` comes from the ledger,
  // not from the auth file.
  async function collectAccounts() {
    const keys = liveAccountKeys();
    const dirs = await listAccountDirsWithMeta(effectiveEnv);
    // One policy read for the whole table, never one per row.
    const hostingById = new Map();
    try {
      const snapshot = await renewHosting.snapshot();
      for (const hosting of snapshot.accounts ?? []) {
        hostingById.set(`${hosting.provider}\u0000${hosting.key}`, hosting);
      }
    } catch {
      // An unreadable policy file must not hide the accounts themselves; every
      // row simply shows hosting as off.
    }
    // Read identity stores and novadesk's providers.json once for the whole
    // table. providers.json is the single source of truth for each account's
    // active exit, so every row projects live state rather than being masked
    // by a stale ledger `exit` snapshot.
    const authEntries = readAuthEntries(effectiveEnv);
    const authExpiries = readAuthExpiries(effectiveEnv);
    const nativeEntries = readNativeLoginsResult(effectiveEnv).entries ?? [];
    const providersDoc = await readProvidersSnapshot({ env: effectiveEnv });
    const proxyByUrl = providersDoc.ok ? await buildProxyUrlMap(store) : null;
    const accounts = [];
    for (const entry of dirs) {
      if (!entry.meta) continue;
      const { exit: liveExit, resolved: liveResolved } = await liveAccountExit(entry, {
        authEntries,
        nativeEntries,
        providersDoc,
        proxyByUrl,
      });
      accounts.push(
        await accountView(entry, keys, hostingById, liveExit, {
          authEntries,
          authExpiries,
          liveResolved,
        }),
      );
    }
    // Deterministic order: provider, then account key.
    accounts.sort((a, b) => {
      if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
      if (a.key === b.key) return 0;
      return a.key < b.key ? -1 : 1;
    });
    return accounts;
  }

  // The environment routes answer {environment, job}. With a wait bound the
  // request blocks until the download job settles, so a caller that just
  // started a prepare makes one request instead of one per poll. A request
  // with no wait reads once and returns immediately.
  // The environment routes answer {environment, job}, and the manager's
  // status carries absolute paths (executablePath, installDir, modelDir).
  // `installDir` stays so the UI can show where the sandboxed browser lives
  // instead of falling back to "Unknown"; `executablePath` and `modelDir` stay
  // stripped so internal launch details are never published.
  function publicEnvironmentStatus(status) {
    if (!status || typeof status !== "object") return status;
    const { executablePath, modelDir, ...rest } = status;
    return rest;
  }

  // One idle shape for every job-bearing route: a manager that has never run
  // reports { state: "idle" }, not null, so a client never has to tell
  // "never ran" apart from "the field is missing".
  function idleEnvironmentJob(job) {
    return job ?? { state: "idle" };
  }

  // Same contract for the sign-in flow: an absent flow is the idle state,
  // like the native-signin controller already reports it.
  function idleSignInFlow(flow) {
    return flow ?? { state: "idle" };
  }

  async function waitRequestSettled(res, options) {
    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    res.on("close", onClose);
    try {
      return await waitForSettled({ ...options, signal: ac.signal });
    } finally {
      res.off("close", onClose);
    }
  }

  async function readEnvironmentOrWait(url, res) {
    const waitMs = clampWait(url.searchParams.get("wait"));
    const read = async () => ({
      environment: publicEnvironmentStatus(await environment.status()),
      job: idleEnvironmentJob(environment.job()),
    });
    if (!waitMs) return read();
    return waitRequestSettled(res, {
      read,
      settled: (value) => isSettledEnvironmentJob(value.job),
      waitMs,
    });
  }

  // The probe target catalogue: the historical exit endpoint plus one entry
  // per provider whose API base novadesk's own registry declares. Only hosts are
  // exposed; the registry's accounts never enter the scan.
  const proxyTargetPayload = () => {
    const scan = pluginScanner.get();
    // `proxyEndpoint` may be a URL or a string, depending on the caller; the
    // catalogue needs its host for the generic option's label.
    let endpoint;
    try {
      endpoint = new URL(String(proxyEndpoint || proxyTestEndpoint(env)));
    } catch {
      endpoint = new URL("https://ipinfo.io/json");
    }
    return {
      generic: { id: "", host: endpoint.hostname, url: endpoint.href },
      targets: providerTargets(scan.providers),
      available: Boolean(scan.available),
      scanning: Boolean(scan.scanning),
    };
  };


  let lastNovaDeskProviders;

  const runProxyTest = async (proxy, providerId = "") => {
    const { target, error } = resolveProxyTarget(providerId, pluginScanner.get().providers);
    if (error) throw new HttpError(400, error, "Unknown proxy test target.");
    if (target.kind === "generic") {
      // Exactly the historical call shape: an unmodified caller sees the same
      // probe, the same exit IP/region and the same latency semantics.
      return proxyTester(proxy, { endpoint: proxyEndpoint, timeoutMs: proxyTimeoutMs });
    }
    // Two legs. The exit lookup still runs so the row keeps its exit IP and
    // region, but the number reported as latency is the provider round trip,
    // not the IP service's. Sequential on purpose: a sweep then holds at most
    // one connection per proxy at a time, as it always did.
    const exit = await proxyTester(proxy, { endpoint: proxyEndpoint, timeoutMs: proxyTimeoutMs });
    const exitOk = exit?.ok === true;
    const exitFatal =
      !exitOk && typeof exit?.errorCode === "string" && PROXY_FATAL_ERRORS.has(exit.errorCode);
    if (exitFatal) {
      return {
        ok: false,
        latency: null,
        exitIp: "",
        region: "",
        exitLatency: null,
        exitOk: false,
        provider: target.provider,
        host: target.host,
        statusCode: 0,
        tlsOnly: false,
        checkedAt: exit?.checkedAt || new Date().toISOString(),
        target: { kind: "provider", provider: target.provider, host: target.host },
        error: exit?.error || "Could not reach the proxy.",
        errorCode: exit.errorCode,
      };
    }
    const probe = await proxyTester(proxy, {
      endpoint: target.url,
      timeoutMs: proxyTimeoutMs,
      target,
    });
    const summary = {
      ok: probe?.ok === true,
      latency: probe?.ok === true && Number.isFinite(probe.latency) ? probe.latency : null,
      exitIp: exitOk ? exit.exitIp || "" : "",
      region: exitOk ? exit.region || "" : "",
      // Both legs are measured. `latency` is the number the user asked about
      // (the selected provider), while the row's historical `latency` field
      // keeps meaning "exit -> ipinfo" so switching back to Generic is honest.
      exitLatency: exitOk && Number.isFinite(exit.latency) ? exit.latency : null,
      exitOk,
      provider: target.provider,
      host: target.host,
      statusCode: Number.isFinite(probe?.statusCode) ? probe.statusCode : 0,
      tlsOnly: probe?.tlsOnly === true,
      checkedAt: probe?.checkedAt || new Date().toISOString(),
      target: { kind: "provider", provider: target.provider, host: target.host },
    };
    if (!summary.ok) {
      summary.error = probe?.error || "Could not reach the provider through this proxy.";
      summary.errorCode = probe?.errorCode || "unknown";
    }
    return summary;
  };

  // novadesk's mark for each card, added where the cards are handed to the page.
  // A card with no mark keeps the letter tile it already had, so this can only
  // ever make a card more specific — never empty, never a brand nobody chose.
  const withLogos = (providers) => {
    const runtime = env ?? process.env;
    const { refs } = readIconRefs(runtime);
    return providers.map((provider) => {
      const logo = providerLogo(provider, { refs, env: runtime });
      return logo ? { ...provider, logo } : provider;
    });
  };

  const server = createServer(async (req, res) => {
    const host = String(req.headers.host || "").toLowerCase();
    if (!allowedHosts.has(host)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end("Forbidden");
      return;
    }

    // A malformed request-target (`GET http://[::1/x`) makes `new URL` throw.
    // This runs before the route `try`, so it is answered here instead of
    // escaping the handler and taking the whole service down with it.
    let url;
    try {
      url = new URL(req.url || "/", `http://${host}`);
    } catch {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end("Bad Request");
      return;
    }
    const origin = req.headers.origin;

    // novadesk's own downloaded picture for a provider with no built-in mark.
    // It answers before the token gate because an `<img>` cannot send one, and
    // it can name exactly one file: the hash form novadesk uses, inside novadesk's
    // icon folder. A picture of a brand is not a secret, and nothing else on
    // that machine is reachable through this path.
    if (url.pathname.startsWith(`/${USER_ICON_URL_BASE}`)) {
      const name = decodeUserIconName(url.pathname.slice(1 + USER_ICON_URL_BASE.length));
      const served = userIcon(`file:${name}`, { env: env ?? process.env });
      if (!served) {
        res.writeHead(404, { "cache-control": "no-store" });
        res.end();
        return;
      }
      const type = userIconType(name);
      try {
        const body = await readFile(join(novadeskConfigDir(env ?? process.env), "icons", name));
        applyCors(res, origin);
        res.writeHead(200, {
          "content-type": type,
          "cache-control": "public, max-age=86400",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        });
        res.end(req.method === "HEAD" ? undefined : body);
      } catch {
        res.writeHead(404, { "cache-control": "no-store" });
        res.end();
      }
      return;
    }

    // The opaque-origin frame needs CORS on the API. The Origin gate stays
    // first and unchanged: a foreign site still gets a bare 403 without any
    // CORS headers, so these headers never widen who may call the service.
    if (url.pathname.startsWith("/api/")) {
      if (!originAllowed(origin, ownOrigins)) {
        json(res, 403, { error: "forbidden", message: "This origin is not allowed to use the service." });
        return;
      }
      applyCors(res, origin);

      // Preflight is answered before the token gate: a browser's OPTIONS does
      // not carry the custom token header or the token. Passing it only says a
      // real request may follow; that request is still token-checked below.
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-methods": "GET, POST, PATCH, DELETE",
          "access-control-allow-headers": `${TOKEN_HEADER}, ${CLIENT_HEADER}, content-type`,
          "access-control-max-age": "600",
        });
        res.end();
        return;
      }

      if (STATE_CHANGING_METHODS.has(req.method)) {
        const clientHeader = req.headers[CLIENT_HEADER];
        const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
        const secFetchMode = String(req.headers["sec-fetch-mode"] || "").toLowerCase();
        if (
          (clientHeader !== undefined && clientHeader !== "1") ||
          (secFetchSite === "cross-site" && clientHeader !== "1") ||
          secFetchMode === "no-cors" ||
          secFetchMode === "navigate"
        ) {
          json(res, 403, {
            error: "forbidden",
            message: "Cross-site state-changing requests are not allowed.",
          });
          return;
        }
      }
    }

    if (url.pathname.startsWith("/api/") && !tokenMatches(req.headers[TOKEN_HEADER], token)) {
      json(res, 403, {
        error: "unauthorized",
        message: "The page token is missing or stale; reload the page.",
        reload: true,
      });
      return;
    }

    try {
      // Liveness probe: no secrets, just enough for the page to know the
      // service is alive. The full page state lives in /api/bootstrap.
      if (url.pathname === "/api/health") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, { ok: true, version, accounts: await accountPruneSummary() });
        return;
      }

      // A compact, program-facing view of the service: the same state the page
      // reads through its own prose-heavy routes, projected to the fields a
      // caller acts on (see lib/agent-surface.mjs). This is the entry point for
      // a program that has found the service and wants to know what it can do
      // without reading this repository.
      if (url.pathname === "/api/agent") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        // `get()` returns the cached plugin scan immediately; no request waits
        // on the child process. Merge every available provider source (local,
        // cached novadesk payload, cached plugin scan, and local market catalog)
        // so callers see catalog-only plugins alongside installed providers.
        const plugins = pluginScanner.get();
        const runtimeEnv = env ?? process.env;
        const state = readProviderState(runtimeEnv);
        const names = new Map();
        for (const item of state.providers) names.set(item.id, item.name);
        const catalog = readMarketCatalog(runtimeEnv, { names });
        const merged = mergeProviderSources({
          local: listProviders(),
          ...(lastNovaDeskProviders !== undefined ? { novadesk: lastNovaDeskProviders } : {}),
          plugins,
          catalog,
        });
        json(
          res,
          200,
          agentDigest({
            version,
            port: actualPort,
            providers: merged.providers,
            proxies: await store.list(),
            accounts: await collectAccounts(),
            environment: await environment.status(),
            recovered: typeof store.recovered === "function" ? store.recovered() : null,
            jobs: {
              signin: signIn.status()?.state ?? "idle",
              nativeSignIn: nativeSignIn.status()?.state ?? "idle",
              score: proxyScore.status()?.job?.state ?? "idle",
              check: identityCheck.status()?.job?.state ?? "idle",
              environment: environment.job()?.state ?? "idle",
              marketInstall: marketInstaller.read?.()?.state ?? "idle",
              renewHosting: renewHosting.running?.() ? "running" : "idle",
            },
          }),
        );
        return;
      }

      // The page's only source of truth. Providers are a static capability
      // registry; the sign-in/account step will add real actions later.
      if (url.pathname === "/api/bootstrap") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        const proxies = await store.list();
        const recovered = typeof store.recovered === "function" ? store.recovered() : null;
        json(res, 200, {
          version,
          service: { status: "ready" },
          providers: withLogos(listProviders()),
          proxies,
          ...(recovered ? { recovered } : {}),
        });
        return;
      }

      // Public capability fields only. No credentials or private sign-in
      // implementation details belong in this response.
      if (url.pathname === "/api/providers") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, { providers: withLogos(listProviders()) });
        return;
      }

      // Merge the local registry with the provider list the launcher read from
      // novadesk. The page cannot fetch, so it forwards the raw value through the
      // navigation hash; the UI reads it and posts it here. The body is
      // optional: an absent or unrecognized payload yields the local-only
      // fallback with an honest source marker.
      if (url.pathname === "/api/provider-sources") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req, { optional: true });
        const novadeskPayload = body && typeof body === "object" ? body.novadesk : undefined;
        if (novadeskPayload !== undefined) {
          lastNovaDeskProviders = novadeskPayload;
        }
        // `providers:list` is read by the launcher frame and handed over here.
        // Its real payload shape has never been observed on a real machine, so
        // the raw value is logged once per request (bounded, and it carries
        // provider names only) and echoed in the response. Without this the
        // only symptom is "available: false", which cannot be diagnosed from
        // the outside.
        if (novadeskPayload !== undefined) {
          let raw = "";
          try {
            raw = JSON.stringify(novadeskPayload);
          } catch {
            raw = "<unserializable>";
          }
          console.log(`[clean-login] providers:list raw ${raw.slice(0, 1200)}`);
        }
        // `get()` returns the cached scan immediately and refreshes in the
        // background; a request never waits on the child process.
        // The page sets `refresh` after it has just installed a plugin: the
        // scan cache is allowed to be a minute old, and a card that flipped
        // because of a click must not wait on that minute.
        if (body && typeof body === "object" && body.refresh === true) pluginScanner.refresh();
        const plugins = pluginScanner.get();
        const runtimeEnv = env ?? process.env;
        const state = readProviderState(runtimeEnv);
        const names = new Map();
        for (const item of state.providers) names.set(item.id, item.name);
        const catalog = readMarketCatalog(runtimeEnv, { names });
        const merged = mergeProviderSources({
          local: listProviders(),
          novadesk: novadeskPayload,
          plugins,
          catalog,
        });
        json(res, 200, {
          providerSources: { ...merged, providers: withLogos(merged.providers) },
          // The exact envelope the launcher handed over, so the page (and the
          // person debugging it) can see whether the read failed, timed out or
          // returned a shape this version does not understand.
          novadeskRaw: novadeskPayload === undefined ? null : novadeskPayload,
          // Honest scan state: whether the second layer ran, whether it was a
          // hit or a degraded fallback, and whether a fresh scan is in flight.
          pluginScan: {
            available: Boolean(plugins.available),
            count: Array.isArray(plugins.providers) ? plugins.providers.length : 0,
            scanned: Boolean(plugins.scanned),
            stale: Boolean(plugins.stale),
            scanning: Boolean(plugins.scanning),
            error: plugins.error || null,
          },
        });
        return;
      }

      // A ready-to-submit issue, assembled here from an allowlist (never from
      // raw page input) so a user who hits a problem can report it in a few
      // clicks. Nothing from the credential files or the proxy store is read.
      // The page sends a provider id only; every card field below is resolved
      // here from the same merge the page rendered, so a report cannot be made
      // to say something about a card that the card does not say. This route
      // only *builds* the text and the GitHub URL; it launches nothing, so a
      // page can preview and copy without any side effect.
      if (url.pathname === "/api/report") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req, { optional: true });
        const plugins = pluginScanner.get();
        const rawId = body && typeof body === "object" ? body.provider : undefined;
        // Only a plain string is a provider id. An object (the shape the page
        // used to send) is ignored rather than stringified into the body.
        const requestedId = typeof rawId === "string" ? rawId.trim().slice(0, 120) : "";
        // An unknown id still produces a usable report: the reporter's own words
        // matter more than the card metadata, so the row simply falls back to the
        // bare id instead of failing the request.
        const runtimeEnv = env ?? process.env;
        const state = readProviderState(runtimeEnv);
        const names = new Map();
        for (const item of state.providers) names.set(item.id, item.name);
        const catalog = readMarketCatalog(runtimeEnv, { names });
        const reportNovaDesk =
          body && typeof body === "object" && "novadesk" in body ? body.novadesk : lastNovaDeskProviders;
        const merged = mergeProviderSources({
          local: listProviders(),
          novadesk: reportNovaDesk,
          plugins,
          catalog,
        });
        const provider =
          (requestedId && merged.providers.find((item) => item && item.id === requestedId)) || {
            id: requestedId,
          };
        const report = buildIssueRequest({
          provider,
          userNote: body && typeof body === "object" ? body.note : undefined,
          language: body && typeof body === "object" ? body.language : undefined,
          pluginVersion: version,
          pluginScan: {
            available: Boolean(plugins.available),
            scanned: Boolean(plugins.scanned),
            error: plugins.error || null,
          },
          platform: { platform: process.platform, arch: process.arch },
          runtime: {
            name: process.versions.bun ? "bun" : "node",
            version: process.versions.bun || process.version,
          },
        });
        json(res, 200, { report });
        return;
      }

      // The only route that hands anything to the operating system. The URL is
      // re-checked against the allowlist before it is spawned, so a page
      // cannot widen it into an arbitrary launch. A novadesk page cannot open a
      // link itself (sandbox="allow-scripts" has no allow-popups), which is
      // exactly why this exists.
      if (url.pathname === "/api/report/open") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req, { optional: true });
        const target = body && typeof body === "object" ? String(body.url ?? "") : "";
        if (!isAllowedIssueUrl(target)) {
          throw new HttpError(
            400,
            "url_not_allowed",
            "Only the project's GitHub new-issue page may be opened.",
          );
        }
        const opened = await openExternal(target);
        json(res, 200, { ok: true, command: opened.command });
        return;
      }

      // Installing a plugin from novadesk's market catalog. The package name
      // is held to novadesk's own market catalog list inside `marketInstaller`,
      // so arbitrary package names are rejected with 400 not_in_market.
      if (url.pathname === "/api/market/install") {
        if (req.method === "GET") {
          json(res, 200, { install: marketInstaller.read() });
          return;
        }
        if (req.method === "POST") {
          const body = await readJson(req, { optional: true });
          const rawPackage = body && typeof body === "object" ? body.package : undefined;
          if (typeof rawPackage !== "string" || !rawPackage.trim()) {
            throw new HttpError(400, "missing_package", "A package name is required.");
          }
          const install = marketInstaller.start(rawPackage);
          json(res, 202, { ok: true, install });
          return;
        }
        return methodNotAllowed(res, "GET, POST");
      }

      // One-time login-browser preparation. Every GET is read-only: only the
      // explicit POST prepare starts a download, and only one job runs at a
      // time.
      if (url.pathname === "/api/environment") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, await readEnvironmentOrWait(url, res));
        return;
      }

      if (url.pathname === "/api/environment/prepare") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const started = await environment.prepare();
        json(res, 202, {
          started: started.started,
          environment: publicEnvironmentStatus(await environment.status()),
          job: idleEnvironmentJob(started.job),
        });
        return;
      }

      if (url.pathname === "/api/environment/job") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, await readEnvironmentOrWait(url, res));
        return;
      }

      if (url.pathname === "/api/environment/cancel") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const cancelled = environment.cancel();
        json(res, 200, {
          cancelled: cancelled.cancelled,
          environment: publicEnvironmentStatus(await environment.status()),
          job: idleEnvironmentJob(cancelled.job),
        });
        return;
      }

      if (url.pathname === "/api/proxy-targets") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, proxyTargetPayload());
        return;
      }

      if (url.pathname === "/api/proxies") {
        if (req.method === "GET") {
          // The recovery flag is only set while the store loads, so read it
          // after list() has resolved — before the fix the first request
          // against a corrupt proxies.json missed it.
          const proxies = await store.list();
          const recovered = typeof store.recovered === "function" ? store.recovered() : null;
          json(res, 200, { proxies, ...(recovered ? { recovered } : {}) });
          return;
        }
        if (req.method === "POST") {
          const input = validateCreate(await readJson(req));
          const record = await store.create(input);
          json(res, 201, { proxy: publicProxy(record) });
          return;
        }
        return methodNotAllowed(res, "GET, POST");
      }

      // Draft test for the Add dialog: validates and probes the supplied
      // connection without creating a proxy.
      if (url.pathname === "/api/proxies/test") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req);
        let stored = null;
        if (body && typeof body === "object" && typeof body.id === "string" && body.id) {
          stored = await store.get(body.id);
          if (!stored) throw new HttpError(404, "not_found", "Proxy not found.");
        }
        const candidate = validateProbe(body, stored);
        const result = await runProxyTest(
          candidate,
          body && typeof body.provider === "string" ? body.provider : "",
        );
        json(res, 200, { ok: result.ok, result });
        return;
      }

      if (url.pathname === "/api/proxies/bulk") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req, { maxBytes: 128 * 1024 });
        if (!body || typeof body !== "object" || typeof body.text !== "string") {
          throw new HttpError(400, "invalid_body", "text is required.");
        }
        if (Buffer.byteLength(body.text, "utf8") > 100 * 1024) {
          throw new HttpError(400, "bulk_too_large", "Bulk proxy text must not exceed 100 KB.");
        }
        const existingProxies = await store.list();
        const existingNames = existingProxies.map((item) => item.name);
        const existingKeys =
          body.skipDuplicates === false
            ? []
            : existingProxies.map(proxyConnectionKey).filter(Boolean);
        const parsed = parseBulkProxies(body.text, {
          defaultType: typeof body.defaultType === "string" ? body.defaultType : "http",
          prefix: typeof body.prefix === "string" ? body.prefix : "",
          existingNames,
          existingKeys,
          limit: PROXY_BULK_LIMIT,
        });
        const created = [];
        const errors = [...parsed.invalid];
        for (const item of parsed.items) {
          try {
            const input = validateCreate(item);
            const record = await store.create(input);
            created.push(publicProxy(record));
          } catch (error) {
            errors.push({
              name: item.name,
              reason: error instanceof ProxyInputError ? error.code : "create_failed",
            });
          }
        }
        json(res, 200, {
          created,
          skipped: parsed.duplicates,
          errors,
          truncated: parsed.truncated > 0,
        });
        return;
      }

      const route = proxyIdFromPath(url.pathname);
      if (route) {
        const existing = await store.get(route.id);
        if (!existing) throw new HttpError(404, "not_found", "Proxy not found.");

        if (route.test) {
          if (req.method !== "POST") return methodNotAllowed(res, "POST");
          const body = await readJson(req, { optional: true });
          const candidate = body && Object.keys(body).length
            ? validateProbe(body, existing)
            : { ...existing };
          const expectedUpdatedAt = existing.connectionUpdatedAt || existing.updatedAt;
          const result = await runProxyTest(
            candidate,
            body && typeof body.provider === "string" ? body.provider : "",
          );
          // A draft (unsaved) connection is reported to the dialog but never
          // written onto the stored row. A test of the stored connection is
          // applied only if the row still has the revision that was probed.
          const persisted = sameConnection(candidate, existing)
            ? await store.applyTestResult(route.id, result, expectedUpdatedAt)
            : null;
          json(res, 200, {
            ok: result.ok,
            result,
            proxy: persisted ? publicProxy(persisted) : null,
            persisted: Boolean(persisted),
          });
          return;
        }

        // Start the Claude trust-score check for this row. The request waits
        // only for the window to open; the page is then polled through
        // GET /api/proxy-score.
        if (route.score) {
          if (req.method !== "POST") return methodNotAllowed(res, "POST");
          const job = await proxyScore.start({
            id: existing.id,
            name: existing.name,
            proxy: existing,
            expectedUpdatedAt: existing.connectionUpdatedAt || existing.updatedAt,
          });
          json(res, 202, { ok: true, job });
          return;
        }

        if (req.method === "GET") {
          json(res, 200, { proxy: publicProxy(existing) });
          return;
        }
        if (req.method === "PATCH") {
          const changes = validateUpdate(await readJson(req));
          const previousUrl = proxyUrlFor(existing);
          const updated = await store.update(route.id, changes);
          if (!updated) throw new HttpError(404, "not_found", "Proxy not found.");
          const connectionChanged =
            proxyConnectionKey(existing) !== proxyConnectionKey(updated) ||
            (existing.password || "") !== (updated.password || "") ||
            previousUrl !== proxyUrlFor(updated);
          if (connectionChanged && typeof accountProxySync.syncProxyUpdate === "function") {
            try {
              await accountProxySync.syncProxyUpdate({ proxyId: updated.id, previousUrl });
            } catch {
              // Best effort sync of bound accounts in providers.json.
            }
          }
          json(res, 200, { proxy: publicProxy(updated) });
          return;
        }
        if (req.method === "DELETE") {
          // Captured before the row is gone: providers.json holds this exit as
          // a plaintext URL (credentials included), and the only way to find
          // those copies afterwards is by that URL.
          const removedUrl = proxyUrlFor(existing);
          const removed = await store.remove(route.id);
          if (!removed) throw new HttpError(404, "not_found", "Proxy not found.");
          // A trust-score check still measuring the deleted row would hold
          // its browser on a proxy that no longer exists and could write a
          // score back for it; it is cancelled (a finished check's window that
          // is still open on that proxy is closed). Best effort.
          try {
            const scoreStatus = proxyScore.status?.();
            const scoreJob = scoreStatus?.job;
            const running =
              scoreJob && !["idle", "done", "error", "cancelled"].includes(scoreJob.state);
            if (scoreJob && scoreJob.proxyId === removed.id && (running || scoreStatus?.browserOpen)) {
              await proxyScore.cancel?.();
            }
          } catch {
            // A cancel failure must not undo a completed delete.
          }
          if (removedUrl && typeof accountProxySync.syncProxyDelete === "function") {
            try {
              await accountProxySync.syncProxyDelete({ proxyId: removed.id, proxyUrl: removedUrl });
            } catch {
              // Best effort cleanup of providers.json.
            }
          }
          json(res, 200, { ok: true, id: removed.id });
          return;
        }
        return methodNotAllowed(res, "GET, PATCH, DELETE");
      }

      // The asset registry. A public record carries no secret, so these routes
      // only ever echo the labelled account, the id and the timestamps.
      if (url.pathname === "/api/assets") {
        if (req.method === "GET") {
          const assets = await assetStore.list();
          const recovered =
            typeof assetStore.recovered === "function" ? assetStore.recovered() : null;
          json(res, 200, { assets, ...(recovered ? { recovered } : {}) });
          return;
        }
        if (req.method === "POST") {
          const input = validateAssetCreate(await readJson(req));
          const record = await assetStore.create(input);
          json(res, 201, { asset: publicAsset(record) });
          return;
        }
        return methodNotAllowed(res, "GET, POST");
      }

      const assetRoute = assetIdFromPath(url.pathname);
      if (assetRoute) {
        const existing = await assetStore.get(assetRoute.id);
        if (!existing) throw new HttpError(404, "not_found", "Asset not found.");

        if (req.method === "GET") {
          json(res, 200, { asset: publicAsset(existing) });
          return;
        }
        if (req.method === "PATCH") {
          const changes = validateAssetUpdate(await readJson(req));
          // The account format depends on the type, and either may change in
          // this request. Validate the merged pair so switching an email row
          // to cn-phone re-checks the number (and vice versa).
          const finalType = changes.type ?? existing.type;
          const finalAccount = changes.account !== undefined ? changes.account : existing.account;
          changes.account = normalizeAssetAccount(finalType, finalAccount);
          const updated = await assetStore.update(assetRoute.id, changes);
          if (!updated) throw new HttpError(404, "not_found", "Asset not found.");
          json(res, 200, { asset: publicAsset(updated) });
          return;
        }
        if (req.method === "DELETE") {
          const removed = await assetStore.remove(assetRoute.id);
          if (!removed) throw new HttpError(404, "not_found", "Asset not found.");
          json(res, 200, { ok: true });
          return;
        }
        return methodNotAllowed(res, "GET, PATCH, DELETE");
      }

      if (url.pathname === "/api/accounts/prune") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const report = await runPrune();
        json(res, 200, { report });
        return;
      }

      // Import routes are exact matches BEFORE the account-key matcher:
      // `/api/accounts/import/plan` has the same two-segment shape as
      // `/api/accounts/<provider>/<key>` and would otherwise be read as
      // provider="import", key="plan". Both routes refuse an unreadable
      // auth file rather than planning against an empty key set.
      if (url.pathname === "/api/accounts/import/plan") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        // Read-only: both stores and listAccountDirsWithMeta only read, and
        // planImport is pure, so no pin or ledger is ever written. The write
        // path goes through the very same function, so the preview and the
        // import can never disagree about which accounts exist.
        try {
          json(res, 200, await planImportFromDisk(effectiveEnv, { classify: classifyImport }));
        } catch (error) {
          throw importReadFailure(error);
        }
        return;
      }

      if (url.pathname === "/api/accounts/import") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req, { optional: true });
        // `keys` optionally narrows the import to the exact entries the caller
        // selected. The narrowing happens inside the shared read path, after
        // both stores are merged, so selecting a built-in account cannot drop
        // it on the floor.
        const selected = Array.isArray(body?.keys)
          ? new Set(body.keys.filter((key) => typeof key === "string"))
          : null;
        try {
          json(res, 200, await importAccounts(effectiveEnv, {
            classify: classifyImport,
            ...(selected ? { keys: selected } : {}),
          }));
        } catch (error) {
          throw importReadFailure(error);
        }
        return;
      }

      // Every known account, with its ownership ledger fields and whether its
      // key is currently signed in. No path and no credential is ever
      // returned. `signedInAt` comes from the ledger, not from the auth file.
      if (url.pathname === "/api/accounts") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, { accounts: await collectAccounts() });
        return;
      }

      // Every hosted-renewal policy, plus the one renewal in flight. The page
      // uses it to keep the rows in step without re-reading the whole table.
      if (url.pathname === "/api/accounts/hosting") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        json(res, 200, await renewHosting.snapshot());
        return;
      }

      // Per-account hosting: read the state and whether it can be enabled, turn
      // it on or off, ask for one renewal now, or stop the one in flight.
      // Enabling is always one explicit call for one account -- there is no
      // bulk switch, and installing the plugin enables nothing.
      const hostingTarget = accountHostingFromPath(url.pathname);
      if (hostingTarget) {
        const { provider, key, action } = hostingTarget;
        if (action === "run") {
          if (req.method !== "POST") return methodNotAllowed(res, "POST");
          json(res, 202, await renewHosting.runNow(provider, key));
          return;
        }
        if (action === "cancel") {
          if (req.method !== "POST") return methodNotAllowed(res, "POST");
          json(res, 200, { ok: true, ...(await renewHosting.cancel()) });
          return;
        }
        if (req.method === "GET") {
          // Reading an account that was never signed in through this plugin
          // is a 404 like the exit and delete routes, not a 200 with an
          // eligibility refusal the caller cannot tell from a real account.
          const meta = await readAccountMeta(accountDir(effectiveEnv, provider, key));
          if (!meta || meta.provider !== provider) {
            throw new HttpError(404, "not_found", "Account not found.");
          }
          json(res, 200, await renewHosting.inspect(provider, key));
          return;
        }
        if (req.method === "POST") {
          const body = await readJson(req);
          // An explicit boolean, so a malformed or empty body can never flip a
          // policy by accident.
          if (typeof body?.enabled !== "boolean") {
            throw new HttpError(400, "invalid_body", "An enabled boolean is required.");
          }
          const hosting = body.enabled
            ? await renewHosting.enable(provider, key)
            : await renewHosting.disable(provider, key);
          json(res, 200, { ok: true, hosting });
          return;
        }
        return methodNotAllowed(res, "GET, POST");
      }

      // Identity-check routes are resolved before the two-segment account
      // matcher, so `/check` and `/check/cancel` can never be mistaken for an
      // account key (or vice versa). Only the job's whitelisted fields leave
      // the service; the stored proxy record stays on this side of the IPC.
      const checkTarget = accountCheckFromPath(url.pathname);
      if (checkTarget) {
        const { provider, key, cancel } = checkTarget;
        if (cancel) {
          if (req.method !== "POST") return methodNotAllowed(res, "POST");
          const result = await identityCheck.cancel();
          json(res, 200, { ok: true, job: result.job });
          return;
        }
        if (req.method === "GET") {
          // A check can only ever exist for an account this plugin signed in,
          // so a missing ownership ledger is a 404 like the neighbouring
          // account routes, never a blank idle job.
          const meta = await readAccountMeta(accountDir(effectiveEnv, provider, key));
          if (!meta || meta.provider !== provider) {
            throw new HttpError(404, "not_found", "Account not found.");
          }
          const waitMs = clampWait(url.searchParams.get("wait"));
          const read = () => {
            const { job } = identityCheck.status();
            // A job started for a different account is not this account's state.
            return { job: job.provider === provider && job.key === key ? job : idleCheckJob() };
          };
          const value = waitMs
            ? await waitRequestSettled(res, { read, settled: (v) => isSettledJob(v.job), waitMs })
            : read();
          json(res, 200, value);
          return;
        }
        if (req.method === "POST") {
          const body = await readJson(req, { optional: true });
          let proxy = null;
          const proxyId =
            body && typeof body.proxyId === "string" && body.proxyId ? body.proxyId : null;
          if (proxyId) {
            const stored = await store.get(proxyId);
            if (!stored) throw new HttpError(404, "not_found", "Proxy not found.");
            proxy = stored;
          }
          const activeRenewal = renewHosting.running?.();
          if (activeRenewal && activeRenewal.provider === provider && activeRenewal.key === key) {
            // The renewal is inside this account's pinned profile right now.
            throw new HttpError(
              409,
              "renewal_running",
              "A hosted renewal is using this account's browser profile. Let it finish or stop it first.",
            );
          }
          // Optional headless override: `undefined` means the service
          // default (headed on desktops, headless on display-less Linux).
          const headless = body?.headless;
          if (headless !== undefined && typeof headless !== "boolean") {
            throw new HttpError(400, "invalid_headless", "headless must be a boolean.");
          }
          const job = await identityCheck.start({ provider, key, proxy, headless });
          json(res, 202, { ok: true, job });
          return;
        }
        return methodNotAllowed(res, "GET, POST");
      }

      // The account's fixed exit inside novadesk. Resolved BEFORE the
      // two-segment account matcher, exactly like check and hosting: `/exit`
      // is a third path segment and must never be swallowed as an account key.
      const exitTarget = accountExitFromPath(url.pathname);
      if (exitTarget) {
        const { provider, key } = exitTarget;
        const dir = accountDir(effectiveEnv, provider, key);
        const meta = await readAccountMeta(dir);
        if (!meta || meta.provider !== provider) {
          throw new HttpError(404, "not_found", "Account not found.");
        }
        // novadesk keys its account map by user name, not by this plugin's
        // directory key. The name comes from the ledger first, then the auth
        // file, then the native login ledger; an empty name is passed through
        // so the lib reports `account_name_unknown` instead of a 500 here.
        const authEntries = readAuthEntries(effectiveEnv);
        const nativeEntries = readNativeLoginsResult(effectiveEnv).entries ?? [];
        const accountId = resolveAccountProxyName({
          meta,
          key,
          authEntries,
          nativeEntries,
          env: effectiveEnv,
        });
        // The page's select needs the stored node id, but providers.json only
        // holds URL text. `buildProxyUrlMap` indexes full records by exact and
        // canonical URL so matching stays consistent with the accounts list.
        async function exitView() {
          const read = await readAccountExit({ env: effectiveEnv, provider, accountId });
          // Only the fields the page renders leave the service, and never the
          // stored URL text: a custom exit and `provider.proxy` both carry the
          // exit's credentials, which stay inside the service exactly as the
          // provider sign-in route keeps them (see lib/proxies.mjs publicProxy).
          // A read failure's filesystem detail (`error`) is dropped too.
          const view = read.ok
            ? {
                ok: true,
                mode: read.mode,
                key: read.key,
                displayUrl: read.mode === "custom" ? exitDisplayUrl(read.url) : null,
                providerProxy: exitDisplayUrl(read.providerProxy),
              }
            : { ok: false, reason: read.reason, key: read.key };
          let proxyId = null;
          if (read.ok && read.mode === "custom") {
            const matched = lookupProxyByUrl(await buildProxyUrlMap(store), read.url);
            proxyId = matched?.id ?? null;
          }
          return { ...view, proxyId };
        }
        if (req.method === "GET") {
          json(res, 200, { ok: true, exit: await exitView() });
          return;
        }
        if (req.method === "PATCH") {
          const body = await readJson(req);
          const mode = body?.mode;
          if (mode !== "inherit" && mode !== "direct" && mode !== "custom") {
            throw new HttpError(400, "invalid_mode", "The exit mode must be inherit, direct or custom.");
          }
          // The URL is always computed here from the stored record; URL text
          // submitted by the client is never read. `exitProxy` carries the
          // chosen record out of the `custom` branch for the ledger mirror.
          let url = null;
          let exitProxy = null;
          if (mode === "custom") {
            const proxyId = typeof body?.proxyId === "string" && body.proxyId ? body.proxyId : null;
            if (!proxyId) {
              throw new HttpError(400, "invalid_proxy", "A stored exit must be selected.");
            }
            const stored = await store.get(proxyId);
            if (!stored) throw new HttpError(404, "not_found", "Proxy not found.");
            url = proxyUrlFor(stored);
            if (!url) {
              throw new HttpError(400, "invalid_proxy", "The selected exit has no usable address.");
            }
            exitProxy = stored;
          }
          const result = await writeAccountExit({
            env: effectiveEnv,
            provider,
            accountId,
            mode,
            url,
            dataDir,
          });
          if (!result.ok) {
            // The error code is the lib's reason itself, so the page can show
            // a specific hint for each failure.
            const status = result.reason === "provider_missing" ? 404
              : result.reason === "invalid_mode" || result.reason === "invalid_url" ? 400
              : 409;
            throw new HttpError(
              status,
              result.reason,
              EXIT_WRITE_MESSAGES[result.reason] ?? "The account exit could not be saved.",
            );
          }
          // Mirror the change into the plugin's own ledger. `exit` records "the
          // exit this account is set to use right now", separate from the
          // lastLogin history: the accounts list and hosting renewal both read
          // providers.json as SSOT and fall back to the ledger only when
          // providers.json is absent. Only the whitelisted display fields are
          // stored, exactly like recordCheck above. The updated account record
          // is projected through the same live resolver as GET /api/accounts.
          let updatedAccount = null;
          try {
            const now = new Date().toISOString();
            const snapshot = mode === "custom"
              ? loginSnapshot(exitProxy, now)
              : mode === "direct"
                ? loginSnapshot(null, now)
                : null;
            const keys = liveAccountKeys();
            const updatedMeta = await serializedMeta(dir, async () => {
              const merged = withExit((await readAccountMeta(dir)) ?? {}, snapshot);
              await writeAccountMeta(dir, merged);
              return merged;
            });
            const { exit: liveExit, resolved: liveResolved } = await liveAccountExit(
              { provider, key, dir, meta: updatedMeta },
              { authEntries, nativeEntries },
            );
            updatedAccount = await accountView(
              { provider, key, dir, meta: updatedMeta },
              keys,
              null,
              liveExit,
              { authEntries, liveResolved },
            );
          } catch {
            // A ledger write failure must not change the reported exit change.
          }
          json(res, 200, {
            ok: true,
            exit: await exitView(),
            ...(updatedAccount ? { account: updatedAccount } : {}),
          });
          return;
        }
        return methodNotAllowed(res, "GET, PATCH");
      }

      // Standalone fingerprint browser per account. Resolved BEFORE
      // `accountKeyFromPath` so `/browser` is never swallowed as an account key.
      const browserTarget = accountBrowserFromPath(url.pathname);
      if (browserTarget) {
        const { provider, key } = browserTarget;
        if (req.method === "GET") {
          const meta = await readAccountMeta(accountDir(effectiveEnv, provider, key));
          if (!meta || meta.provider !== provider) {
            throw new HttpError(404, "not_found", "Account not found.");
          }
          json(res, 200, { ok: true, browser: await accountBrowser.status(provider, key) });
          return;
        }
        if (req.method === "POST") {
          const body = await readJson(req, { optional: true });
          if (body !== null && (typeof body !== "object" || Array.isArray(body))) {
            throw new HttpError(400, "invalid_body", "Request body must be a JSON object.");
          }
          const browser = await accountBrowser.open({ provider, key, url: body?.url });
          json(res, 200, { ok: true, browser });
          return;
        }
        if (req.method === "DELETE") {
          const meta = await readAccountMeta(accountDir(effectiveEnv, provider, key));
          if (!meta || meta.provider !== provider) {
            throw new HttpError(404, "not_found", "Account not found.");
          }
          const result = await accountBrowser.close(provider, key);
          json(res, 200, { ok: true, ...result });
          return;
        }
        return methodNotAllowed(res, "GET, POST, DELETE");
      }

      const accountTarget = accountKeyFromPath(url.pathname);
      if (accountTarget) {
        const dir = accountDir(effectiveEnv, accountTarget.provider, accountTarget.key);
        const meta = await readAccountMeta(dir);
        if (!meta || meta.provider !== accountTarget.provider) {
          throw new HttpError(404, "not_found", "Account not found.");
        }
        if (req.method === "PATCH") {
          const body = await readJson(req);
          const note = normalizeNote(body?.note);
          // Re-read inside the serialized section: a check recorded since the
          // existence read above must not be lost to this note write.
          const updated = await serializedMeta(dir, async () => {
            const merged = withNote((await readAccountMeta(dir)) ?? meta, note);
            await writeAccountMeta(dir, merged);
            return merged;
          });
          const keys = liveAccountKeys();
          const { exit: liveExit, resolved: liveResolved } = await liveAccountExit({
            ...accountTarget,
            dir,
            meta: updated,
          });
          json(res, 200, {
            ok: true,
            account: await accountView({ ...accountTarget, dir, meta: updated }, keys, null, liveExit, {
              liveResolved,
            }),
          });
          return;
        }
        if (req.method !== "DELETE") return methodNotAllowed(res, "DELETE");
        if (accountBrowser.isOpen?.(accountTarget.provider, accountTarget.key)) {
          throw new HttpError(
            409,
            "browser_open",
            "Close this account's fingerprint browser before removing this account.",
          );
        }
        const keyResult = liveAccountKeySet();
        if (!keyResult.ok) {
          // Without the key set we cannot tell a signed-in account from a
          // signed-out one, so refuse rather than delete a live credential's
          // pin.
          throw new HttpError(503, "auth_unreadable", "The signed-in accounts could not be read.");
        }
        if (keyResult.keys.has(accountTarget.key)) {
          throw new HttpError(409, "signed_in", "This account is still signed in; sign out first.");
        }
        await removeAccountDir(dir);
        try {
          if (typeof renewHosting.removeAccount === "function") {
            await renewHosting.removeAccount(accountTarget.provider, accountTarget.key);
          }
        } catch {
          // Best effort removal of the deleted account's hosting policy.
        }
        try {
          if (typeof accountProxySync.clearAccountProxy === "function") {
            const clearAccountId =
              resolveAccountProxyName({ meta, key: accountTarget.key, env: effectiveEnv }) || null;
            await accountProxySync.clearAccountProxy({
              provider: accountTarget.provider,
              accountId: clearAccountId,
            });
          }
        } catch {
          // Best effort cleanup of providers.json.
        }
        json(res, 200, { ok: true });
        return;
      }

      if (url.pathname === "/api/signin") {
        if (req.method === "GET") {
          const waitMs = clampWait(url.searchParams.get("wait"));
          const flow = waitMs
            ? await waitRequestSettled(res, {
                read: () => signIn.status(),
                settled: isSettledSignIn,
                waitMs,
              })
            : signIn.status();
          json(res, 200, { flow: idleSignInFlow(flow) });
          return;
        }
        if (req.method === "POST") {
          const body = await readJson(req);
          const provider = body && typeof body.provider === "string" ? body.provider : "";
          if (!provider) throw new HttpError(400, "invalid_provider", "A provider id is required.");
          // The page only ever holds the public proxy record (no password).
          // When it names a stored proxy by id, resolve the full record here so
          // the browser really uses the chosen exit and the credential stays
          // inside the service. A bare `{ server }` / host+port shape (used by
          // tests and direct callers) passes through untouched.
          let proxy = body && typeof body.proxy === "object" && body.proxy ? body.proxy : null;
          if (proxy && typeof proxy.id === "string" && proxy.id) {
            const stored = await store.get(proxy.id);
            if (!stored) throw new HttpError(404, "not_found", "Proxy not found.");
            proxy = stored;
          }
          // Optional: the exact label of the method the user picked when the
          // plugin exposes several (for example ZCode's per-site oauth
          // methods). Absent or blank means "let the controller choose".
          const methodLabel =
            typeof body?.methodLabel === "string" ? body.methodLabel.trim() : "";
          // Optional: continue a retired identity. The page sends the exact
          // account key it listed from GET /api/accounts; the controller
          // verifies the directory's ledger before reusing its fingerprint.
          // `rotate: true` asks that same account for a NEW fingerprint: it is
          // forwarded as a boolean, never as anything the controller would read
          // as a key, and it is meaningless without one (the controller says so).
          const account =
            body && typeof body.account === "object" && body.account &&
            typeof body.account.key === "string" && body.account.key
              ? {
                  key: body.account.key,
                  // Absent means 'no rotation asked', so the shape a plain
                  // continue-an-identity sends stays exactly what it was.
                  ...(body.account.rotate === true ? { rotate: true } : {}),
                }
              : null;
          // Refuse to start a sign-in or fingerprint rotation against an
          // account whose standalone fingerprint browser holds the same
          // `profile/` directory.
          const targetBrowserKey =
            account?.key ??
            (body?.single === true
              ? signInKey(provider, "new", liveAccountKeys(), { single: true })
              : null);
          if (targetBrowserKey && accountBrowser.isOpen?.(provider, targetBrowserKey)) {
            throw new HttpError(
              409,
              "browser_open",
              "Close this account's fingerprint browser before signing in or rotating its fingerprint.",
            );
          }
          // Whitelist the chosen exit for the ownership ledger. A stored proxy
          // carries credentials that must never be written to account.json, so
          // only these four display fields are handed to the flow. A direct
          // sign-in (or a bare `{ server }` shape with no id) omits the key
          // entirely and is recorded as a `proxyId: null` login.
          const proxyMeta =
            proxy && typeof proxy.id === "string" && proxy.id
              ? {
                  id: proxy.id,
                  name: typeof proxy.name === "string" ? proxy.name : "",
                  region: typeof proxy.region === "string" ? proxy.region : "",
                  type: typeof proxy.type === "string" ? proxy.type : null,
                }
              : null;
          // Optional: the answers to the method's declared prompts (a team's
          // site, an enterprise VPC instance or domain, a Personal Access
          // Token). They are bounded and string-only before anything else looks
          // at them, then filtered against the method's own declarations inside
          // the controller, so plugin code never sees an input it did not ask
          // for. They are never echoed back and never stored.
          const submitted = sanitizeSubmittedInputs(body?.inputs);
          if (!submitted.ok) throw new HttpError(400, submitted.code, submitted.message);
          const started = await signIn.startSignIn({
            provider,
            proxy,
            ...(proxyMeta ? { proxyMeta } : {}),
            single: body?.single === true,
            methodLabel: methodLabel || null,
            account,
            ...(Object.keys(submitted.inputs).length > 0 ? { methodInputs: submitted.inputs } : {}),
          });
          json(res, 202, started);
          return;
        }
        return methodNotAllowed(res, "GET, POST");
      }

      if (url.pathname === "/api/signin/code") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req);
        const code = body && typeof body.code === "string" ? body.code : "";
        const submitted = await signIn.submitCode(code);
        json(res, 202, { flow: submitted });
        return;
      }

      if (url.pathname === "/api/signin/cancel") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const cancelled = await signIn.cancel();
        json(res, 200, { cancelled: Boolean(cancelled?.cancelled), flow: idleSignInFlow(signIn.status()) });
        return;
      }

      if (url.pathname === "/api/native-signin") {
        if (req.method === "GET") {
          const waitMs = clampWait(url.searchParams.get("wait"));
          const flow = waitMs
            ? await waitRequestSettled(res, {
                read: () => nativeSignIn.status(),
                settled: isSettledNativeSignIn,
                waitMs,
              })
            : nativeSignIn.status();
          json(res, 200, { flow });
          return;
        }
        if (req.method !== "POST") return methodNotAllowed(res, "GET, POST");
        const body = await readJson(req);
        const agent = body && typeof body.agent === "string" ? body.agent : "";
        const agentId = normalizeAgent(agent);
        if (!agentId) {
          throw new NativeSignInError("invalid_agent", "A provider id is required.", 400);
        }
        let proxy = null;
        if (body && body.proxy !== undefined && body.proxy !== null) {
          if (typeof body.proxy !== "object" || Array.isArray(body.proxy)) {
            throw new HttpError(400, "invalid_proxy", "Proxy must be an object.");
          }
          if (body.proxy.mode === "direct") {
            proxy = null;
          } else if (body.proxy.mode === "proxy") {
            const proxyId =
              typeof body.proxy.proxyId === "string" ? body.proxy.proxyId.trim() : "";
            if (!proxyId) {
              throw new HttpError(400, "invalid_proxy", "A stored exit must be selected.");
            }
            const stored = await store.get(proxyId);
            if (!stored) throw new HttpError(404, "not_found", "Proxy not found.");
            proxy = stored;
          } else if ("mode" in body.proxy && body.proxy.mode !== undefined) {
            throw new HttpError(
              400,
              "invalid_proxy",
              "The proxy mode must be direct or proxy.",
            );
          } else if (typeof body.proxy.id === "string" && body.proxy.id) {
            const stored = await store.get(body.proxy.id);
            if (!stored) throw new HttpError(404, "not_found", "Proxy not found.");
            proxy = stored;
          } else {
            proxy = body.proxy;
          }
        }
        const proxyMeta =
          proxy && typeof proxy.id === "string" && proxy.id
            ? {
                id: proxy.id,
                name: typeof proxy.name === "string" ? proxy.name : "",
                region: typeof proxy.region === "string" ? proxy.region : "",
                type: typeof proxy.type === "string" ? proxy.type : null,
              }
            : null;
        let account = null;
        if (body && body.account !== undefined && body.account !== null) {
          if (typeof body.account !== "object" || Array.isArray(body.account)) {
            throw new HttpError(400, "invalid_account", "Account must be an object.");
          }
          const claimKey =
            typeof body.account.key === "string" && body.account.key.trim()
              ? body.account.key.trim()
              : null;
          const rotate = body.account.rotate === true;
          if (rotate && !claimKey) {
            throw new HttpError(
              400,
              "rotate_needs_account",
              "A new fingerprint needs the account it belongs to.",
            );
          }
          if (!claimKey) {
            throw new HttpError(
              400,
              "invalid_account",
              "An account key is required to continue an identity.",
            );
          }
          const meta = await readAccountMeta(accountDir(effectiveEnv, agentId, claimKey));
          if (!meta || meta.provider !== agentId) {
            throw new HttpError(
              400,
              "retired_missing",
              "The chosen identity no longer exists for this provider.",
            );
          }
          if (accountBrowser.isOpen?.(agentId, claimKey)) {
            throw new HttpError(
              409,
              "browser_open",
              "Close this account's fingerprint browser before signing in or rotating its fingerprint.",
            );
          }
          account = { key: claimKey, ...(rotate ? { rotate: true } : {}) };
        }
        const started = await nativeSignIn.start({
          agent: agentId,
          ...(proxy ? { proxy } : {}),
          ...(proxyMeta ? { proxyMeta } : {}),
          ...(account ? { account } : {}),
        });
        json(res, 202, { flow: started });
        return;
      }

      if (url.pathname === "/api/native-signin/paste") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const body = await readJson(req);
        const text = body && typeof body.text === "string" ? body.text : "";
        json(res, 202, { flow: nativeSignIn.paste(text) });
        return;
      }

      if (url.pathname === "/api/native-signin/cancel") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        json(res, 200, { flow: nativeSignIn.cancel() });
        return;
      }

      if (url.pathname === "/api/proxy-score") {
        if (req.method !== "GET") return methodNotAllowed(res, "GET");
        const waitMs = clampWait(url.searchParams.get("wait"));
        json(
          res,
          200,
          waitMs
            ? await waitRequestSettled(res, {
                read: () => proxyScore.status(),
                settled: (value) => isSettledJob(value?.job),
                waitMs,
              })
            : proxyScore.status(),
        );
        return;
      }

      if (url.pathname === "/api/proxy-score/cancel") {
        if (req.method !== "POST") return methodNotAllowed(res, "POST");
        const cancelled = await proxyScore.cancel();
        json(res, 200, { ok: true, job: cancelled.job });
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        throw new HttpError(404, "not_found", "API route not found.");
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { allow: "GET, HEAD", "cache-control": "no-store" });
        res.end();
        return;
      }

      // HARD CONSTRAINT: this HTML document embeds the per-process page token,
      // so it must never carry Access-Control-Allow-*. If it did, any website
      // could fetch("http://127.0.0.1:3492/") cross-origin, read the token and
      // then drive the local service (including starting a sign-in). Only the
      // non-HTML assets above and the /api/* responses get CORS.
      if (url.pathname === "/" || url.pathname === "/index.html") {
        // novadesk's launcher iframe navigates here, so a non-iframe embed
        // (`<embed>`/`<object>`: `nested-document`, `object`, `embed`) is
        // never legitimate and gets a token-free stub. A top-level navigation
        // (`document`) still gets the real document -- the token inside is
        // only readable by the tab's own browser -- but the page's embed gate
        // then refuses to render the UI. Requests without fetch metadata
        // (the CLI's token discovery, non-Chromium hosts) are unchanged.
        // frame-ancestors/XFO cannot do this job: the launcher's sandboxed
        // document is an opaque origin, which matches no ancestor source.
        const fetchDest = req.headers["sec-fetch-dest"];
        if (fetchDest && !["iframe", "document", "empty"].includes(fetchDest)) {
          res.writeHead(200, {
            "content-type": MIME[".html"],
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
          });
          res.end(
            req.method === "HEAD"
              ? undefined
              : "<!doctype html><title>Clean Login</title><p>This page only works inside novadesk.</p>",
          );
          return;
        }
        try {
          const nonce = randomBytes(16).toString("base64");
          const html = (await readFile(join(UI_ROOT, "index.html"), "utf8"))
            .replaceAll(TOKEN_PLACEHOLDER, token)
            .replaceAll("__CSP_NONCE__", nonce);
          res.writeHead(200, {
            "content-type": MIME[".html"],
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
            // WebKit (including Linux WebKit2.50) resolves 'self' against the opaque
            // origin of sandbox="allow-scripts". Nonces authorize the trusted CSS
            // and entry module; strict-dynamic also authorizes its module imports.
            // HTTP(S) connect/image sources support API calls and provider icons in
            // both loopback and reverse-proxy deployments. No frame-ancestors: an
            // opaque launcher matches no ancestor source. The Sec-Fetch stub and
            // document embed gate enforce embedding instead.
            "content-security-policy":
              "default-src 'self'; img-src 'self' http: https: data:; style-src 'self' 'unsafe-inline'; " +
              `script-src 'nonce-${nonce}' 'strict-dynamic'; style-src-elem 'nonce-${nonce}'; ` +
              "style-src-attr 'unsafe-inline'; connect-src 'self' http: https:; font-src 'self'; " +
              "object-src 'none'; base-uri 'none'; form-action 'none'",
          });
          res.end(req.method === "HEAD" ? undefined : html);
        } catch {
          res.writeHead(500, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
          res.end("The Clean Login page is missing.");
        }
        return;
      }

      const isAsset = url.pathname.startsWith("/assets/");
      let relative;
      try {
        relative = decodeURIComponent(
          isAsset ? url.pathname.slice("/assets/".length) : url.pathname.slice(1),
        );
      } catch {
        throw new HttpError(400, "invalid_path", "The path is not a valid percent-encoding.");
      }
      const root = isAsset ? ASSET_ROOT : UI_ROOT;
      if (!relative || relative.includes("\0") || !inside(root, relative)) {
        res.writeHead(404, { "cache-control": "no-store" });
        res.end();
        return;
      }
      try {
        const body = await readFile(join(root, relative));
        const type = extname(relative).toLowerCase();
        // Assets the sandboxed frame fetches (the app module and its sibling
        // modules, CSS, icons, fonts) must be readable cross-origin. HTML is
        // excluded on purpose: the token-bearing document is served above with
        // no CORS, and any other .html here must not become a readable
        // cross-origin document either.
        if (type !== ".html") applyCors(res, origin);
        res.writeHead(200, {
          "content-type": MIME[type] || "application/octet-stream",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : body);
      } catch {
        res.writeHead(404, { "cache-control": "no-store" });
        res.end();
      }
    } catch (error) {
      sendError(res, error);
    }
  });
  // A request line Node's parser itself rejects never reaches the handler;
  // drop that one socket instead of leaving it to the default handling.
  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });

  await listenWithPortRetry(server, port, {
    windowMs: portRetryMs,
    log: (message) => console.log(`[clean-login] ${message}`),
    signal,
  });
  actualPort = server.address().port;
  allowedHosts = new Set([
    `127.0.0.1:${actualPort}`,
    `localhost:${actualPort}`,
    `[::1]:${actualPort}`,
  ]);
  ownOrigins = new Set([
    `http://127.0.0.1:${actualPort}`,
    `http://localhost:${actualPort}`,
    `http://[::1]:${actualPort}`,
  ]);

  // Publish the bound loopback port for local CLI/tool discovery. Never write
  // the per-process page token here; loopback HTML token fetch stays the
  // authentication boundary. Failures are non-fatal so a read-only data
  // directory never aborts service startup.
  try {
    await writeServiceRecord(dataDir, {
      port: actualPort,
      host: "127.0.0.1",
      pid: process.pid,
      version,
      startedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.warn(
      `[clean-login] could not write ${SERVICE_FILE_NAME}: ${String(error?.message ?? error)}`,
    );
  }

  // Fire-and-forget: the listener is already accepting requests, so starting
  // the warm scan now cannot delay serving the page.
  pluginScanner.warm?.();

  // Same for the account orphan sweep: the key set is read now, after the
  // service is serving, and the run never rejects.
  runPrune();

  // Startup backfill: populate novadesk's `accountProxies` for any account that
  // signed in before this feature existed, but only for keys that have no entry
  // yet so hand-configured proxies are preserved. Fire-and-forget.
  let backfillPromise = null;
  let registrationBackfillPromise = null;
  const runRegistrationBackfill = () => {
    registrationBackfillPromise ??= providerRegistration
      .backfill()
      .catch((error) => ({ ok: false, error: String(error?.message ?? error) }));
    return registrationBackfillPromise;
  };
  const runBackfill = () => {
    backfillPromise ??= accountProxySync
      .backfill()
      .catch((error) => ({ ok: false, error: String(error?.message ?? error) }));
    runRegistrationBackfill();
    return backfillPromise;
  };
  runBackfill();

  // The renewal watcher only ever acts on accounts the user has enabled one by
  // one, so starting it here enables nothing by itself.
  renewHosting.start?.();

  let closing = null;
  const close = () =>
    (closing ??= (async () => {
      // Remove service.json while we still hold the TCP port (only if the file
      // still names this exact pid+port), so a replacement instance cannot race
      // us right after server.close() releases the port.
      await runCleanup(() => removeServiceRecord(dataDir, { pid: process.pid, port: actualPort }));
      await runCleanup(
        () =>
          new Promise((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections?.();
          }),
      );
      // Tear down every controller independently so a failure in one cleanup
      // never leaves orphan browsers, child processes, downloads or timers
      // behind.
      await runCleanup(() => proxyScore.close?.());
      await runCleanup(() => identityCheck.close?.());
      await runCleanup(() => accountBrowser.closeAll?.());
      await runCleanup(() => renewHosting.stop?.());
      await runCleanup(() => renewHosting.cancel?.());
      await runCleanup(() =>
        typeof signIn.close === "function" ? signIn.close() : signIn.cancel?.(),
      );
      await runCleanup(() =>
        typeof nativeSignIn.close === "function" ? nativeSignIn.close() : nativeSignIn.cancel?.(),
      );
      await runCleanup(() =>
        typeof environment.close === "function" ? environment.close() : environment.cancel?.(),
      );
    })());

  return {
    port: actualPort,
    dataDir,
    store,
    assetStore,
    renewHosting,
    accountBrowser,
    // Exposed so the package's own tests can wait for the startup sweep
    // instead of racing it.
    prune: () => runPrune(),
    // Same for the startup account-proxy and provider-registration backfills.
    backfill: () => runBackfill(),
    registrationBackfill: () => runRegistrationBackfill(),
    close,
  };
}

// Exported so the package's own tests can send the same request header without
// restating it. It is a random per-process value, not a static secret.
export { CLIENT_HEADER, SERVICE_FILE_NAME, TOKEN_HEADER };
