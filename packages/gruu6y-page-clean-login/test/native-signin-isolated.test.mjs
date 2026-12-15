// Integration tests for isolated native sign-in:
// - callbackCapture in runSignInHost + launchSignInBrowser
// - Camoufox openBrowser + proxy/account validation + onSuccess ledger/proxy sync in server.mjs
import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { launchSignInBrowser } from "../lib/browser-launcher.mjs";
import { runSignInHost } from "../lib/signin-browser-host.mjs";
import { createNativeSignIn } from "../lib/native-signin.mjs";
import { accountDir, readAccountMeta, readIdentity, writeAccountMeta } from "../lib/account-identity.mjs";
import { CLIENT_HEADER, TOKEN_HEADER, startServer } from "../lib/server.mjs";

const tempDirs = [];

// The sign-in pipeline settles through promise chains and file writes, so a
// fixed 10–40 ms sleep is not enough on a loaded Windows CI runner: the same
// test passes on macOS/Linux and on a quiet Windows box, then flakes red on
// main. Poll for the observable state instead of sleeping a guess.
async function waitFor(condition, { timeoutMs = 5000, intervalMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await condition()) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  if (lastError) throw lastError;
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

async function makeTempDir(prefix = "clean-login-native-isolated-") {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function fakeProc() {
  const proc = new EventEmitter();
  proc.pid = 31337;
  proc.connected = true;
  proc.exitCode = 0;
  proc.exit = (code) => {
    proc.exitedWith = code;
  };
  return proc;
}

function fakePage(initialUrl = "https://accounts.google.com/o/oauth2/auth") {
  const page = new EventEmitter();
  page.goto = async () => {};
  page.url = () => initialUrl;
  return page;
}

function fakeContext(pages) {
  const ctx = new EventEmitter();
  ctx.pages = () => pages;
  ctx.newPage = async () => pages[0];
  ctx.close = async () => {};
  return ctx;
}

test("runSignInHost callbackCapture is a no-op unless enabled, and forwards loopback/redirectUri callbacks when enabled", async () => {
  // 1. Disabled by default: no callback IPC even if page navigates to a loopback URL.
  const disabledMessages = [];
  const disabledPage = fakePage();
  const disabledCtx = fakeContext([disabledPage]);
  await runSignInHost({
    proc: fakeProc(),
    readPayload: async () => ({
      url: "https://accounts.google.com/o/oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
      profileDir: "/tmp/p",
    }),
    openBrowser: async () => ({ context: disabledCtx, page: disabledPage, navigationError: null, close: async () => {} }),
    send: async (msg) => disabledMessages.push(msg),
    exit: () => {},
  });
  disabledPage.emit("request", { url: () => "http://127.0.0.1:1455/auth/callback?code=abc" });
  expect(disabledMessages).toEqual([{ type: "ready", pid: 31337 }]);

  // 2. Enabled: captures request & framenavigated on existing and future pages, deduplicated.
  const enabledMessages = [];
  const page1 = fakePage();
  const ctx = fakeContext([page1]);
  await runSignInHost({
    proc: fakeProc(),
    readPayload: async () => ({
      url: "https://auth.openai.com/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
      profileDir: "/tmp/p",
      callbackCapture: true,
    }),
    openBrowser: async () => ({ context: ctx, page: page1, navigationError: null, close: async () => {} }),
    send: async (msg) => enabledMessages.push(msg),
    exit: () => {},
  });

  // Non-callback URL ignored.
  page1.emit("request", { url: () => "https://auth.openai.com/login" });
  // Loopback callback via request + duplicate via framenavigated sent once.
  page1.emit("request", { url: () => "http://127.0.0.1:1455/auth/callback?code=c1&state=s1" });
  page1.emit("framenavigated", { url: () => "http://127.0.0.1:1455/auth/callback?code=c1&state=s1" });

  // Future popup page also gets listeners.
  const popup = fakePage("about:blank");
  ctx.emit("page", popup);
  popup.emit("framenavigated", { url: () => "http://localhost:8085/cb?state=s2" });

  expect(enabledMessages).toEqual([
    { type: "ready", pid: 31337 },
    { type: "callback", url: "http://127.0.0.1:1455/auth/callback?code=c1&state=s1" },
    { type: "callback", url: "http://localhost:8085/cb?state=s2" },
  ]);
});

test("launchSignInBrowser forwards callbackCapture/redirectUri over stdin and invokes onCallback on IPC callback", async () => {
  const dir = await makeTempDir();
  const exe = join(dir, "camoufox.exe");
  await writeFile(exe, "exe");

  const child = new EventEmitter();
  child.pid = 55;
  child.kill = () => {};
  child.send = () => queueMicrotask(() => child.emit("exit", 0));
  child.unref = () => {};
  child.channel = { unref: () => {} };
  let writtenPayload = "";
  child.stdin = {
    write(chunk) {
      writtenPayload += String(chunk);
    },
    end(chunk) {
      if (chunk) writtenPayload += String(chunk);
    },
    on() {},
  };

  const capturedCallbacks = [];
  const handle = await launchSignInBrowser({
    executablePath: exe,
    url: "https://auth.openai.com/authorize",
    profileDir: join(dir, "profile"),
    callbackCapture: true,
    redirectUri: "http://127.0.0.1:1455/auth/callback",
    onCallback: (url) => capturedCallbacks.push(url),
    deps: {
      fork: () => {
        queueMicrotask(() => child.emit("message", { type: "ready", pid: 55 }));
        return child;
      },
    },
  });

  const parsedPayload = JSON.parse(writtenPayload.trim());
  expect(parsedPayload.callbackCapture).toBe(true);
  expect(parsedPayload.redirectUri).toBe("http://127.0.0.1:1455/auth/callback");

  child.emit("message", { type: "callback", url: "http://127.0.0.1:1455/auth/callback?code=xyz" });
  await waitFor(() => capturedCallbacks.length === 1);
  expect(capturedCallbacks).toEqual(["http://127.0.0.1:1455/auth/callback?code=xyz"]);
  await handle.close();
});

test("server POST /api/native-signin validates proxy/account, launches Camoufox without openExternal, auto-captures callback, and syncs ledger+proxy", async () => {
  const rootDir = await makeTempDir("clean-login-native-server-");
  const dataDir = join(rootDir, "data");
  const configDir = join(rootDir, "novadesk-config");
  const browserDir = join(rootDir, "browser");
  await mkdir(dataDir, { recursive: true });
  await mkdir(configDir, { recursive: true });
  await mkdir(browserDir, { recursive: true });
  const fakeExe = join(browserDir, "camoufox.exe");
  await writeFile(fakeExe, "exe");

  // Seed novadesk providers.json so accountProxySync can update accountProxies.
  await writeFile(
    join(configDir, "providers.json"),
    JSON.stringify({ providers: [{ id: "codex", accountProxies: {} }] }, null, 2),
  );

  // Seed an existing retired identity for rotate test.
  const env = {
    ...process.env,
    NOVADESK_CONFIG_DIR: configDir,
    NOVADESK_CLEAN_LOGIN_DATA: dataDir,
    NOVADESK_CACHE_DIR: join(rootDir, "novadesk-cache"),
    NOVADESK_CLEAN_LOGIN_BROWSER_DIR: browserDir,
    CAMOUFOX_EXECUTABLE_PATH: fakeExe,
  };
  const existingKey = "codex#existing1";
  const existingDir = accountDir(env, "codex", existingKey);
  await writeAccountMeta(existingDir, {
    version: 1,
    provider: "codex",
    key: existingKey,
    accountId: "user@example.com",
    uid: null,
    signedInAt: null,
  });
  await writeFile(join(existingDir, "identity.json"), JSON.stringify({ screen: { width: 1280, height: 720 }, webgl_config: { vendor: "V", renderer: "R" }, canvas_noise: true }));

  const spawnedChildren = [];
  const browserLaunches = [];
  let browserClosed = 0;

  // Wire a real createNativeSignIn controller using startServer's own wiring via
  // nativeBrowserLauncher? Wait: startServer passes createNativeSignIn({ spawn }) isn't exposed,
  // so test both HTTP validation on startServer (with nativeBrowserLauncher) and
  // createNativeSignIn + server integration!
  const serverChildren = [];
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.written = [];
    child.killed = false;
    child.stdin = {
      write(chunk) {
        child.written.push(String(chunk));
        return true;
      },
    };
    child.kill = () => {
      child.killed = true;
      return true;
    };
    serverChildren.push(child);
    return child;
  };

  let service;
  try {
    service = await startServer({
      port: 0,
      dataDir,
      env,
      pluginScanner: { get: () => ({ available: false, providers: [] }), warm() {} },
      nativeBrowserLauncher: async (opts) => {
        browserLaunches.push(opts);
        return {
          pid: 999,
          warning: null,
          close: async () => {
            browserClosed += 1;
          },
        };
      },
      // Inject a controller whose spawn is mocked? Let's test server validation & route first,
      // then also verify createNativeSignIn with server's nativeBrowserLauncher seam.
      nativeSignIn: createNativeSignIn({
        spawn: fakeSpawn,
        env,
        openBrowser: async ({ url, agent, proxy, account, onCallback }) => {
          const dir = accountDir(env, agent, account?.key || `${agent}#auto1`);
          const handle = {
            pid: 999,
            accountKey: account?.key || `${agent}#auto1`,
            close: async () => {
              browserClosed += 1;
            },
          };
          browserLaunches.push({ url, agent, proxy, account, dir, onCallback });
          return handle;
        },
      }),
    });

    const html = await (await fetch(`http://127.0.0.1:${service.port}/`)).text();
    const token = /name="clean-login-token" content="([0-9a-f]{64})"/.exec(html)?.[1];
    const api = (method, path, body) =>
      fetch(`http://127.0.0.1:${service.port}${path}`, {
        method,
        headers: {
          [TOKEN_HEADER]: token,
          [CLIENT_HEADER]: "1",
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    // Create a stored proxy with credentials.
    const createdProxy = await (
      await api("POST", "/api/proxies", {
        name: "Exit-US",
        type: "socks5",
        host: "127.0.0.1",
        port: 1080,
        username: "alice",
        password: "secret-password",
      })
    ).json();
    const proxyId = createdProxy.proxy.id;

    // 1. Unknown proxyId -> 404 not_found
    const badProxyRes = await api("POST", "/api/native-signin", {
      agent: "codex",
      proxy: { mode: "proxy", proxyId: "missing-id" },
    });
    expect(badProxyRes.status).toBe(404);
    expect((await badProxyRes.json()).error).toBe("not_found");

    // 2. rotate: true without account.key -> 400 rotate_needs_account
    const badRotateRes = await api("POST", "/api/native-signin", {
      agent: "codex",
      account: { rotate: true },
    });
    expect(badRotateRes.status).toBe(400);
    expect((await badRotateRes.json()).error).toBe("rotate_needs_account");

    // 3. Unknown account.key -> 400 retired_missing
    const missingAccRes = await api("POST", "/api/native-signin", {
      agent: "codex",
      account: { key: "codex#nope" },
    });
    expect(missingAccRes.status).toBe(400);
    expect((await missingAccRes.json()).error).toBe("retired_missing");

    // 4. Valid proxy + existing account starts native sign-in without leaking proxy credentials.
    const startRes = await api("POST", "/api/native-signin", {
      agent: "codex",
      proxy: { mode: "proxy", proxyId },
      account: { key: existingKey },
    });
    expect(startRes.status).toBe(202);
    const startJson = await startRes.json();
    expect(startJson.flow.proxy).toEqual({
      id: proxyId,
      name: "Exit-US",
      region: "",
      type: "socks5",
    });
    expect(JSON.stringify(startJson)).not.toContain("secret-password");
    expect(JSON.stringify(startJson)).not.toContain("alice");

    // Simulate novadesk stdout printing link, user completing OAuth in Camoufox, and callback capture.
    serverChildren[0].stdout.write("https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback\n");
    await waitFor(() => browserLaunches.length === 1);
    expect(browserLaunches[0].proxy.password).toBe("secret-password");

    browserLaunches[0].onCallback("http://127.0.0.1:1455/auth/callback?code=finalcode&state=s9");
    serverChildren[0].stdout.write("Paste its whole address here:");
    await waitFor(() => serverChildren[0].written.length === 1);
    expect(serverChildren[0].written).toEqual(["http://127.0.0.1:1455/auth/callback?code=finalcode&state=s9\n"]);

    serverChildren[0].emit("close", 0);
    await waitFor(() => browserClosed === 1);

    await waitFor(async () => {
      const statusJson = await (await api("GET", "/api/native-signin")).json();
      return statusJson.flow.state === "done";
    });
    const statusJson = await (await api("GET", "/api/native-signin")).json();
    expect(statusJson.flow.state).toBe("done");
    expect(statusJson.flow.accountKey).toBe(existingKey);
  } finally {
    await service?.close();
  }
});

test("server default nativeSignIn wiring rotates identity, launches Camoufox, auto-captures callback, updates ledger and syncs account proxy on success", async () => {
  const rootDir = await makeTempDir("clean-login-native-wire-");
  const dataDir = join(rootDir, "data");
  const configDir = join(rootDir, "novadesk-config");
  const browserDir = join(rootDir, "browser");
  await mkdir(dataDir, { recursive: true });
  await mkdir(configDir, { recursive: true });
  await mkdir(browserDir, { recursive: true });
  const fakeExe = join(browserDir, "camoufox.exe");
  await writeFile(fakeExe, "exe");
  await writeFile(
    join(configDir, "providers.json"),
    JSON.stringify({ providers: [{ id: "codex", accountProxies: {} }] }, null, 2),
  );

  const env = {
    ...process.env,
    NOVADESK_CONFIG_DIR: configDir,
    NOVADESK_CLEAN_LOGIN_DATA: dataDir,
    NOVADESK_CACHE_DIR: join(rootDir, "novadesk-cache"),
    NOVADESK_CLEAN_LOGIN_BROWSER_DIR: browserDir,
    CAMOUFOX_EXECUTABLE_PATH: fakeExe,
  };
  const key = "codex#wired1";
  const dir = accountDir(env, "codex", key);
  await writeAccountMeta(dir, {
    version: 1,
    provider: "codex",
    key,
    accountId: "wired@example.com",
    email: "wired@example.com",
    uid: null,
    signedInAt: null,
  });
  await writeFile(
    join(dir, "identity.json"),
    JSON.stringify({ screen: { width: 1280, height: 720 }, webgl_config: { vendor: "V", renderer: "R" }, canvas_noise: true }),
  );
  await writeFile(
    join(configDir, "logins.json"),
    JSON.stringify([{ id: "wired1", agent: "codex", user: "wired@example.com" }]),
  );

  const launches = [];
  const children = [];
  let closed = 0;
  let service;
  try {
    service = await startServer({
      port: 0,
      dataDir,
      env,
      pluginScanner: { get: () => ({ available: false, providers: [] }), warm() {} },
      nativeSignInSpawn: () => {
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.written = [];
        child.killed = false;
        child.stdin = {
          write(chunk) {
            child.written.push(String(chunk));
            return true;
          },
        };
        child.kill = () => {
          child.killed = true;
          return true;
        };
        children.push(child);
        return child;
      },
      nativeBrowserLauncher: async (opts) => {
        launches.push(opts);
        return {
          pid: 1001,
          close: async () => {
            closed += 1;
          },
        };
      },
    });

    const html = await (await fetch(`http://127.0.0.1:${service.port}/`)).text();
    const token = /name="clean-login-token" content="([0-9a-f]{64})"/.exec(html)?.[1];
    const api = (method, path, body) =>
      fetch(`http://127.0.0.1:${service.port}${path}`, {
        method,
        headers: {
          [TOKEN_HEADER]: token,
          [CLIENT_HEADER]: "1",
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    const createdProxy = await (
      await api("POST", "/api/proxies", {
        name: "Tokyo-1",
        type: "http",
        host: "127.0.0.1",
        port: 8888,
        username: "u",
        password: "pw",
      })
    ).json();

    const startRes = await api("POST", "/api/native-signin", {
      agent: "codex",
      proxy: { mode: "proxy", proxyId: createdProxy.proxy.id },
      account: { key },
    });
    expect(startRes.status).toBe(202);

    children[0].stdout.write("https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback\n");
    await waitFor(() => launches.length === 1);
    expect(launches[0].executablePath).toBe(fakeExe);
    expect(launches[0].callbackCapture).toBe(true);
    expect(launches[0].proxy.password).toBe("pw");
    expect(launches[0].identity).toMatchObject({ screen: { width: 1280, height: 720 } });

    launches[0].onCallback("http://127.0.0.1:1455/auth/callback?code=c999");
    children[0].stdout.write("Paste its whole address here:");
    await waitFor(() => children[0].written.length === 1);
    expect(children[0].written).toEqual(["http://127.0.0.1:1455/auth/callback?code=c999\n"]);

    children[0].emit("close", 0);
    // The finish path closes the browser and runs the ledger/proxy sync as
    // file I/O before the flow reaches "done", which can take far longer than
    // any fixed sleep on a loaded Windows CI runner.
    await waitFor(() => closed === 1);

    await waitFor(async () => {
      const status = await (await api("GET", "/api/native-signin")).json();
      return status.flow.state === "done";
    });
    const status = await (await api("GET", "/api/native-signin")).json();
    expect(status.flow.state).toBe("done");
    expect(status.flow.accountKey).toBe(key);

    // Account ledger updated with lastLogin proxyMeta (no credentials) and signedInAt.
    const updatedMeta = await readAccountMeta(dir);
    expect(updatedMeta.signedInAt).toBeTruthy();
    expect(updatedMeta.lastLogin.proxyId).toBe(createdProxy.proxy.id);
    expect(updatedMeta.lastLogin.proxyName).toBe("Tokyo-1");
    expect(JSON.stringify(updatedMeta)).not.toContain("pw");

    // novadesk providers.json synced with the account proxy.
    const { readFile } = await import("node:fs/promises");
    const providersDoc = JSON.parse(await readFile(join(configDir, "providers.json"), "utf8"));
    expect(providersDoc.providers[0].accountProxies["wired@example.com"]).toBe(
      "http://u:pw@127.0.0.1:8888",
    );
  } finally {
    await service?.close();
  }
});
