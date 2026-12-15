// Copy text with the system's own tool. The body goes in over stdin, as
// an argument list rather than a shell string, and success is the tool's
// own exit status. A failure is reported, never guessed at.
import { spawn } from "node:child_process";

const TIMEOUT_MS = 5000;

export function clipboardCandidates(platform = process.platform, env = process.env) {
  if (platform === "darwin") return [{ command: "pbcopy", args: [] }];
  if (platform === "win32") {
    return [
      {
        command: "powershell.exe",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Text.Encoding]::UTF8; $t=[Console]::In.ReadToEnd(); Set-Clipboard -Value $t",
        ],
      },
    ];
  }

  const wayland = { command: "wl-copy", args: [] };
  const x11 = { command: "xclip", args: ["-selection", "clipboard", "-i"] };
  if (env.WAYLAND_DISPLAY) return [wayland, x11];
  if (env.DISPLAY) return [x11, wayland];
  return [wayland, x11];
}

function runCandidate(candidate, text, { timeoutMs, env, spawnImpl }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let child;
    try {
      child = spawnImpl(candidate.command, candidate.args, {
        stdio: ["pipe", "ignore", "pipe"],
        env,
        windowsHide: true,
      });
    } catch (error) {
      finish({ ok: false, error: error.message, missing: error.code === "ENOENT" });
      return;
    }

    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
      finish({ ok: false, error: "剪贴板命令超时" });
    }, timeoutMs);

    child.on("error", (error) => {
      clearTimeout(timer);
      finish({
        ok: false,
        error: error.message,
        missing: error.code === "ENOENT",
      });
    });
    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) finish({ ok: true });
      else finish({ ok: false, error: stderr.trim() || `命令退出码 ${code}` });
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(Buffer.from(text, "utf8"));
  });
}

export async function copyText(
  text,
  {
    platform = process.platform,
    env = process.env,
    spawnImpl = spawn,
    timeoutMs = TIMEOUT_MS,
    candidates = clipboardCandidates(platform, env),
  } = {},
) {
  if (typeof text !== "string") return { ok: false, error: "没有可复制的文本" };
  const failures = [];
  for (const candidate of candidates) {
    const result = await runCandidate(candidate, text, { timeoutMs, env, spawnImpl });
    if (result.ok) return { ok: true, command: candidate.command };
    failures.push(`${candidate.command}: ${result.error}`);
    // A tool that isn't installed is worth falling back from; one that
    // ran and failed may be the only clipboard this session has, but the
    // next candidate can still succeed, so try it too.
  }
  return { ok: false, error: failures.join("；") || "没有可用的系统剪贴板工具" };
}
