// Tests for the bundled CLI. The unit half drives runCli through an injected
// fetch, so no socket is opened; the end-to-end half spawns the real bin
// against a real service on a random port and reads its stdout.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLIENT_HEADER as SERVER_CLIENT_HEADER,
  SERVICE_FILE_NAME as SERVER_SERVICE_FILE_NAME,
  startServer,
  TOKEN_HEADER as SERVER_TOKEN_HEADER,
} from "../lib/server.mjs";
import {
  CLIENT_HEADER,
  CliError,
  DEFAULT_PORT,
  SERVICE_FILE_NAME,
  TOKEN_HEADER,
  TOKEN_META_NAME,
  isLoopbackHost,
  parseArgs,
  parseTokenFromHtml,
  resolveBase,
  resolveToken,
  runCli,
  usage,
} from "../lib/agent-cli.mjs";

const root = join(import.meta.dir, "..");
const pkgVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const TOKEN = "a".repeat(64);
const PAGE = `<!doctype html><html><head><meta name="${TOKEN_META_NAME}" content="${TOKEN}"></head></html>`;

// ---------- pure helpers ----------

test("the CLI uses the same token header, client header and service file name as the service", () => {
  expect(TOKEN_HEADER).toBe(SERVER_TOKEN_HEADER);
  expect(CLIENT_HEADER).toBe(SERVER_CLIENT_HEADER);
  expect(SERVICE_FILE_NAME).toBe(SERVER_SERVICE_FILE_NAME);
  expect(DEFAULT_PORT).toBe(3492);
});

test("parseTokenFromHtml reads the meta tag in either attribute order", () => {
  expect(parseTokenFromHtml(PAGE)).toBe(TOKEN);
  expect(
    parseTokenFromHtml(`<meta content="${TOKEN}" name='${TOKEN_META_NAME}'>`),
  ).toBe(TOKEN);
  expect(parseTokenFromHtml("<html><head></head></html>")).toBe("");
  expect(parseTokenFromHtml(`<meta name="${TOKEN_META_NAME}">`)).toBe("");
  // A different meta tag must not be mistaken for the token.
  expect(parseTokenFromHtml('<meta name="other" content="nope">')).toBe("");
  expect(parseTokenFromHtml("")).toBe("");
});

test("isLoopbackHost accepts only this computer", () => {
  for (const host of ["", "localhost", "api.localhost", "::1", "[::1]", "127.0.0.1", "127.9.9.9"]) {
    expect(isLoopbackHost(host)).toBe(true);
  }
  for (const host of ["example.com", "192.168.1.4", "10.0.0.1", "evil-localhost", "::ffff:127.0.0.1"]) {
    expect(isLoopbackHost(host)).toBe(false);
  }
});

test("parseArgs handles values, flags, repeats and --", () => {
  expect(
    parseArgs([
      "signin",
      "start",
      "--provider",
      "workbuddy",
      "--input",
      "email=a@b.com",
      "--input=code=123",
      "--only",
      "antigravity#d13e",
      "--only=codex#1",
      "--single",
      "--raw",
      "--",
      "literal",
      "--not-an-option",
    ]),
  ).toEqual({
    positional: ["signin", "start", "literal", "--not-an-option"],
    options: {
      provider: "workbuddy",
      input: ["email=a@b.com", "code=123"],
      only: ["antigravity#d13e", "codex#1"],
      single: true,
      raw: true,
    },
  });
  // A bare --wait followed by another flag must not swallow that flag.
  expect(parseArgs(["signin", "status", "--wait", "--raw"]).options).toEqual({
    wait: true,
    raw: true,
  });
});

test("parseArgs recognizes --version, -v and --json without swallowing values or -- positionals", () => {
  expect(parseArgs(["--version"])).toEqual({ positional: [], options: { version: true } });
  expect(parseArgs(["-v"])).toEqual({ positional: [], options: { version: true } });
  expect(parseArgs(["--version", "--json"])).toEqual({
    positional: [],
    options: { version: true, json: true },
  });
  expect(parseArgs(["--json", "version"])).toEqual({
    positional: ["version"],
    options: { json: true },
  });
  expect(parseArgs(["--note", "-v", "--", "-v"])).toEqual({
    positional: ["-v"],
    options: { note: "-v" },
  });
});

test("resolveBase reads flags, env, service.json discovery, then the default port", () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-resolve-base-"));
  const emptyEnv = { NOVADESK_CLEAN_LOGIN_DATA: join(dir, "absent") };
  try {
    expect(resolveBase({}, emptyEnv)).toBe("http://127.0.0.1:3492");
    expect(resolveBase({ port: "4321" }, emptyEnv)).toBe("http://127.0.0.1:4321");
    expect(resolveBase({}, { ...emptyEnv, CLEAN_LOGIN_PORT: "4322" })).toBe("http://127.0.0.1:4322");
    expect(resolveBase({ url: "http://127.0.0.1:5000/" }, emptyEnv)).toBe("http://127.0.0.1:5000");
    expect(resolveBase({}, { ...emptyEnv, CLEAN_LOGIN_URL: "http://localhost:5001" })).toBe(
      "http://localhost:5001",
    );
    expect(() => resolveBase({ port: "not-a-port" }, emptyEnv)).toThrow(CliError);
    expect(() => resolveBase({ port: 0 }, emptyEnv)).toThrow(CliError);

    // Valid service.json is discovered automatically when no explicit url/port is given.
    const serviceFile = join(dir, SERVICE_FILE_NAME);
    const dataEnv = { NOVADESK_CLEAN_LOGIN_DATA: dir };
    writeFileSync(
      serviceFile,
      JSON.stringify({ port: 4567, host: "127.0.0.1", pid: 1234, version: pkgVersion }),
      "utf8",
    );
    expect(resolveBase({}, dataEnv)).toBe("http://127.0.0.1:4567");
    // Explicit flags and env vars beat service.json.
    expect(resolveBase({ port: "4321" }, dataEnv)).toBe("http://127.0.0.1:4321");
    expect(resolveBase({}, { ...dataEnv, CLEAN_LOGIN_PORT: "4322" })).toBe("http://127.0.0.1:4322");
    expect(resolveBase({ url: "http://127.0.0.1:5000/" }, dataEnv)).toBe("http://127.0.0.1:5000");
    expect(resolveBase({}, { ...dataEnv, CLEAN_LOGIN_URL: "http://localhost:5001" })).toBe(
      "http://localhost:5001",
    );

    // Corrupt, invalid-port, and non-loopback service.json all fall back to 3492.
    for (const bad of [
      "{ not json",
      "null",
      "[]",
      JSON.stringify({ port: 0, host: "127.0.0.1" }),
      JSON.stringify({ port: 70000, host: "127.0.0.1" }),
      JSON.stringify({ port: "4567", host: "127.0.0.1" }),
      JSON.stringify({ port: 4567.5, host: "127.0.0.1" }),
      JSON.stringify({ port: 4567, host: "evil.example" }),
      JSON.stringify({ port: 4567, host: "192.168.1.10" }),
      JSON.stringify({ port: 4567, host: "0.0.0.0" }),
      JSON.stringify({ port: 4567, host: "" }),
    ]) {
      writeFileSync(serviceFile, bad, "utf8");
      expect(resolveBase({}, dataEnv)).toBe("http://127.0.0.1:3492");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A fetch stub that records every request and serves a fixed response per
// path. The page is served at "/" so token discovery is exercised for real.
function fakeFetch(responses = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(String(url));
    calls.push({
      path: target.pathname + target.search,
      method: init.method || "GET",
      headers: init.headers || {},
      body: init.body === undefined ? null : JSON.parse(init.body),
    });
    const found = responses[target.pathname];
    // A queue lets a test give POST and GET on the same path different bodies;
    // a single value repeats so an idle status route keeps answering.
    let payload;
    if (Array.isArray(found)) payload = found.length > 1 ? found.shift() : found[0];
    else payload = found === undefined ? { ok: true } : found;
    const status = payload?.__status ?? 200;
    const { __status, ...body } = payload ?? {};
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
    };
  };
  return { calls, fetchImpl };
}

function runner(fake) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    run: (argv) =>
      runCli(argv, {
        fetchImpl: fake.fetchImpl,
        write: (text) => out.push(text),
        writeError: (text) => err.push(text),
        env: { CLEAN_LOGIN_URL: "http://127.0.0.1:3492" },
      }),
  };
}

function stdout(r) {
  return JSON.parse(r.out.join(""));
}

test("the page token is discovered automatically on loopback and sent on every API call", async () => {
  const digest = { version: "0.1.40", state: { providers: [], proxies: [], accounts: [] } };
  const fake = fakeFetch({ "/": { __page: true }, "/api/agent": digest });
  // The page is HTML, not JSON; give it its own responder.
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(String(url));
    fake.calls.push({ path: target.pathname + target.search, method: init.method || "GET", headers: init.headers || {} });
    if (target.pathname === "/") return { ok: true, status: 200, text: async () => PAGE };
    return { ok: true, status: 200, text: async () => JSON.stringify(digest) };
  };
  const r = { out: [], err: [] };
  const code = await runCli(["agent"], {
    fetchImpl,
    write: (text) => r.out.push(text),
    writeError: (text) => r.err.push(text),
    env: { CLEAN_LOGIN_URL: "http://127.0.0.1:3492" },
  });
  expect(code).toBe(0);
  expect(JSON.parse(r.out.join(""))).toEqual(digest);
  expect(fake.calls[0].path).toBe("/");
  expect(fake.calls[1].path).toBe("/api/agent");
  expect(fake.calls[1].headers[TOKEN_HEADER]).toBe(TOKEN);
  expect(fake.calls[1].headers[CLIENT_HEADER]).toBe("1");
  // The token never reaches stdout.
  expect(r.out.join("")).not.toContain(TOKEN);
  expect(r.err).toEqual([]);
});

test("an explicit --token skips the page fetch", async () => {
  const fake = fakeFetch({ "/api/health": { ok: true, version: "0.1.40" } });
  const r = runner(fake);
  expect(await r.run(["status", "--token", "explicit-token"])).toBe(0);
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0].path).toBe("/api/health");
  expect(fake.calls[0].headers[TOKEN_HEADER]).toBe("explicit-token");
});

test("a non-loopback service requires an explicit token", async () => {
  const fake = fakeFetch({});
  await expect(
    runCli(["agent", "--url", "https://remote.example.test"], {
      fetchImpl: fake.fetchImpl,
      write: () => {},
      writeError: () => {},
      env: {},
    }),
  ).rejects.toThrow(/non-loopback/);
  expect(fake.calls).toHaveLength(0);
});

test("providers, proxies and accounts slice the digest instead of dumping it", async () => {
  const digest = {
    version: "0.1.40",
    state: { providers: [{ id: "workbuddy" }], proxies: [{ id: "p1" }], accounts: [{ key: "a1" }] },
  };
  for (const [command, expected] of [
    ["providers", digest.state.providers],
    ["proxies", digest.state.proxies],
    ["accounts", digest.state.accounts],
  ]) {
    const fake = fakeFetch({ "/": {}, "/api/agent": digest });
    const r = runner(fake);
    expect(await r.run([command, "--token", TOKEN])).toBe(0);
    expect(stdout(r)).toEqual(expected);
    expect(fake.calls.map((call) => call.path)).toEqual(["/api/agent"]);
  }
});

test("signin start builds the POST body and then reads the flow with a wait", async () => {
  const fake = fakeFetch({
    "/api/signin": [
      { flowId: "f1", __status: 202 },
      { flow: { flowId: "f1", state: "waiting-login" } },
    ],
  });
  const r = runner(fake);
  expect(
    await r.run([
      "signin",
      "start",
      "--provider",
      "workbuddy",
      "--proxy",
      "p1",
      "--method",
      "WorkBuddy (browser)",
      "--input",
      "email=a@b.com",
      "--single",
      "--wait",
      "3000",
      "--token",
      TOKEN,
    ]),
  ).toBe(0);
  expect(fake.calls[0]).toMatchObject({
    path: "/api/signin",
    method: "POST",
    body: {
      provider: "workbuddy",
      proxy: { id: "p1" },
      methodLabel: "WorkBuddy (browser)",
      inputs: { email: "a@b.com" },
      single: true,
    },
  });
  expect(fake.calls[1].path).toBe("/api/signin?wait=3000");
  expect(stdout(r).flow).toEqual({ flowId: "f1", state: "waiting-login" });
});

test("a bare --wait uses the 60s default and signin code posts the trimmed code", async () => {
  const fake = fakeFetch({ "/api/signin/code": { flow: { state: "finishing" } } });
  const r = runner(fake);
  await r.run(["signin", "status", "--wait", "--token", TOKEN]);
  expect(fake.calls[0].path).toBe("/api/signin?wait=60000");
  await r.run(["signin", "code", "123456", "--token", TOKEN]);
  expect(fake.calls[1].path).toBe("/api/signin/code");
  expect(fake.calls[1].body).toEqual({ code: "123456" });
});

test("native, proxy, env and check commands map to the right routes", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  await r.run(["native", "start", "--provider", "codex", ...args]);
  await r.run(["native", "paste", "https://callback/?code=abc", ...args]);
  await r.run(["proxy", "test", "p1", ...args]);
  await r.run(["proxy", "score", "p1", "--wait", "1000", ...args]);
  await r.run(["env", "prepare", "--wait", "1000", ...args]);
  await r.run(["check", "workbuddy", "workbuddy", "--wait", "1000", ...args]);
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    "POST /api/native-signin",
    "GET /api/native-signin",
    "POST /api/native-signin/paste",
    "POST /api/proxies/p1/test",
    "POST /api/proxies/p1/score",
    "GET /api/proxy-score?wait=1000",
    "POST /api/environment/prepare",
    "GET /api/environment/job?wait=1000",
    "GET /api/accounts/workbuddy/workbuddy/check?wait=1000",
  ]);
  expect(fake.calls[0].body).toEqual({ agent: "codex" });
  expect(fake.calls[2].body).toEqual({ text: "https://callback/?code=abc" });
});

test("check run sends headless:false for --headed and headless:true for --headless", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  await r.run(["check", "run", "workbuddy", "workbuddy", "--headed", ...args]);
  expect(fake.calls[0]).toMatchObject({
    method: "POST",
    path: "/api/accounts/workbuddy/workbuddy/check",
    body: { headless: false },
  });
  await r.run(["check", "run", "workbuddy", "workbuddy", "--headless", "--proxy", "p1", ...args]);
  expect(fake.calls[1].body).toEqual({ proxyId: "p1", headless: true });
  // Neither flag: the body must not carry a headless field at all, so the
  // service default applies.
  await r.run(["check", "run", "workbuddy", "workbuddy", ...args]);
  expect(fake.calls[2].body).toEqual({});
  expect("headless" in fake.calls[2].body).toBe(false);
});

test("check run rejects --headed and --headless together before any request", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  await expect(
    r.run(["check", "run", "workbuddy", "workbuddy", "--headed", "--headless", "--token", TOKEN]),
  ).rejects.toMatchObject({ code: "bad_flags" });
  expect(fake.calls).toEqual([]);
});

test("--raw emits one line and help never opens a connection", async () => {
  const fake = fakeFetch({ "/api/health": { ok: true } });
  const r = runner(fake);
  await r.run(["status", "--raw", "--token", TOKEN]);
  expect(r.out.join("")).toBe('{"ok":true}\n');
  const helpRunner = runner(fakeFetch({}));
  expect(await helpRunner.run(["help"])).toBe(0);
  expect(helpRunner.out.join("")).toContain("clean-login <command>");
  expect(usage()).toContain("GET /api/agent");
});

test("an API error becomes a CliError with the server's code and status", async () => {
  const fake = fakeFetch({ "/api/signin": { __status: 404, error: "plugin_missing", message: "No plugin." } });
  const r = runner(fake);
  await expect(r.run(["signin", "status", "--token", TOKEN])).rejects.toMatchObject({
    code: "plugin_missing",
    status: 404,
    message: "No plugin.",
  });
});

test("missing arguments and unknown commands fail with a specific code", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  await expect(r.run(["signin", "start", "--token", TOKEN])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["nonsense", "--token", TOKEN])).rejects.toMatchObject({
    code: "bad_command",
  });
});

test("a boolean flag in front of the command does not swallow it", async () => {
  const digest = { state: { providers: [], proxies: [{ id: "p1" }], accounts: [] } };
  const fake = fakeFetch({ "/api/agent": digest });
  const r = runner(fake);
  // `--raw proxies` must run the command, not read "proxies" as --raw's value.
  expect(await r.run(["--raw", "proxies", "--token", TOKEN])).toBe(0);
  expect(stdout(r)).toEqual(digest.state.proxies);
});

test("a bare value flag is a missing_value error, not a quiet true", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  await expect(
    r.run(["assets", "add", "google-mail", "a@b.com", "--note", "--token", TOKEN]),
  ).rejects.toMatchObject({ code: "missing_value" });
  await expect(
    r.run(["accounts", "import", "run", "--only", "--token", TOKEN]),
  ).rejects.toMatchObject({ code: "missing_value" });
  // Nothing was sent to the service: the flag error happens before any call.
  expect(fake.calls).toEqual([]);
});

test("--wait rejects a non-numeric value instead of silently skipping the wait", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  await expect(r.run(["signin", "status", "--wait", "abc", "--token", TOKEN])).rejects.toMatchObject({
    code: "invalid_wait",
  });
  // Any command: the flag is validated before dispatch.
  await expect(r.run(["proxies", "--wait", "abc", "--token", TOKEN])).rejects.toMatchObject({
    code: "invalid_wait",
  });
  expect(fake.calls).toEqual([]);
});

test("surplus positionals are an unexpected_arg error", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  for (const argv of [
    ["status", "extra"],
    ["proxies", "targets", "extra"],
    ["accounts", "delete", "p", "k", "extra"],
    ["signin", "code", "123456", "extra"],
    ["proxy", "test", "p1", "extra"],
    ["check", "p", "k", "extra"],
  ]) {
    await expect(r.run([...argv, "--token", TOKEN])).rejects.toMatchObject({
      code: "unexpected_arg",
    });
  }
  expect(fake.calls).toEqual([]);
});

test("accounts note without text is missing_text, not a note cleared by accident", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  await expect(
    r.run(["accounts", "note", "workbuddy", "workbuddy#1", "--token", TOKEN]),
  ).rejects.toMatchObject({ code: "missing_text" });
  expect(fake.calls).toEqual([]);
  // An explicit --note "" still clears the note on purpose.
  await r.run(["accounts", "note", "workbuddy", "workbuddy#1", "--note", "", "--token", TOKEN]);
  expect(fake.calls[0].body).toEqual({ note: "" });
});

test("proxy test returns exit code 1 when the probe reports a dead exit", async () => {
  const fake = fakeFetch({ "/api/proxies/p1/test": { ok: false, result: { errorCode: "unreachable" } } });
  const r = runner(fake);
  expect(await r.run(["proxy", "test", "p1", "--token", TOKEN])).toBe(1);
  const ok = fakeFetch({ "/api/proxies/p1/test": { ok: true, result: {} } });
  expect(await runner(ok).run(["proxy", "test", "p1", "--token", TOKEN])).toBe(0);
});

test("check on an unknown account surfaces the service's 404 code", async () => {
  const fake = fakeFetch({
    "/api/accounts/workbuddy/workbuddy%23nope/check": { __status: 404, error: "not_found", message: "Account not found." },
  });
  const r = runner(fake);
  await expect(r.run(["check", "workbuddy", "workbuddy#nope", "--token", TOKEN])).rejects.toMatchObject({
    code: "not_found",
    status: 404,
  });
});

test("proxies add, delete and targets map to the proxy routes", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  await r.run(["proxies", "add", "柳老师01", "http", "127.0.0.1", "7102", "--user", "u", "--pass", "p", ...args]);
  await r.run(["proxies", "delete", "p-1", ...args]);
  await r.run(["proxies", "targets", ...args]);
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    "POST /api/proxies",
    "DELETE /api/proxies/p-1",
    "GET /api/proxy-targets",
  ]);
  expect(fake.calls[0].body).toEqual({
    name: "柳老师01",
    type: "http",
    host: "127.0.0.1",
    port: "7102",
    username: "u",
    password: "p",
  });

  // Every positional is required; a short call must not reach the service.
  await expect(r.run(["proxies", "add", "n", "http", "h", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["proxies", "delete", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
});

test("proxies update patches only the fields the caller spelled out", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];

  // Every updatable field in one call. `--exit-port` carries the exit's port
  // because `--port` already means the service port (same ambiguity the
  // positional arguments on `proxies add` were born to avoid).
  await r.run([
    "proxies",
    "update",
    "p-1",
    "--name",
    "家宽02",
    "--type",
    "socks5",
    "--host",
    "10.0.0.2",
    "--exit-port",
    "1080",
    "--user",
    "u",
    "--pass",
    "p",
    ...args,
  ]);
  expect(fake.calls[0]).toMatchObject({ path: "/api/proxies/p-1", method: "PATCH" });
  expect(fake.calls[0].body).toEqual({
    name: "家宽02",
    type: "socks5",
    host: "10.0.0.2",
    port: "1080",
    username: "u",
    password: "p",
  });

  // A single field sends that key alone, so the service cannot mistake an
  // omitted flag for a request to clear it.
  await r.run(["proxies", "update", "p-1", "--name", "只改名", ...args]);
  expect(fake.calls[1].body).toEqual({ name: "只改名" });

  // Credentials can be cleared with an explicit empty --pass.
  await r.run(["proxies", "update", "p-1", "--pass", "", ...args]);
  expect(fake.calls[2].body).toEqual({ password: "" });

  // An update with no fields, a missing id, a surplus argument and an unknown
  // field flag all fail before a request is sent.
  const before = fake.calls.length;
  await expect(r.run(["proxies", "update", "p-1", ...args])).rejects.toMatchObject({
    code: "bad_command",
  });
  await expect(r.run(["proxies", "update", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["proxies", "update", "p-1", "extra", "--name", "n", ...args])).rejects.toMatchObject({
    code: "unexpected_arg",
  });
  await expect(r.run(["proxies", "update", "p-1", "--name", ...args])).rejects.toMatchObject({
    code: "missing_value",
  });
  expect(fake.calls).toHaveLength(before);
  expect(usage()).toContain("proxies update");
});

test("accounts import, exit, note, delete, prune and hosting map to the account routes and encode #", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  const slotKey = ["antigravity", "d13e957af937ea32"].join("#");
  await r.run(["accounts", "import", ...args]);
  await r.run(["accounts", "import", "plan", ...args]);
  await r.run(["accounts", "import", "run", ...args]);
  await r.run(["accounts", "import", "run", "--only", slotKey, "--only", "codex#1", ...args]);
  await r.run(["accounts", "exit", "antigravity", slotKey, ...args]);
  await r.run(["accounts", "exit", "antigravity", slotKey, "--mode", "direct", ...args]);
  await r.run(["accounts", "exit", "antigravity", slotKey, "--mode", "custom", "--proxy", "p1", ...args]);
  await r.run(["accounts", "note", "antigravity", slotKey, "备用号", ...args]);
  await r.run(["accounts", "delete", "antigravity", slotKey, ...args]);
  await r.run(["accounts", "prune", ...args]);
  await r.run(["accounts", "hosting", ...args]);
  const encoded = encodeURIComponent(slotKey);
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    "GET /api/accounts/import/plan",
    "GET /api/accounts/import/plan",
    "POST /api/accounts/import",
    "POST /api/accounts/import",
    `GET /api/accounts/antigravity/${encoded}/exit`,
    `PATCH /api/accounts/antigravity/${encoded}/exit`,
    `PATCH /api/accounts/antigravity/${encoded}/exit`,
    `PATCH /api/accounts/antigravity/${encoded}`,
    `DELETE /api/accounts/antigravity/${encoded}`,
    "POST /api/accounts/prune",
    "GET /api/accounts/hosting",
  ]);
  expect(fake.calls[2].body).toEqual({});
  expect(fake.calls[3].body).toEqual({ keys: [slotKey, "codex#1"] });
  expect(fake.calls[5].body).toEqual({ mode: "direct" });
  expect(fake.calls[6].body).toEqual({ mode: "custom", proxyId: "p1" });
  expect(fake.calls[7].body).toEqual({ note: "备用号" });
  // Custom mode without a proxy id is refused before a request is sent.
  await expect(
    r.run(["accounts", "exit", "antigravity", slotKey, "--mode", "custom", ...args]),
  ).rejects.toMatchObject({ code: "missing_argument" });
  // An account command needs both segments, and an unknown import step is refused.
  await expect(r.run(["accounts", "delete", "antigravity", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["accounts", "import", "nonsense", ...args])).rejects.toMatchObject({
    code: "bad_command",
  });
});

test("accounts browser status, open [--target] and close map to the browser routes", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  const slotKey = "workbuddy#ab12";
  const encoded = encodeURIComponent(slotKey);

  await r.run(["accounts", "browser", "workbuddy", slotKey, ...args]);
  await r.run(["accounts", "browser", "open", "workbuddy", slotKey, ...args]);
  await r.run([
    "accounts",
    "browser",
    "open",
    "workbuddy",
    slotKey,
    "--target",
    "https://example.com/app",
    ...args,
  ]);
  await r.run(["accounts", "browser", "close", "workbuddy", slotKey, ...args]);

  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    `GET /api/accounts/workbuddy/${encoded}/browser`,
    `POST /api/accounts/workbuddy/${encoded}/browser`,
    `POST /api/accounts/workbuddy/${encoded}/browser`,
    `DELETE /api/accounts/workbuddy/${encoded}/browser`,
  ]);
  expect(fake.calls[1].body).toEqual({});
  expect(fake.calls[2].body).toEqual({ url: "https://example.com/app" });

  // Missing key, bare --target without a value, and extra arguments are refused before any HTTP request.
  const before = fake.calls.length;
  await expect(r.run(["accounts", "browser", "workbuddy", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["accounts", "browser", "open", "workbuddy", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["accounts", "browser", "close", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(
    r.run(["accounts", "browser", "open", "workbuddy", slotKey, "--target"]),
  ).rejects.toMatchObject({
    code: "missing_value",
  });
  await expect(
    r.run(["accounts", "browser", "open", "workbuddy", slotKey, "extra", ...args]),
  ).rejects.toMatchObject({
    code: "unexpected_arg",
  });
  expect(fake.calls).toHaveLength(before);

  const help = usage();
  expect(help).toContain("accounts browser <provider> <key>");
  expect(help).toContain("accounts browser open <provider> <key> [--target URL]");
  expect(help).toContain("accounts browser close <provider> <key>");
  expect(help).toContain("--target URL");
});

test("assets list, add, get, update and delete map to the asset routes", async () => {
  const fake = fakeFetch({ "/api/assets": { assets: [{ id: "a1", type: "google-mail" }] } });
  const r = runner(fake);
  const args = ["--token", TOKEN];

  // The list route emits only the records, not the wrapper.
  expect(await r.run(["assets", ...args])).toBe(0);
  expect(stdout(r)).toEqual([{ id: "a1", type: "google-mail" }]);
  expect(fake.calls[0]).toMatchObject({ path: "/api/assets", method: "GET" });

  // add sends type, account and note; get fetches one by id.
  await r.run(["assets", "add", "google-mail", "a@b.com", "--note", "primary", ...args]);
  await r.run(["assets", "get", "a1", ...args]);
  expect(fake.calls[1]).toMatchObject({ path: "/api/assets", method: "POST" });
  expect(fake.calls[1].body).toEqual({ type: "google-mail", account: "a@b.com", note: "primary" });
  expect(fake.calls[2]).toMatchObject({ path: "/api/assets/a1", method: "GET" });

  // update carries only the fields the caller spelled out.
  await r.run(["assets", "update", "a1", "--note", "备用", ...args]);
  await r.run(["assets", "update", "a1", "--type", "cn-phone", "--account", "13800000000", ...args]);
  await r.run(["assets", "delete", "a1", ...args]);
  expect(fake.calls[3]).toMatchObject({ path: "/api/assets/a1", method: "PATCH" });
  expect(fake.calls[3].body).toEqual({ note: "备用" });
  expect(fake.calls[4]).toMatchObject({ path: "/api/assets/a1", method: "PATCH" });
  expect(fake.calls[4].body).toEqual({ type: "cn-phone", account: "13800000000" });
  expect(fake.calls[5]).toMatchObject({ path: "/api/assets/a1", method: "DELETE" });

  // add without --note must not send the key at all.
  await r.run(["assets", "add", "apple-id", "a@b.com", ...args]);
  expect(fake.calls[6].body).toEqual({ type: "apple-id", account: "a@b.com" });

  // An update with no fields is refused before a request is sent.
  const before = fake.calls.length;
  await expect(r.run(["assets", "update", "a1", ...args])).rejects.toMatchObject({
    code: "bad_command",
  });
  expect(fake.calls).toHaveLength(before);

  // An unknown action and a missing id are both refused.
  await expect(r.run(["assets", "frobnicate", ...args])).rejects.toMatchObject({
    code: "bad_command",
  });
  await expect(r.run(["assets", "get", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  expect(usage()).toContain("assets add");
});

test("score cancel, env cancel, report and market map to their routes", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  await r.run(["score", "cancel", ...args]);
  await r.run(["env", "cancel", ...args]);
  await r.run(["report", "--provider", "antigravity", "--note", "403", "--language", "zh-Hans", ...args]);
  await r.run(["market", ...args]);
  await r.run(["market", "status", ...args]);
  await r.run(["market", "install", "@novadesk-community/opencode-qoder-auth", ...args]);
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    "POST /api/proxy-score/cancel",
    "POST /api/environment/cancel",
    "POST /api/report",
    "GET /api/market/install",
    "GET /api/market/install",
    "POST /api/market/install",
  ]);
  expect(fake.calls[2].body).toEqual({ provider: "antigravity", note: "403", language: "zh-Hans" });
  expect(fake.calls[5].body).toEqual({ package: "@novadesk-community/opencode-qoder-auth" });
});

test("proxies import, proxies update --clear-password, proxy test --provider and zero ../lib imports", async () => {
  const cliSource = readFileSync(join(root, "lib", "agent-cli.mjs"), "utf8");
  expect(cliSource).not.toMatch(/\.\.\/lib\//);

  const tmpDir = mkdtempSync(join(tmpdir(), "clean-login-cli-bulk-"));
  try {
    const bulkFile = join(tmpDir, "proxies.txt");
    writeFileSync(bulkFile, "EdgeA|http://127.0.0.1:8080\n127.0.0.2:1080\n", "utf8");
    const fake = fakeFetch({
      "POST /api/proxies/bulk": { created: [], skipped: [], errors: [], truncated: false },
    });
    const r = runner(fake);
    const args = ["--token", TOKEN];

    await r.run(["proxies", "import", "http://127.0.0.1:8081", "--type", "socks5", "--prefix", "Batch", ...args]);
    await r.run(["proxies", "import", "--file", bulkFile, "--type", "http", ...args]);
    await r.run(["proxies", "update", "p-1", "--clear-password", ...args]);
    await r.run(["proxy", "test", "p-1", "--provider", "qoder-cn", ...args]);

    expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /api/proxies/bulk",
      "POST /api/proxies/bulk",
      "PATCH /api/proxies/p-1",
      "POST /api/proxies/p-1/test",
    ]);
    expect(fake.calls[0].body).toEqual({
      text: "http://127.0.0.1:8081",
      defaultType: "socks5",
      prefix: "Batch",
    });
    expect(fake.calls[1].body).toEqual({
      text: "EdgeA|http://127.0.0.1:8080\n127.0.0.2:1080\n",
      defaultType: "http",
    });
    expect(fake.calls[2].body).toEqual({ clearPassword: true });
    expect(fake.calls[3].body).toEqual({ provider: "qoder-cn" });
    expect(usage()).toContain("proxies import");
    expect(usage()).toContain("--clear-password");
    expect(usage()).toContain("--provider");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------- the real binary against a real service ----------

const tmp = mkdtempSync(join(tmpdir(), "clean-login-agent-cli-e2e-"));
let service;

beforeAll(async () => {
  service = await startServer({
    port: 0,
    dataDir: join(tmp, "data"),
    env: {
      ...process.env,
      NOVADESK_CONFIG_DIR: join(tmp, "novadesk-config"),
      NOVADESK_CLEAN_LOGIN_DATA: join(tmp, "data"),
      NOVADESK_CACHE_DIR: join(tmp, "novadesk-cache"),
    },
    pluginScanner: { get: () => ({ available: false, providers: [] }), warm() {} },
  });
  await service.prune();
});

afterAll(async () => {
  await service?.close();
  rmSync(tmp, { recursive: true, force: true });
});

// Asynchronous spawn is essential here: the service under test lives in this
// same process, so a synchronous spawn would block the event loop and the
// service could never answer the child's requests.
function cli(...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(root, "bin", "clean-login.mjs"), "--port", String(service.port), ...args],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), 15_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

test("the shipped binary drives the live service end to end", async () => {
  const digest = await cli("agent", "--raw");
  expect(digest.status).toBe(0);
  const body = JSON.parse(digest.stdout.trim());
  expect(body.version).toBe(pkgVersion);
  expect(body.service.port).toBe(service.port);
  expect(body.state.providers.length).toBeGreaterThan(0);
  expect(body.cli).toBe("bin/clean-login.mjs");

  const providers = await cli("providers", "--raw");
  expect(providers.status).toBe(0);
  expect(JSON.parse(providers.stdout.trim()).map((provider) => provider.id)).toContain("antigravity");

  const health = await cli("status", "--raw");
  expect(health.status).toBe(0);
  expect(JSON.parse(health.stdout.trim()).ok).toBe(true);

  const signin = await cli("signin", "status", "--raw");
  expect(signin.status).toBe(0);
  // No flow has run, so the route reports the idle object; the CLI passes it
  // through instead of inventing a different empty shape.
  expect(JSON.parse(signin.stdout.trim()).flow).toEqual({ state: "idle" });

  // Round-trip proxy add + delete and the targets list against the live server.
  const added = await cli("proxies", "add", "家宽01", "http", "127.0.0.1", "7102", "--raw");
  expect(added.status).toBe(0);
  const addedId = JSON.parse(added.stdout.trim()).proxy.id;
  expect(addedId).toBeTruthy();
  const removed = await cli("proxies", "delete", addedId, "--raw");
  expect(removed.status).toBe(0);
  expect(JSON.parse(removed.stdout.trim())).toEqual({ ok: true, id: addedId });

  const targets = await cli("proxies", "targets", "--raw");
  expect(targets.status).toBe(0);
  expect(Array.isArray(JSON.parse(targets.stdout.trim()).targets)).toBe(true);
});

test("version, --version and -v output the package version offline in plain text or JSON", async () => {
  for (const argv of [["version"], ["--version"], ["-v"]]) {
    const fake = fakeFetch({});
    const r = runner(fake);
    expect(await r.run(argv)).toBe(0);
    expect(r.out.join("")).toBe(`${pkgVersion}\n`);
    expect(r.err).toEqual([]);
    expect(fake.calls).toEqual([]);
  }
  for (const argv of [
    ["version", "--json"],
    ["--json", "version"],
    ["--version", "--json"],
    ["--json", "--version"],
    ["-v", "--json"],
  ]) {
    const fake = fakeFetch({});
    const r = runner(fake);
    expect(await r.run(argv)).toBe(0);
    expect(JSON.parse(r.out.join(""))).toEqual({ version: pkgVersion });
    expect(r.err).toEqual([]);
    expect(fake.calls).toEqual([]);
  }
  const rawFake = fakeFetch({});
  const rawRunner = runner(rawFake);
  expect(await rawRunner.run(["version", "--json", "--raw"])).toBe(0);
  expect(rawRunner.out.join("")).toBe(`${JSON.stringify({ version: pkgVersion })}\n`);
  expect(rawFake.calls).toEqual([]);

  const extraFake = fakeFetch({});
  await expect(runner(extraFake).run(["version", "extra"])).rejects.toMatchObject({
    code: "unexpected_arg",
  });
  expect(extraFake.calls).toEqual([]);

  expect(usage()).toContain("version [--json]");
  expect(usage()).toContain("--version, -v");
});

test("the shipped binary reports a bad command as a JSON error and exits 1", async () => {
  const result = await cli("nonsense");
  expect(result.status).toBe(1);
  const error = JSON.parse(result.stderr.trim());
  expect(error.error).toBe("bad_command");
  expect(error.message).toContain("nonsense");
});

test("the shipped binary handles version and --version in plain text and --json", async () => {
  const plain = await cli("version");
  expect(plain.status).toBe(0);
  expect(plain.stdout).toBe(`${pkgVersion}\n`);
  expect(plain.stderr).toBe("");

  const flagJson = await cli("--version", "--json");
  expect(flagJson.status).toBe(0);
  expect(JSON.parse(flagJson.stdout)).toEqual({ version: pkgVersion });
  expect(flagJson.stderr).toBe("");
});

test("native start parses --proxy, --account, --rotate, sends CLIENT_HEADER, and preserves userCode", async () => {
  expect(
    parseArgs(["native", "start", "--provider", "codex", "--account", "codex#1", "--rotate", "--raw"]),
  ).toEqual({
    positional: ["native", "start"],
    options: { provider: "codex", account: "codex#1", rotate: true, raw: true },
  });

  const flowPayload = {
    state: "waiting",
    agent: "codex",
    url: "https://auth.openai.com/device",
    code: "ABCD-1234",
    userCode: "ABCD-1234",
  };
  const fake = fakeFetch({
    "/api/native-signin": [{ flow: flowPayload, __status: 202 }, { flow: flowPayload }],
  });
  const r = runner(fake);
  await r.run([
    "native",
    "start",
    "--provider",
    "codex",
    "--proxy",
    "p-1",
    "--account",
    "codex#1",
    "--rotate",
    "--token",
    TOKEN,
  ]);
  expect(fake.calls[0].body).toEqual({
    agent: "codex",
    proxy: { mode: "proxy", proxyId: "p-1" },
    account: { key: "codex#1", rotate: true },
  });
  expect(fake.calls[0].headers[CLIENT_HEADER]).toBe("1");
  expect(stdout(r).flow).toEqual(flowPayload);
  expect(stdout(r).flow.userCode).toBe("ABCD-1234");

  const directFake = fakeFetch({
    "/api/native-signin": [{ flow: flowPayload, __status: 202 }, { flow: flowPayload }],
  });
  await runner(directFake).run(["native", "start", "--agent", "gemini", "--proxy", "direct", "--token", TOKEN]);
  expect(directFake.calls[0].body).toEqual({
    agent: "gemini",
    proxy: { mode: "direct" },
  });

  await expect(
    runner(fakeFetch({})).run(["native", "start", "--provider", "codex", "--rotate", "--token", TOKEN]),
  ).rejects.toMatchObject({ code: "missing_argument" });

  expect(usage()).toContain("--proxy ID|direct");
  expect(usage()).toContain("--account KEY");
  expect(usage()).toContain("--rotate");
});

test("accounts browser status supports explicit status subcommand alongside bare form", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  const slotKey = "workbuddy#ab12";
  const encoded = encodeURIComponent(slotKey);

  await r.run(["accounts", "browser", "status", "workbuddy", slotKey, ...args]);
  expect(fake.calls).toHaveLength(1);
  expect(`${fake.calls[0].method} ${fake.calls[0].path}`).toBe(
    `GET /api/accounts/workbuddy/${encoded}/browser`,
  );

  await expect(
    r.run(["accounts", "browser", "status", "workbuddy", slotKey, "extra", ...args]),
  ).rejects.toMatchObject({ code: "unexpected_arg" });
  expect(usage()).toContain("accounts browser status <provider> <key>");
});

test("accounts hosting get/status/enable/disable/run/cancel map to per-account hosting routes", async () => {
  const fake = fakeFetch({});
  const r = runner(fake);
  const args = ["--token", TOKEN];
  const slotKey = "codex#1";
  const encoded = encodeURIComponent(slotKey);

  await r.run(["accounts", "hosting", "get", "codex", slotKey, ...args]);
  await r.run(["accounts", "hosting", "status", "codex", slotKey, ...args]);
  await r.run(["accounts", "hosting", "enable", "codex", slotKey, ...args]);
  await r.run(["accounts", "hosting", "disable", "codex", slotKey, ...args]);
  await r.run(["accounts", "hosting", "run", "codex", slotKey, ...args]);
  await r.run(["accounts", "hosting", "cancel", "codex", slotKey, ...args]);

  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    `GET /api/accounts/codex/${encoded}/hosting`,
    `GET /api/accounts/codex/${encoded}/hosting`,
    `POST /api/accounts/codex/${encoded}/hosting`,
    `POST /api/accounts/codex/${encoded}/hosting`,
    `POST /api/accounts/codex/${encoded}/hosting/run`,
    `POST /api/accounts/codex/${encoded}/hosting/cancel`,
  ]);
  expect(fake.calls[2].body).toEqual({ enabled: true });
  expect(fake.calls[3].body).toEqual({ enabled: false });
  expect(fake.calls[4].body).toEqual({});
  expect(fake.calls[5].body).toEqual({});

  const before = fake.calls.length;
  await expect(r.run(["accounts", "hosting", "nonsense", "codex", slotKey, ...args])).rejects.toMatchObject({
    code: "bad_command",
  });
  await expect(r.run(["accounts", "hosting", "enable", "codex", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["accounts", "hosting", "get", "codex", slotKey, "extra", ...args])).rejects.toMatchObject({
    code: "unexpected_arg",
  });
  expect(fake.calls).toHaveLength(before);

  const help = usage();
  expect(help).toContain("accounts hosting get <provider> <key>");
  expect(help).toContain("accounts hosting enable <provider> <key>");
  expect(help).toContain("accounts hosting disable <provider> <key>");
  expect(help).toContain("accounts hosting run <provider> <key>");
  expect(help).toContain("accounts hosting cancel <provider> <key>");
});

test("check status, run [--proxy] [--wait] and cancel map to the check routes", async () => {
  const slotKey = "workbuddy#1";
  const encoded = encodeURIComponent(slotKey);
  const path = `/api/accounts/workbuddy/${encoded}/check`;
  const fake = fakeFetch({
    [path]: [
      { job: { provider: "workbuddy", key: slotKey, state: "idle" } },
      { ok: true, job: { provider: "workbuddy", key: slotKey, state: "checking" }, __status: 202 },
      { ok: true, job: { provider: "workbuddy", key: slotKey, state: "checking" }, __status: 202 },
      { job: { provider: "workbuddy", key: slotKey, state: "done" } },
    ],
  });
  const r = runner(fake);
  const args = ["--token", TOKEN];

  await r.run(["check", "status", "workbuddy", slotKey, "--wait", "2000", ...args]);
  await r.run(["check", "run", "workbuddy", slotKey, ...args]);
  await r.run(["check", "run", "workbuddy", slotKey, "--proxy", "p1", "--wait", "3000", ...args]);
  await r.run(["check", "cancel", "workbuddy", slotKey, ...args]);

  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
    `GET ${path}?wait=2000`,
    `POST ${path}`,
    `POST ${path}`,
    `GET ${path}?wait=3000`,
    `POST ${path}/cancel`,
  ]);
  expect(fake.calls[1].body).toEqual({});
  expect(fake.calls[2].body).toEqual({ proxyId: "p1" });
  expect(fake.calls[4].body).toEqual({});

  await expect(r.run(["check", "run", "workbuddy", slotKey, "--proxy", "", ...args])).rejects.toMatchObject({
    code: "missing_argument",
  });
  await expect(r.run(["check", "run", "workbuddy", slotKey, "extra", ...args])).rejects.toMatchObject({
    code: "unexpected_arg",
  });

  const help = usage();
  expect(help).toContain("check status <provider> <key> [--wait ms]");
  expect(help).toContain("check run <provider> <key> [--proxy ID] [--headed | --headless] [--wait ms]");
  expect(help).toContain("check cancel <provider> <key>");
});

test("signin start forwards --account and --rotate and rejects --rotate without --account", async () => {
  const fake = fakeFetch({
    "/api/signin": [
      { flowId: "f1", __status: 202 },
      { flow: { flowId: "f1", state: "waiting-login" } },
      { flowId: "f2", __status: 202 },
      { flow: { flowId: "f2", state: "waiting-login" } },
    ],
  });
  const r = runner(fake);
  const args = ["--token", TOKEN];

  await r.run(["signin", "start", "--provider", "workbuddy", "--account", "workbuddy#1", ...args]);
  expect(fake.calls[0].body).toEqual({
    provider: "workbuddy",
    account: { key: "workbuddy#1" },
  });

  await r.run([
    "signin",
    "start",
    "--provider",
    "workbuddy",
    "--account",
    "workbuddy#1",
    "--rotate",
    ...args,
  ]);
  expect(fake.calls[2].body).toEqual({
    provider: "workbuddy",
    account: { key: "workbuddy#1", rotate: true },
  });

  await expect(
    r.run(["signin", "start", "--provider", "workbuddy", "--rotate", ...args]),
  ).rejects.toMatchObject({ code: "missing_argument" });
});

test("proxies test-all probes every proxy sequentially, tolerates per-proxy errors, and sets exit code", async () => {
  const args = ["--token", TOKEN];

  // All pass -> exit 0.
  const allPass = fakeFetch({
    "/api/proxies": {
      proxies: [
        { id: "p1", name: "One" },
        { id: "p2", name: "Two" },
      ],
    },
    "/api/proxies/p1/test": { ok: true, result: { ok: true, latency: 20 } },
    "/api/proxies/p2/test": { ok: true, result: { ok: true, latency: 35 } },
  });
  const r1 = runner(allPass);
  expect(await r1.run(["proxies", "test-all", "--provider", "claude", ...args])).toBe(0);
  expect(allPass.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
    "GET /api/proxies",
    "POST /api/proxies/p1/test",
    "POST /api/proxies/p2/test",
  ]);
  expect(allPass.calls[1].body).toEqual({ provider: "claude" });
  expect(allPass.calls[2].body).toEqual({ provider: "claude" });
  expect(stdout(r1)).toEqual({
    total: 2,
    passed: 2,
    failed: 0,
    results: [
      { id: "p1", name: "One", ok: true, result: { ok: true, latency: 20 } },
      { id: "p2", name: "Two", ok: true, result: { ok: true, latency: 35 } },
    ],
  });

  // One returns ok: false, one throws CliError (404), one passes -> batch completes and returns exit 1.
  const mixed = fakeFetch({
    "/api/proxies": {
      proxies: [
        { id: "p1", name: "Dead" },
        { id: "p2", name: "Gone" },
        { id: "p3", name: "Alive" },
      ],
    },
    "/api/proxies/p1/test": { ok: false, result: { ok: false, errorCode: "timeout" } },
    "/api/proxies/p2/test": { __status: 404, error: "not_found", message: "Proxy not found." },
    "/api/proxies/p3/test": { ok: true, result: { ok: true, latency: 15 } },
  });
  const r2 = runner(mixed);
  expect(await r2.run(["proxies", "test-all", ...args])).toBe(1);
  expect(stdout(r2)).toEqual({
    total: 3,
    passed: 1,
    failed: 2,
    results: [
      { id: "p1", name: "Dead", ok: false, result: { ok: false, errorCode: "timeout" } },
      { id: "p2", name: "Gone", ok: false, error: "not_found", message: "Proxy not found.", status: 404 },
      { id: "p3", name: "Alive", ok: true, result: { ok: true, latency: 15 } },
    ],
  });

  // Empty proxy store -> exit 0.
  const empty = fakeFetch({ "/api/proxies": { proxies: [] } });
  const r3 = runner(empty);
  expect(await r3.run(["proxies", "test-all", ...args])).toBe(0);
  expect(stdout(r3)).toEqual({ total: 0, passed: 0, failed: 0, results: [] });

  expect(usage()).toContain("proxies test-all [--provider ID]");
});
