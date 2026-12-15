import fs from "node:fs";
import { buildColabEnv, readJsonSafe } from "./accounts.ts";
import { AsyncSemaphore, sanitizeShellToken, truncateText } from "./config.ts";
import {
  REMOTE_BOOT_SCRIPT_ABS_PATH,
  REMOTE_BOOT_SCRIPT_UPLOAD_PATH,
  REMOTE_INFERNIX_PORT,
  REMOTE_WORK_DIR,
  type AccountPaths,
  type BootEvent,
  type PluginConfig,
} from "./types.ts";

// Global concurrency cap across ALL accounts for short-lived colab CLI control calls
// (new, sessions, stop, upload, drivemount, short SSH probes) — protects 2C/1.6GiB host.
export const colabControlSemaphore = new AsyncSemaphore(2);

// Separate concurrency cap for long-running remote boot/warmup SSH invocations so they
// never starve `colab stop` / `release-g4` card actions or idle watchdog stops.
export const colabBootExecSemaphore = new AsyncSemaphore(2);

const MAX_CAPTURE_BYTES = 64 * 1024;
const BOOT_EVENT_PREFIX = "BOOT_EVENT:";

export interface SubprocessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
}

export interface RunSubprocessOptions {
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  stdinText?: string;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

function appendBounded(buf: string, chunk: string, maxLen = MAX_CAPTURE_BYTES): string {
  const combined = buf + chunk;
  if (combined.length <= maxLen) return combined;
  return combined.slice(combined.length - maxLen);
}

async function drainStream(
  stream: ReadableStream<Uint8Array> | null | undefined,
  onLine?: (line: string) => void,
): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let tail = "";
  let lineBuf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const text = decoder.decode(value, { stream: true });
      tail = appendBounded(tail, text);
      if (onLine) {
        lineBuf += text;
        let idx: number;
        while ((idx = lineBuf.indexOf("\n")) >= 0) {
          const line = lineBuf.slice(0, idx).replace(/\r$/, "");
          lineBuf = lineBuf.slice(idx + 1);
          try {
            onLine(line);
          } catch {
            // Keep draining even if caller callback throws.
          }
        }
      }
    }
    const rem = decoder.decode();
    if (rem) {
      tail = appendBounded(tail, rem);
      if (onLine) lineBuf += rem;
    }
    if (onLine && lineBuf.length > 0) {
      try {
        onLine(lineBuf.replace(/\r$/, ""));
      } catch {
        // Ignore callback error.
      }
    }
  } catch {
    // Stream closed/cancelled on kill.
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released.
    }
  }
  return tail;
}

export async function runSubprocess(
  cmd: string[],
  env: Record<string, string>,
  opts: RunSubprocessOptions = {},
): Promise<SubprocessResult> {
  if (opts.signal?.aborted) {
    return { exitCode: -1, stdout: "", stderr: "Aborted before launch", timedOut: false, aborted: true };
  }

  const proc = Bun.spawn(cmd, {
    env,
    cwd: opts.cwd,
    stdin: opts.stdinText !== undefined ? "pipe" : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  if (opts.stdinText !== undefined && proc.stdin && typeof proc.stdin !== "number") {
    try {
      proc.stdin.write(opts.stdinText);
      await proc.stdin.end();
    } catch {
      // Subprocess may have exited early.
    }
  }

  let timedOut = false;
  let aborted = false;
  let forceKillTimer: ReturnType<typeof setTimeout> | null = null;

  const terminate = () => {
    try {
      proc.kill("SIGTERM");
    } catch {
      // Ignore if already exited.
    }
    if (!forceKillTimer) {
      forceKillTimer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Ignore.
        }
      }, 3000);
      forceKillTimer.unref?.();
    }
  };

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  if (typeof opts.timeoutMs === "number" && opts.timeoutMs > 0) {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      terminate();
    }, opts.timeoutMs);
    timeoutHandle.unref?.();
  }

  const onAbort = () => {
    aborted = true;
    terminate();
  };
  if (opts.signal) {
    opts.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      drainStream(proc.stdout as ReadableStream<Uint8Array> | null, opts.onStdoutLine),
      drainStream(proc.stderr as ReadableStream<Uint8Array> | null, opts.onStderrLine),
      proc.exited,
    ]);
    return { exitCode, stdout, stderr, timedOut, aborted };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (forceKillTimer) clearTimeout(forceKillTimer);
    if (opts.signal) opts.signal.removeEventListener("abort", onAbort);
  }
}

export function buildColabBaseArgs(paths: AccountPaths, cfg: PluginConfig): string[] {
  return [cfg.colabBin, "--auth", "adc", "--config", paths.sessionsFile];
}

export function buildSshProxyCommand(
  paths: AccountPaths,
  sessionName: string,
  cfg: PluginConfig,
  force = false,
): string {
  // NEVER pass --rm so the G4 runtime survives SSH tunnel drops/restarts.
  const parts = [
    sanitizeShellToken(cfg.colabBin),
    "--auth",
    "adc",
    "--config",
    sanitizeShellToken(paths.sessionsFile),
    "ssh",
    "--proxy-mode",
    "-s",
    sanitizeShellToken(sessionName),
    "-i",
    sanitizeShellToken(cfg.sshKeyPath),
  ];
  if (force) parts.push("--force");
  return parts.join(" ");
}

export function isSsh429Error(output: string): boolean {
  return /\b429\b|already-active-session|too many ssh|active ssh session/i.test(output);
}

export function parseBootEventLine(line: string): BootEvent | null {
  const idx = line.indexOf(BOOT_EVENT_PREFIX);
  if (idx < 0) return null;
  const payload = line.slice(idx + BOOT_EVENT_PREFIX.length).trim();
  if (!payload.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(payload) as BootEvent;
    if (parsed && typeof parsed === "object" && typeof parsed.stage === "string") {
      return parsed;
    }
  } catch {
    // Ignore malformed event line.
  }
  return null;
}

export function hasLocalSessionEntry(paths: AccountPaths, sessionName: string): boolean {
  const data = readJsonSafe<Record<string, unknown>>(paths.sessionsFile);
  if (!data || typeof data !== "object") return false;
  if (sessionName in data) return true;
  const sessions = data.sessions;
  if (sessions && typeof sessions === "object" && !Array.isArray(sessions)) {
    return sessionName in (sessions as Record<string, unknown>);
  }
  if (Array.isArray(sessions)) {
    return sessions.some(
      (s) => s && typeof s === "object" && (s as { name?: unknown }).name === sessionName,
    );
  }
  return false;
}

export async function colabSessions(
  paths: AccountPaths,
  cfg: PluginConfig,
  signal?: AbortSignal,
): Promise<SubprocessResult> {
  const env = buildColabEnv(paths, cfg);
  const cmd = [...buildColabBaseArgs(paths, cfg), "sessions"];
  return colabControlSemaphore.run(
    () => runSubprocess(cmd, env, { cwd: paths.rootDir, timeoutMs: 30_000, signal }),
    signal,
  );
}

export async function colabNewG4(
  paths: AccountPaths,
  sessionName: string,
  cfg: PluginConfig,
  signal?: AbortSignal,
): Promise<void> {
  const env = buildColabEnv(paths, cfg);
  // CRITICAL: NEVER pass --high-mem for G4 (single-shape accelerator; fails HTTP 400 on PyPI 0.8.1).
  const cmd = [
    ...buildColabBaseArgs(paths, cfg),
    "new",
    "-s",
    sessionName,
    "--gpu",
    "G4",
  ];
  const res = await colabControlSemaphore.run(
    () => runSubprocess(cmd, env, { cwd: paths.rootDir, timeoutMs: 180_000, signal }),
    signal,
  );
  if (res.aborted) {
    throw new DOMException("Colab G4 allocation aborted", "AbortError");
  }
  if (res.timedOut) {
    throw new Error("Timed out after 180s allocating Colab G4 runtime.");
  }
  if (res.exitCode !== 0) {
    const combined = `${res.stderr}\n${res.stdout}`.trim();
    const tosHint = /\b503\b|service unavailable/i.test(combined)
      ? " (Note: new Colab accounts must visit https://colab.research.google.com/ once in a browser and click Agree on Colab TOS.)"
      : "";
    throw new Error(
      `colab new --gpu G4 failed (exit ${res.exitCode}): ${truncateText(combined, 320)}${tosHint}`,
    );
  }
}

export async function colabStop(
  paths: AccountPaths,
  sessionName: string,
  cfg: PluginConfig,
  signal?: AbortSignal,
): Promise<{ ok: boolean; detail: string }> {
  const env = buildColabEnv(paths, cfg);
  const cmd = [...buildColabBaseArgs(paths, cfg), "stop", "-s", sessionName];
  const res = await colabControlSemaphore.run(
    () => runSubprocess(cmd, env, { cwd: paths.rootDir, timeoutMs: 45_000, signal }),
    signal,
  );
  const detail = truncateText(`${res.stderr}\n${res.stdout}`, 240);
  if (res.exitCode === 0) return { ok: true, detail };
  // Treat "not found / no active session" as already stopped.
  if (/not found|no session|already stopped|does not exist/i.test(detail)) {
    return { ok: true, detail: "already stopped" };
  }
  return { ok: false, detail: detail || `exit ${res.exitCode}` };
}

export async function colabSshExec(
  paths: AccountPaths,
  sessionName: string,
  remoteCmd: string,
  cfg: PluginConfig,
  opts: {
    timeoutMs?: number;
    signal?: AbortSignal;
    stdinText?: string;
    onStdoutLine?: (line: string) => void;
    onStderrLine?: (line: string) => void;
    force?: boolean;
    longRunning?: boolean;
  } = {},
): Promise<SubprocessResult> {
  // Prevent colab ssh --proxy-mode from auto-creating an unwanted CPU runtime if session is absent.
  if (!hasLocalSessionEntry(paths, sessionName)) {
    return {
      exitCode: 2,
      stdout: "",
      stderr: `Session '${sessionName}' is not present in ${paths.sessionsFile}`,
      timedOut: false,
      aborted: false,
    };
  }
  const env = buildColabEnv(paths, cfg);
  const sem = opts.longRunning ? colabBootExecSemaphore : colabControlSemaphore;

  const runOnce = (force: boolean): Promise<SubprocessResult> => {
    const cmd = [
      "ssh",
      "-T",
      "-i",
      cfg.sshKeyPath,
      "-o",
      `ProxyCommand=${buildSshProxyCommand(paths, sessionName, cfg, force)}`,
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "UserKnownHostsFile=/dev/null",
      "-o",
      "ControlMaster=no",
      "-o",
      "ControlPath=none",
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=30",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      "root@colab-runtime",
      remoteCmd,
    ];
    return sem.run(
      () =>
        runSubprocess(cmd, env, {
          cwd: paths.rootDir,
          timeoutMs: opts.timeoutMs ?? 60_000,
          signal: opts.signal,
          stdinText: opts.stdinText,
          onStdoutLine: opts.onStdoutLine,
          onStderrLine: opts.onStderrLine,
        }),
      opts.signal,
    );
  };

  const first = await runOnce(opts.force === true);
  if (
    !opts.force &&
    first.exitCode !== 0 &&
    !first.aborted &&
    !first.timedOut &&
    isSsh429Error(`${first.stderr}\n${first.stdout}`)
  ) {
    return runOnce(true);
  }
  return first;
}

export async function colabUploadBootScript(
  paths: AccountPaths,
  sessionName: string,
  localBootScriptPath: string,
  cfg: PluginConfig,
  signal?: AbortSignal,
): Promise<void> {
  if (!fs.existsSync(localBootScriptPath)) {
    throw new Error(`boot_qwen4.py not found at ${localBootScriptPath}`);
  }
  const env = buildColabEnv(paths, cfg);
  const uploadCmd = [
    ...buildColabBaseArgs(paths, cfg),
    "upload",
    "-s",
    sessionName,
    localBootScriptPath,
    REMOTE_BOOT_SCRIPT_UPLOAD_PATH,
  ];
  const res = await colabControlSemaphore.run(
    () => runSubprocess(uploadCmd, env, { cwd: paths.rootDir, timeoutMs: 60_000, signal }),
    signal,
  );
  if (res.exitCode === 0) return;
  if (res.aborted) throw new DOMException("Boot script upload aborted", "AbortError");

  // Fallback: pipe script directly over SSH stdin.
  const content = fs.readFileSync(localBootScriptPath, "utf8");
  const sshRes = await colabSshExec(
    paths,
    sessionName,
    `cat > ${sanitizeShellToken(REMOTE_BOOT_SCRIPT_ABS_PATH)} && chmod +x ${sanitizeShellToken(REMOTE_BOOT_SCRIPT_ABS_PATH)}`,
    cfg,
    { timeoutMs: 60_000, signal, stdinText: content },
  );
  if (sshRes.exitCode !== 0) {
    const detail = truncateText(`${res.stderr}\n${sshRes.stderr}`, 300);
    throw new Error(`Failed to upload boot_qwen4.py: ${detail}`);
  }
}

export interface DriveMountResult {
  mounted: boolean;
  consentUrl: string;
  detail: string;
}

function extractConsentUrl(text: string): string {
  const matches = text.match(/https:\/\/(?:accounts\.google\.com|colab\.research\.google\.com)[^\s"'<>)]+/gi);
  if (!matches || matches.length === 0) return "";
  return matches[0].replace(/[.,;]+$/, "");
}

export async function verifyDriveMountedViaSsh(
  paths: AccountPaths,
  sessionName: string,
  cfg: PluginConfig,
  signal?: AbortSignal,
): Promise<boolean> {
  const res = await colabSshExec(
    paths,
    sessionName,
    "test -d /content/drive/MyDrive && echo __DRIVE_MOUNTED_OK__",
    cfg,
    { timeoutMs: 30_000, signal },
  );
  return res.exitCode === 0 && res.stdout.includes("__DRIVE_MOUNTED_OK__");
}

export async function colabDriveMount(
  paths: AccountPaths,
  sessionName: string,
  cfg: PluginConfig,
  signal?: AbortSignal,
): Promise<DriveMountResult> {
  // Fast check: maybe Drive is already mounted on this running VM.
  if (await verifyDriveMountedViaSsh(paths, sessionName, cfg, signal)) {
    return { mounted: true, consentUrl: "", detail: "already mounted" };
  }

  const env = buildColabEnv(paths, cfg);
  const cmd = [
    ...buildColabBaseArgs(paths, cfg),
    "drivemount",
    "-s",
    sessionName,
    "/content/drive",
  ];
  // Run with stdin: "ignore" and 45s timeout so first-time interactive browser consent prompts never hang.
  const res = await colabControlSemaphore.run(
    () => runSubprocess(cmd, env, { cwd: paths.rootDir, timeoutMs: 45_000, signal }),
    signal,
  );

  const combined = `${res.stdout}\n${res.stderr}`;
  const consentUrl = extractConsentUrl(combined);

  // CRITICAL: Always verify /content/drive/MyDrive explicitly (works around colab-cli PR #343 exit-0 bug).
  const verified = await verifyDriveMountedViaSsh(paths, sessionName, cfg, signal);
  if (verified) {
    return { mounted: true, consentUrl: "", detail: "mounted" };
  }

  const detail = consentUrl
    ? `Google Drive one-time browser consent required: ${consentUrl}`
    : truncateText(combined, 240) || (res.timedOut ? "drivemount timed out" : `drivemount exit ${res.exitCode}`);

  return { mounted: false, consentUrl, detail };
}

export function buildBootScriptRemoteCommand(
  mode: "serve" | "warmup" | "status",
  cfg: PluginConfig,
  useDriveCache: boolean,
): string {
  const args = [
    "python3",
    REMOTE_BOOT_SCRIPT_ABS_PATH,
    "--mode",
    mode,
    "--port",
    String(REMOTE_INFERNIX_PORT),
    "--host",
    "127.0.0.1",
    "--model-repo",
    cfg.modelRepo,
    "--infernix-file",
    cfg.infernixFile,
    "--ngram-file",
    cfg.ngramFile,
    "--fallback-repo",
    cfg.fallbackRepo,
    "--drive-cache-dir",
    cfg.driveCacheDir,
    "--work-dir",
    REMOTE_WORK_DIR,
    "--engine",
    cfg.engine,
    "--max-concurrency",
    String(cfg.maxInfernixConcurrency),
  ];
  if (!useDriveCache) {
    args.push("--no-drive-cache");
  }
  return args.map(sanitizeShellToken).join(" ");
}

export interface TunnelHandle {
  pid: number;
  force: boolean;
  exited: Promise<number>;
  getStderrTail: () => string;
  isAlive: () => boolean;
  kill: () => void;
}

export function spawnLocalTunnel(
  paths: AccountPaths,
  sessionName: string,
  localPort: number,
  cfg: PluginConfig,
  force = false,
): TunnelHandle {
  // Prevent colab ssh --proxy-mode from auto-creating an unwanted CPU runtime if session is absent.
  if (!hasLocalSessionEntry(paths, sessionName)) {
    throw new Error(`Cannot open SSH tunnel: session '${sessionName}' not found in ${paths.sessionsFile}`);
  }
  const env = buildColabEnv(paths, cfg);
  const cmd = [
    "ssh",
    "-N",
    "-T",
    "-L",
    `127.0.0.1:${localPort}:127.0.0.1:${REMOTE_INFERNIX_PORT}`,
    "-i",
    cfg.sshKeyPath,
    "-o",
    `ProxyCommand=${buildSshProxyCommand(paths, sessionName, cfg, force)}`,
    "-o",
    "StrictHostKeyChecking=no",
    "-o",
    "UserKnownHostsFile=/dev/null",
    "-o",
    "ControlMaster=no",
    "-o",
    "ControlPath=none",
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ServerAliveInterval=30",
    "-o",
    "ServerAliveCountMax=3",
    "root@colab-runtime",
  ];

  const proc = Bun.spawn(cmd, {
    env,
    cwd: paths.rootDir,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });

  let alive = true;
  let stderrTail = "";

  // Drain stderr continuously in background so the pipe buffer never fills and blocks ssh.
  void drainStream(proc.stderr as ReadableStream<Uint8Array> | null, (line) => {
    stderrTail = appendBounded(stderrTail, line + "\n", 8192);
  });

  const exited = proc.exited.then((code) => {
    alive = false;
    return code;
  });

  return {
    pid: proc.pid,
    force,
    exited,
    getStderrTail: () => stderrTail,
    isAlive: () => alive,
    kill: () => {
      if (!alive) return;
      alive = false;
      try {
        proc.kill("SIGTERM");
      } catch {
        // Already exited.
      }
      const t = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Ignore.
        }
      }, 2000);
      t.unref?.();
    },
  };
}

export async function checkLocalHealth(
  localPort: number,
  timeoutMs = 2500,
  signal?: AbortSignal,
): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  timer.unref?.();
  const onAbort = () => ctl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    // Loopback URL automatically bypasses proxy in host.js.
    const res = await fetch(`http://127.0.0.1:${localPort}/health`, {
      method: "GET",
      signal: ctl.signal,
    });
    return res.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: unknown) {
    return (e as { code?: string })?.code === "EPERM";
  }
}

export function killPidQuietly(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 1) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // Already dead.
  }
}
