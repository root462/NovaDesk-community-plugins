import { test, expect } from "bun:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  NATIVE_SIGNIN_STATES,
  NativeSignInError,
  createNativeSignIn,
  isSignInUrl,
  novadeskCli,
  normalizeAgent,
  readNativeLine,
  stripAnsi,
} from "../lib/native-signin.mjs";

// A stand-in for `novadesk accounts add`: the flow under test only ever talks to
// it through stdout, stderr, stdin and the close event, so a plain emitter with
// two pass-through streams is enough and no novadesk is started.
function fakeChild() {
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
  return child;
}

function harness({ openUrl = null } = {}) {
  const children = [];
  const spawn = () => {
    const child = fakeChild();
    children.push(child);
    return child;
  };
  const controller = createNativeSignIn({ spawn, openUrl, timeoutMs: 60_000, cli: "novadesk" });
  const say = (index, text) => children[index].stdout.write(text);
  const end = (index, code = 0) => children[index].emit("close", code);
  return { controller, children, say, end, spawn };
}

test("the state list covers the whole lifecycle", () => {
  expect([...NATIVE_SIGNIN_STATES]).toEqual([
    "starting",
    "waiting",
    "paste-required",
    "done",
    "error",
    "cancelled",
  ]);
});

test("an agent id reaches an argument list, so only a slug is accepted", () => {
  expect(normalizeAgent("antigravity")).toBe("antigravity");
  expect(normalizeAgent("  Codex ")).toBe("codex");
  expect(normalizeAgent("workbuddy-ai")).toBe("workbuddy-ai");
  for (const bad of ["", null, undefined, 7, "a b", "-x", "x;rm -rf /", "x\u0000", "a".repeat(65)]) {
    expect(normalizeAgent(bad)).toBeNull();
  }
});

test("the command line is novadesk, overridable for a machine that keeps it elsewhere", () => {
  expect(novadeskCli({ NOVADESK_CLI: "" })).toMatch(/^novadesk(\.exe)?$/);
  expect(novadeskCli({ NOVADESK_CLI: " /opt/novadesk " })).toBe("/opt/novadesk");
});

test("colour codes never reach the parsers", () => {
  expect(stripAnsi("\u001b[32mOpen this link\u001b[0m")).toBe("Open this link");
  expect(readNativeLine("\u001b[2mhttps://accounts.google.com/o/oauth2/auth?x=1\u001b[0m")).toEqual({
    kind: "url",
    url: "https://accounts.google.com/o/oauth2/auth?x=1",
    code: "",
  });
});

test("each line the command prints is read for what it asks", () => {
  expect(readNativeLine("Sign in anyway? [y/N] ")).toEqual({ kind: "risk" });
  expect(readNativeLine("Paste the code the page shows here and press Enter:")).toEqual({
    kind: "paste",
    what: "code",
  });
  expect(readNativeLine("Paste its whole address here and press Enter:")).toEqual({
    kind: "paste",
    what: "callback",
  });
  expect(readNativeLine("Installing Codex, which codex is used through…")).toEqual({
    kind: "installing",
    text: "Installing Codex, which codex is used through…",
  });
  expect(readNativeLine("  and confirm the code ABCD-1234")).toEqual({
    kind: "code",
    code: "ABCD-1234",
  });
  expect(
    readNativeLine("Finish signing in in your browser. If it didn't open, go to:"),
  ).toBeNull();
  expect(readNativeLine("the sign-in timed out; start it again")).toEqual({
    kind: "failed",
    text: "the sign-in timed out; start it again",
  });
  expect(readNativeLine("")).toBeNull();
  expect(readNativeLine("Signed in as a@b.c")).toBeNull();
});

test("a link-only sign-in hands the link out and answers the risk prompt", async () => {
  const opened = [];
  const { controller, say, children } = harness({ openUrl: (url) => opened.push(url) });

  const started = await controller.start({ agent: "antigravity" });
  expect(started.state).toBe("starting");
  expect(started.agent).toBe("antigravity");

  say(0, "! Antigravity signs in through Google's own page.\n");
  say(0, "Sign in anyway? [y/N] ");
  say(0, "Open this link in the browser you sign in with:\n");
  say(0, "https://accounts.google.com/o/oauth2/auth?client=1\n");
  say(0, "and confirm the code ABCD-1234\n");

  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(children[0].written).toEqual(["y\n"]);
  const state = controller.status();
  expect(state.state).toBe("waiting");
  expect(state.url).toBe("https://accounts.google.com/o/oauth2/auth?client=1");
  expect(state.code).toBe("ABCD-1234");
  expect(opened).toEqual(["https://accounts.google.com/o/oauth2/auth?client=1"]);
});

test("a callback the page cannot deliver asks for the address and passes it on", async () => {
  const { controller, say, children, end } = harness();

  await controller.start({ agent: "codex" });
  say(0, "Open this link in the browser you sign in with:\n");
  say(0, "http://127.0.0.1:1455/auth/callback\n");
  say(0, "! Windows keeps port 1455, where the sign-in comes back, for Hyper-V.\n");
  say(0, "Paste its whole address here and press Enter:\n");
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(controller.status().state).toBe("paste-required");
  expect(controller.status().paste).toBe("callback");

  const pasted = controller.paste("  http://localhost:1455/auth/callback?code=xyz  ");
  expect(pasted.state).toBe("waiting");
  expect(children[0].written).toEqual(["http://localhost:1455/auth/callback?code=xyz\n"]);

  end(0, 0);
  expect(controller.status().state).toBe("done");
});

test("a failed command is reported, not read as a success", async () => {
  const { controller, say, end } = harness();

  await controller.start({ agent: "grok" });
  say(0, "Signed in as a@b.c\n");
  end(0, 3);

  const state = controller.status();
  expect(state.state).toBe("error");
  expect(state.error).toContain("3");
});

test("a link-only run that exits cleanly is done even with no link seen", async () => {
  const { controller, end } = harness();

  await controller.start({ agent: "claude" });
  end(0, 0);

  expect(controller.status().state).toBe("done");
});

test("a second sign-in is refused while one runs", async () => {
  const { controller } = harness();

  await controller.start({ agent: "antigravity" });
  await expect(controller.start({ agent: "codex" })).rejects.toBeInstanceOf(NativeSignInError);
  await expect(controller.start({ agent: "codex" })).rejects.toMatchObject({ code: "busy", status: 409 });
});

test("an unusable agent id is refused before any process starts", async () => {
  const { controller } = harness();

  await expect(controller.start({ agent: "x; rm -rf /" })).rejects.toMatchObject({
    code: "invalid_agent",
    status: 400,
  });
});

test("pasting into nothing, or nothing into a flow, is refused", async () => {
  const { controller } = harness();

  expect(() => controller.paste("abc")).toThrow(NativeSignInError);
  await controller.start({ agent: "codex" });
  expect(() => controller.paste("   ")).toThrow(NativeSignInError);
  expect(controller.status().state).toBe("starting");
});

test("cancelling stops the process and keeps the state settled", async () => {
  const { controller, children } = harness();

  await controller.start({ agent: "codex" });
  const cancelled = controller.cancel();

  expect(cancelled.state).toBe("cancelled");
  expect(children[0].killed).toBe(true);
  expect(controller.status().state).toBe("cancelled");
  // A late close never turns a cancelled flow into a finished one.
  children[0].emit("close", 0);
  expect(controller.status().state).toBe("cancelled");
  expect(controller.cancel().state).toBe("cancelled");
});

test("status is idle before anything runs", () => {
  const { controller } = harness();
  expect(controller.status()).toEqual({ state: "idle" });
});

// M-14: writing to a child whose stdin already died must not raise an
// unhandled EPIPE that kills the whole process (the fake child's stdin emits
// an 'error' the way a real socket does after the child exited).
test("a paste after the child's stdin died is an error, not a process crash", async () => {
  const { controller, children } = harness();
  await controller.start({ agent: "codex" });
  const child = children[0];
  // Simulate a dead pipe: mark it unwritable and fire the error a real
  // socket would raise. The flow's own listeners must swallow it.
  child.stdin.writable = false;
  child.stdin.on = (event, listener) => {
    if (event === "error") listener(new Error("EPIPE"));
    return child.stdin;
  };
  child.stdin.write = () => {
    throw Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
  };
  child.stdout.write("Paste its whole address here and press Enter:\n");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(controller.status().state).toBe("paste-required");
  expect(() => controller.paste("http://localhost/x")).toThrow(NativeSignInError);
});

test("isSignInUrl accepts https sign-in pages and rejects proxy, credentialed, script and oversized URLs", () => {
  expect(isSignInUrl("https://accounts.google.com/o/oauth2/auth?client=1")).toBe(true);
  expect(isSignInUrl("http://127.0.0.1:7890")).toBe(false);
  expect(isSignInUrl("https://u:p@example.com")).toBe(false);
  expect(isSignInUrl("javascript:alert(1)")).toBe(false);
  expect(isSignInUrl(`https://accounts.google.com/${"a".repeat(8193)}`)).toBe(false);
});

test("readNativeLine ignores proxy env lines and plain http URLs while extracting codes, https URLs and unsupported-agent errors", () => {
  expect(readNativeLine("HTTPS_PROXY=http://127.0.0.1:7890")).toBeNull();
  expect(readNativeLine("HTTPS_PROXY=https://proxy.example.com:8443")).toBeNull();
  expect(readNativeLine("  all_proxy=https://proxy.example.com:8443")).toBeNull();

  expect(readNativeLine("Callback http://127.0.0.1:1455/auth/callback and confirm the code ABCD-1234")).toEqual({
    kind: "code",
    code: "ABCD-1234",
  });

  expect(
    readNativeLine("Proxy http://127.0.0.1:7890 -> https://accounts.google.com/o/oauth2/auth?x=1"),
  ).toEqual({
    kind: "url",
    url: "https://accounts.google.com/o/oauth2/auth?x=1",
    code: "",
  });

  const unsupported = 'novadesk: "xfyun": only Claude Code, Codex, GitHub Copilot, Gemini CLI, Antigravity, Zed, Factory, and MiMo can be added and switched';
  expect(readNativeLine(`  ${unsupported}  `)).toEqual({
    kind: "failed",
    text: unsupported,
  });
});

test("a flow hitting proxy logs and an unsupported-agent error fails with the verbatim CLI message without opening a browser", async () => {
  const opened = [];
  const { controller, say, end } = harness({ openUrl: (url) => opened.push(url) });
  const unsupported = 'novadesk: "xfyun": only Claude Code, Codex, ... can be added and switched';

  await controller.start({ agent: "xfyun" });
  say(0, "HTTPS_PROXY=http://127.0.0.1:7890\n");
  say(0, "HTTPS_PROXY=https://proxy.example.com:8443\n");
  say(0, `${unsupported}\n`);
  await new Promise((resolve) => setTimeout(resolve, 0));
  end(0, 1);

  const state = controller.status();
  expect(state.state).toBe("error");
  expect(state.error).toBe(unsupported);
  expect(state.url).toBe("");
  expect(opened).toEqual([]);
});

test("a flow with proxy logs followed by an https sign-in link opens the https link", async () => {
  const opened = [];
  const { controller, say } = harness({ openUrl: (url) => opened.push(url) });
  const signInUrl = "https://accounts.google.com/o/oauth2/auth?client=1";

  await controller.start({ agent: "antigravity" });
  say(0, "HTTPS_PROXY=http://127.0.0.1:7890\n");
  say(0, "HTTPS_PROXY=https://proxy.example.com:8443\n");
  say(0, `${signInUrl}\n`);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const state = controller.status();
  expect(state.state).toBe("waiting");
  expect(state.url).toBe(signInUrl);
  expect(opened).toEqual([signInUrl]);
});

test("unbuffered risk and paste prompts without trailing newlines match immediately and never duplicate risk answer", async () => {
  const { controller, say, children } = harness();
  await controller.start({ agent: "codex" });
  say(0, "Sign in anyway? [y/N] ");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(children[0].written).toEqual(["y\n"]);
  expect(controller.status().risk).toBe(true);

  // Even if another risk-like newline finishes later, y\n is only written once.
  say(0, "\nSign in anyway? [y/N]\n");
  say(0, "Paste its whole address here:");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(children[0].written).toEqual(["y\n"]);
  expect(controller.status().state).toBe("paste-required");
  expect(controller.status().paste).toBe("callback");
});

test("CODE_LINE recognizes broadened device-code variants and publicState exposes both code and userCode", async () => {
  for (const [line, expected] of [
    ["confirm the code ABCD-1234", "ABCD-1234"],
    ["Enter the code WXYZ-5678 in your browser", "WXYZ-5678"],
    ["User code: EFGH-9012", "EFGH-9012"],
    ["one-time code 1234-5678", "1234-5678"],
  ]) {
    expect(readNativeLine(line)).toEqual({ kind: "code", code: expected });
  }

  const { controller, say } = harness();
  await controller.start({
    agent: "copilot",
    proxyMeta: { id: "p1", name: "SG-1", region: "SG", type: "socks5", password: "secret" },
    account: { key: "copilot#1" },
  });
  say(0, "Installing Copilot...\n");
  say(0, "https://github.com/login/device\n");
  say(0, "One-time code: GH77-8899\n");
  await new Promise((resolve) => setTimeout(resolve, 0));

  const state = controller.status();
  expect(state.code).toBe("GH77-8899");
  expect(state.userCode).toBe("GH77-8899");
  expect(state.installing).toBe("Installing Copilot...");
  expect(state.proxy).toEqual({ id: "p1", name: "SG-1", region: "SG", type: "socks5" });
  expect(JSON.stringify(state)).not.toContain("secret");
  expect(state.accountKey).toBe("copilot#1");
});

test("fail, cancel after terminal state, and close() tear down child process and browser", async () => {
  const children = [];
  let closedCount = 0;
  const controller = createNativeSignIn({
    spawn: () => {
      const child = fakeChild();
      children.push(child);
      return child;
    },
    openBrowser: async () => ({
      pid: 77,
      warning: { code: "navigation_failed", status: 504, message: "slow" },
      accountKey: "codex#acc1",
      close: async () => {
        closedCount += 1;
      },
    }),
    cli: "novadesk",
  });

  await controller.start({ agent: "codex" });
  children[0].stdout.write("https://auth.openai.com/authorize\n");
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(controller.status().warning).toEqual({ code: "navigation_failed", status: 504, message: "slow" });
  expect(controller.status().accountKey).toBe("codex#acc1");

  // Error line kills child and closes browser.
  children[0].stdout.write("the sign-in timed out; start it again\n");
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(controller.status().state).toBe("error");
  expect(children[0].killed).toBe(true);
  expect(closedCount).toBe(1);

  // cancel() on already-terminal flow still invokes teardown safely.
  children[0].killed = false;
  const cancelled = controller.cancel();
  expect(cancelled.state).toBe("error");
  expect(children[0].killed).toBe(true);

  // close() on an active flow kills child, closes browser, and clears timers.
  await controller.start({ agent: "gemini" });
  children[1].stdout.write("https://accounts.google.com/o/oauth2/auth\n");
  await new Promise((resolve) => setTimeout(resolve, 10));
  await controller.close();
  expect(children[1].killed).toBe(true);
  expect(closedCount).toBe(2);
  expect(controller.status().state).toBe("cancelled");
});

test("openBrowser onCallback auto-captures callback URL before or after paste-required and onSuccess runs best-effort", async () => {
  const children = [];
  let capturedOnCallback = null;
  let browserClosed = 0;
  const successCalls = [];
  const controller = createNativeSignIn({
    spawn: () => {
      const child = fakeChild();
      children.push(child);
      return child;
    },
    openBrowser: async ({ onCallback }) => {
      capturedOnCallback = onCallback;
      return {
        pid: 88,
        accountKey: "codex#new1",
        close: async () => {
          browserClosed += 1;
        },
      };
    },
    onSuccess: async (info) => {
      successCalls.push(info);
      throw new Error("best effort sync error");
    },
    cli: "novadesk",
  });

  await controller.start({
    agent: "codex",
    proxy: { id: "p1", host: "127.0.0.1", port: 8080, password: "pw" },
    proxyMeta: { id: "p1", name: "P1", region: "US", type: "http" },
  });
  children[0].stdout.write("https://auth.openai.com/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback\n");
  await new Promise((resolve) => setTimeout(resolve, 10));

  // Ignore invalid / non-loopback URLs.
  capturedOnCallback("https://evil.example/cb?code=bad");
  // Capture valid loopback callback BEFORE paste-required arrives.
  capturedOnCallback("http://127.0.0.1:1455/auth/callback?code=ok&state=s1");
  expect(children[0].written).toEqual([]);

  // Now paste-required arrives without trailing newline -> auto-submits once!
  children[0].stdout.write("Paste its whole address here:");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(children[0].written).toEqual(["http://127.0.0.1:1455/auth/callback?code=ok&state=s1\n"]);
  expect(controller.status().state).toBe("waiting");

  // Duplicate callback or second paste-required does not double-submit.
  capturedOnCallback("http://127.0.0.1:1455/auth/callback?code=ok&state=s1");
  expect(children[0].written).toHaveLength(1);

  children[0].emit("close", 0);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(browserClosed).toBe(1);
  expect(successCalls).toHaveLength(1);
  expect(successCalls[0].agent).toBe("codex");
  expect(successCalls[0].accountKey).toBe("codex#new1");
  // Throwing inside onSuccess must never turn a completed sign-in into error.
  expect(controller.status().state).toBe("done");
});
