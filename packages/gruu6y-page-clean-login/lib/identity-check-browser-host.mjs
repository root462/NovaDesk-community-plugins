// The identity-check browser's host process.
//
// Forked by `launchIdentityCheckBrowser`; it reads its JSON payload from
// stdin. It opens the account's OWN pinned identity through the chosen exit
// using the same launch path as a sign-in (but headless, in a separate
// `check-profile/`), then polls the client-rendered page until who.1ms.dog
// prints a verdict. The raw page text is sent back as `{ type: "identity" }`;
// the parent parses it, so no verdict is invented inside the host.
//
// Lifecycle handlers (`disconnect` and `close`) are registered before launch so
// a parent death mid-launch never strands a Camoufox process. Post-launch work
// runs in a `try / finally` that always flushes IPC messages first and then
// closes the headless browser cleanly on verdict, error, timeout, or cancel.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openSignInBrowser } from "./browser-launcher.mjs";
import { checkTimeoutMs, waitForIdentityVerdict } from "./identity-check.mjs";

// The launch input arrives on stdin, not as a file path: it can carry a proxy
// credential, and a credential never belongs in a file inside the profile
// directory. The parent ends the stream after one JSON line.
async function readPayload(stdin = process.stdin) {
  const chunks = [];
  for await (const chunk of stdin) chunks.push(chunk);
  const line = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(line.trim() || "{}");
}

// Flush IPC messages via process.send's callback before closing or exiting so
// the parent reliably receives `identity` / `error` before observing `exit`.
function defaultSend(proc, message) {
  if (typeof proc?.send !== "function") return Promise.resolve();
  return new Promise((resolveSend) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveSend();
    };
    const timer = setTimeout(finish, 250);
    timer.unref?.();
    try {
      const sent = proc.send(message, finish);
      if (sent === false) finish();
    } catch {
      // The parent is gone; the process is about to exit anyway.
      finish();
    }
  });
}

function isDirectEntry(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const selfPath = resolve(fileURLToPath(metaUrl));
  const entryPath = resolve(argv1);
  return process.platform === "win32"
    ? selfPath.toLowerCase() === entryPath.toLowerCase()
    : selfPath === entryPath;
}

export async function runIdentityCheckHost({
  proc = process,
  readPayload: readInput = () => readPayload(proc.stdin),
  openBrowser = openSignInBrowser,
  waitForVerdict = waitForIdentityVerdict,
  send: sendFn,
  exit = (code) => proc.exit(code),
} = {}) {
  const send = sendFn ?? ((message) => defaultSend(proc, message));
  let handle = null;
  let launching = false;
  let closeRequested = false;
  let shutdownPromise = null;
  let exited = false;

  const finishExit = (code) => {
    if (exited) return;
    exited = true;
    exit(code);
  };

  const shutdown = (code = 0) => {
    closeRequested = true;
    if (!handle) {
      if (!launching) finishExit(code);
      return Promise.resolve();
    }
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        try {
          await handle.close?.();
        } catch {
          // Best-effort cleanup on exit.
        }
        finishExit(code);
      })();
    }
    return shutdownPromise;
  };

  // Register BEFORE reading stdin or launching Camoufox so parent death at any
  // point triggers immediate exit (pre-launch) or cleanup once open resolves.
  proc.on("message", (message) => {
    if (message?.type === "close") void shutdown(0);
  });
  proc.on("disconnect", () => {
    void shutdown(0);
  });

  if (typeof proc.send === "function" && proc.connected === false) {
    await shutdown(0);
    return;
  }

  let timeoutMs;
  let payload;
  try {
    payload = await readInput();
    if (closeRequested) {
      await shutdown(0);
      return;
    }
    timeoutMs =
      Number.isFinite(payload.timeoutMs) && payload.timeoutMs > 0
        ? Math.floor(payload.timeoutMs)
        : checkTimeoutMs(proc.env);
    launching = true;
    handle = await openBrowser(payload);
    launching = false;
  } catch (error) {
    launching = false;
    if (closeRequested) {
      finishExit(0);
      return;
    }
    await send({
      type: "error",
      code: typeof error?.code === "string" ? error.code : "launch_failed",
      status: Number.isFinite(error?.status) ? error.status : 502,
      message: String(error?.message ?? error),
    });
    proc.exitCode = 1;
    finishExit(1);
    return;
  }

  if (closeRequested) {
    await shutdown(0);
    return;
  }

  handle.context?.on?.("close", () => {
    if (!shutdownPromise) finishExit(0);
  });

  try {
    await send({ type: "ready", pid: proc.pid });
    if (closeRequested) return;

    const page = handle.page;
    if (!page) {
      await send({
        type: "error",
        code: "page_timeout",
        status: 504,
        message: "The identity-check browser opened no page.",
      });
      return;
    }

    let text;
    try {
      text = await waitForVerdict(page, { timeoutMs, headless: payload.headless });
    } catch (error) {
      if (closeRequested) return;
      // Only a deliberate diagnosis keeps its code across IPC; every other
      // polling failure collapses into the generic page_timeout so the parent
      // never has to trust an arbitrary string.
      const diagnosed = error?.code === "headless_detected";
      await send({
        type: "error",
        code: diagnosed ? "headless_detected" : "page_timeout",
        status: Number.isFinite(error?.status) ? error.status : diagnosed ? 502 : 504,
        message: String(error?.message ?? error),
      });
      return;
    }
    if (closeRequested) return;
    if (!text) {
      await send({
        type: "error",
        code: "page_timeout",
        status: 504,
        message: "The identity page did not return a verdict in time.",
      });
      return;
    }
    await send({ type: "identity", text });
  } finally {
    await shutdown(0);
  }
}

if (import.meta.main || isDirectEntry(import.meta.url)) {
  runIdentityCheckHost();
}
