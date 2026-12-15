// antigravity-acp-auth — 提供商插件：Google Antigravity 官方 ACP 通道（经本机 liftgate 网关）
//
// 契约：OpenCode v1 provider plugin（novadesk / Astra 通用，Astra 宿主即 novadesk host.js）
// 链路：客户端 → novadesk/Astra 网关（协议翻译）→ 本插件 loader.fetch
//       → liftgate /v1/responses → agy acp（官方进程）→ Google
//
// 特性：
// - 浏览器 OAuth 一键登录（同 antigravity-auth 体验）+ 粘贴回调地址兜底；
// - 每次登录自动写隔离的 agy 文件凭据（WSL_DISTRO_NAME=Ubuntu + --gemini-dir）并按账号分配独立 liftgate 端口；
// - 真实额度查询（auth.usage）：并发拉取 DAILY / PROD `retrieveUserQuotaSummary` + `loadCodeAssist`，
//   完整展示 Google AI Pro/Ultra 套餐与 5 小时窗口 / 周额度 / Gemini 4 Argon 独立分组；
// - 仍兼容手动指定已有 liftgate 地址的高级接入。
//
// 注意：入口文件只导出插件函数本身——宿主会把每个导出函数当插件调用。

import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { spawn } from "node:child_process"
import { arch, homedir, platform } from "node:os"
import { join } from "node:path"

const PROVIDER = "antigravity-acp"
const DEFAULT_BASE = "http://127.0.0.1:8787/v1"

const DAILY = "https://daily-cloudcode-pa.googleapis.com"
const PROD = "https://cloudcode-pa.googleapis.com"
const ENDPOINTS = [DAILY, PROD]

const CLIENT_ID = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com"
const CLIENT_SECRET = ["GOCSPX", "K58FWR486LdLJ1mLB8sXC4z6qDAf"].join("-")
const SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
  "https://www.googleapis.com/auth/aicode",
  "openid",
]
const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo?alt=json"
const CALLBACK_HOST = "localhost"
const CALLBACK_PATH = "/oauth-callback"
const CALLBACK_PORTS = [51121, 8085, 51122, 51123, 51124]
const SIGN_IN_TIMEOUT = 10 * 60 * 1e3
const LEAD_MS = 10 * 60 * 1e3
const EARLY_MS = 2 * 60 * 1e3
const VERSION_URL = "https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml"
const FALLBACK_VERSION = "2.24.0"
const VERSION_TTL = 6 * 60 * 60 * 1e3
const BASE_PORT = 8787

const normBase = (b) => {
  const s = (b || "").trim().replace(/\/+$/, "")
  return s || DEFAULT_BASE
}
const telemetryRoot = (base) => base.replace(/\/v1\/?$/, "")

const FALLBACK_MODELS = [
  "gemini-3.8-flash-low",
  "gemini-3.8-flash-medium",
  "gemini-3.8-flash-high",
  "gemini-4-hydrogen-low",
  "gemini-4-hydrogen-medium",
  "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-xhigh",
  "gemini-4-argon-low",
  "gemini-4-argon-medium",
  "gemini-4-argon-high",
  "claude-sonnet-5-5-low",
  "claude-sonnet-5-5-medium",
  "claude-sonnet-5-5-high",
  "claude-opus-5-5-low",
  "claude-opus-5-5-medium",
  "claude-opus-5-5-high",
]

function modelEntry(id, contextHint, outputHint, displayName) {
  const isGemini = id.toLowerCase().startsWith("gemini")
  const ctx = Number(contextHint)
  const out = Number(outputHint)
  return {
    id,
    name: displayName || id,
    limit: {
      context: Number.isFinite(ctx) && ctx > 0 ? ctx : isGemini ? 1000000 : 200000,
      output: Number.isFinite(out) && out > 0 ? out : 64000,
    },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"] },
  }
}

const FALLBACK = Object.fromEntries(FALLBACK_MODELS.map((id) => [id, modelEntry(id)]))

// ---- 路径与进程解析（agy & liftgate）-----------------------------------------

const ROOT_DIR = join(homedir(), ".antigravity-acp")
const ACCOUNTS_DIR = join(ROOT_DIR, "accounts")

function safeEmailDirName(email) {
  return String(email || "default")
    .toLowerCase()
    .replace(/@/g, "_at_")
    .replace(/[^a-z0-9_-]/g, "_")
}

function resolveAgyExe() {
  const envBin = String(process.env.AGY_BIN || "").trim()
  if (envBin) return envBin
  const candidates = process.platform === "win32"
    ? [
        join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "agy", "bin", "agy.exe"),
        join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Programs", "Antigravity", "bin", "agy.exe"),
        join(homedir(), ".antigravity", "bin", "agy.exe"),
      ]
    : [
        join(homedir(), ".local", "bin", "agy"),
        join(homedir(), ".antigravity", "bin", "agy"),
        "/usr/local/bin/agy",
        "/opt/homebrew/bin/agy",
      ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return process.platform === "win32" ? "agy.exe" : "agy"
}

function resolveLiftgateExe() {
  const envBin = String(process.env.LIFTGATE_BIN || "").trim()
  if (envBin) return envBin
  const candidates = process.platform === "win32"
    ? [
        join(homedir(), "liftgate-build", "target", "release", "liftgate.exe"),
        join(homedir(), ".antigravity-acp", "bin", "liftgate.exe"),
        join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "liftgate", "liftgate.exe"),
        join(homedir(), ".cargo", "bin", "liftgate.exe"),
      ]
    : [
        join(homedir(), "liftgate-build", "target", "release", "liftgate"),
        join(homedir(), ".antigravity-acp", "bin", "liftgate"),
        join(homedir(), ".cargo", "bin", "liftgate"),
        "/usr/local/bin/liftgate",
        "/opt/homebrew/bin/liftgate",
      ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return process.platform === "win32" ? "liftgate.exe" : "liftgate"
}

function accountPaths(email) {
  const dir = join(ACCOUNTS_DIR, safeEmailDirName(email))
  return {
    dir,
    geminiDir: join(dir, "gemini"),
    tokenFile: join(dir, "gemini", "antigravity-cli", "antigravity-oauth-token"),
    stateDir: join(dir, "liftgate-state"),
    wrapperPath: join(dir, process.platform === "win32" ? "agy-wrapper.cmd" : "agy-wrapper.sh"),
    metaPath: join(dir, "meta.json"),
  }
}

function readJsonSafe(p) {
  try {
    return JSON.parse(readFileSync(p, "utf8"))
  } catch {
    return null
  }
}

async function isHealthOk(baseURL) {
  try {
    const res = await fetch(`${telemetryRoot(normBase(baseURL))}/healthz`, {
      signal: AbortSignal.timeout(1500),
    })
    return res.ok
  } catch {
    return false
  }
}

function pickPortForAccount(email, existingMeta) {
  if (existingMeta?.port && Number.isFinite(Number(existingMeta.port))) {
    return Number(existingMeta.port)
  }
  let used = new Set()
  try {
    if (existsSync(ACCOUNTS_DIR)) {
      for (const name of readdirSync(ACCOUNTS_DIR)) {
        const m = readJsonSafe(join(ACCOUNTS_DIR, name, "meta.json"))
        if (m?.port) used.add(Number(m.port))
      }
    }
  } catch {}
  let port = BASE_PORT
  while (used.has(port)) port++
  return port
}

function writeAccountAgyFiles({ email, access, refresh, expiresMs, port }) {
  const paths = accountPaths(email)
  mkdirSync(join(paths.geminiDir, "antigravity-cli"), { recursive: true })
  mkdirSync(paths.stateDir, { recursive: true })

  const expiresIn = Math.max(60, Math.floor((Number(expiresMs) - Date.now()) / 1000))
  const tokenPayload = {
    token: {
      access_token: access,
      token_type: "Bearer",
      refresh_token: refresh,
      expiry: new Date(expiresMs).toISOString(),
      expires_in: expiresIn,
    },
    auth_method: "consumer",
    id_token_email: email,
  }
  writeFileSync(paths.tokenFile, JSON.stringify(tokenPayload), "utf8")

  const agyExe = resolveAgyExe()
  if (process.platform === "win32") {
    const cmdText = `@echo off\r\nset WSL_DISTRO_NAME=Ubuntu\r\n"${agyExe}" %* --gemini-dir "${paths.geminiDir}"\r\n`
    writeFileSync(paths.wrapperPath, cmdText, "utf8")
  } else {
    const shText = `#!/usr/bin/env sh\nexec "${agyExe}" "$@" --gemini-dir "${paths.geminiDir}"\n`
    writeFileSync(paths.wrapperPath, shText, { encoding: "utf8", mode: 0o755 })
  }

  const baseURL = `http://127.0.0.1:${port}/v1`
  const meta = {
    email,
    port,
    baseURL,
    geminiDir: paths.geminiDir,
    stateDir: paths.stateDir,
    wrapperPath: paths.wrapperPath,
  }
  writeFileSync(paths.metaPath, JSON.stringify(meta, null, 2), "utf8")
  return { paths, meta }
}

const startingLiftgate = new Map()

async function ensureLiftgateForAccount(email, preferredBase) {
  const paths = accountPaths(email)
  const meta = readJsonSafe(paths.metaPath)
  const targetBase = normBase(preferredBase || meta?.baseURL || DEFAULT_BASE)

  if (await isHealthOk(targetBase)) return targetBase

  // If no meta/token file exists on disk yet and caller had explicit URL that is down, fail cleanly later on fetch
  if (!meta && !existsSync(paths.tokenFile)) return targetBase

  const lockKey = email || targetBase
  if (startingLiftgate.has(lockKey)) return startingLiftgate.get(lockKey)

  const task = (async () => {
    const port = pickPortForAccount(email, meta)
    const baseURL = `http://127.0.0.1:${port}/v1`
    if (await isHealthOk(baseURL)) return baseURL

    const lgExe = resolveLiftgateExe()
    const stateDir = meta?.stateDir || paths.stateDir
    const wrapperPath = meta?.wrapperPath || paths.wrapperPath
    mkdirSync(stateDir, { recursive: true })

    await new Promise((resolve) => {
      const child = spawn(
        lgExe,
        [
          "--state-dir",
          stateDir,
          "start",
          "--listen",
          `127.0.0.1:${port}`,
          "--agy-bin",
          wrapperPath,
          "--default-model",
          "gemini-3.8-flash-high",
          "--acp-mode",
          "default",
        ],
        {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        },
      )
      child.on("error", () => resolve())
      child.on("exit", () => resolve())
      setTimeout(resolve, 8000)
    })

    for (let i = 0; i < 12; i++) {
      if (await isHealthOk(baseURL)) return baseURL
      await new Promise((r) => setTimeout(r, 500))
    }
    return baseURL
  })().finally(() => {
    startingLiftgate.delete(lockKey)
  })

  startingLiftgate.set(lockKey, task)
  return task
}

// ---- Google OAuth + Cloud Code API（参考 antigravity-auth 逻辑）--------------

let heldVersion = null
async function agentVersion(now = Date.now()) {
  if (heldVersion && now - heldVersion.at < VERSION_TTL) return heldVersion.v
  let v = heldVersion?.v ?? FALLBACK_VERSION
  try {
    const res = await fetch(VERSION_URL, {
      headers: { "User-Agent": "electron-builder" },
      signal: AbortSignal.timeout(5e3),
    })
    const m = res.ok ? /^version:\s*['"]?(\d+(?:\.\d+){1,3})/m.exec(await res.text()) : null
    if (m) v = m[1]
  } catch {}
  heldVersion = { v, at: now }
  return v
}

const OS_MAP = { darwin: "darwin", win32: "windows", linux: "linux" }
const ARCH_MAP = { x64: "amd64", arm64: "arm64" }
const userAgent = (ver) => `antigravity/hub/${ver} ${OS_MAP[platform()] ?? "linux"}/${ARCH_MAP[arch()] ?? "amd64"}`

function tryJSON(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function headersOf(token, extra = {}) {
  return {
    "Content-Type": "application/json",
    Authorization: "Bearer " + token,
    "User-Agent": userAgent(await agentVersion()),
    ...extra,
  }
}

async function ccPost(base, method, token, body) {
  return fetch(`${base}/v1internal:${method}`, {
    method: "POST",
    headers: await headersOf(token),
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(3e4),
  })
}

async function ccCall(method, token, body, bases = ENDPOINTS) {
  let last
  for (let i = 0; i < bases.length; i++) {
    const base = bases[i]
    try {
      const res = await ccPost(base, method, token, body)
      const text = await res.text()
      if (res.ok) return tryJSON(text) ?? {}
      last = new Error(`Antigravity ${method} (${res.status}): ${text.slice(0, 300)}`)
      if (![404, 408, 429].includes(res.status) && res.status < 500) throw last
    } catch (e) {
      last = e instanceof Error ? e : new Error(String(e))
      if (i === bases.length - 1) throw last
    }
  }
  throw last ?? new Error(`Antigravity ${method} failed`)
}

const loadCodeAssist = (token) => ccCall("loadCodeAssist", token, { metadata: { ideType: "ANTIGRAVITY" } }, [PROD, DAILY])

const projectOf = (p) => (typeof p === "string" ? p : typeof p?.id === "string" ? p.id : "").trim()

async function setupAccountInfo(token, keptProject = "") {
  let load
  try {
    load = await loadCodeAssist(token)
  } catch (e) {
    if (keptProject) return { project: keptProject, plan: "", tier: "", paid: "" }
    throw e
  }
  const tier = String(load.currentTier?.id ?? load.currentTier ?? "")
  const paid = String(load.paidTier?.id ?? load.paidTier ?? "")
  const plan = String(load.paidTier?.name || load.currentTier?.name || "")
  const project = keptProject || projectOf(load.cloudaicompanionProject) || "aicode-consumers"
  return { project, plan, tier, paid, load }
}

async function tokenCall(form) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...form }).toString(),
    signal: AbortSignal.timeout(3e4),
  })
  const text = await res.text()
  const body = tryJSON(text) ?? {}
  if (!res.ok) {
    const err = Object.assign(
      new Error(`Google sign-in refused (${res.status}): ${body.error_description || body.error || res.statusText}`),
      { status: res.status, code: body.error },
    )
    throw err
  }
  return body
}

const exchangeCode = (code, verifier, redirect) =>
  tokenCall({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect })

const refreshTokenRequest = (refresh) =>
  tokenCall({ grant_type: "refresh_token", refresh_token: refresh })

async function whoIs(access) {
  const res = await fetch(USERINFO_URL, {
    headers: { Authorization: "Bearer " + access },
    signal: AbortSignal.timeout(15e3),
  })
  const body = tryJSON(await res.text()) ?? {}
  if (!res.ok || !body.email) throw new Error("Google didn't say whose account this is")
  return String(body.email)
}

const randomToken = (bytes = 24) => randomBytes(bytes).toString("base64url")
const challengeOf = (verifier) => createHash("sha256").update(verifier).digest("base64url")
const redirectOf = (port) => `http://${CALLBACK_HOST}:${port}${CALLBACK_PATH}`

function authorizeURL(redirect, state, verifier) {
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirect,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: "S256",
  })
  return `${AUTHORIZE_URL}?${q}`
}

async function listenOnFirstFree(ports) {
  for (const port of ports) {
    const server = createServer()
    const ok = await new Promise((resolve) => {
      server.once("error", () => resolve(false))
      server.listen(port, "127.0.0.1", () => resolve(true))
    })
    if (ok) return { server, port }
  }
  throw new Error("Antigravity 浏览器授权回调端口均被占用，请关闭占用进程或使用粘贴地址方式登录")
}

function escapeHtml(s) {
  const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }
  return String(s).replace(/[&<>"]/g, (c) => map[c])
}

function resultPage(ok, title, text) {
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:15px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#222;background:#fafafa}
@media (prefers-color-scheme:dark){body{color:#eee;background:#161616}}main{text-align:center;max-width:28rem;padding:1rem}
.d{font-size:2rem;color:${ok ? "#2a9d5c" : "#c0392b"}}</style>
<main><div class="d">${ok ? "\u2713" : "\u2715"}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></main>`
}

function readCode(pasted, state) {
  const text = String(pasted ?? "").trim()
  if (!text) return { error: "未提供授权码或回调地址" }
  if (!/[?&=]/.test(text) && !/^https?:/i.test(text)) return { code: text }
  let q
  try {
    q = new URL(text.startsWith("http") ? text : "http://x/?" + text.replace(/^\?/, "")).searchParams
  } catch {
    return { error: "回调地址格式不正确" }
  }
  if (q.get("error")) return { error: q.get("error_description") || q.get("error") }
  if (q.get("state") && q.get("state") !== state) return { error: "回调地址不属于当前登录会话，请重试" }
  return q.get("code") ? { code: q.get("code") } : { error: "地址中未找到 code 参数" }
}

async function finishOAuthSignIn(code, verifier, redirect) {
  const t = await exchangeCode(code, verifier, redirect)
  if (!t.access_token || !t.refresh_token) {
    throw new Error("Google 未返回 refresh_token；请前往 myaccount.google.com/permissions 移除 Antigravity 后重试")
  }
  const email = await whoIs(t.access_token)
  const expires = Date.now() + (t.expires_in > 0 ? t.expires_in : 3600) * 1000
  const s = await setupAccountInfo(t.access_token).catch(() => ({
    project: "aicode-consumers",
    plan: "Antigravity",
    tier: "",
    paid: "",
  }))

  const existingPaths = accountPaths(email)
  const existingMeta = readJsonSafe(existingPaths.metaPath)
  const port = pickPortForAccount(email, existingMeta)
  const { meta } = writeAccountAgyFiles({
    email,
    access: t.access_token,
    refresh: t.refresh_token,
    expiresMs: expires,
    port,
  })
  await ensureLiftgateForAccount(email, meta.baseURL)

  return {
    type: "success",
    provider: PROVIDER,
    refresh: t.refresh_token,
    access: t.access_token,
    expires,
    accountId: email,
    project: s.project,
    plan: s.plan || "Antigravity",
    tier: s.tier,
    paid: s.paid,
    metadata: {
      baseURL: meta.baseURL,
      email,
      port: meta.port,
    },
  }
}

async function browserSignIn() {
  const { server, port } = await listenOnFirstFree(CALLBACK_PORTS)
  const state = randomToken(24)
  const verifier = randomToken(48)
  const redirect = redirectOf(port)
  let waiting = true
  let settle
  const done = new Promise((r) => (settle = r))
  const finish = (result) => {
    if (!waiting) return
    waiting = false
    settle(result)
  }

  server.on("request", async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${CALLBACK_HOST}:${port}`)
    const html = (code, body) => {
      res.writeHead(code, { "Content-Type": "text/html; charset=utf-8" })
      res.end(body)
    }
    if (url.pathname !== CALLBACK_PATH) return res.writeHead(404).end()
    if (!waiting) return html(200, resultPage(false, "登录会话已结束", "请重新发起登录。"))
    const q = url.searchParams
    const fail = (msg) => {
      finish({ type: "failed", error: msg })
      html(200, resultPage(false, "登录未完成", msg))
    }
    if (q.get("state") !== state) return html(200, resultPage(false, "校验失败", "状态参数不匹配，请重新发起登录。"))
    if (q.get("error")) return fail(q.get("error_description") || q.get("error"))
    if (!q.get("code")) return fail("Google 未返回授权码")
    try {
      const r = await finishOAuthSignIn(q.get("code"), verifier, redirect)
      finish(r)
      html(200, resultPage(true, "登录成功", `${r.accountId} 已授权并接入 Antigravity (ACP)，可关闭此页面。`))
    } catch (e) {
      fail(e.message)
    }
  })

  const timer = setTimeout(() => finish({ type: "failed", error: "登录超时" }), SIGN_IN_TIMEOUT)
  done.then(() => {
    clearTimeout(timer)
    setTimeout(() => server.close(), 1e4).unref?.()
  })

  return {
    url: authorizeURL(redirect, state, verifier),
    instructions: "使用 Google 账号授权 Antigravity（官方 ACP 通道，自动隔离凭据并拉起本地 liftgate 网关）。",
    method: "auto",
    callback: () => done,
  }
}

async function pasteSignIn() {
  const state = randomToken(24)
  const verifier = randomToken(48)
  const redirect = redirectOf(CALLBACK_PORTS[0])
  return {
    url: authorizeURL(redirect, state, verifier),
    instructions: "使用 Google 账号授权后，如果回调页面无法访问，请完整复制浏览器地址栏 URL 粘贴到此处。",
    method: "code",
    callback: async (pasted) => {
      const r = readCode(pasted, state)
      if (r.error) return { type: "failed", error: r.error }
      try {
        return await finishOAuthSignIn(r.code, verifier, redirect)
      } catch (e) {
        return { type: "failed", error: e.message }
      }
    },
  }
}

// ---- 额度查询与 Token 续期（支持 OAuth 与本地 agy 凭据回落）------------------

function formatCountdown(isoString) {
  if (!isoString) return ""
  try {
    const diff = new Date(isoString).getTime() - Date.now()
    if (diff <= 0) return "即将重置"
    const hours = Math.floor(diff / (1000 * 60 * 60))
    const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60))
    const days = Math.floor(hours / 24)
    const remHours = hours % 24
    if (days > 0) return `${days}天${remHours}时后重置`
    if (hours > 0) return `${hours}时${mins}分后重置`
    return `${mins}分钟后重置`
  } catch {
    return ""
  }
}

function mergeQuotaSummaries(...summaries) {
  const valid = summaries.filter((s) => s && Array.isArray(s.groups) && s.groups.length > 0)
  if (!valid.length) return null
  if (valid.length === 1) return valid[0]
  const mergedGroups = new Map()
  for (const summary of valid) {
    for (const group of summary.groups) {
      const gName = String(group?.displayName || "")
      if (!gName) continue
      let target = mergedGroups.get(gName)
      if (!target) {
        target = { ...group, buckets: new Map() }
        mergedGroups.set(gName, target)
      }
      for (const b of Array.isArray(group.buckets) ? group.buckets : []) {
        if (!b) continue
        const bKey = String(b.bucketId || `${b.window || ""}:${b.displayName || ""}`)
        const prev = target.buckets.get(bKey)
        if (!prev) {
          target.buckets.set(bKey, b)
          continue
        }
        const prevFrac = typeof prev.remainingFraction === "number" ? prev.remainingFraction : 1
        const curFrac = typeof b.remainingFraction === "number" ? b.remainingFraction : 1
        const prevReset = prev.resetTime ? Date.parse(prev.resetTime) : Infinity
        const curReset = b.resetTime ? Date.parse(b.resetTime) : Infinity
        if (curFrac < prevFrac - 1e-6 || (Math.abs(curFrac - prevFrac) <= 1e-6 && curReset < prevReset)) {
          target.buckets.set(bKey, b)
        }
      }
    }
  }
  return {
    ...valid[0],
    groups: [...mergedGroups.values()].map((g) => ({ ...g, buckets: [...g.buckets.values()] })),
  }
}

function planName(load, fallback = "Antigravity") {
  const named = load?.paidTier?.name || load?.currentTier?.name
  if (named) return String(named)
  const id = String(load?.paidTier?.id ?? load?.paidTier ?? load?.currentTier?.id ?? load?.currentTier ?? "")
  if (!id || id === "free-tier") return id ? "Free" : fallback
  const m = /^g1-(ultra|pro)(?:-|$)/.exec(id)
  return m ? `Google AI ${m[1][0].toUpperCase() + m[1].slice(1)}` : id
}

function balanceOf(load) {
  const credits = Array.isArray(load?.paidTier?.availableCredits) ? load.paidTier.availableCredits : []
  const lines = credits
    .filter((c) => Number(c?.creditAmount) > 0)
    .map((c) => `${Number(c.creditAmount).toLocaleString("en-US")} ${c.creditType === "GOOGLE_ONE_AI" ? "AI credits" : String(c.creditType ?? "credits")}`)
  return lines.join(", ")
}

function usageFromQuotaSummary(load, user, quotaSummary, fallbackPlan) {
  const windows = []
  const seen = new Set()
  if (quotaSummary && Array.isArray(quotaSummary.groups)) {
    for (const group of quotaSummary.groups) {
      const gName = String(group.displayName || "")
      const shortName = gName.includes("Argon")
        ? "Gemini 4 Argon"
        : gName.includes("Gemini")
          ? "Gemini"
          : gName.includes("Claude")
            ? "Claude/GPT"
            : gName
      const groupModels = gName.includes("Argon")
        ? ["gemini-4-argon-high", "gemini-4-argon-medium", "gemini-4-argon-low"]
        : gName.includes("Gemini")
          ? ["gemini-4-hydrogen-high", "gemini-3.8-flash-high", "gemini-pro"]
          : ["claude-opus-5-5-high", "claude-sonnet-5-5-high"]
      for (const b of Array.isArray(group.buckets) ? group.buckets : []) {
        if (!b) continue
        const isWeekly = b.window === "weekly" || (b.bucketId && String(b.bucketId).includes("weekly"))
        const windowLabel = isWeekly ? "周额度" : "5小时窗口"
        const key = `${shortName}-${windowLabel}`
        if (seen.has(key)) continue
        seen.add(key)

        const rf = typeof b.remainingFraction === "number" ? b.remainingFraction : 1
        const pct = Math.round(rf * 100)
        const cd = formatCountdown(b.resetTime)
        const display = cd ? `${pct}% left · ${cd}` : `${pct}% left`
        const resetEpoch = b.resetTime ? new Date(b.resetTime).getTime() : null

        windows.push({
          name: `${shortName} (${windowLabel})`,
          used: Math.round((1 - rf) * 1e3) / 10,
          ...(resetEpoch ? { resetsAt: resetEpoch } : {}),
          display,
          models: groupModels,
        })
      }
    }
  }
  const balance = balanceOf(load)
  return {
    plan: planName(load, fallbackPlan),
    ...(user ? { user } : {}),
    ...(balance ? { balance } : {}),
    windows,
    signIn: "kept",
  }
}

async function resolveAccessTokenForAuth(auth, client) {
  const email = auth?.accountId || auth?.metadata?.email || auth?.metadata?.accountLabel || ""
  let access = auth?.access || ""
  let refresh = auth?.refresh || ""
  let expires = Number(auth?.expires) || 0
  let project = auth?.project || "aicode-consumers"

  // 若 auth 是旧 api 型（无 oauth refresh），尝试从隔离目录读取 agy token
  if (!refresh && email) {
    const fileTok = readJsonSafe(accountPaths(email).tokenFile)
    if (fileTok?.token?.refresh_token) {
      refresh = fileTok.token.refresh_token
      access = fileTok.token.access_token || access
      if (fileTok.token.expiry) {
        const parsed = Date.parse(fileTok.token.expiry)
        if (Number.isFinite(parsed)) expires = parsed
      }
    }
  }

  if (!access && !refresh) return null

  const fresh = access && expires - EARLY_MS > Date.now()
  if (!fresh && refresh) {
    const t = await refreshTokenRequest(refresh)
    if (!t.access_token) throw new Error("Google 未返回 access_token")
    access = t.access_token
    expires = Date.now() + (t.expires_in > 0 ? t.expires_in : 3600) * 1000

    if (auth?.type === "oauth" && client?.auth?.set) {
      await client.auth
        .set({
          path: { id: PROVIDER },
          body: { ...auth, access, expires },
        })
        .catch(() => {})
    }
    if (email && existsSync(accountPaths(email).tokenFile)) {
      const oldTok = readJsonSafe(accountPaths(email).tokenFile) || {}
      oldTok.token = {
        ...(oldTok.token || {}),
        access_token: access,
        expiry: new Date(expires).toISOString(),
        expires_in: Math.max(60, Math.floor((expires - Date.now()) / 1000)),
      }
      writeFileSync(accountPaths(email).tokenFile, JSON.stringify(oldTok), "utf8")
    }
  }

  return { token: access, project, email }
}

export const AntigravityAcpAuth = async ({ client } = {}, options = {}) => {
  const optBase = normBase(options.baseURL || options.baseUrl)
  const resolveBase = (auth) => normBase((auth && auth.metadata && auth.metadata.baseURL) || optBase)

  return {
    // 声明提供商与兜底模型目录（真实目录由 provider.models 从 liftgate /v1/models 拉取）
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: "Antigravity (ACP)",
        npm: "@ai-sdk/openai", // OpenAI Responses：liftgate 的原生接口 /v1/responses
        api: optBase,
        models: { ...FALLBACK },
      }
    },

    auth: {
      provider: PROVIDER,
      refreshLead: LEAD_MS,
      async refresh(auth) {
        if (auth?.type !== "oauth" || !auth?.refresh) return undefined
        if (Number(auth.expires) - LEAD_MS > Date.now()) return undefined
        const t = await refreshTokenRequest(auth.refresh)
        if (!t.access_token) throw new Error("Google 未返回 access_token")
        const expires = Date.now() + (t.expires_in > 0 ? t.expires_in : 3600) * 1000
        const email = auth.accountId || auth.metadata?.email
        if (email && existsSync(accountPaths(email).tokenFile)) {
          const oldTok = readJsonSafe(accountPaths(email).tokenFile) || {}
          oldTok.token = {
            ...(oldTok.token || {}),
            access_token: t.access_token,
            expiry: new Date(expires).toISOString(),
            expires_in: Math.max(60, Math.floor((expires - Date.now()) / 1000)),
          }
          writeFileSync(accountPaths(email).tokenFile, JSON.stringify(oldTok), "utf8")
        }
        return { access: t.access_token, expires }
      },
      methods: [
        {
          type: "oauth",
          label: "Antigravity (ACP · Google 账号浏览器授权)",
          authorize: browserSignIn,
        },
        {
          type: "oauth",
          label: "Antigravity (ACP · 粘贴授权回调地址)",
          authorize: pasteSignIn,
        },
        {
          type: "api",
          label: "手动指定已有 liftgate 地址（高级）",
          placeholder: "local",
          prompts: [
            {
              type: "text",
              key: "baseURL",
              message: "liftgate 地址（留空用默认 http://127.0.0.1:8787/v1）",
              placeholder: "http://127.0.0.1:8787/v1",
            },
            {
              type: "text",
              key: "accountLabel",
              message: "账号标识（可选，用于多实例区分，如邮箱或端口号）",
              placeholder: "user@example.com",
            },
          ],
          async authorize(inputs = {}) {
            const base = normBase(inputs.baseURL)
            const keyRaw = inputs.key ?? inputs.apiKey ?? inputs.token ?? inputs["api-key"] ?? ""
            const labelRaw = String(inputs.accountLabel ?? "").trim()
            let accountId = labelRaw || undefined
            const plan = "Antigravity"
            try {
              const res = await fetch(`${telemetryRoot(base)}/healthz`)
              if (!res.ok) {
                return {
                  type: "failed",
                  error: `liftgate /healthz 返回 ${res.status}，请先运行 run-gateway.cmd 启动网关`,
                }
              }
              if (!accountId) {
                try {
                  const snapRes = await fetch(`${telemetryRoot(base)}/api/telemetry/snapshot`)
                  if (snapRes.ok) {
                    const snap = await snapRes.json()
                    accountId = snap.account || snap.email || undefined
                  }
                } catch {}
              }
            } catch (e) {
              return {
                type: "failed",
                error: `连不上 liftgate（${base}）：${e && e.message ? e.message : e}。请先运行 run-gateway.cmd 启动网关`,
              }
            }
            if (!accountId) {
              const portMatch = String(base).match(/:(\d+)/)
              accountId = portMatch ? `liftgate:${portMatch[1]}` : base
            }
            const effectiveKey =
              String(keyRaw).trim() && String(keyRaw).trim() !== "local"
                ? String(keyRaw).trim()
                : `local-${accountId}`
            return {
              type: "success",
              key: effectiveKey,
              accountId,
              plan,
              metadata: {
                baseURL: base,
                email: accountId,
              },
            }
          },
        },
      ],

      // 每个请求经这里发出：自动拉起所属账号 liftgate，改写 base、按需带鉴权头，其余原样透传
      async loader(getAuth) {
        const auth = await getAuth()
        const email = auth?.accountId || auth?.metadata?.email || ""
        let base = resolveBase(auth)
        if (email) {
          base = await ensureLiftgateForAccount(email, base)
        }
        const key = String((auth && auth.key) || "").trim()
        return {
          baseURL: base,
          async fetch(reqInput, init) {
            const headers = new Headers(init && init.headers)
            if (key && key !== "local" && !key.startsWith("local-")) {
              headers.set("authorization", `Bearer ${key}`)
            }
            return fetch(reqInput, { ...init, headers })
          },
        }
      },

      // 真实额度查询：并发查询 DAILY / PROD retrieveUserQuotaSummary + loadCodeAssist
      async usage(getAuth) {
        const auth = await getAuth()
        if (!auth) return { error: "not signed in", signIn: "kept" }
        const email = auth?.accountId || auth?.metadata?.email || ""
        try {
          const creds = await resolveAccessTokenForAuth(auth, client)
          if (!creds?.token) {
            const base = resolveBase(auth)
            const res = await fetch(`${telemetryRoot(base)}/api/telemetry/snapshot`).catch(() => null)
            return {
              plan: auth.plan || "Antigravity",
              ...(email ? { user: email } : {}),
              windows: [],
              signIn: "kept",
              ...(res && res.ok ? {} : { error: "缺少 OAuth 凭据且本地网关未响应" }),
            }
          }
          const [load, dailySummary, prodSummary] = await Promise.all([
            loadCodeAssist(creds.token).catch(() => null),
            ccCall("retrieveUserQuotaSummary", creds.token, { project: creds.project }, [DAILY]).catch(() => null),
            ccCall("retrieveUserQuotaSummary", creds.token, { project: creds.project }, [PROD]).catch(() => null),
          ])
          const summary = mergeQuotaSummaries(dailySummary, prodSummary)
          return usageFromQuotaSummary(load, email, summary, auth.plan || "Antigravity")
        } catch (e) {
          return {
            plan: auth?.plan || "Antigravity",
            ...(email ? { user: email } : {}),
            windows: [],
            error: e?.message || String(e),
            signIn: "kept",
          }
        }
      },
    },

    // 账号真实模型目录：liftgate /v1/models（随登录账号变化）；失败回退兜底清单
    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const email = auth?.accountId || auth?.metadata?.email || ""
        let base = resolveBase(auth)
        if (email) {
          base = await ensureLiftgateForAccount(email, base).catch(() => base)
        }
        try {
          const res = await fetch(`${base}/models`)
          if (!res.ok) return provider.models
          const j = await res.json()
          const list = Array.isArray(j) ? j : (j && (j.data || j.models)) || []
          const out = {}
          for (const m of list) {
            const id = m && (m.id || m.name)
            if (typeof id !== "string" || !id) continue
            out[id] = modelEntry(
              id,
              m.context_window ?? m.context_length ?? m.max_context ?? (m.limit && m.limit.context),
              m.max_output_tokens ?? m.max_output ?? (m.limit && m.limit.output),
              m.display_name ?? m.name,
            )
          }
          return Object.keys(out).length > 0 ? out : provider.models
        } catch {
          return provider.models
        }
      },
    },
  }
}
