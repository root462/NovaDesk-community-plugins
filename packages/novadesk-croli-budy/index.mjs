import { localConnection, checkConnection, manualAccount } from "./connection.mjs"
import { execFile, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { accessSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
const execute = promisify(execFile)
export const PROVIDER = "croli"
export const BASE = "https://ds.croli.net/v1"
const SDK = "@ai-sdk/openai-compatible"
const PROVIDER_NAME = "Croli 免费模型"
export const DESKTOP_MODEL_IDS = Object.freeze([
  "gpt-6.1-sol",
  "claude-opus-5.5",
  "gpt-5.6-sol",
  "claude-sonnet-5-5",
  "DeepSeek-V4.1-Flash",
  "gpt-5.6-luna",
])
const MODEL_META = Object.freeze({
  "DeepSeek-V4.1-Flash": { name: "DeepSeek V4.1 Flash", context: 1_048_576, output: 384_000 },
  "gpt-6.1-sol": { name: "GPT-6.1 Sol", context: 1_050_000, output: 128_000 },
  "gpt-5.6-sol": { name: "GPT-5.6 Sol", context: 1_000_000, output: 128_000 },
  "gpt-5.6-luna": { name: "GPT-5.6 Luna", context: 1_000_000, output: 128_000 },
  "claude-opus-5.5": { name: "Claude Opus 5.5", context: 1_000_000, output: 128_000 },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", context: 1_000_000, output: 128_000 },
})
const UA = `novadesk-croli-budy/0.1.0 (${process.platform}; ${process.arch})`
const PROXY_PATTERN = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/r\/[a-f0-9]{16}\/v1$/
const KEY_PATTERN = /^[a-f0-9]{64}$/
const DISCOVERY_TTL = 15_000
const proxyStarts = new Map()
function probeUrl(input) {
  try {
    const url = typeof input === "string" ? new URL(input) : new URL(input?.url ?? String(input))
    const base = new URL(BASE)
    if (url.origin === base.origin && url.pathname.startsWith(`${base.pathname}/`)) return url
  } catch {}
  return null
}

function authKeyOf(auth) {
  const value = [auth?.access, auth?.key, auth?.token].map((x) => String(x ?? "").trim()).find(Boolean)
  return value ?? ""
}

function jwtSubject(token) {
  try {
    return String(JSON.parse(Buffer.from(String(token || "").split(".")[1] || "", "base64url")).sub || "")
  } catch {
    return ""
  }
}

function canonicalPath(value) {
  const path = String(value || "").replace(/[\\/]+/g, "/")
  return process.platform === "win32" ? path.toLowerCase() : path
}

export function croliAuthCandidates(env = process.env) {
  if (env.CROLI_AUTH_FILE) return [env.CROLI_AUTH_FILE]
  const paths = [
    env.APPDATA && join(env.APPDATA, "croli", "auth.json"),
    join(homedir(), ".config", "croli", "auth.json"),
  ]
  return [...new Set(paths.filter(Boolean))]
}

async function readAuthLike(file) {
  return jwtSubject(JSON.parse(await readFile(file, "utf8")).access_token)
}
const PEB_SCRIPT = String.raw`$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class NovaDeskPeb {
  [DllImport("kernel32.dll", SetLastError=true)] private static extern IntPtr OpenProcess(int a, bool i, int pid);
  [DllImport("kernel32.dll", SetLastError=true)] private static extern bool ReadProcessMemory(IntPtr h, IntPtr a, byte[] b, int s, out IntPtr r);
  [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr h);
  [DllImport("ntdll.dll")] private static extern int NtQueryInformationProcess(IntPtr h, int c, ref PBI p, int l, out int r);
  [StructLayout(LayoutKind.Sequential)]
  private struct PBI { public IntPtr R1; public IntPtr Peb; public IntPtr R20; public IntPtr R21; public IntPtr Pid; public IntPtr R3; }
  private static long Q(IntPtr h, long addr) {
    byte[] b = new byte[8]; IntPtr rd;
    if (!ReadProcessMemory(h, (IntPtr)addr, b, 8, out rd)) return -1;
    return BitConverter.ToInt64(b, 0);
  }
  public static string Get(int pid) {
    IntPtr h = OpenProcess(0x1010, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      PBI p = new PBI(); int l;
      if (NtQueryInformationProcess(h, 0, ref p, Marshal.SizeOf(p), out l) != 0) return null;
      long pp = Q(h, p.Peb.ToInt64() + 0x20);
      long env = Q(h, pp + 0x80);
      long size = Q(h, pp + 0x3F0);
      if (size <= 0 || size > 4194304) size = 65536;
      byte[] buf = new byte[size]; IntPtr rd;
      if (!ReadProcessMemory(h, (IntPtr)env, buf, (int)size, out rd)) return null;
      int n = (int)rd;
      for (int i = 0; i + 3 < n; i += 2) {
        if (buf[i] == 0 && buf[i+1] == 0 && buf[i+2] == 0 && buf[i+3] == 0) { n = i; break; }
      }
      return Encoding.Unicode.GetString(buf, 0, n);
    } finally { CloseHandle(h); }
  }
}
'@
$procs = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name)
$children = @{}
foreach ($p in $procs) {
  $parent = [int]$p.ParentProcessId
  if (-not $children.ContainsKey($parent)) { $children[$parent] = New-Object System.Collections.ArrayList }
  [void]$children[$parent].Add([int]$p.ProcessId)
}
$result = New-Object System.Collections.ArrayList
foreach ($server in ($procs | Where-Object { $_.Name -eq 'croli-server.exe' })) {
  $queue = New-Object System.Collections.Queue
  $seen = @{}
  $root = [int]$server.ProcessId
  $queue.Enqueue($root); $seen[$root] = $true
  while ($queue.Count -gt 0) {
    $cur = $queue.Dequeue()
    if ($children.ContainsKey($cur)) {
      foreach ($child in $children[$cur]) {
        if (-not $seen.ContainsKey($child)) { $seen[$child] = $true; $queue.Enqueue($child) }
      }
    }
  }
  foreach ($id in @($seen.Keys)) {
    $env = [NovaDeskPeb]::Get([int]$id)
    if (-not $env) { continue }
    $kv = @{}
    foreach ($line in $env.Split([char]0)) {
      $i = $line.IndexOf('=')
      if ($i -gt 0) { $kv[$line.Substring(0, $i)] = $line.Substring($i + 1) }
    }
    if (-not $kv.ContainsKey('CODEX_CONFIG') -or -not $kv.ContainsKey('CROLI_FREE_CODEX_KEY')) { continue }
    try { $cfg = $kv['CODEX_CONFIG'] | ConvertFrom-Json } catch { continue }
    if (-not $cfg) { continue }
    $name = $cfg.model_provider
    if (-not $name) { $name = 'croli' }
    $provider = $cfg.model_providers.$name
    if (-not $provider) { continue }
    if ($provider.env_key -ne 'CROLI_FREE_CODEX_KEY') { continue }
    [void]$result.Add([pscustomobject]@{
      dataDir = $kv['CROLI_DATA_DIR'];
      baseUrl = $provider.base_url;
      token = $kv['CROLI_FREE_CODEX_KEY']
    })
  }
}
if ($result.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($result) -Compress }`
let pebScriptReady = null
function ensurePebScript() {
  if (!pebScriptReady) {
    pebScriptReady = (async () => {
      const file = join(tmpdir(), "croli-free-peb.ps1")
      await writeFile(file, PEB_SCRIPT, "utf8")
      return file
    })()
    pebScriptReady.catch(() => { pebScriptReady = null })
  }
  return pebScriptReady
}

export function readInjectedProxy(text) {
  const token = String(text || "").match(/(?:^| )CROLI_FREE_CODEX_KEY=([^ ]*)/)?.[1] || ""
  if (!KEY_PATTERN.test(token)) return null
  const start = text.indexOf(" CODEX_CONFIG=")
  if (start < 0) return null
  const rest = text.slice(start + " CODEX_CONFIG=".length)
  let depth = 0
  let quoted = false
  let escaped = false
  let length = 0
  for (const character of rest) {
    length++
    if (escaped) { escaped = false; continue }
    if (character === "\\" && quoted) { escaped = true; continue }
    if (character === '"') { quoted = !quoted; continue }
    if (quoted) continue
    if (character === "{") depth++
    if (character === "}" && --depth === 0) break
  }
  try {
    const config = JSON.parse(rest.slice(0, length))
    const provider = config.model_providers?.[config.model_provider || "croli"]
    if (provider?.env_key !== "CROLI_FREE_CODEX_KEY") return null
    const baseURL = provider.base_url
    if (!PROXY_PATTERN.test(baseURL)) return null
    return { baseURL, token }
  } catch {
    return null
  }
}
const cache = new Map()
export async function discoverDesktopProxy(auth, { authFile = auth?.metadata?.croliAuthFile, platform = process.platform, run = execute, fresh = false } = {}) {
  const uid = auth?.metadata?.userId || auth?.uid
  if (!uid || auth?.type === "api") return null
  if (platform !== "win32") return null
  const cacheKey = `${platform}\n${String(authFile || "")}\n${uid}`
  if (!fresh && cache.has(cacheKey) && Date.now() - cache.get(cacheKey).at < DISCOVERY_TTL) {
    const hit = cache.get(cacheKey)
    if (hit.busy) return await hit.busy
    return hit.proxy
  }
  const promise = (async () => {
    try {
      return await discoverWindowsOrMac({ authFile: String(authFile || ""), uid, run })
    } catch {
      return null
    }
  })()
  cache.set(cacheKey, { at: Date.now(), busy: promise })
  try {
    const proxy = await promise
    cache.set(cacheKey, { at: Date.now(), proxy })
    return proxy
  } catch {
    return null
  }
}

async function discoverWindowsOrMac({ authFile, uid, run }) {
  const rows = await pebScan(run)
  const wanted = authFile ? canonicalPath(authFile) : ""
  for (const row of rows) {
    const candidate = join(row.dataDir || "", "auth.json")
    if (wanted && canonicalPath(candidate) === wanted) return { baseURL: row.baseUrl, token: row.token }
  }
  for (const row of rows) {
    if (!(await uidMatch(row, uid))) continue
    return { baseURL: row.baseUrl, token: row.token }
  }
  return null
}

async function uidMatch(row, uid) {
  try {
    return (await readAuthLike(join(row.dataDir || "", "auth.json"))) === uid
  } catch {
    return false
  }
}

export function forgetDesktopProxy(authFile) {
  for (const key of [...cache.keys()]) {
    if (!authFile || key.includes(authFile)) cache.delete(key)
  }
}

async function pebScan(run) {
  const script = await ensurePebScript()
  let stdout = ""
  try {
    const result = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { timeout: 25_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true })
    stdout = String(result.stdout || "")
  } catch {
    return []
  }
  let parsed
  try { parsed = JSON.parse(stdout.trim() || "[]") } catch { return [] }
  const rows = Array.isArray(parsed) ? parsed : parsed?.baseUrl ? [parsed] : []
  return rows.filter((row) => row && PROXY_PATTERN.test(String(row.baseUrl || "")) && KEY_PATTERN.test(String(row.token || "")))
}

function findInstall() {
  const candidates = [
    process.env.CROLI_INSTALL_DIR,
    ...(process.env.PROGRAMFILES ? [join(process.env.PROGRAMFILES, "Croli")] : []),
    ...(process.env["PROGRAMFILES(X86)"] ? [join(process.env["PROGRAMFILES(X86)"], "Croli")] : []),
    ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "Programs", "Croli")] : []),
    "C:/Program Files/Croli",
    "C:/Program Files (x86)/Croli",
    "D:/Program Files/Croli",
  ].filter(Boolean)
  for (const candidate of candidates) {
    const app = join(candidate, "Croli.exe")
    if (hasSync(app)) return app
  }
  return null
}

function hasSync(path) {
  try { accessSync(path); return true } catch { return false }
}

async function desktopRunning() {
  try {
    const { stdout } = await execute("tasklist", ["/FI", "IMAGENAME eq Croli.exe", "/NH", "/FO", "CSV"], { timeout: 8000, windowsHide: true })
    return /^"Croli\.exe"/im.test(String(stdout || "").trim())
  } catch {
    return false
  }
}

async function launchDesktop(app) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE
  return new Promise((resolve) => {
    try {
      const child = spawn(app, [], { detached: true, windowsHide: true, stdio: "ignore", env })
      child.once("error", () => resolve(false))
      child.once("spawn", () => {
        child.unref()
        resolve(true)
      })
    } catch {
      resolve(false)
    }
  })
}

async function waitForProxy(auth, desktopProxy, { timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000))
    const proxy = await desktopProxy(auth, { fresh: true })
    if (proxy) return proxy
  }
  return null
}

function staticModels(showUnstable = false) {
  const out = {}
  for (const id of DESKTOP_MODEL_IDS) {
    if (!showUnstable && id === "gpt-5.6-luna") continue
    const meta = MODEL_META[id]
    out[id] = {
      id,
      name: meta.name,
      api: { id, url: BASE, npm: SDK },
      status: "active",
      free: false,
      limit: { context: meta.context, output: meta.output },
      modalities: { input: ["text", "image"], output: ["text"] },
      capabilities: {
        temperature: true,
        reasoning: true,
        toolcall: true,
        attachment: true,
        input: { text: true, image: true, audio: false, video: false, pdf: false },
        output: { text: true },
      },
      variants: Object.fromEntries(["low", "medium", "high"].map((effort) => [effort, {}])),
    }
  }
  return out
}

async function resolveProxy(auth, desktopProxy, force = false, autoStart = true) {
  const proxy = await desktopProxy(auth, { fresh: force })
  if (proxy || !autoStart || process.platform !== "win32") return proxy
  const uid = auth?.metadata?.userId || auth?.uid || "default"
  const previous = proxyStarts.get(uid)
  if (previous) return previous
  const start = (async () => {
    const current = await desktopProxy(auth, { fresh: true })
    if (current) return current
    if (await desktopRunning()) return null
    const app = findInstall()
    if (!app || !await launchDesktop(app)) return null
    return waitForProxy(auth, desktopProxy)
  })().finally(() => proxyStarts.delete(uid))
  proxyStarts.set(uid, start)
  return start
}

async function sendGatewayRequest(input, init, auth, { fetchImpl = fetch, includeUsage = true, desktopProxy, autoStart = true } = {}) {
  const url = probeUrl(input)
  if (!url) return jsonError("拒绝向非 Croli 网关地址转发请求", 400, "invalid_request")
  const key = authKeyOf(auth)
  if (!key) return jsonError("未配置 Croli 网关 API Key", 401, "sign_in_required")
  if (key.split(".").length === 3 && key.startsWith("eyJ")) {
    return jsonError("这里需要 csk_ 网关 Key 或从本机登录态导入，而不是 Croli 登录 JWT", 401, "sign_in_required")
  }
  let target
  let token
  if (auth?.metadata?.kind === "croli-local-manual") {
    const proxy = localConnection({ baseURL: auth.metadata.baseURL, key })
    target = `${proxy.baseURL}${url.pathname.slice(new URL(BASE).pathname.length)}${url.search}`
    token = proxy.token
  } else if (auth?.metadata?.kind === "croli-desktop-proxy") {
    const proxy = await resolveProxy(auth, desktopProxy, false, autoStart)
    if (!proxy) {
      return jsonError(
        "Croli 本机代理不可用：没找到官方注入的代理，自动拉起桌面端后也没成功。请打开客户端并启动一次免费 Codex 会话后重试。",
        503, "upstream_unavailable",
      )
    }
    target = `${proxy.baseURL}${url.pathname.slice(new URL(BASE).pathname.length)}${url.search}`
    token = proxy.token
  } else {
    target = url.toString()
    token = key
  }
  const request = input instanceof Request ? input : null
  const incoming = new Headers(init?.headers ?? request?.headers ?? {})
  const headers = { authorization: `Bearer ${token}`, "user-agent": UA }
  for (const [name, value] of incoming) {
    const lower = name.toLowerCase()
    if (lower.startsWith("x-croli-")) continue
    if (["authorization", "x-api-key", "x-goog-api-key", "host", "content-length", "content-encoding", "user-agent"].includes(lower)) continue
    headers[name] = value
  }
  if (!Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) headers["content-type"] = "application/json"
  let body = init?.body
  if (body === undefined && request) body = await request.clone().text()
  if (typeof body === "string") body = prepareBody(body, includeUsage)
  try {
    const response = await fetchImpl(target, {
      method: init?.method ?? request?.method ?? "POST",
      headers,
      body,
      signal: init?.signal ?? request?.signal ?? AbortSignal.timeout(300_000),
      redirect: "error",
    })
    if ((response.status === 401 || response.status === 403) && auth?.metadata?.kind === "croli-desktop-proxy") {
      forgetDesktopProxy(auth.metadata.croliAuthFile)
      const renewed = await resolveProxy(auth, desktopProxy, true, autoStart)
      if (renewed && (renewed.token !== token || `${renewed.baseURL}${url.pathname.slice(new URL(BASE).pathname.length)}${url.search}` !== target) && (body == null || typeof body === "string")) {
        const retryTarget = `${renewed.baseURL}${url.pathname.slice(new URL(BASE).pathname.length)}${url.search}`
        const retryHeaders = { ...headers, authorization: `Bearer ${renewed.token}` }
        await response.body?.cancel()
        return await fetchImpl(retryTarget, { method: init?.method ?? request?.method ?? "POST", headers: retryHeaders, body, signal: init?.signal ?? request?.signal ?? AbortSignal.timeout(300_000), redirect: "error" })
      }
    }
    return response
  } catch (error) {
    const kind = ["TimeoutError", "AbortError"].includes(error?.name) ? "timeout" : "network"
    return jsonError(
      `Croli 网关${kind === "timeout" ? "超时" : "网络错误"}：${error?.message ?? error}`,
      kind === "timeout" ? 504 : 503,
      kind === "timeout" ? "upstream_timeout" : "upstream_unavailable",
    )
  }
}

function prepareBody(raw, includeUsage) {
  try {
    const body = JSON.parse(raw)
    if (!body || typeof body !== "object" || Array.isArray(body)) return raw
    let changed = false
    if (typeof body.model === "string" && body.model.startsWith("croli/")) {
      body.model = body.model.slice("croli/".length)
      changed = true
    }
    if (includeUsage && body.stream === true && !(body.stream_options?.include_usage === true)) {
      body.stream_options = { ...(body.stream_options || {}), include_usage: true }
      changed = true
    }
    return changed ? JSON.stringify(body) : raw
  } catch {
    return raw
  }
}

function jsonError(message, status, code, extra = {}) {
  const { signIn, ...headers } = extra
  return new Response(JSON.stringify({ error: { message, type: code, code, status } }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...(signIn ? { "x-novadesk-sign-in": signIn } : {}) },
  })
}

export async function readDesktopSignIn({ authFile, env = process.env } = {}) {
  const files = authFile ? [authFile] : croliAuthCandidates(env)
  let document
  let source
  let lastError
  for (const file of files) {
    try {
      const parsed = JSON.parse(await readFile(file, "utf8"))
      if (!jwtSubject(parsed.access_token)) throw new Error("登录态缺少有效的账号标识")
      document = parsed
      source = file
      break
    } catch (error) {
      lastError = error
    }
  }
  if (!document) throw new Error(`没有读到 Croli 登录态：${lastError?.message || "auth.json 不存在"}`)
  const uid = jwtSubject(document.access_token)
  return {
    key: "croli-desktop-proxy",
    refresh: "",
    expiresAt: 0,
    uid,
    metadata: {
      kind: "croli-desktop-proxy",
      userId: uid,
      croliAuthFile: source,
    },
    source,
  }
}

async function readCroliAccessToken(auth) {
  const file = auth?.metadata?.croliAuthFile
  if (!file) return ""
  try {
    const data = JSON.parse(await readFile(file, "utf8"))
    return typeof data.access_token === "string" ? data.access_token : ""
  } catch {
    return ""
  }
}

async function dailyCheckin(getAuth, request = fetch) {
  const auth = await getAuth()
  const token = await readCroliAccessToken(auth)
  if (!token) return { outcome: "ineligible", message: "本机登录态没有可用的任务凭据" }
  const headers = { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" }
  const homeResponse = await request("https://ds.croli.net/credits/v1/ops/home", { headers, redirect: "error", signal: AbortSignal.timeout(30_000) })
  if (!homeResponse.ok) return { outcome: "failed", message: `任务查询失败（HTTP ${homeResponse.status}）` }
  const home = await homeResponse.json()
  const tasks = (home?.programs ?? []).flatMap((program) => Array.isArray(program?.tasks) ? program.tasks : [])
  const task = tasks.find((item) => item?.key === "daily-checkin")
  if (!task?.id) return { outcome: "ineligible", message: "当前账号没有每日签到任务" }
  const status = String(task.status || "").toLowerCase()
  if (["claimed", "completed", "complete", "done"].includes(status)) {
    return { outcome: "done", credit: 0, streak: Number(task.streak?.current) || 0, message: "今日已签到" }
  }
  const response = await request("https://ds.croli.net/credits/v1/ops/checkin", {
    method: "POST", headers, body: JSON.stringify({ taskId: task.id }), redirect: "error", signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) return { outcome: "failed", message: `签到失败（HTTP ${response.status}）` }
  const result = await response.json()
  const streak = Number(result?.streak?.current ?? result?.streak) || 0
  if (result?.alreadyCheckedIn) return { outcome: "done", credit: 0, streak, message: "今日已签到" }
  return { outcome: "claimed", credit: Number(result?.creditsAwarded) || 0, streak, message: "签到完成" }
}

const OPS_BASE = "https://ds.croli.net/credits/v1/ops"
const TASK_DONE = new Set(["claimed", "completed", "complete", "done"])
const firstChatRuns = new Map()
const firstChatDone = new Set()

function taskOf(home, key) {
  for (const program of home?.programs ?? []) {
    for (const task of program?.tasks ?? []) if (task?.key === key) return task
  }
  return null
}

async function opsCall(token, path, fetchImpl, { method = "GET", body } = {}) {
  const response = await fetchImpl(`${OPS_BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return await response.json()
}

async function claimFirstChat(getAuth, model, fetchImpl) {
  const auth = await getAuth()
  const token = await readCroliAccessToken(auth)
  if (!token) return null
  const task = taskOf(await opsCall(token, "/home", fetchImpl), "daily-first-chat")
  if (!task?.id) return null
  const uid = String(auth?.metadata?.userId || auth?.uid || "")
  const stamp = `${uid}\n${task.periodKey}`
  if (firstChatDone.has(stamp) || TASK_DONE.has(String(task.status).toLowerCase())) {
    firstChatDone.add(stamp)
    return "done"
  }
  const running = firstChatRuns.get(stamp)
  if (running) return running
  const run = (async () => {
    await opsCall(token, "/events", fetchImpl, {
      method: "POST",
      body: {
        eventKey: task.eventKey,
        eventId: `novadesk-croli-${createHash("sha256").update(uid || "account").digest("hex").slice(0, 12)}-${task.periodKey}`,
        metadata: { source: "novadesk-croli", model: String(model || "unknown").slice(0, 128) },
      },
    })
    let current = taskOf(await opsCall(token, "/home", fetchImpl), "daily-first-chat")
    if (!TASK_DONE.has(String(current?.status).toLowerCase()) && current?.status === "claimable") {
      await opsCall(token, `/tasks/${encodeURIComponent(current.id)}/claim`, fetchImpl, {
        method: "POST",
        body: { milestoneIndex: 0, periodKey: current.periodKey },
      })
      current = taskOf(await opsCall(token, "/home", fetchImpl), "daily-first-chat")
    }
    const done = TASK_DONE.has(String(current?.status).toLowerCase())
    if (done) firstChatDone.add(stamp)
    return done ? "claimed" : "reported"
  })().finally(() => firstChatRuns.delete(stamp))
  firstChatRuns.set(stamp, run)
  return run
}

async function streamFinished(response) {
  if (!response.body) return false
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return false
      text = (text + decoder.decode(value, { stream: true })).slice(-4096)
      if (text.includes("[DONE]") || text.includes("message_stop") || /"(finish_reason|stop_reason)"\s*:\s*"/.test(text)) return true
    }
  } catch {
    return false
  } finally {
    reader.cancel().catch(() => {})
  }
}

function completionOf(response) {
  const type = String(response.headers.get("content-type") || "").toLowerCase()
  let copy
  try {
    copy = response.clone()
  } catch {
    return null
  }
  if (type.includes("text/event-stream")) return streamFinished(copy)
  if (type.includes("json")) {
    return copy.json()
      .then((payload) => Array.isArray(payload?.choices) && payload.choices.length > 0 && Boolean(payload.choices[0]?.message))
      .catch(() => false)
  }
  return null
}

async function dailyUsage(getAuth, fetchImpl) {
  const auth = await getAuth()
  const token = await readCroliAccessToken(auth)
  if (!token) return { error: "这个账号没有本机登录凭据，读不到额度", windows: [] }
  const response = await fetchImpl("https://ds.croli.net/credits/v1/account/balance", {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) return { error: `额度查询失败（HTTP ${response.status}）`, windows: [] }
  const data = await response.json()
  const balance = Number(data?.balance)
  const trial = data?.trial
  const limit = Number(trial?.dailyLimitCredits)
  const used = Number(trial?.usedCredits)
  const windows = []
  if (trial?.active === true && Number.isFinite(limit) && limit > 0 && Number.isFinite(used)) {
    windows.push({
      name: "今日免费额度",
      used: Math.round((used / limit) * 10000) / 100,
      amount: used,
      limit,
      unit: "积分",
      resetsAt: trial.nextResetAt,
    })
  }
  if (Number.isFinite(balance)) windows.push({ name: "积分余额", balance, unit: "积分", display: `${balance} 积分` })
  if (!windows.length) return { error: "余额接口没有返回可用数值", windows }
  return { plan: "Croli", windows }
}

function optionOf(ctx, key, fallback) {
  if (typeof ctx?.novadesk?.option !== "function") return fallback
  const value = ctx.novadesk.option(PROVIDER, key)
  return typeof value === "boolean" ? value : fallback
}

export const CroliProviderPlugin = async (_ctx = {}, _options = {}) => {
  const desktopProxy = _options.desktopProxy || discoverDesktopProxy
  const fetchImpl = _options.fetchImpl || globalThis.fetch
  const autoStart = optionOf(_ctx, "auto-start", true)
  let pendingConnection = null
  const option = (key, fallback) => optionOf(_ctx, key, fallback)
  const watchFirstChat = (response, getAuth, init) => {
    if (option("auto-first-chat", true) !== true) return
    if (!response || response.status !== 200) return
    const completed = completionOf(response)
    if (!completed) return
    let model = "unknown"
    try {
      const raw = typeof init?.body === "string" ? init.body : ""
      model = String(JSON.parse(raw)?.model ?? model).replace(/^croli\//, "")
    } catch {}
    completed
      .then((ok) => ok && claimFirstChat(getAuth, model, fetchImpl))
      .catch(() => {})
  }
  const importResult = async () => {
    try {
      const imported = await readDesktopSignIn()
      return {
        type: "success",
        accountId: "",
        access: imported.key,
        refresh: imported.refresh,
        expires: imported.expiresAt,
        uid: imported.uid,
        metadata: imported.metadata,
      }
    } catch (error) {
      return { type: "failed", error: `${error?.message ?? error}` }
    }
  }
  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: SDK,
        api: BASE,
        models: staticModels(option("show-unstable-models", false)),
      }
    },
    auth: {
      provider: PROVIDER,
      maxConcurrency: 4,
      refreshLead: 5 * 60_000,
      options: [
        { key: "auto-checkin", label: "自动签到", description: "由 novadesk 调度每日签到，不会上报虚假的首聊事件。", default: true },
        { key: "auto-first-chat", label: "自动领取每日首聊奖励", description: "只在一次真实对话正常结束后上报，不会计入失败的请求。", default: true },
        { key: "auto-start", label: "客户端未运行时自动启动", description: "关闭后只使用已经存在的本机代理。", default: true },
        { key: "show-unstable-models", label: "显示不稳定模型", description: "显示上游可能返回 500 的 gpt-5.6-luna。", default: false },
        {
          key: "stream-usage",
          label: "回传 Token 用量",
          description: "流式请求末尾带上 include_usage 用量统计。",
          default: true,
        },
      ],
      methods: [
        {
          type: "oauth",
          label: "手动导入本机地址和 Key",
          prompts: [{ type: "text", key: "connection", message: "本机地址 | Key", description: "也支持两行文本或 JSON。只允许本机回环地址。" }],
          async ask(inputs = {}) {
            pendingConnection = null
            try {
              pendingConnection = localConnection(inputs.connection)
              return null
            } catch {
              return { type: "text", key: "connection", message: "连接格式无效，请输入本机地址 | Key" }
            }
          },
          async authorize() {
            const connection = pendingConnection
            pendingConnection = null
            if (!connection) throw new Error("请先填写本机连接")
            return {
              url: connection.baseURL,
              method: "auto",
              opened: true,
              instructions: "正在验证本机模型目录。",
              async callback() {
                if (!await checkConnection(connection, fetchImpl)) return { type: "failed", error: "本机连接无效或没有识别到 Croli 模型" }
                return manualAccount(connection)
              },
            }
          },
        },
        {
          type: "oauth",
          label: "从本机 Croli 登录态导入",
          async authorize() {
            return {
              url: "https://www.croli.net/",
              instructions: "读取一次本机登录态并登记为桌面代理账号；不会打开浏览器。",
              method: "auto",
              opened: true,
              callback: importResult,
            }
          },
        },
        {
          type: "api",
          label: "Croli 网关 API Key",
          placeholder: "csk_...",
        },
      ],
      async usage(getAuth) {
        const auth = await getAuth()
        if (!authKeyOf(auth)) return { error: "未登录", windows: [] }
        try {
          return await dailyUsage(getAuth, fetchImpl)
        } catch (error) {
          return { error: String(error?.message ?? error), windows: [] }
        }
      },
      async checkin(getAuth) {
        if (option("auto-checkin", true) !== true) return { outcome: "inactive", message: "自动签到已关闭" }
        try {
          return await dailyCheckin(getAuth, fetchImpl)
        } catch (error) {
          return { outcome: "failed", message: String(error?.message ?? error) }
        }
      },
      async refresh(auth) {
        return auth?.type === "api" ? undefined : auth
      },
      async loader(getAuth) {
        const auth = await getAuth()
        const key = authKeyOf(auth)
        if (!key) return {}
        const includeUsage = option("stream-usage", true)
        return {
          baseURL: BASE,
          apiKey: key,
          headers: { "user-agent": UA },
          async fetch(input, init) {
            const fresh = await getAuth()
            try {
              const response = await sendGatewayRequest(input, init, fresh, { includeUsage, desktopProxy, fetchImpl, autoStart })
              watchFirstChat(response, getAuth, init)
              return response
            } catch (error) {
              return jsonError(String(error?.message ?? error), 503, "upstream_unavailable")
            }
          },
        }
      },
    },
    provider: {
      id: PROVIDER,
      async models(_provider, { auth } = {}) {
        const fallback = staticModels(option("show-unstable-models", false))
        if (!authKeyOf(auth)) return fallback
        if (auth?.metadata?.kind === "croli-local-manual") {
          const proxy = localConnection({ baseURL: auth.metadata.baseURL, key: authKeyOf(auth) })
          const live = await checkConnection(proxy, fetchImpl)
          return live ? Object.fromEntries(Object.entries(fallback).filter(([id]) => live.includes(id))) : fallback
        }
        if (auth?.metadata?.kind === "croli-desktop-proxy") {
          try {
            const proxy = await resolveProxy(auth, desktopProxy, false, autoStart)
            if (proxy) {
              const live = await checkConnection(proxy, fetchImpl)
              if (live?.length) {
                const out = {}
                for (const id of Object.keys(fallback)) if (live.includes(id)) out[id] = fallback[id]
                return out
              }
              return fallback
            }
          } catch {
          }
          return fallback
        }
        return fallback
      },
    },
  }
}

export default { server: CroliProviderPlugin }
