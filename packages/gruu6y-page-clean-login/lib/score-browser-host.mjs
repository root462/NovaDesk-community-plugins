// The scoring browser's host process.
//
// Forked by `launchScoreBrowser`; it reads its JSON payload from stdin. It
// imports the browser stack (through `openSignInBrowser`, the same launch path
// the sign-in flow uses), opens the persistent scoring profile at the score
// page, then polls the client-rendered DOM until the trust score appears and
// sends `{ type: "score", score, label, ip }` back.
//
// Lifecycle handlers (`disconnect` and `close`) are registered before launch so
// a parent death mid-launch never strands a Camoufox process. On any failure
// (`!page`, polling exception, timeout) the browser is closed immediately; on
// success, the headed window intentionally stays open for the user to inspect
// until closed, cancelled by the parent, or the IPC channel drops.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { navigationWarning, openSignInBrowser } from "./browser-launcher.mjs";
import { scoreTimeoutMs, waitForTrustScore } from "./proxy-score.mjs";

// The launch input arrives on stdin, not as a file path: it can carry a proxy
// credential, and a credential never belongs in a file inside the profile
// directory. The parent ends the stream after one JSON line.
async function readPayload(stdin = process.stdin) {
  const chunks = [];
  for await (const chunk of stdin) chunks.push(chunk);
  const line = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(line.trim() || "{}");
}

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

export async function runScoreHost({
  proc = process,
  readPayload: readInput = () => readPayload(proc.stdin),
  openBrowser = openSignInBrowser,
  waitForScore = waitForTrustScore,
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
  try {
    const payload = await readInput();
    if (closeRequested) {
      await shutdown(0);
      return;
    }
    timeoutMs =
      Number.isFinite(payload.timeoutMs) && payload.timeoutMs > 0
        ? Math.floor(payload.timeoutMs)
        : scoreTimeoutMs(proc.env);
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

  let keepOpen = false;
  try {
    const warning = navigationWarning(handle?.navigationError);
    await send({ type: "ready", pid: proc.pid, ...(warning ? { warning } : {}) });
    if (closeRequested) return;

    const page = handle.page;
    if (!page) {
      await send({
        type: "error",
        code: "page_timeout",
        status: 504,
        message: "The scoring browser opened no page.",
      });
      return;
    }

    let result;
    try {
      result = await waitForScore(page, { timeoutMs });
    } catch (error) {
      if (!closeRequested) {
        await send({
          type: "error",
          code: "page_timeout",
          status: Number.isFinite(error?.status) ? error.status : 504,
          message: String(error?.message ?? error),
        });
      }
      return;
    }
    if (closeRequested) return;
    if (!result) {
      await send({
        type: "error",
        code: "page_timeout",
        status: 504,
        message: "The trust score page did not return a score in time.",
      });
      return;
    }
    await send({ type: "score", score: result.score, label: result.label, ip: result.ip });
    // Stop polling, but keep the window open for the user on success; the
    // parent closes it (or the channel drops and shutdown runs).
    if (!closeRequested) keepOpen = true;
  } finally {
    if (!keepOpen) await shutdown(0);
  }
}

if (import.meta.main || isDirectEntry(import.meta.url)) {
  runScoreHost();
}
