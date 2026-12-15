// Lifecycle tests for all three forked browser hosts:
//   - lib/identity-check-browser-host.mjs
//   - lib/score-browser-host.mjs
//   - lib/signin-browser-host.mjs
//
// Unit tests inject fake EventEmitter processes and browser handles to cover
// every disconnect, launch-error, !page, polling-throw, timeout, and verdict
// ordering edge case deterministically. Subprocess integration tests fork the
// real host scripts inside isolated temp directories (never launching a real
// browser or touching ~/.config/novadesk).

import { afterEach, expect, test } from "bun:test";
import { fork } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runIdentityCheckHost } from "../lib/identity-check-browser-host.mjs";
import { runScoreHost } from "../lib/score-browser-host.mjs";
import { runSignInHost } from "../lib/signin-browser-host.mjs";

const LIB_DIR = fileURLToPath(new URL("../lib/", import.meta.url));
const IDENTITY_HOST_PATH = join(LIB_DIR, "identity-check-browser-host.mjs");
const SCORE_HOST_PATH = join(LIB_DIR, "score-browser-host.mjs");
const SIGNIN_HOST_PATH = join(LIB_DIR, "signin-browser-host.mjs");

const tempDirs = [];
const liveChildren = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "clean-login-browser-hosts-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const child of liveChildren.splice(0)) {
    try {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    } catch {
      // Already exited.
    }
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}

function makeFakeProc({ connected = true, env = {} } = {}) {
  const proc = new EventEmitter();
  proc.pid = 4242;
  proc.env = env;
  proc.connected = connected;
  proc.exitCode = undefined;
  proc.send = () => true;
  return proc;
}

function makeFakeHandle({ page = { id: "page" }, navigationError = null, onClose } = {}) {
  const context = new EventEmitter();
  let closeCount = 0;
  return {
    page,
    context,
    navigationError,
    get closeCount() {
      return closeCount;
    },
    async close() {
      closeCount += 1;
      await onClose?.();
    },
  };
}

// ---------- identity-check-browser-host unit tests ----------

test("identity-check host exits immediately on pre-launch disconnect without launching browser", async () => {
  const proc = makeFakeProc();
  const stdinDeferred = deferred();
  const exits = [];
  const messages = [];
  let opened = 0;

  const done = runIdentityCheckHost({
    proc,
    readPayload: () => stdinDeferred.promise,
    openBrowser: async () => {
      opened += 1;
      return makeFakeHandle();
    },
    send: async (msg) => {
      messages.push(msg);
    },
    exit: (code) => {
      exits.push(code);
    },
  });

  proc.emit("disconnect");
  expect(exits).toEqual([0]);

  // Even if stdin settles afterwards, openBrowser is never invoked.
  stdinDeferred.resolve({ url: "https://who.1ms.dog/zh-cn/" });
  await done;
  expect(opened).toBe(0);
  expect(messages).toEqual([]);
  expect(exits).toEqual([0]);
});

test("identity-check host cleans up handle immediately on mid-launch disconnect", async () => {
  const proc = makeFakeProc();
  const launch = deferred();
  const handle = makeFakeHandle();
  const exits = [];
  const messages = [];

  const done = runIdentityCheckHost({
    proc,
    readPayload: async () => ({ timeoutMs: 5000 }),
    openBrowser: () => launch.promise,
    send: async (msg) => {
      messages.push(msg);
    },
    exit: (code) => {
      exits.push(code);
    },
  });

  await Bun.sleep(0);
  proc.emit("disconnect");
  // Still launching: wait for openBrowser to settle so Camoufox isn't orphaned.
  expect(exits).toEqual([]);
  expect(handle.closeCount).toBe(0);

  launch.resolve(handle);
  await done;
  expect(handle.closeCount).toBe(1);
  expect(messages).toEqual([]);
  expect(exits).toEqual([0]);
});

test("identity-check host includes error.status in launch IPC error messages", async () => {
  const proc = makeFakeProc();
  const messages = [];
  const exits = [];

  await runIdentityCheckHost({
    proc,
    readPayload: async () => ({}),
    openBrowser: async () => {
      const err = new Error("impit registry down");
      err.code = "impit_registry_unreachable";
      err.status = 503;
      throw err;
    },
    send: async (msg) => {
      messages.push(msg);
    },
    exit: (code) => {
      exits.push(code);
    },
  });

  expect(messages).toEqual([
    {
      type: "error",
      code: "impit_registry_unreachable",
      status: 503,
      message: "impit registry down",
    },
  ]);
  expect(proc.exitCode).toBe(1);
  expect(exits).toEqual([1]);
});

test("identity-check host closes browser on !page, polling throw, and polling timeout", async () => {
  // 1. !page
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle({ page: null });
    const messages = [];
    const exits = [];
    await runIdentityCheckHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages).toEqual([
      { type: "ready", pid: 4242 },
      {
        type: "error",
        code: "page_timeout",
        status: 504,
        message: "The identity-check browser opened no page.",
      },
    ]);
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }

  // 2. waitForVerdict throws
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle();
    const messages = [];
    const exits = [];
    await runIdentityCheckHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      waitForVerdict: async () => {
        const err = new Error("target crashed");
        err.status = 502;
        throw err;
      },
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages).toEqual([
      { type: "ready", pid: 4242 },
      { type: "error", code: "page_timeout", status: 502, message: "target crashed" },
    ]);
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }

  // 3. waitForVerdict returns null (timeout)
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle();
    const messages = [];
    const exits = [];
    await runIdentityCheckHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      waitForVerdict: async () => null,
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages).toEqual([
      { type: "ready", pid: 4242 },
      {
        type: "error",
        code: "page_timeout",
        status: 504,
        message: "The identity page did not return a verdict in time.",
      },
    ]);
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }
});

test("identity-check host flushes identity verdict before closing handle and exiting", async () => {
  const proc = makeFakeProc();
  const events = [];
  const handle = makeFakeHandle({
    onClose: async () => {
      events.push("handle.close");
    },
  });

  await runIdentityCheckHost({
    proc,
    readPayload: async () => ({ timeoutMs: 1000 }),
    openBrowser: async () => handle,
    waitForVerdict: async () => "网站眼中的你\n评分 B",
    send: async (msg) => {
      // Simulate async IPC flush latency to ensure close/exit await it.
      await Bun.sleep(5);
      events.push(`send:${msg.type}`);
    },
    exit: (code) => {
      events.push(`exit:${code}`);
    },
  });

  expect(events).toEqual(["send:ready", "send:identity", "handle.close", "exit:0"]);
  expect(handle.closeCount).toBe(1);
});

test("identity-check host forwards payload.headless into waitForVerdict", async () => {
  const proc = makeFakeProc();
  const handle = makeFakeHandle();
  const verdictCalls = [];
  await runIdentityCheckHost({
    proc,
    readPayload: async () => ({ timeoutMs: 1000, headless: false }),
    openBrowser: async () => handle,
    waitForVerdict: async (page, options) => {
      verdictCalls.push(options);
      return "网站眼中的你\n评分 B";
    },
    send: async () => {},
    exit: () => {},
  });
  expect(verdictCalls).toHaveLength(1);
  expect(verdictCalls[0]).toMatchObject({ timeoutMs: 1000, headless: false });
});

test("identity-check host passes through headless_detected but keeps other throws as page_timeout", async () => {
  // 1. headless_detected keeps its code and status across IPC.
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle();
    const messages = [];
    const exits = [];
    await runIdentityCheckHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000, headless: true }),
      openBrowser: async () => handle,
      waitForVerdict: async () => {
        const err = new Error("The identity page detected a headless browser.");
        err.code = "headless_detected";
        err.status = 502;
        throw err;
      },
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages).toEqual([
      { type: "ready", pid: 4242 },
      {
        type: "error",
        code: "headless_detected",
        status: 502,
        message: "The identity page detected a headless browser.",
      },
    ]);
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }

  // 2. An undiagnosed throw still collapses to page_timeout.
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle();
    const messages = [];
    await runIdentityCheckHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      waitForVerdict: async () => {
        const err = new Error("target crashed");
        err.code = "something_unexpected";
        err.status = 502;
        throw err;
      },
      send: async (msg) => messages.push(msg),
      exit: () => {},
    });
    expect(messages[1]).toEqual({
      type: "error",
      code: "page_timeout",
      status: 502,
      message: "target crashed",
    });
  }
});

// ---------- score-browser-host unit tests ----------

test("score host exits on pre-launch disconnect and cleans up on mid-launch disconnect", async () => {
  // Pre-launch disconnect
  {
    const proc = makeFakeProc();
    const stdin = deferred();
    const exits = [];
    let opened = 0;
    const done = runScoreHost({
      proc,
      readPayload: () => stdin.promise,
      openBrowser: async () => {
        opened += 1;
        return makeFakeHandle();
      },
      send: async () => {},
      exit: (code) => exits.push(code),
    });
    proc.emit("disconnect");
    expect(exits).toEqual([0]);
    stdin.resolve({});
    await done;
    expect(opened).toBe(0);
  }

  // Mid-launch disconnect
  {
    const proc = makeFakeProc();
    const launch = deferred();
    const handle = makeFakeHandle();
    const messages = [];
    const exits = [];
    const done = runScoreHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: () => launch.promise,
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    await Bun.sleep(0);
    proc.emit("disconnect");
    expect(exits).toEqual([]);
    launch.resolve(handle);
    await done;
    expect(handle.closeCount).toBe(1);
    expect(messages).toEqual([]);
    expect(exits).toEqual([0]);
  }
});

test("score host closes browser on !page, waitForScore throw, and timeout", async () => {
  // 1. !page
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle({ page: null });
    const messages = [];
    const exits = [];
    await runScoreHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages[1]).toMatchObject({ type: "error", code: "page_timeout", status: 504 });
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }

  // 2. waitForScore throws
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle();
    const messages = [];
    const exits = [];
    await runScoreHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      waitForScore: async () => {
        throw new Error("page closed unexpectedly");
      },
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages[1]).toEqual({
      type: "error",
      code: "page_timeout",
      status: 504,
      message: "page closed unexpectedly",
    });
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }

  // 3. waitForScore returns null (timeout)
  {
    const proc = makeFakeProc();
    const handle = makeFakeHandle();
    const messages = [];
    const exits = [];
    await runScoreHost({
      proc,
      readPayload: async () => ({ timeoutMs: 1000 }),
      openBrowser: async () => handle,
      waitForScore: async () => null,
      send: async (msg) => messages.push(msg),
      exit: (code) => exits.push(code),
    });
    expect(messages[1]).toMatchObject({ type: "error", code: "page_timeout", status: 504 });
    expect(handle.closeCount).toBe(1);
    expect(exits).toEqual([0]);
  }
});

test("score host keeps headed window open on success until parent closes or disconnects", async () => {
  const proc = makeFakeProc();
  const handle = makeFakeHandle();
  const messages = [];
  const exits = [];

  await runScoreHost({
    proc,
    readPayload: async () => ({ timeoutMs: 1000 }),
    openBrowser: async () => handle,
    waitForScore: async () => ({ score: 92, label: "优异", ip: "203.0.113.7" }),
    send: async (msg) => messages.push(msg),
    exit: (code) => exits.push(code),
  });

  expect(messages).toEqual([
    { type: "ready", pid: 4242 },
    { type: "score", score: 92, label: "优异", ip: "203.0.113.7" },
  ]);
  // Headed UX preserved: browser remains open after score is reported.
  expect(handle.closeCount).toBe(0);
  expect(exits).toEqual([]);

  // Parent disconnect closes the browser and exits cleanly.
  proc.emit("disconnect");
  await Bun.sleep(0);
  expect(handle.closeCount).toBe(1);
  expect(exits).toEqual([0]);
});

// ---------- signin-browser-host unit tests ----------

test("signin host exits immediately on pre-launch disconnect without launching browser", async () => {
  const proc = makeFakeProc();
  const stdin = deferred();
  const exits = [];
  let opened = 0;

  const done = runSignInHost({
    proc,
    readPayload: () => stdin.promise,
    openBrowser: async () => {
      opened += 1;
      return makeFakeHandle();
    },
    send: async () => {},
    exit: (code) => exits.push(code),
  });

  proc.emit("disconnect");
  expect(exits).toEqual([0]);
  stdin.resolve({});
  await done;
  expect(opened).toBe(0);
});

test("signin host cleans up handle immediately on mid-launch disconnect", async () => {
  const proc = makeFakeProc();
  const launch = deferred();
  const handle = makeFakeHandle();
  const messages = [];
  const exits = [];

  const done = runSignInHost({
    proc,
    readPayload: async () => ({ url: "https://example.test" }),
    openBrowser: () => launch.promise,
    send: async (msg) => messages.push(msg),
    exit: (code) => exits.push(code),
  });

  await Bun.sleep(0);
  proc.emit("disconnect");
  expect(exits).toEqual([]);

  launch.resolve(handle);
  await done;
  expect(handle.closeCount).toBe(1);
  expect(messages).toEqual([]);
  expect(exits).toEqual([0]);
});

test("signin host stays open after ready and closes cleanly on close message", async () => {
  const proc = makeFakeProc();
  const handle = makeFakeHandle();
  const messages = [];
  const exits = [];

  await runSignInHost({
    proc,
    readPayload: async () => ({ url: "https://example.test" }),
    openBrowser: async () => handle,
    send: async (msg) => messages.push(msg),
    exit: (code) => exits.push(code),
  });

  expect(messages).toEqual([{ type: "ready", pid: 4242 }]);
  expect(handle.closeCount).toBe(0);
  expect(exits).toEqual([]);

  proc.emit("message", { type: "close" });
  await Bun.sleep(0);
  expect(handle.closeCount).toBe(1);
  expect(exits).toEqual([0]);
});

// ---------- real child_process.fork() integration tests ----------

function waitForExit(child, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error(`host process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

for (const [label, hostPath] of [
  ["identity-check-browser-host", IDENTITY_HOST_PATH],
  ["score-browser-host", SCORE_HOST_PATH],
  ["signin-browser-host", SIGNIN_HOST_PATH],
]) {
  test(`real forked ${label} exits 0 on parent disconnect before launch`, async () => {
    const dir = await makeTempDir();
    const env = {
      ...process.env,
      NOVADESK_CONFIG_DIR: join(dir, "config"),
      NOVADESK_CLEAN_LOGIN_DATA: join(dir, "data"),
    };
    const child = fork(hostPath, [], {
      execPath: process.execPath,
      stdio: ["pipe", "pipe", "pipe", "ipc"],
      env,
    });
    liveChildren.push(child);

    // Keep stdin open so the host is still pre-launch, then sever IPC.
    await Bun.sleep(150);
    child.disconnect();

    const exit = await waitForExit(child, 5000);
    expect(exit.code).toBe(0);
  });
}

for (const [label, hostPath, url] of [
  ["identity-check-browser-host", IDENTITY_HOST_PATH, "https://who.1ms.dog/zh-cn/"],
  ["score-browser-host", SCORE_HOST_PATH, "https://ip.net.coffee/claude/"],
  ["signin-browser-host", SIGNIN_HOST_PATH, "https://example.test/"],
]) {
  test(`real forked ${label} sends IPC error with status 503 and exits 1 on missing executable`, async () => {
    const dir = await makeTempDir();
    const env = {
      ...process.env,
      NOVADESK_CONFIG_DIR: join(dir, "config"),
      NOVADESK_CLEAN_LOGIN_DATA: join(dir, "data"),
    };
    const child = fork(hostPath, [], {
      execPath: process.execPath,
      stdio: ["pipe", "pipe", "pipe", "ipc"],
      env,
    });
    liveChildren.push(child);

    const messages = [];
    child.on("message", (msg) => messages.push(msg));
    child.stdin.end(
      `${JSON.stringify({
        executablePath: join(dir, "no-such-camoufox-binary"),
        url,
        profileDir: join(dir, "profile"),
      })}\n`,
    );

    const exit = await waitForExit(child, 5000);
    expect(exit.code).toBe(1);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      type: "error",
      code: "executable_missing",
      status: 503,
    });
  });
}
