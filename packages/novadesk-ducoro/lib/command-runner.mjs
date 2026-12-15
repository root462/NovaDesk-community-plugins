import { StringDecoder } from "node:string_decoder";
import { spawn as nodeSpawn } from "node:child_process";

const SECRET_FLAGS = new Set([
  "--env",
  "--header",
  "--args",
  "--url",
  "--base-url",
  "--api-key",
  "--token",
  "--key",
  "--secret",
  "--password",
]);
const SPLIT_FLAGS = new Set(["--env", "--header", "--args"]);

function registerHeaderSecrets(value, rememberSecret) {
  const raw = String(value);
  const eq = raw.indexOf("=");
  const colon = raw.indexOf(":");
  const sep = eq >= 0 && colon >= 0 ? Math.min(eq, colon) : Math.max(eq, colon);
  const trimmed = (sep >= 0 ? raw.slice(sep + 1) : raw).trim();
  rememberSecret(trimmed, { primary: false });
  for (const match of raw.matchAll(/\b(?:Bearer|Basic)\s+(\S+)/gi)) {
    rememberSecret(match[1], { primary: false });
  }
}

// Shared command lifecycle; secrets stay in the bridge redaction context.
export function createCommandRunner({
  opts,
  dryRun,
  rememberSecret,
  log,
  getGatewaySignal,
  gatewayAbortError,
}) {
  return (args, { stdin, timeoutMs = 90_000, maxOutputBytes = 8 * 1024 * 1024, signal } = {}) =>
    new Promise((resolve, reject) => {
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
        reject(new RangeError("Invalid command timeout or output limit")); return;
      }
      const gatewaySignal =
        args[0] === "connections" ? getGatewaySignal() : null;
      if (gatewaySignal?.aborted) {
        reject(gatewayAbortError());
        return;
      }
      if (signal?.aborted) {
        reject(
          Object.assign(new Error("request cancelled"), { name: "AbortError" }),
        );
        return;
      }
      const abortableRead =
        gatewaySignal && ["catalog", "get", "list"].includes(args[1]);
      const full = [...args, "--json"];
      rememberSecret(stdin, { primary: true });
      for (let i = 0; i < args.length; i++) {
        const arg = String(args[i]);
        const eqIdx = arg.indexOf("=");
        let flag = arg;
        let val;
        if (eqIdx > 0) {
          flag = arg.slice(0, eqIdx);
          if (!SECRET_FLAGS.has(flag)) continue;
          val = arg.slice(eqIdx + 1);
        } else {
          if (!SECRET_FLAGS.has(flag) || i + 1 >= args.length) continue;
          val = args[++i];
        }
        rememberSecret(val, { primary: false });
        if (SPLIT_FLAGS.has(flag)) {
          for (const pair of String(val).split(",")) {
            if (flag === "--header") {
              registerHeaderSecrets(pair, rememberSecret);
            } else {
              const eq = pair.indexOf("=");
              rememberSecret(eq >= 0 ? pair.slice(eq + 1) : pair, { primary: false });
            }
          }
        }
      }
      if (dryRun) {
        // Command values can contain secrets even in positional args or URLs.
        // Preview the operation and flag names only, never their values.
        let valueNext = false;
        const preview = full.map((arg, i) => {
          if (i < 2) return arg;
          if (valueNext) {
            valueNext = false;
            return "[redacted]";
          }
          if (/^--[a-z][a-z0-9-]*$/.test(arg)) {
            valueNext = !["--stdin", "--json"].includes(arg);
            return arg;
          }
          return "[redacted]";
        });
        log(
          "dry-run:",
          opts.cli,
          ...preview,
          stdin !== undefined ? "(secret via stdin)" : "",
        );
        resolve({ ok: true, code: 0, stdout: "", stderr: "", json: null });
        return;
      }
      let child;
      try {
        child = nodeSpawn(opts.cli, full, {
          detached: process.platform !== "win32",
          windowsHide: true,
          stdio: [stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
        });
      } catch (e) {
        resolve({
          ok: false,
          code: -1,
          stdout: "",
          stderr: String(e?.message ?? e),
          json: null,
        });
        return;
      }
      let stdout = "";
      let stderr = "";
      let outputBytes = 0;
      let outputLimited = false;
      const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
      let aborted = false;
      let termination = null, cleanupTimer, spawnCode;
      let done = false;
      const finish = (code) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(cleanupTimer);
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.stdin?.destroy();
        if (abortableRead) gatewaySignal.removeEventListener("abort", onAbort);
        signal?.removeEventListener("abort", onAbort);
        if (aborted) {
          reject(
            signal?.aborted
              ? Object.assign(new Error("request cancelled"), {
                  name: "AbortError", code: "ABORT_ERR", outcomeUnknown: true,
                })
              : Object.assign(gatewayAbortError(), { outcomeUnknown: true }),
          );
          return;
        }
        stdout += decoders.stdout.end();
        stderr += decoders.stderr.end();
        let json = null;
        try {
          if (!outputLimited) json = JSON.parse(stdout.trim());
        } catch {}
        resolve({ ok: code === 0 && !termination, code, stdout, stderr, json,
          ...(termination ? {errorCode: termination, outcomeUnknown: true} : spawnCode ? {errorCode: spawnCode} : {}) });
      };
      const stop = (message, errorCode = "ETIMEDOUT") => {
        if (done || termination) return;
        termination = errorCode;
        stderr = message + "\n" + stderr;
        // Each CLI owns a process group, including descendants retaining pipes.
        // Keep the caller's mutation lock until close or a bounded cleanup deadline.
        if (process.platform === "win32" && child.pid) {
          const killer = nodeSpawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {stdio:"ignore", windowsHide: true});
          killer.on("error", () => { try { child.kill("SIGKILL"); } catch {} });
        } else {
          try { process.kill(-child.pid, "SIGKILL"); }
          catch { try { child.kill("SIGKILL"); } catch {} }
        }
        cleanupTimer = setTimeout(() => finish(-1), 2000);
      };
      const onAbort = () => {
        if (done || termination) return;
        aborted = true;
        stop("request cancelled", "ABORT_ERR");
      };
      const timer = setTimeout(() => stop(`timed out after ${timeoutMs} ms`), timeoutMs);
      const append = (stream, data) => {
        if (done) return;
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
        const remaining = maxOutputBytes - outputBytes;
        const text = decoders[stream].write(bytes.subarray(0, remaining));
        if (stream === 'stdout') stdout += text; else stderr += text;
        outputBytes += Math.min(bytes.length, remaining);
        if (bytes.length > remaining) { outputLimited = true; stop(`output exceeded ${maxOutputBytes} bytes`, "OUTPUT_LIMIT"); }
      };
      child.stdout?.on("data", d => append('stdout', d));
      child.stderr?.on("data", d => append('stderr', d));
      child.on("error", (e) => {
        spawnCode = e.code;
        stderr = String(e?.message ?? e);
        finish(-1);
      });
      if (abortableRead)
        gatewaySignal.addEventListener("abort", onAbort, { once: true });
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted || (abortableRead && gatewaySignal.aborted))
        onAbort();
      // A CLI that exits before reading stdin must not crash the shared host.
      child.stdin?.on("error", (e) => {
        if (!done) append("stderr", Buffer.from(`\n${e.message}`));
      });
      if (stdin !== undefined) {
        child.stdin.end(stdin + "\n");
      }
      child.on("close", (code) => finish(termination ? -1 : code ?? -1));
    });
}
