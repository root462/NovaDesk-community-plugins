import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { findChromiumBrowser, launchChromiumLoginWindow, openDevToolsConnection, waitForCondition } from "./browser-runtime.mjs"

const SERVER = "https://agent.nuwax.com"
export const LOGIN_URL = `${SERVER}/login`

const COOKIE_HOST = new URL(SERVER).host
const COOKIE_DOMAIN = "nuwax.com"
const TICKET_COOKIE = "ticket"
const CLIENT_TYPE = "nuwax"
const LOGIN_INFO_PATH = "/api/user/getLoginInfo"
const TICKET_SETTING_KEY = `nuwax.ticket.${SERVER}`
const DATABASE_DIRECTORY = ".nuwax"
const DATABASE_FILES = ["nuwax.db", "nuwaX.db"]
const LOGIN_PROFILE_PREFIX = "novadesk-nuwax-"
const POLL_INTERVAL_MS = 1000
const LOGIN_TIMEOUT_MS = 300_000
const LOCAL_PROBE_TIMEOUT_MS = 1000
const CDP_TIMEOUT_MS = 3000
const CLOSED_SIGNAL_STREAK_LIMIT = 3
const OCCUPIED_RETRY_TIMES = 2
const OCCUPIED_RETRY_DELAY_MS = 300
const BROWSER_CLOSED_TEXT = "登录窗口已关闭，请重新登录"
const BROWSER_MISSING_TEXT = "没有找到 Chromium 内核浏览器，请先安装 Chrome、Edge 或其它 Chromium 浏览器"
const IMPORT_FORMAT_TEXT = "导入内容里没有可用 ticket：需要导出账号 JSON、JWT 或 ticket=xxx 形式的 Cookie 串"

const BROWSER_LOGIN_METHOD = Object.freeze({
  type: "oauth",
  label: "浏览器登录",
  labels: { en: "Sign in with browser", zh: "浏览器登录" },
  async authorize(_inputs, { signal } = {}) {
    const controller = new AbortController()
    forwardSignal(signal, controller)
    const pending = browserLogin({ signal: controller.signal })
    return {
      url: LOGIN_URL,
      method: "auto",
      opened: true,
      callback(_code, options) {
        forwardSignal(options?.signal ?? options, controller)
        return pending
      },
    }
  },
})

export const methods = Object.freeze([
  BROWSER_LOGIN_METHOD,
  {
    type: "api",
    keyless: true,
    label: "从本机导入",
    labels: { en: "Import from this computer", zh: "从本机导入" },
    async authorize(_inputs, { signal } = {}) {
      return importFromLocal({ signal })
    },
  },
])

function forwardSignal(source, controller) {
  if (typeof source?.addEventListener === "function") {
    if (source.aborted) {
      controller.abort()
      return
    }
    source.addEventListener("abort", () => controller.abort(), { once: true })
    return
  }
  if (source?.aborted === true) controller.abort()
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function messageText(error, max = 300) {
  if (error?.name === "AbortError") return "登录已取消"
  const text = String(error?.message ?? error ?? "").replace(/\s+/g, " ").trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function parseObjectOrNull(text) {
  if (typeof text !== "string") return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : null
  } catch {
    return null
  }
}

function isJwt(text) {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(text ?? ""))
}

function jwtExpiresAt(ticket) {
  const segment = String(ticket ?? "").split(".")[1]
  if (!segment) return 0
  try {
    const payload = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"))
    const exp = Number(payload?.exp)
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : 0
  } catch {
    return 0
  }
}

async function callApi(path, { method = "GET", body, ticket, signal } = {}) {
  const headers = { accept: "application/json" }
  if (ticket) {
    headers.Cookie = `${TICKET_COOKIE}=${ticket}`
    headers["x-client-type"] = CLIENT_TYPE
  }
  if (body !== undefined) headers["content-type"] = "application/json"
  const response = await fetch(`${SERVER}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  const payload = await response.json().catch(() => null)
  return { response, payload }
}

export async function accountOfTicket(ticket, { signal } = {}) {
  let response
  let payload
  try {
    ;({ response, payload } = await callApi(LOGIN_INFO_PATH, { ticket, signal }))
  } catch (error) {
    return { type: "failed", error: `登录信息校验请求失败：${messageText(error)}` }
  }
  const code = String(payload?.code ?? "")
  if (!response.ok || code !== "0000") {
    const upstream = String(payload?.message ?? "").trim()
    return { type: "failed", error: upstream || `登录信息校验失败（HTTP ${response.status}）` }
  }
  const data = payload?.data ?? {}
  const uid = String(data?.uid ?? "").trim()
  if (!uid) return { type: "failed", error: "登录信息没有返回账号 uid" }
  return {
    type: "success",
    access: ticket,
    refresh: "",
    expires: jwtExpiresAt(ticket),
    accountId: String(data?.nickName ?? "").trim() || String(data?.userName ?? "").trim() || uid,
    uid,
  }
}

export async function probeWindow(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(LOCAL_PROBE_TIMEOUT_MS) })
    if (!response.ok) return { reachable: true, pageCount: null }
    const targets = await response.json()
    if (!Array.isArray(targets)) return { reachable: true, pageCount: null }
    return { reachable: true, pageCount: targets.filter((target) => target?.type === "page").length }
  } catch {
    return { reachable: false, pageCount: null }
  }
}

export async function browserTicket(port) {
  const versionResponse = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(LOCAL_PROBE_TIMEOUT_MS) })
  if (!versionResponse.ok) return ""
  const version = await versionResponse.json()
  const socketUrl = String(version?.webSocketDebuggerUrl ?? "")
  if (!socketUrl) return ""
  const connection = await openDevToolsConnection(socketUrl, { timeoutMs: CDP_TIMEOUT_MS })
  try {
    const result = await connection.send("Storage.getCookies", {}, { timeoutMs: CDP_TIMEOUT_MS })
    const cookies = Array.isArray(result?.cookies) ? result.cookies : []
    const match = cookies.find((cookie) => {
      if (String(cookie?.name ?? "") !== TICKET_COOKIE) return false
      const domain = String(cookie?.domain ?? "").replace(/^\./, "").toLowerCase()
      return domain === COOKIE_HOST || domain.endsWith(`.${COOKIE_DOMAIN}`)
    })
    return String(match?.value ?? "").trim()
  } finally {
    connection.close()
  }
}

export async function awaitLogin({ port, signal, probe = probeWindow, timeoutMs = LOGIN_TIMEOUT_MS } = {}) {
  let unreachableProbes = 0
  let emptyPageProbes = 0
  const outcome = await waitForCondition(async () => {
    const probeResult = await probe(port).catch(() => ({ reachable: false, pageCount: null }))
    unreachableProbes = probeResult.reachable ? 0 : unreachableProbes + 1
    if (unreachableProbes >= CLOSED_SIGNAL_STREAK_LIMIT) return { done: true, closed: true, reason: BROWSER_CLOSED_TEXT }
    if (!probeResult.reachable) return { done: false }
    emptyPageProbes = probeResult.pageCount === 0 ? emptyPageProbes + 1 : 0
    if (emptyPageProbes >= CLOSED_SIGNAL_STREAK_LIMIT) return { done: true, closed: true, reason: BROWSER_CLOSED_TEXT }
    if (probeResult.pageCount === 0) return { done: false }
    const ticket = await browserTicket(port).catch(() => "")
    if (!ticket) return { done: false, reason: "登录页已打开，等待登录完成" }
    const account = await accountOfTicket(ticket, { signal }).catch(() => null)
    if (!account || account.type !== "success") return { done: false, reason: "已读到 ticket，等待账号生效" }
    return { done: true, account }
  }, { timeoutMs, intervalMs: POLL_INTERVAL_MS, signal })
  if (outcome.done && !outcome.closed) return { account: outcome.account }
  if (outcome.closed) return { error: String(outcome.reason ?? "") || BROWSER_CLOSED_TEXT }
  return { error: "登录超时，没有在登录窗口读到有效登录 ticket" }
}

export async function browserLogin({ signal, timeoutMs = LOGIN_TIMEOUT_MS } = {}) {
  const executable = findChromiumBrowser()
  if (!executable) return { type: "failed", error: BROWSER_MISSING_TEXT }
  let loginWindow
  try {
    loginWindow = await launchChromiumLoginWindow({
      url: LOGIN_URL,
      executable,
      profilePrefix: LOGIN_PROFILE_PREFIX,
      signal,
    })
  } catch (error) {
    return { type: "failed", error: messageText(error) }
  }
  try {
    const outcome = await awaitLogin({ port: loginWindow.port, signal, timeoutMs })
    if (outcome.account) return outcome.account
    return { type: "failed", error: messageText(outcome.error) }
  } catch (error) {
    return { type: "failed", error: messageText(error) }
  } finally {
    await loginWindow.stop()
  }
}

function localDatabaseCandidates() {
  const directory = join(homedir(), DATABASE_DIRECTORY)
  return DATABASE_FILES.map((name) => join(directory, name))
}

function ticketFromSetting(value) {
  const text = String(value ?? "").trim()
  if (!text) return ""
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed === "string") return parsed.trim()
    if (parsed && typeof parsed === "object") {
      return String(parsed.value ?? parsed.ticket ?? parsed.token ?? "").trim()
    }
  } catch {}
  return text
}

async function readTicketFromDatabase(databaseFile) {
  let lastError
  for (let attempt = 0; attempt <= OCCUPIED_RETRY_TIMES; attempt += 1) {
    if (attempt > 0) await sleep(OCCUPIED_RETRY_DELAY_MS)
    let database
    try {
      const { DatabaseSync } = await import("node:sqlite")
      database = new DatabaseSync(databaseFile, { readOnly: true })
      const row = database.prepare("SELECT value FROM settings WHERE key = ?").get(TICKET_SETTING_KEY)
      return String(row?.value ?? "")
    } catch (error) {
      lastError = error
    } finally {
      try {
        database?.close()
      } catch {}
    }
  }
  throw lastError
}

export async function importFromLocal({ signal } = {}) {
  const candidates = localDatabaseCandidates()
  const databaseFile = candidates.find((file) => existsSync(file)) ?? candidates[0]
  if (!existsSync(databaseFile)) return { type: "failed", error: `没有找到本机登录数据：${databaseFile}` }
  let raw
  try {
    raw = await readTicketFromDatabase(databaseFile)
  } catch (error) {
    return { type: "failed", error: `读取本机登录数据失败（${messageText(error)}）：${databaseFile}` }
  }
  const ticket = ticketFromSetting(raw)
  if (!ticket) return { type: "failed", error: `本机登录数据没有 ${TICKET_SETTING_KEY}：${databaseFile}` }
  const account = await accountOfTicket(ticket, { signal })
  if (account.type === "success") return account
  return { type: "failed", error: `本机 ticket 校验失败（${account.error}）：${databaseFile}` }
}

function ticketsOfText(text) {
  const trimmed = String(text ?? "").trim()
  if (!trimmed) return []
  const parsed = parseObjectOrNull(trimmed)
  if (parsed) return ticketsOfValue(parsed)
  const match = trimmed.match(/(?:^|[\s;])ticket=([^;\s"']+)/)
  const candidate = (match ? match[1] : trimmed).replace(/^["']|["']$/g, "").trim()
  return isJwt(candidate) ? [candidate] : []
}

function ticketsOfValue(value) {
  if (typeof value === "string") return ticketsOfText(value)
  if (Array.isArray(value)) return value.flatMap(ticketsOfValue)
  if (!value || typeof value !== "object") return []
  const direct = [value.access, value.token, value.refresh]
    .filter((candidate) => typeof candidate === "string" && isJwt(candidate.trim()))
    .map((candidate) => candidate.trim())
  if (direct.length > 0) return direct
  return Object.values(value).flatMap(ticketsOfValue)
}

export async function importAccounts(texts, { signal } = {}) {
  const entries = Array.isArray(texts) ? texts.map((text) => String(text ?? "").trim()).filter(Boolean) : []
  if (entries.length === 0) return [await importFromLocal({ signal })]
  const tickets = [...new Set(entries.flatMap(ticketsOfText))]
  if (tickets.length === 0) return [{ type: "failed", error: IMPORT_FORMAT_TEXT }]
  const accounts = []
  for (const ticket of tickets) accounts.push(await accountOfTicket(ticket, { signal }))
  return accounts
}

export const _internal = { probeWindow, browserTicket, ticketsOfText, ticketsOfValue, jwtExpiresAt, localDatabaseCandidates }
