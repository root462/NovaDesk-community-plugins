// The bundled command-line client for the Clean Login service.
//
// Why it exists: the service is an HTTP API behind a per-process token that is
// only ever written into the page it serves. A program driving it — an agent,
// a script — otherwise has to find the port, fetch the page, scrape the token
// out of the HTML, and then poll a long-running job with a fresh request per
// poll. This client discovers the port and token once, sends one request per
// step, and slices the compact `/api/agent` digest so only the requested
// section reaches stdout.
//
// It is deliberately lightweight: Node built-ins, `./paths.mjs` and the
// runtime's global `fetch`, with no third-party or browser-module imports. That
// keeps startup in milliseconds and lets it run even when the heavy browser
// modules are not installed. It never prints the page token.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pluginDataDir } from "./paths.mjs";

// Must match lib/server.mjs. A test asserts the two are equal, so a rename
// there fails here instead of silently.
export const TOKEN_HEADER = "x-clean-login-token";
export const CLIENT_HEADER = "x-clean-login-client";
export const TOKEN_META_NAME = "clean-login-token";
export const SERVICE_FILE_NAME = "service.json";
export const DEFAULT_PORT = 3492;
const DEFAULT_WAIT_MS = 60_000;
const PACKAGE_JSON = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");

function readPackageVersion() {
  try {
    const pkg = JSON.parse(readFileSync(PACKAGE_JSON, "utf8"));
    return typeof pkg?.version === "string" && pkg.version ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

const PACKAGE_VERSION = readPackageVersion();

export class CliError extends Error {
  constructor(message, { code = "cli_error", status = 0 } = {}) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.status = status;
  }
}

// The token meta tag, read whichever way its attributes are ordered. A tag
// that is missing or malformed yields "" rather than a guess.
export function parseTokenFromHtml(html) {
  const text = String(html ?? "");
  const tag = new RegExp(`<meta\\b[^>]*name=["']${TOKEN_META_NAME}["'][^>]*>`, "i").exec(text);
  if (!tag) return "";
  const content = /content=["']([^"']*)["']/i.exec(tag[0]);
  return content ? content[1] : "";
}

// Whether a host is this computer. The page token may be read over plain HTTP
// only from loopback; a remote service (for example under `novadesk web`) must
// be given the token explicitly.
export function isLoopbackHost(host) {
  const value = String(host ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return (
    !value ||
    value === "localhost" ||
    value.endsWith(".localhost") ||
    value === "::1" ||
    /^127\./.test(value)
  );
}

function addOption(options, key, value) {
  if (!key) return;
  // Repeatable flags. `--input key=value` answers one method prompt;
  // `--only provider#slot` picks one account out of an import plan.
  // `--key` stays a plain string because `check` reads it that way.
  if (key === "input" || key === "only") {
    options[key] = Array.isArray(options[key]) ? [...options[key], value] : [value];
    return;
  }
  options[key] = value;
}

// A tiny, predictable argv reader: `--key value`, `--key=value`, `--flag` and
// positionals. No negation, no clustering; the surface is small enough that
// guessing would only hide mistakes.
//
// Every flag is declared exactly once below. A boolean flag never consumes
// the token after it (`--raw proxies` is the command `proxies`, not a value),
// an optional-value flag stays bare only when another flag or the end of the
// line follows (a token it does take is validated by the command), and a
// required value flag errors instead of quietly storing `true`.
const BOOLEAN_FLAGS = new Set(["help", "version", "json", "raw", "single", "clear-password", "rotate", "headed", "headless"]);
const OPTIONAL_VALUE_FLAGS = new Set(["wait"]);
const VALUE_FLAGS = new Set([
  "url",
  "port",
  "token",
  "provider",
  "agent",
  "key",
  "id",
  "proxy",
  "method",
  "mode",
  "note",
  "user",
  "pass",
  "type",
  "account",
  "package",
  "language",
  "code",
  "text",
  "input",
  "only",
  "name",
  "host",
  "exit-port",
  "file",
  "prefix",
  "target",
]);

export function parseArgs(argv) {
  const positional = [];
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (typeof arg !== "string") continue;
    if (arg === "--") {
      positional.push(...argv.slice(index + 1));
      break;
    }
    if (arg === "-v") {
      addOption(options, "version", true);
      continue;
    }
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf("=");
    if (eq >= 0) {
      addOption(options, body.slice(0, eq), body.slice(eq + 1));
      continue;
    }
    if (BOOLEAN_FLAGS.has(body)) {
      addOption(options, body, true);
      continue;
    }
    const next = argv[index + 1];
    if (next !== undefined && typeof next === "string" && !next.startsWith("--")) {
      addOption(options, body, next);
      index += 1;
    } else if (OPTIONAL_VALUE_FLAGS.has(body)) {
      // Optional-value flags are bare by contract (e.g. --wait alone).
      addOption(options, body, true);
    } else if (VALUE_FLAGS.has(body)) {
      throw new CliError(`--${body} needs a value.`, { code: "missing_value" });
    } else {
      // An undeclared flag keeps the old tolerant behaviour: store it bare.
      addOption(options, body, true);
    }
  }
  return { positional, options };
}

// Every command states how many positional arguments it takes; anything extra
// used to be silently ignored, which let a mistyped command look like a
// successful one. `noSurplus` is that contract in one line.
function noSurplus(positional, count) {
  if (positional.length > count) {
    throw new CliError(`Unexpected argument: ${positional[count]}`, { code: "unexpected_arg" });
  }
}

// `--wait` may be bare (use the default bound) or a millisecond count. Absent
// means "return the current state immediately". A value that is not a number
// is refused outright: silently ignoring `--wait abc` would report a snapshot
// the caller thought was a settled state.
function waitMsOf(options, fallback = DEFAULT_WAIT_MS) {
  if (!Object.prototype.hasOwnProperty.call(options, "wait")) return 0;
  if (options.wait === true) return fallback;
  const value = Number(options.wait);
  if (!Number.isFinite(value)) {
    throw new CliError(`--wait needs milliseconds, got ${JSON.stringify(options.wait)}.`, {
      code: "invalid_wait",
    });
  }
  return value > 0 ? Math.floor(value) : 0;
}

function waitQuery(options) {
  const wait = waitMsOf(options);
  return wait > 0 ? `?wait=${wait}` : "";
}

function collectInputs(raw) {
  const inputs = {};
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== "string") continue;
    const eq = entry.indexOf("=");
    if (eq <= 0) continue;
    const key = entry.slice(0, eq).trim();
    if (key) inputs[key] = entry.slice(eq + 1);
  }
  return inputs;
}

function required(value, flag) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new CliError(`${flag} is required.`, { code: "missing_argument" });
  return text;
}

function readAccountOption(options) {
  if (options.rotate === true && options.account === undefined) {
    throw new CliError("--rotate requires --account <key>.", { code: "missing_argument" });
  }
  if (options.account === undefined) return undefined;
  return {
    key: required(options.account, "--account"),
    ...(options.rotate === true ? { rotate: true } : {}),
  };
}

function normalizeBase(value) {
  try {
    return new URL(value).href.replace(/\/$/, "");
  } catch {
    throw new CliError(`Not a usable service URL: ${value}`, { code: "bad_url" });
  }
}

function readServiceBase(env) {
  let raw;
  try {
    raw = readFileSync(join(pluginDataDir(env), SERVICE_FILE_NAME), "utf8");
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const port = parsed.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return null;
  }
  const host = parsed.host === undefined ? "127.0.0.1" : parsed.host;
  if (typeof host !== "string" || !host.trim() || !isLoopbackHost(host.trim())) {
    return null;
  }
  return `http://127.0.0.1:${port}`;
}

export function resolveBase(options = {}, env = process.env) {
  const explicit = options.url || env.CLEAN_LOGIN_URL || "";
  if (explicit) return normalizeBase(explicit);
  const hasPort = (value) => value !== undefined && value !== null && value !== "";
  const rawPort = hasPort(options.port)
    ? options.port
    : hasPort(env.CLEAN_LOGIN_PORT)
      ? env.CLEAN_LOGIN_PORT
      : null;
  if (rawPort !== null) {
    const port =
      typeof rawPort === "number"
        ? rawPort
        : typeof rawPort === "string" && /^\d+$/.test(rawPort.trim())
          ? Number(rawPort.trim())
          : Number.NaN;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new CliError(`Not a usable port: ${String(rawPort)}`, {
        code: "bad_port",
      });
    }
    return `http://127.0.0.1:${port}`;
  }
  return readServiceBase(env) || `http://127.0.0.1:${DEFAULT_PORT}`;
}

export async function resolveToken(base, options, fetchImpl) {
  if (typeof options.token === "string" && options.token) return options.token;
  const host = new URL(base).hostname;
  if (!isLoopbackHost(host)) {
    throw new CliError(
      `Refusing to read the page token from a non-loopback host (${host}); pass --token.`,
      { code: "token_required" },
    );
  }
  let response;
  try {
    response = await fetchImpl(new URL("/", base), { method: "GET" });
  } catch (error) {
    throw new CliError(
      `Could not reach the service at ${base}. Is novadesk running with this plugin open? (${String(error?.message || error)})`,
      { code: "unreachable" },
    );
  }
  if (!response.ok) {
    throw new CliError(`The service did not serve its page (HTTP ${response.status}).`, {
      code: "no_page",
      status: response.status,
    });
  }
  const token = parseTokenFromHtml(await response.text());
  if (!token) throw new CliError("The service page did not carry a page token.", { code: "no_token" });
  return token;
}

async function call(fetchImpl, base, token, path, { method = "GET", body } = {}) {
  const headers = { [TOKEN_HEADER]: token, [CLIENT_HEADER]: "1" };
  const init = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetchImpl(new URL(path, base), init);
  } catch (error) {
    throw new CliError(`Could not reach the service at ${base} (${String(error?.message || error)}).`, {
      code: "unreachable",
    });
  }
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new CliError(String(payload?.message || payload?.error || `HTTP ${response.status}`), {
      code: String(payload?.error || "http_error"),
      status: response.status,
    });
  }
  return payload;
}

export function usage() {
  return [
    "clean-login — drive the Clean Login service from the command line.",
    "",
    "Usage: clean-login <command> [args] [options]",
    "",
    "Commands:",
    "  agent                       Compact digest of the whole service (GET /api/agent).",
    "  status                      Liveness and the account-prune summary.",
    "  providers                   Merged provider cards, compact.",
    "  proxies                     Stored proxies, compact (no credentials).",
    "  proxies add <name> <type> <host> <port>  Store an exit (type http|https|socks5).",
    "  proxies import [--file PATH | <text>] [--type T] [--prefix P]  Bulk import exits.",
    "  proxies update <id> [--name N] [--type T] [--host H] [--exit-port P] [--user U] [--pass P] [--clear-password]",
    "                            Change an exit; a connection change clears its per-provider latency and score.",
    "  proxies delete <proxyId>    Remove a stored exit.",
    "  proxies targets             The endpoints a proxy probe can be aimed at.",
    "  proxies test-all [--provider ID]  Probe every stored exit sequentially.",
    "  accounts                    Known accounts and their signed-in state.",
    "  accounts import plan        Preview importing novadesk's existing accounts.",
    "  accounts import run         Import them (--only <key> narrows, repeatable).",
    "  accounts delete <provider> <key>        Forget an account that is signed out.",
    "  accounts note <provider> <key> <text>   Set the note shown on the row.",
    "  accounts exit <provider> <key>          Show the account's current exit.",
    "  accounts exit <provider> <key> --mode M Set it (inherit|direct|custom).",
    "  accounts prune              Sweep account directories that own no pin.",
    "  accounts hosting            Hosted-renewal policies and the job in flight.",
    "  accounts hosting get <provider> <key>     Hosted-renewal status for one account (alias: status).",
    "  accounts hosting enable <provider> <key>  Enable hosted renewal for one account.",
    "  accounts hosting disable <provider> <key> Disable hosted renewal for one account.",
    "  accounts hosting run <provider> <key>     Run hosted renewal now for one account.",
    "  accounts hosting cancel <provider> <key>  Cancel the hosted renewal in flight.",
    "  accounts browser <provider> <key>       Status of the account's fingerprint browser.",
    "  accounts browser status <provider> <key> Status of the account's fingerprint browser.",
    "  accounts browser open <provider> <key> [--target URL]  Open the account's fingerprint browser.",
    "  accounts browser close <provider> <key> Close the account's fingerprint browser.",
    "  assets                      Registered assets (mail, phone, Apple ID).",
    "  assets add <type> <account> [--note TEXT]  Register one (type google-mail|microsoft-mail|cn-phone|apple-id).",
    "  assets get <id>             One asset by id.",
    "  assets update <id> [--type T] [--account A] [--note TEXT]  Change an asset's type, account or note.",
    "  assets delete <id>          Remove an asset.",
    "  signin start --provider ID [--proxy ID] [--method LABEL] [--account KEY] [--rotate] [--input k=v]... [--single] [--wait ms]  Start a sign-in.",
    "  signin status [--wait ms]   The current sign-in flow.",
    "  signin code <code>          Hand a one-time code back to a waiting flow.",
    "  signin cancel               Cancel the running sign-in.",
    "  native start --provider ID [--proxy ID|direct] [--account KEY] [--rotate] [--wait ms]  Start a sign-in novadesk runs itself.",
    "  native status [--wait ms]   The current native sign-in flow.",
    "  native paste <text>         Paste a callback URL or code into it.",
    "  native cancel               Cancel the native sign-in.",
    "  proxy test <proxyId> [--provider ID]  Probe a stored proxy and persist the result.",
    "  proxy score <proxyId>       Start the Claude trust-score check.",
    "  score status [--wait ms]    The trust-score job.",
    "  score cancel                Stop the trust-score job.",
    "  env [--wait ms]             The login browser and its download job.",
    "  env prepare [--wait ms]     Start the one-time browser download.",
    "  env cancel                  Stop the browser download.",
    "  check <provider> <key> [--wait ms]        The identity-check job for one account.",
    "  check status <provider> <key> [--wait ms] Status of the identity-check job for one account.",
    "  check run <provider> <key> [--proxy ID] [--headed | --headless] [--wait ms]  Start an identity check for one account.",
    "  check cancel <provider> <key>             Cancel the identity-check job for one account.",
    "  report --provider ID --note TEXT   Build the issue report for a provider.",
    "  market status               The market install job.",
    "  market install <package>    Install a plugin from novadesk's market.",
    "  version [--json]            Print the Clean Login package version.",
    "",
    "Options:",
    "  --url URL        Service base URL (overrides --port and service.json).",
    "  --port N         Service port (default: discovered from service.json, or 3492).",
    "  --token HEX      Page token; read from the page automatically on loopback.",
    "  --wait [ms]      Block until the job settles (bare --wait means 60000).",
    "  --raw            Single-line JSON output.",
    "  --json           JSON output for version.",
    "  --version, -v    Print the package version and exit.",
    "  --proxy ID       Exit proxy for signin/native start/check run (or direct for native start), or for accounts exit --mode custom.",
    "  --headed|--headless  check run window mode. Desktops default to headed (identity sites detect and refuse a headless browser); display-less Linux defaults to headless. The flags override the default.",
    "  --account KEY    Existing account key to continue on signin/native start.",
    "  --rotate         Rotate the account fingerprint on signin/native start (requires --account).",
    "  --method LABEL   Exact method label when a provider offers several.",
    "  --input k=v      An answer to a method prompt (repeatable).",
    "  --only KEY       Pick one account out of an import plan (repeatable).",
    "  --mode M         Exit mode for accounts exit: inherit, direct or custom.",
    "  --note TEXT      Note for assets add/update, or the report note.",
    "  --user / --pass  Optional credentials for proxies add and update.",
    "  --clear-password Clear a stored proxy password on proxies update.",
    "  --file PATH      Read bulk proxy lines from a UTF-8 file for proxies import.",
    "  --prefix TEXT    Name prefix for imported proxies on proxies import.",
    "  --exit-port N    Exit port for proxies update (--port is the service port).",
    "  --target URL     Optional initial URL for accounts browser open (default: the provider's landing page; --url is the service URL).",
    "  --single         Replace the single stored account for this provider.",
    "",
  ].join("\n");
}

function emit(value, options, write) {
  write(`${JSON.stringify(value, null, options.raw === true ? 0 : 2)}\n`);
  return 0;
}

export async function runCli(argv, {
  fetchImpl = globalThis.fetch,
  write = (text) => process.stdout.write(text),
  writeError = (text) => process.stderr.write(text),
  env = process.env,
} = {}) {
  const { positional, options } = parseArgs(argv);
  const command = positional[0];

  if (options.help === true || command === "help") {
    write(usage());
    return 0;
  }
  if (command === "version" || options.version === true) {
    if (command === "version") noSurplus(positional, 1);
    if (options.json === true) return emit({ version: PACKAGE_VERSION }, options, write);
    write(`${PACKAGE_VERSION}\n`);
    return 0;
  }
  if (!command) {
    write(usage());
    return 0;
  }
  // A misspelled wait must not silently become no wait, whichever command the
  // flag was meant for.
  waitMsOf(options);
  if (typeof fetchImpl !== "function") {
    throw new CliError("This runtime has no global fetch; use Node 18+ or Bun.", { code: "no_fetch" });
  }

  const base = resolveBase(options, env);
  const token = await resolveToken(base, options, fetchImpl);
  const get = (path) => call(fetchImpl, base, token, path);
  const post = (path, body) => call(fetchImpl, base, token, path, { method: "POST", body });
  const patch = (path, body) => call(fetchImpl, base, token, path, { method: "PATCH", body });
  const del = (path) => call(fetchImpl, base, token, path, { method: "DELETE" });
  // `/api/accounts/<provider>/<key>` and its third-segment children. Both
  // segments are encoded so a slot key containing `#` survives the trip.
  const accountPath = (provider, key, child = "") =>
    `/api/accounts/${encodeURIComponent(required(provider, "<provider>"))}/${encodeURIComponent(required(key, "<key>"))}${child}`;

  switch (command) {
    case "agent":
      noSurplus(positional, 1);
      return emit(await get("/api/agent"), options, write);
    case "status":
      noSurplus(positional, 1);
      return emit(await get("/api/health"), options, write);
    case "providers": {
      noSurplus(positional, 1);
      const digest = await get("/api/agent");
      return emit(digest?.state?.providers ?? [], options, write);
    }
    case "proxies": {
      const action = positional[1];
      if (action === "add") {
        noSurplus(positional, 6);
        // Positional on purpose: `--port` already means the service port, so
        // reusing it for the exit's port would be ambiguous.
        const body = {
          name: required(positional[2], "<name>"),
          type: required(positional[3], "<type>"),
          host: required(positional[4], "<host>"),
          port: required(positional[5], "<port>"),
          username: String(options.user ?? ""),
          password: String(options.pass ?? ""),
        };
        return emit(await post("/api/proxies", body), options, write);
      }
      if (action === "delete") {
        noSurplus(positional, 3);
        return emit(await del(`/api/proxies/${encodeURIComponent(required(positional[2] ?? options.id, "<proxyId>"))}`), options, write);
      }
      if (action === "import") {
        noSurplus(positional, 3);
        let text = "";
        if (options.file !== undefined) {
          const filePath = required(options.file, "--file");
          try {
            const { readFile } = await import("node:fs/promises");
            text = await readFile(filePath, "utf8");
          } catch (error) {
            throw new CliError(
              `Could not read proxy file ${filePath}: ${String(error?.message || error)}`,
              { code: "file_unreadable" },
            );
          }
        } else {
          text = required(positional[2] ?? options.text, "<text> or --file");
        }
        const body = { text };
        if (options.type) body.defaultType = String(options.type);
        if (options.prefix !== undefined) body.prefix = String(options.prefix);
        return emit(await post("/api/proxies/bulk", body), options, write);
      }
      if (action === "update") {
        // Only fields the caller spelled out are sent, so a later read cannot
        // mistake an omitted flag for a request to clear it. The exit's port
        // goes through --exit-port because --port already means the service
        // port (the same ambiguity the positional port on `proxies add`
        // avoids). The id is required first so a bare `proxies update` reports
        // the missing argument, not "nothing to update".
        const id = required(positional[2] ?? options.id, "<proxyId>");
        const body = {};
        if (Object.prototype.hasOwnProperty.call(options, "name")) body.name = String(options.name);
        if (Object.prototype.hasOwnProperty.call(options, "type")) body.type = String(options.type);
        if (Object.prototype.hasOwnProperty.call(options, "host")) body.host = String(options.host);
        if (Object.prototype.hasOwnProperty.call(options, "exit-port")) body.port = String(options["exit-port"]);
        if (Object.prototype.hasOwnProperty.call(options, "user")) body.username = String(options.user);
        if (Object.prototype.hasOwnProperty.call(options, "pass")) body.password = String(options.pass);
        if (options["clear-password"] === true) body.clearPassword = true;
        if (!Object.keys(body).length) {
          throw new CliError(
            "Nothing to update; pass --name, --type, --host, --exit-port, --user, --pass or --clear-password.",
            { code: "bad_command" },
          );
        }
        noSurplus(positional, 3);
        return emit(await patch(`/api/proxies/${encodeURIComponent(id)}`, body), options, write);
      }
      if (action === "targets") {
        noSurplus(positional, 2);
        return emit(await get("/api/proxy-targets"), options, write);
      }
      if (action === "test-all") {
        noSurplus(positional, 2);
        const listed = await get("/api/proxies");
        const proxies = Array.isArray(listed?.proxies)
          ? listed.proxies
          : ((await get("/api/agent"))?.state?.proxies ?? []);
        const body = options.provider ? { provider: String(options.provider) } : {};
        const results = [];
        let passed = 0;
        let failed = 0;
        for (const proxy of proxies) {
          if (!proxy?.id) continue;
          try {
            const payload = await post(`/api/proxies/${encodeURIComponent(proxy.id)}/test`, body);
            const ok = payload?.ok !== false;
            if (ok) passed += 1;
            else failed += 1;
            results.push({
              id: proxy.id,
              name: proxy.name ?? "",
              ok,
              result: payload?.result ?? null,
            });
          } catch (error) {
            if (!(error instanceof CliError)) throw error;
            failed += 1;
            results.push({
              id: proxy.id,
              name: proxy.name ?? "",
              ok: false,
              error: error.code,
              message: error.message,
              ...(error.status ? { status: error.status } : {}),
            });
          }
        }
        emit({ total: results.length, passed, failed, results }, options, write);
        return failed > 0 ? 1 : 0;
      }
      if (action) {
        throw new CliError(`Unknown proxies action: ${action}`, { code: "bad_command" });
      }
      noSurplus(positional, 1);
      const digest = await get("/api/agent");
      // A quarantined proxies.json leaves the store empty but the data is
      // still on disk; say so instead of looking like "no proxies".
      const recovered = digest?.state?.recovered;
      if (recovered) {
        writeError(
          `proxies: recovered from a corrupt proxies.json${recovered.corruptFile ? ` (kept as ${recovered.corruptFile})` : ""}\n`,
        );
      }
      return emit(digest?.state?.proxies ?? [], options, write);
    }
    case "accounts": {
      const action = positional[1];
      if (action === "import") {
        const step = positional[2];
        if (step && step !== "plan" && step !== "run") {
          throw new CliError(`Unknown import action: ${step}`, { code: "bad_command" });
        }
        noSurplus(positional, 3);
        if (step === "run") {
          // Narrowing happens server-side, after the two stores are merged,
          // so picking a built-in account cannot drop it on the floor.
          const keys = (Array.isArray(options.only) ? options.only : []).filter(
            (key) => typeof key === "string" && key.trim(),
          );
          return emit(
            await post("/api/accounts/import", keys.length ? { keys } : {}),
            options,
            write,
          );
        }
        return emit(await get("/api/accounts/import/plan"), options, write);
      }
      if (action === "delete") {
        noSurplus(positional, 4);
        return emit(await del(accountPath(positional[2] ?? options.provider, positional[3] ?? options.key)), options, write);
      }
      if (action === "note") {
        noSurplus(positional, 5);
        // A note command with no text at all is almost always a missing
        // argument, not a request to clear the note. Clearing stays possible
        // through an explicit `--note ""`.
        if (positional[4] === undefined && options.note === undefined) {
          throw new CliError("The note text is required (or --note).", { code: "missing_text" });
        }
        const note = positional[4] === undefined ? String(options.note ?? "") : positional[4];
        return emit(
          await patch(accountPath(positional[2] ?? options.provider, positional[3] ?? options.key), { note }),
          options,
          write,
        );
      }
      if (action === "exit") {
        noSurplus(positional, 4);
        const path = accountPath(positional[2] ?? options.provider, positional[3] ?? options.key, "/exit");
        if (options.mode === undefined) return emit(await get(path), options, write);
        const mode = required(options.mode, "--mode");
        const body = { mode };
        if (mode === "custom") body.proxyId = required(options.proxy, "--proxy");
        return emit(await patch(path, body), options, write);
      }
      if (action === "prune") {
        noSurplus(positional, 2);
        return emit(await post("/api/accounts/prune", {}), options, write);
      }
      if (action === "hosting") {
        const sub = positional[2];
        if (!sub) {
          noSurplus(positional, 2);
          return emit(await get("/api/accounts/hosting"), options, write);
        }
        if (!["get", "status", "enable", "disable", "run", "cancel"].includes(sub)) {
          throw new CliError(`Unknown hosting action: ${sub}`, { code: "bad_command" });
        }
        noSurplus(positional, 5);
        const path = accountPath(positional[3] ?? options.provider, positional[4] ?? options.key, "/hosting");
        if (sub === "get" || sub === "status") return emit(await get(path), options, write);
        if (sub === "enable") return emit(await post(path, { enabled: true }), options, write);
        if (sub === "disable") return emit(await post(path, { enabled: false }), options, write);
        if (sub === "run") return emit(await post(`${path}/run`, {}), options, write);
        return emit(await post(`${path}/cancel`, {}), options, write);
      }
      if (action === "browser") {
        const sub = positional[2];
        if (sub === "open") {
          noSurplus(positional, 5);
          const path = accountPath(positional[3] ?? options.provider, positional[4] ?? options.key, "/browser");
          const body = options.target ? { url: String(options.target) } : {};
          return emit(await post(path, body), options, write);
        }
        if (sub === "close") {
          noSurplus(positional, 5);
          const path = accountPath(positional[3] ?? options.provider, positional[4] ?? options.key, "/browser");
          return emit(await del(path), options, write);
        }
        if (sub === "status") {
          noSurplus(positional, 5);
          const path = accountPath(positional[3] ?? options.provider, positional[4] ?? options.key, "/browser");
          return emit(await get(path), options, write);
        }
        noSurplus(positional, 4);
        const path = accountPath(positional[2] ?? options.provider, positional[3] ?? options.key, "/browser");
        return emit(await get(path), options, write);
      }
      if (action) {
        throw new CliError(`Unknown accounts action: ${action}`, { code: "bad_command" });
      }
      noSurplus(positional, 1);
      const digest = await get("/api/agent");
      return emit(digest?.state?.accounts ?? [], options, write);
    }

    case "assets": {
      const action = positional[1];
      const assetPath = (id) => `/api/assets/${encodeURIComponent(required(id, "<id>"))}`;
      if (action === "add") {
        noSurplus(positional, 4);
        const body = {
          type: required(positional[2] ?? options.type, "<type>"),
          account: required(positional[3] ?? options.account, "<account>"),
        };
        if (options.note !== undefined) body.note = String(options.note);
        return emit(await post("/api/assets", body), options, write);
      }
      if (action === "get") {
        noSurplus(positional, 3);
        return emit(await get(assetPath(positional[2] ?? options.id)), options, write);
      }
      if (action === "update") {
        // Only fields the caller spelled out are sent, so a later read cannot
        // mistake an omitted flag for a request to clear it.
        const body = {};
        if (Object.prototype.hasOwnProperty.call(options, "type")) body.type = String(options.type);
        if (Object.prototype.hasOwnProperty.call(options, "account")) body.account = String(options.account);
        if (Object.prototype.hasOwnProperty.call(options, "note")) body.note = String(options.note);
        if (!Object.keys(body).length) {
          throw new CliError("Nothing to update; pass --type, --account or --note.", {
            code: "bad_command",
          });
        }
        noSurplus(positional, 3);
        return emit(await patch(assetPath(positional[2] ?? options.id), body), options, write);
      }
      if (action === "delete") {
        noSurplus(positional, 3);
        return emit(await del(assetPath(positional[2] ?? options.id)), options, write);
      }
      if (action) {
        throw new CliError(`Unknown assets action: ${action}`, { code: "bad_command" });
      }
      noSurplus(positional, 1);
      const payload = await get("/api/assets");
      return emit(payload?.assets ?? [], options, write);
    }

    case "signin": {
      const action = positional[1];
      if (action === "start") {
        noSurplus(positional, 2);
        const body = { provider: required(options.provider, "--provider") };
        if (options.proxy) body.proxy = { id: String(options.proxy) };
        if (options.method) body.methodLabel = String(options.method);
        if (options.single === true) body.single = true;
        const account = readAccountOption(options);
        if (account) body.account = account;
        const inputs = collectInputs(options.input);
        if (Object.keys(inputs).length > 0) body.inputs = inputs;
        await post("/api/signin", body);
        return emit({ flow: (await get(`/api/signin${waitQuery(options)}`))?.flow ?? null }, options, write);
      }
      if (action === "status") {
        noSurplus(positional, 2);
        return emit({ flow: (await get(`/api/signin${waitQuery(options)}`))?.flow ?? null }, options, write);
      }
      if (action === "code") {
        noSurplus(positional, 3);
        const code = positional[2] === undefined ? String(options.code ?? "") : positional[2];
        const payload = await post("/api/signin/code", { code: required(code, "<code>") });
        return emit({ flow: payload?.flow ?? null }, options, write);
      }
      if (action === "cancel") {
        noSurplus(positional, 2);
        return emit(await post("/api/signin/cancel"), options, write);
      }
      throw new CliError(`Unknown signin action: ${action ?? "(none)"}`, { code: "bad_command" });
    }

    case "native": {
      const action = positional[1];
      if (action === "start") {
        noSurplus(positional, 2);
        // novadesk's own `accounts add` takes the agent id, which is the provider
        // id; `--provider` is accepted as the friendlier spelling.
        const agent = required(options.provider ?? options.agent, "--provider");
        let proxy;
        if (options.proxy !== undefined) {
          const proxyId = required(options.proxy, "--proxy");
          proxy = proxyId === "direct" ? { mode: "direct" } : { mode: "proxy", proxyId };
        }
        const account = readAccountOption(options);
        const body = {
          agent,
          ...(proxy ? { proxy } : {}),
          ...(account ? { account } : {}),
        };
        const started = await post("/api/native-signin", body);
        const statusFlow = (await get(`/api/native-signin${waitQuery(options)}`))?.flow ?? null;
        const flow = statusFlow ?? started?.flow ?? null;
        return emit({ flow }, options, write);
      }
      if (action === "status") {
        noSurplus(positional, 2);
        return emit(
          { flow: (await get(`/api/native-signin${waitQuery(options)}`))?.flow ?? null },
          options,
          write,
        );
      }
      if (action === "paste") {
        noSurplus(positional, 3);
        const text = positional[2] === undefined ? String(options.text ?? "") : positional[2];
        const payload = await post("/api/native-signin/paste", { text: required(text, "<text>") });
        return emit({ flow: payload?.flow ?? null }, options, write);
      }
      if (action === "cancel") {
        noSurplus(positional, 2);
        return emit({ flow: (await post("/api/native-signin/cancel"))?.flow ?? null }, options, write);
      }
      throw new CliError(`Unknown native action: ${action ?? "(none)"}`, { code: "bad_command" });
    }

    case "proxy": {
      const action = positional[1];
      noSurplus(positional, 3);
      const id = required(positional[2] ?? options.id, "<proxyId>");
      const path = `/api/proxies/${encodeURIComponent(id)}`;
      if (action === "test") {
        const body = options.provider ? { provider: String(options.provider) } : {};
        const payload = await post(`${path}/test`, body);
        emit(payload, options, write);
        // The probe answered but reported a dead exit: that is a failure the
        // caller must see in the exit code, not just in the JSON body.
        return payload?.ok === false ? 1 : 0;
      }
      if (action === "score") {
        await post(`${path}/score`, {});
        return emit(await get(`/api/proxy-score${waitQuery(options)}`), options, write);
      }
      throw new CliError(`Unknown proxy action: ${action ?? "(none)"}`, { code: "bad_command" });
    }

    case "score": {
      const action = positional[1];
      if (action === "cancel") {
        noSurplus(positional, 2);
        return emit(await post("/api/proxy-score/cancel", {}), options, write);
      }
      if (action && action !== "status") {
        throw new CliError(`Unknown score action: ${action}`, { code: "bad_command" });
      }
      noSurplus(positional, 2);
      return emit(await get(`/api/proxy-score${waitQuery(options)}`), options, write);
    }

    case "env": {
      const action = positional[1];
      if (action === "cancel") {
        noSurplus(positional, 2);
        return emit(await post("/api/environment/cancel", {}), options, write);
      }
      if (action && action !== "prepare") {
        throw new CliError(`Unknown env action: ${action}`, { code: "bad_command" });
      }
      noSurplus(positional, 2);
      if (action === "prepare") await post("/api/environment/prepare", {});
      return emit(await get(`/api/environment/job${waitQuery(options)}`), options, write);
    }

    case "report": {
      noSurplus(positional, 1);
      // Only builds the issue body. Opening a browser is the page's job; the
      // CLI prints the report so it can be piped or pasted.
      const body = {};
      if (options.provider) body.provider = String(options.provider);
      if (options.note !== undefined) body.note = String(options.note);
      if (options.language) body.language = String(options.language);
      return emit(await post("/api/report", body), options, write);
    }

    case "market": {
      const action = positional[1];
      if (action === "install") {
        noSurplus(positional, 3);
        return emit(
          await post("/api/market/install", { package: required(positional[2] ?? options.package, "<package>") }),
          options,
          write,
        );
      }
      if (action && action !== "status") {
        throw new CliError(`Unknown market action: ${action}`, { code: "bad_command" });
      }
      noSurplus(positional, 2);
      return emit(await get("/api/market/install"), options, write);
    }

    case "check": {
      const sub = positional[1];
      if (sub === "status" || sub === "run" || sub === "cancel") {
        noSurplus(positional, 4);
        const path = accountPath(positional[2] ?? options.provider, positional[3] ?? options.key, "/check");
        if (sub === "cancel") return emit(await post(`${path}/cancel`, {}), options, write);
        if (sub === "run") {
          if (options.headed && options.headless) {
            throw new CliError("--headed and --headless are mutually exclusive.", { code: "bad_flags" });
          }
          const body = options.proxy !== undefined ? { proxyId: required(options.proxy, "--proxy") } : {};
          // Only override the service default when the user asked for it:
          // neither flag means the service picks headed/headless itself.
          if (options.headed) body.headless = false;
          if (options.headless) body.headless = true;
          const started = await post(path, body);
          return emit(waitMsOf(options) > 0 ? await get(`${path}${waitQuery(options)}`) : started, options, write);
        }
        return emit(await get(`${path}${waitQuery(options)}`), options, write);
      }
      noSurplus(positional, 3);
      const path = accountPath(positional[1] ?? options.provider, positional[2] ?? options.key, "/check");
      return emit(await get(`${path}${waitQuery(options)}`), options, write);
    }

    default:
      throw new CliError(`Unknown command: ${command}. Run \`clean-login help\`.`, {
        code: "bad_command",
      });
  }
}
