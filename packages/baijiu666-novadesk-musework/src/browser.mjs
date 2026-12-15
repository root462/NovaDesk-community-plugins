import { sleep } from "./async.mjs"
import { normalizeCredential, refreshAccess } from "./auth.mjs"
import {
  findChromiumBrowser,
  launchChromiumLoginWindow,
} from "./browser-runtime.mjs"

const LOGIN_POLL_MS = 1500
const CLOSED_STREAK_LIMIT = 3
const LOGIN_WINDOW_CLOSED = "登录窗口已关闭，请重新登录"

export function findBrowser({ platform = process.platform, env = process.env, overridePath } = {}) {
  return findChromiumBrowser({
    platform,
    env,
    overridePath: overridePath ?? env.NOVADESK_MUSEWORK_BROWSER,
  })
}

export function parseMusaAuth(raw, uidHint = "") {
  const cred = normalizeCredential(raw, {
    source: "browser",
    accountId: uidHint,
    requireJwt: true,
  })
  if (!cred) return null
  return { ...cred, uid: cred.accountId }
}

function cdpConnect(url, signal, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocket !== "function") {
      reject(new Error("当前运行时不支持浏览器自动登录（需要 Node 22+ 的 WebSocket）"))
      return
    }
    const socket = new WebSocket(url)
    const pending = new Map()
    let next = 1
    let opened = false
    let closed = false
    const connectTimer = setTimeout(() => {
      try { socket.close() } catch {}
      fail(new Error("连接浏览器调试端口超时"))
    }, timeoutMs)
    const fail = (message) => {
      if (closed) return
      closed = true
      clearTimeout(connectTimer)
      signal?.removeEventListener?.("abort", onAbort)
      const error = message instanceof Error ? message : new Error(message)
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer)
        waiter.rej(error)
      }
      pending.clear()
      if (!opened) {
        opened = true
        reject(error)
      }
    }
    const onAbort = () => {
      try { socket.close() } catch {}
      fail(signal.reason || new Error("浏览器登录已取消"))
    }
    if (signal?.aborted) { onAbort(); return }
    signal?.addEventListener?.("abort", onAbort, { once: true })
    socket.onopen = () => {
      if (closed) return
      opened = true
      clearTimeout(connectTimer)
      resolve({
        send(method, params) {
          if (closed) return Promise.reject(new Error("浏览器调试连接已关闭"))
          const id = next++
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              rej(new Error(`浏览器调试命令超时：${method}`))
            }, timeoutMs)
            pending.set(id, { res, rej, timer })
            try {
              socket.send(JSON.stringify({ id, method, params: params ?? {} }))
            } catch (error) {
              clearTimeout(timer)
              pending.delete(id)
              rej(error)
            }
          })
        },
        close() {
          try { socket.close() } catch {}
          fail("浏览器调试连接已关闭")
        },
      })
    }
    socket.onmessage = (event) => {
      let message
      try { message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) } catch { return }
      const waiter = message?.id ? pending.get(message.id) : null
      if (!waiter) return
      clearTimeout(waiter.timer)
      pending.delete(message.id)
      if (message.error) waiter.rej(new Error(message.error.message || "CDP 错误"))
      else waiter.res(message.result)
    }
    socket.onerror = () => fail("连不上浏览器的调试端口")
    socket.onclose = () => fail("浏览器调试连接已关闭")
  })
}

async function browserClient(port, signal, timeoutMs = 5000, fetchDebug = fetch) {
  const response = await fetchDebug(`http://127.0.0.1:${port}/json/version`, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) return null
  const info = await response.json()
  if (!info?.webSocketDebuggerUrl) return null
  return cdpConnect(info.webSocketDebuggerUrl, signal, timeoutMs)
}

async function pageClient(port, signal, timeoutMs = 5000, pageUrl = "", fetchDebug = fetch) {
  const response = await fetchDebug(`http://127.0.0.1:${port}/json/list`, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) return null
  const targets = await response.json()
  const pages = Array.isArray(targets) ? targets.filter((target) => target.type === "page" && target.webSocketDebuggerUrl) : []
  const page = pages.find((target) => target.url === pageUrl) || pages.find((target) => {
    try {
      const url = new URL(target.url)
      return url.protocol === "https:" && (url.hostname === "museai.im" || url.hostname.endsWith(".museai.im"))
    } catch { return false }
  })
  if (!page) return null
  return cdpConnect(page.webSocketDebuggerUrl, signal, timeoutMs)
}

export async function probeLoginWindow(port, { fetchImpl = fetch, timeoutMs = 3000, signal } = {}) {
  try {
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await fetchImpl(`http://127.0.0.1:${port}/json/list`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok) return { reachable: false, pageCount: 0 }
    const targets = await response.json()
    const pages = Array.isArray(targets) ? targets.filter((target) => target?.type === "page") : []
    return { reachable: true, pageCount: pages.length }
  } catch {
    return { reachable: false, pageCount: 0 }
  }
}

export function refreshTokenOf(cookies) {
  for (const cookie of Array.isArray(cookies) ? cookies : []) {
    if (String(cookie?.name || "") !== "refresh_token") continue
    const domain = String(cookie?.domain || "").replace(/^\./u, "").toLowerCase()
    const value = String(cookie?.value || "").trim()
    if (value && (domain === "museai.im" || domain.endsWith(".museai.im"))) return value
  }
  return ""
}

export function mergePageRefresh(cred, cookies) {
  const token = refreshTokenOf(cookies)
  if (cred && token) cred.refresh = token
  return cred
}

async function readLoginState(port, { fetchImpl = fetch, device, signal, cdpTimeoutMs, pageUrl, fetchDebug = fetch } = {}) {
  let browser = null
  try {
    browser = await browserClient(port, signal, cdpTimeoutMs, fetchDebug)
    if (browser) {
      const result = await browser.send("Storage.getCookies", {})
      const token = refreshTokenOf(result?.cookies)
      if (token) {
        try {
          const renewed = await refreshAccess(fetchImpl, token, device, { signal })
          return { ...renewed, uid: renewed.accountId || "", source: "browser" }
        } catch (error) {
          if (signal?.aborted) throw error
        }
      }
    }
  } catch (error) {
    if (signal?.aborted) throw error
  } finally {
    browser?.close()
  }

  let client = null
  try {
    client = await pageClient(port, signal, cdpTimeoutMs, pageUrl, fetchDebug)
  } catch (error) {
    if (signal?.aborted) throw error
    return null
  }
  if (!client) return null
  try {
    const evaluated = await client.send("Runtime.evaluate", {
      expression: "JSON.stringify({auth: localStorage.getItem('musa_auth'), uid: localStorage.getItem('musa_uid') || ''})",
      returnByValue: true,
      awaitPromise: false,
    })
    if (evaluated?.exceptionDetails) return null
    const raw = evaluated?.result?.value
    if (typeof raw !== "string" || !raw) return null
    let parsed = null
    try { parsed = JSON.parse(raw) } catch { return null }
    const cred = parseMusaAuth(parsed?.auth, parsed?.uid)
    if (!cred) return null
    try {
      await client.send("Network.enable")
      const cookies = await client.send("Network.getAllCookies")
      mergePageRefresh(cred, cookies?.cookies)
    } catch {}
    return cred
  } finally {
    client.close()
  }
}

export async function chromiumLogin({
  browser,
  url,
  timeoutMs = 5 * 60 * 1000,
  signal,
  fetchImpl = fetch,
  device,
  cdpTimeoutMs = 5000,
  findBrowserImpl = findBrowser,
  launchWindow = launchChromiumLoginWindow,
  probeWindow = probeLoginWindow,
  readLogin = readLoginState,
  sleepImpl = sleep,
} = {}) {
  const executable = browser || findBrowserImpl()
  if (!executable) throw new Error("没有找到 Chromium 内核浏览器（Chrome / Edge / 360极速 / QQ 等）")
  const loginWindow = await launchWindow({
    url,
    executable,
    profilePrefix: "novadesk-musework-",
    signal,
  })
  try {
    const deadline = Date.now() + timeoutMs
    let closedStreak = 0
    while (Date.now() < deadline) {
      signal?.throwIfAborted?.()
      const probe = await Promise.resolve(probeWindow(loginWindow.port, { signal }))
        .catch(() => ({ reachable: false, pageCount: 0 }))
      if (!probe?.reachable) closedStreak += 1
      else if (probe.pageCount === 0) closedStreak += 1
      else closedStreak = 0
      if (closedStreak >= CLOSED_STREAK_LIMIT) throw new Error(LOGIN_WINDOW_CLOSED)

      let cred = null
      try {
        cred = await readLogin(loginWindow.port, { fetchImpl, device, signal, cdpTimeoutMs, pageUrl: url })
      } catch (error) {
        if (signal?.aborted) throw error
      }
      if (cred) return cred
      await sleepImpl(LOGIN_POLL_MS, signal)
    }
    throw new Error(`等待登录超时（${Math.max(1, Math.round(timeoutMs / 60_000))} 分钟）`)
  } finally {
    await loginWindow.stop()
  }
}
