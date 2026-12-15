/**
 * Standalone HTTP password + TOTP authentication adapter.
 * No external auth service, no Playwright and no Codex CLI process.
 *
 * The Python worker runs the Platform OAuth client and curl_cffi request
 * flow. Platform tokens are NOT assumed to be accepted by the Codex backend:
 * callers must validate them against the actual model endpoint before placing
 * accounts in the pool.
 */
import { spawn } from "node:child_process";
import { mkdir, access } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PYDIR = join(dirname(fileURLToPath(import.meta.url)), "../python");
const WORKER = join(PYDIR, "auth_worker.py");
const REQUIREMENTS = join(PYDIR, "requirements.txt");
let setup = null;
let setupRoot = "";

function poolRoot() {
  return process.env.NOVADESK_GPT_POOL_HOME || join(homedir(), ".novadesk-gpt-pool");
}

function venvPaths(root) {
  const venv = join(root, "python-venv");
  const bin = platform() === "win32" ? join(venv, "Scripts", "python.exe") : join(venv, "bin", "python");
  return { venv, bin };
}

function summarizeSetupStderr(raw) {
  const text = String(raw || "")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/[\r\n\0\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(-160);
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

function run(command, args, { input = "", timeout = 120000, signal, includeStderr = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true,
      signal, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1" },
    });
    let stdout = "", stderr = "", ended = false;
    const timer = setTimeout(() => child.kill(), timeout);
    timer.unref?.();
    function finish(err, output) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(output);
    }
    child.once("error", () => finish(new Error("Python authentication worker could not start")));
    child.stdout.on("data", (part) => {
      stdout += String(part);
      if (stdout.length > 1024 * 1024) child.kill();
    });
    child.stderr.on("data", (part) => {
      if (stderr.length < 1024 * 1024) {
        stderr += String(part).slice(0, 1024 * 1024 - stderr.length);
      }
    });
    child.once("close", (code) => {
      if (code !== 0) {
        const detail = includeStderr ? summarizeSetupStderr(stderr) : "";
        finish(new Error(detail ? `Python authentication worker stopped: ${detail}` : "Python authentication worker stopped"));
      } else finish(null, stdout);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function locatePython() {
  if (process.env.NOVADESK_GPT_POOL_PYTHON) {
    const python = process.env.NOVADESK_GPT_POOL_PYTHON;
    await run(python, ["-c", "import sys;print(sys.version_info.major)"], { timeout: 15000 });
    return { python, prefix: [] };
  }
  const candidates = platform() === "win32" ?
    [{ python: "py", prefix: ["-3"] }, { python: "python", prefix: [] }] :
    [{ python: "python3", prefix: [] }, { python: "python", prefix: [] }];
  for (const candidate of candidates) {
    try {
      const out = await run(candidate.python, [...candidate.prefix, "-c", "import sys;print(sys.version_info.major)"], { timeout: 15000 });
      if (out.trim() === "3") return candidate;
    } catch {}
  }
  throw new Error("未找到可用 Python 3，GPT 生图号池 的 HTTP 登录运行环境无法初始化");
}

async function ensureWorkerPython(root) {
  const { venv, bin } = venvPaths(root);
  if (await exists(bin)) {
    try {
      await run(bin, ["-c", "import curl_cffi"], { timeout: 15000 });
      return bin;
    } catch {}
  }
  await mkdir(root, { recursive: true, mode: 0o700 });
  const base = await locatePython();
  if (!(await exists(bin))) {
    try {
      await run(base.python, [...base.prefix, "-m", "venv", venv], { timeout: 180000, includeStderr: true });
    } catch (err) {
      throw new Error(`Python 虚拟环境初始化失败（Linux 请确认已安装 python3-venv）：${summarizeSetupStderr(err?.message)}`);
    }
  }
  // Installer writes only to this plugin's own isolated Python environment.
  // No global pip configuration or parent app is modified.
  try {
    await run(bin, ["-m", "pip", "install", "--disable-pip-version-check",
      "-r", REQUIREMENTS], { timeout: 300000, includeStderr: true });
  } catch (err) {
    throw new Error(`Python 依赖 curl_cffi 的 pip 安装失败（请检查网络或代理）：${summarizeSetupStderr(err?.message)}`);
  }
  await run(bin, ["-c", "import curl_cffi"], { timeout: 15000, includeStderr: true });
  return bin;
}

export async function workerPython() {
  const root = poolRoot();
  if (!setup || setupRoot !== root) {
    setupRoot = root;
    setup = ensureWorkerPython(root).catch((error) => {
      if (setupRoot === root) setup = null;
      throw error;
    });
  }
  return setup;
}

export function normalizeWorkerResult(raw) {
  let parsed;
  try { parsed = JSON.parse(String(raw)); }
  catch { throw new Error("后台 HTTP 登录后端返回无效数据"); }
  if (parsed?.ok !== true)
    throw new Error("后台 HTTP 授权未完成（" + String(parsed?.error || "auth_failed").slice(0, 80) + "）");
  const accessToken = String(parsed.access_token || "");
  if (!accessToken || accessToken.length > 16384)
    throw new Error("HTTP 登录成功，但没有返回可用 access_token");
  return {
    access: accessToken,
    refresh: String(parsed.refresh_token || ""),
    id: String(parsed.id_token || ""),
  };
}

export async function loginHTTPAccount(account, { signal, proxy = "",
  worker = run, python = workerPython } = {}) {
  if (!account?.email || !account?.password)
    throw new Error("HTTP 登录需要邮箱和密码");
  if (signal?.aborted) throw new Error("HTTP 登录已取消");
  const command = await python();
  // One account per isolated worker so a failed account does not invalidate
  // a whole TXT batch. Input is never an argv argument or a log message.
  const output = await worker(command, [WORKER], {
    input: JSON.stringify({
      action: "authenticate", email: account.email, password: account.password,
      totp_secret: account.totp || "", proxy,
    }),
    timeout: 180000, signal,
  });
  const tokens = normalizeWorkerResult(output);
  return { tokens, email: account.email };
}
