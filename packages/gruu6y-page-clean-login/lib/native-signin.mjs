// Sign-in for a provider novadesk signs in itself.
//
// A provider that is a built-in of novadesk (antigravity, codex, claude, grok…)
// has no plugin to scan, so this plugin cannot instantiate its `authorize()`.
// novadesk also gives a page plugin no way to start a sign-in: a page's frame is
// sandboxed with `connect-src 'none'`, its reads are kept to `usage:summary`
// and `providers:list`, and `noFramedAPI` turns away every `/api/` request a
// frame sends. So the only door is novadesk's own command line, which the docs
// describe as the same steps the window takes (`novadesk accounts add <agent>`,
// `addAccount` in internal/cli/accounts_cli.go).
//
// That command prints the sign-in link instead of opening it whenever
// Settings › Privacy › Sign-in pages is off (`SignInLinkOnly`), which is
// exactly the setting a fingerprint-browser user keeps. This module drives it:
// it answers the risk prompt, reads the link and the device code out of the
// output, hands the link to the caller (which opens it in the account's own
// isolated browser and through the account's proxy), and passes back what the
// user pastes when the callback cannot reach this machine.

import { spawn as spawnChild } from "node:child_process";
import { killChild } from "./browser-launcher.mjs";
import { novadeskCli } from "./novadesk-cli.mjs";
import { isAllowedSignInUrl } from "./open-external.mjs";

export { isAllowedSignInUrl as isSignInUrl, novadeskCli };

export const NATIVE_SIGNIN_STATES = Object.freeze([
  "starting",
  "waiting",
  "paste-required",
  "done",
  "error",
  "cancelled",
]);

const TERMINAL = new Set(["done", "error", "cancelled"]);

// novadesk's output is rendered with colour when it has a terminal; a piped
// child usually gets none, but the escape codes are stripped anyway so the
// parsers below never depend on that.
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

const URL_LINE = /https?:\/\/[^\s"'<>]+/g;
const CODE_LINE =
  /\b(?:(?:confirm|enter)\s+the\s+code\s+|(?:user|one-time)\s+code(?::\s*|\s+))([A-Z0-9][A-Z0-9-]{2,})\b/i;
const RISK_PROMPT = /sign in anyway\?\s*\[y\/N\]/i;
const PASTE_CODE = /paste the code the page shows here/i;
const PASTE_CALLBACK = /paste its whole address here/i;
const PASTE_ANY = /paste (?:its whole address|the code)/i;
const INSTALLING = /^installing /i;
const UNSUPPORTED_ACCOUNT = /only .* can be added and switched/i;
const PROXY_ENV_LINE = /^\s*(?:https?|all)_proxy\s*=/i;
const TIMED_OUT = /timed out|didn't finish/i;

export class NativeSignInError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = "NativeSignInError";
    this.code = code;
    this.status = status;
  }
}

export function stripAnsi(text) {
  return String(text ?? "").replace(ANSI, "");
}

// The agent id reaches an argument list, so it is held to the shape novadesk's
// own agent ids have: a lowercase slug. Anything else is refused before a
// process is started.
export function normalizeAgent(value) {
  const agent = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(agent) ? agent : null;
}

// One line of `novadesk accounts add` output, read for what the flow needs.
// Everything else is kept for the error text and nothing more.
export function readNativeLine(raw) {
  const line = stripAnsi(raw).replace(/\r$/, "");
  if (!line.trim()) return null;
  if (RISK_PROMPT.test(line)) return { kind: "risk" };
  if (PASTE_CODE.test(line)) return { kind: "paste", what: "code" };
  if (PASTE_CALLBACK.test(line)) return { kind: "paste", what: "callback" };
  if (PASTE_ANY.test(line)) return { kind: "paste", what: "callback" };
  if (INSTALLING.test(line.trim())) return { kind: "installing", text: line.trim() };
  if (UNSUPPORTED_ACCOUNT.test(line)) return { kind: "failed", text: line.trim() };
  const code = line.match(CODE_LINE);
  if (!PROXY_ENV_LINE.test(line)) {
    for (const m of line.matchAll(URL_LINE)) {
      if (isAllowedSignInUrl(m[0])) {
        return { kind: "url", url: m[0], code: code ? code[1] : "" };
      }
    }
  }
  if (code) return { kind: "code", code: code[1] };
  if (TIMED_OUT.test(line)) return { kind: "failed", text: line.trim() };
  return null;
}

function safeProxyMeta(meta) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
  return {
    id: typeof meta.id === "string" ? meta.id : null,
    name: typeof meta.name === "string" ? meta.name : "",
    region: typeof meta.region === "string" ? meta.region : "",
    type: typeof meta.type === "string" ? meta.type : null,
  };
}

function safeAccountOption(account) {
  if (!account || typeof account !== "object" || Array.isArray(account)) return null;
  const key = typeof account.key === "string" && account.key.trim() ? account.key.trim() : "";
  if (!key) return null;
  return {
    key,
    ...(account.rotate === true ? { rotate: true } : {}),
  };
}

function isLoopbackCallbackHost(hostname) {
  const host = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function isCapturedCallbackUrl(candidate, authUrl) {
  if (typeof candidate !== "string" || !candidate || candidate.length > 8192) return false;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (authUrl && parsed.href === authUrl) return false;
  const hasOAuthParam = parsed.searchParams.has("code") || parsed.searchParams.has("state");
  if (isLoopbackCallbackHost(parsed.hostname) && hasOAuthParam) return true;
  if (authUrl) {
    try {
      const redirectRaw = new URL(authUrl).searchParams.get("redirect_uri");
      if (redirectRaw) {
        const redirect = new URL(redirectRaw);
        if (
          parsed.origin === redirect.origin &&
          parsed.pathname === redirect.pathname &&
          (hasOAuthParam || parsed.searchParams.has("error") || parsed.search.length > 1)
        ) {
          return true;
        }
      }
    } catch {
      // Ignore malformed authUrl or redirect_uri.
    }
  }
  return false;
}

function publicState(flow) {
  return {
    state: flow.state,
    agent: flow.agent,
    url: flow.url,
    code: flow.code,
    userCode: flow.code,
    paste: flow.paste,
    risk: Boolean(flow.risk),
    installing: flow.installing || "",
    proxy: flow.proxyMeta ?? null,
    accountKey: flow.accountKey ?? null,
    warning: flow.warning ?? null,
    error: flow.error,
    startedAt: flow.startedAt,
    finishedAt: flow.finishedAt,
  };
}

// `spawn` and `now` are injectable so the tests never start a real novadesk.
export function createNativeSignIn({
  env = process.env,
  spawn = spawnChild,
  now = Date.now,
  cli = novadeskCli(env),
  openUrl = null,
  openBrowser = null,
  onSuccess = null,
  killChild: killChildOpt = null,
  timeoutMs = 16 * 60 * 1000,
} = {}) {
  let current = null;

  function killFlowChild(flow) {
    const child = flow?.child;
    if (!child) return;
    if (typeof killChildOpt === "function") {
      try {
        killChildOpt(child);
      } catch {
        // Best-effort cleanup.
      }
      return;
    }
    if (spawn === spawnChild) {
      killChild(child);
      return;
    }
    try {
      child.kill?.();
    } catch {
      // Already gone.
    }
  }

  async function closeFlowBrowser(flow) {
    const browser = flow?.browser;
    if (!browser) return;
    flow.browser = null;
    try {
      await browser.close?.();
    } catch {
      // Best-effort cleanup.
    }
  }

  function fail(flow, message) {
    if (!flow || TERMINAL.has(flow.state)) return;
    flow.state = "error";
    flow.error = message;
    flow.finishedAt = now();
    flow.timer && clearTimeout(flow.timer);
    flow.timer = null;
    killFlowChild(flow);
    void closeFlowBrowser(flow);
  }

  function finish(flow) {
    if (!flow || TERMINAL.has(flow.state)) return;
    flow.state = "done";
    flow.finishedAt = now();
    flow.timer && clearTimeout(flow.timer);
    flow.timer = null;
  }

  function submitCapturedCallback(flow) {
    if (!flow || TERMINAL.has(flow.state) || flow.callbackSubmitted || !flow.capturedCallback) {
      return false;
    }
    if (flow.child?.stdin?.writable === false) return false;
    flow.callbackSubmitted = true;
    try {
      flow.child.stdin.write(`${flow.capturedCallback}\n`);
    } catch {
      flow.callbackSubmitted = false;
      return false;
    }
    flow.paste = "";
    flow.state = "waiting";
    return true;
  }

  function handleCapturedCallback(flow, callbackUrl) {
    if (!flow || TERMINAL.has(flow.state)) return;
    if (!isCapturedCallbackUrl(callbackUrl, flow.url)) return;
    if (!flow.capturedCallback) flow.capturedCallback = callbackUrl;
    if (flow.state === "paste-required" && flow.paste !== "code" && !flow.callbackSubmitted) {
      submitCapturedCallback(flow);
    }
  }

  function onLine(flow, raw) {
    flow.output.push(raw);
    if (flow.output.length > 200) flow.output.shift();
    const read = readNativeLine(raw);
    if (!read) return;
    switch (read.kind) {
      case "risk":
        // The risk note (antigravity, claude, workbuddy) is answered yes: the
        // user pressed this provider's own add entry, so the sign-in is what
        // they asked for. The note is carried to the page instead of being
        // silently swallowed.
        if (flow.riskAnswered) return;
        flow.riskAnswered = true;
        flow.risk = true;
        flow.child?.stdin?.write?.("y\n");
        return;
      case "url":
        if (!flow.url) {
          flow.url = read.url;
          if (read.code) flow.code = read.code;
          flow.state = "waiting";
          if (typeof openUrl === "function") {
            Promise.resolve()
              .then(() => openUrl(read.url, flow))
              .catch((error) => fail(flow, String(error?.message || error)));
          } else if (typeof openBrowser === "function") {
            const launchSeq = ++flow.browserSeq;
            flow.openingBrowser = true;
            Promise.resolve()
              .then(() =>
                openBrowser({
                  url: read.url,
                  agent: flow.agent,
                  proxy: flow.proxy,
                  proxyMeta: flow.proxyMeta,
                  account: flow.account,
                  onCallback: (callbackUrl) => handleCapturedCallback(flow, callbackUrl),
                }),
              )
              .then(
                (browser) => {
                  flow.openingBrowser = false;
                  if (!browser) return;
                  if (TERMINAL.has(flow.state) || flow.finishing || flow.browserSeq !== launchSeq) {
                    void Promise.resolve(browser.close?.()).catch(() => {});
                    return;
                  }
                  flow.browser = browser;
                  if (browser.warning !== undefined) flow.warning = browser.warning ?? null;
                  if (typeof browser.accountKey === "string" && browser.accountKey) {
                    flow.accountKey = browser.accountKey;
                  }
                },
                (error) => {
                  flow.openingBrowser = false;
                  if (TERMINAL.has(flow.state) || flow.finishing || flow.browserSeq !== launchSeq) return;
                  fail(flow, String(error?.message || error));
                },
              );
          }
        } else if (read.code && !flow.code) {
          flow.code = read.code;
        }
        return;
      case "code":
        if (!flow.code) flow.code = read.code;
        return;
      case "paste":
        flow.state = "paste-required";
        flow.paste = read.what;
        if (flow.capturedCallback && !flow.callbackSubmitted && read.what === "callback") {
          submitCapturedCallback(flow);
        }
        return;
      case "installing":
        flow.installing = read.text;
        return;
      case "failed":
        fail(flow, read.text);
        return;
      default:
        return;
    }
  }

  async function start({ agent, proxy = null, proxyMeta = null, account = null } = {}) {
    const id = normalizeAgent(agent);
    if (!id) throw new NativeSignInError("invalid_agent", "A provider id is required.", 400);
    if (current && !TERMINAL.has(current.state)) {
      // One sign-in at a time, the same rule novadesk's own flow keeps: a second
      // start would race the first one's callback port.
      throw new NativeSignInError("busy", "A sign-in is already running.", 409);
    }
    const normalizedAccount = safeAccountOption(account);
    const flow = {
      agent: id,
      proxy,
      proxyMeta: safeProxyMeta(proxyMeta),
      account: normalizedAccount,
      accountKey: normalizedAccount?.key ?? null,
      state: "starting",
      url: "",
      code: "",
      paste: "",
      installing: "",
      risk: false,
      riskAnswered: false,
      capturedCallback: "",
      callbackSubmitted: false,
      warning: null,
      error: "",
      output: [],
      startedAt: now(),
      finishedAt: 0,
      timer: null,
      child: null,
      browser: null,
      openingBrowser: false,
      browserSeq: 0,
      finishing: false,
    };
    current = flow;

    let child;
    try {
      child = spawn(cli, ["accounts", "add", id], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env,
      });
    } catch (error) {
      fail(flow, String(error?.message || error));
      throw new NativeSignInError("spawn_failed", "novadesk could not be started.", 500);
    }
    flow.child = child;
    // Writing to a child that already exited raises EPIPE on the socket, and
    // an unhandled 'error' event would take the whole process down. The
    // flow's own close/timeout path owns the outcome, so stdin errors are
    // swallowed here.
    child.stdin?.on?.("error", () => {});

    const read = (chunk) => {
      const text = String(chunk ?? "");
      flow.pending = (flow.pending ?? "") + text;
      const parts = flow.pending.split(/\r?\n/);
      flow.pending = parts.pop() ?? "";
      for (const part of parts) onLine(flow, part);
      if (flow.pending) {
        const partial = readNativeLine(flow.pending);
        if (
          partial &&
          ((partial.kind === "risk" && !flow.riskAnswered) || partial.kind === "paste")
        ) {
          const line = flow.pending;
          flow.pending = "";
          onLine(flow, line);
        }
      }
    };
    child.stdout?.setEncoding?.("utf8");
    child.stderr?.setEncoding?.("utf8");
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("error", (error) => fail(flow, String(error?.message || error)));
    child.on("close", (code) => {
      if (flow.pending) onLine(flow, flow.pending);
      flow.pending = "";
      if (TERMINAL.has(flow.state) || flow.finishing) return;
      if (code !== 0) {
        fail(flow, `novadesk exited with ${code}.`);
        return;
      }
      if (!flow.browser && typeof onSuccess !== "function") {
        finish(flow);
        return;
      }
      flow.finishing = true;
      flow.timer && clearTimeout(flow.timer);
      flow.timer = null;
      (async () => {
        await closeFlowBrowser(flow);
        if (typeof onSuccess === "function") {
          try {
            await onSuccess({
              agent: flow.agent,
              proxy: flow.proxy,
              proxyMeta: flow.proxyMeta,
              accountKey: flow.accountKey,
            });
          } catch {
            // Best-effort post-login sync; errors must never turn a completed sign-in into error.
          }
        }
        finish(flow);
      })();
    });
    flow.timer = setTimeout(() => {
      fail(flow, "The sign-in timed out; start it again.");
    }, timeoutMs);
    flow.timer.unref?.();
    return publicState(flow);
  }

  function paste(text) {
    const flow = current;
    if (!flow || TERMINAL.has(flow.state)) {
      throw new NativeSignInError("no_signin", "No sign-in is waiting.", 409);
    }
    const value = typeof text === "string" ? text.trim() : "";
    if (!value) throw new NativeSignInError("empty_paste", "Nothing was pasted.", 400);
    try {
      if (flow.child.stdin?.writable === false) {
        throw new NativeSignInError("paste_failed", "The sign-in process is no longer accepting input.", 500);
      }
      flow.child.stdin.write(`${value}\n`);
    } catch (error) {
      throw new NativeSignInError("paste_failed", String(error?.message || error), 500);
    }
    flow.callbackSubmitted = true;
    flow.paste = "";
    flow.state = "waiting";
    return publicState(flow);
  }

  function cancel() {
    const flow = current;
    if (!flow) return { state: "idle" };
    flow.timer && clearTimeout(flow.timer);
    flow.timer = null;
    killFlowChild(flow);
    void closeFlowBrowser(flow);
    if (TERMINAL.has(flow.state)) return publicState(flow);
    flow.state = "cancelled";
    flow.finishedAt = now();
    return publicState(flow);
  }

  async function close() {
    const flow = current;
    if (!flow) return;
    flow.timer && clearTimeout(flow.timer);
    flow.timer = null;
    killFlowChild(flow);
    if (!TERMINAL.has(flow.state) && !flow.finishing) {
      flow.state = "cancelled";
      flow.finishedAt = now();
    }
    await closeFlowBrowser(flow);
  }

  function status() {
    return current ? publicState(current) : { state: "idle" };
  }

  return { states: NATIVE_SIGNIN_STATES, start, paste, cancel, close, status };
}
