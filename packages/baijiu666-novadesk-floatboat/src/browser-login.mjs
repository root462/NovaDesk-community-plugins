import { basename } from "node:path"
import { findChromiumBrowser, launchChromiumLoginWindow, waitForCondition } from "./browser-runtime.mjs"

const BROWSER_NAMES = new Map([
  ["chrome.exe", "Chrome"],
  ["msedge.exe", "Edge"],
  ["brave.exe", "Brave"],
  ["vivaldi.exe", "Vivaldi"],
  ["opera.exe", "Opera"],
  ["chromium.exe", "Chromium"],
  ["whale.exe", "Whale"],
  ["arc.exe", "Arc"],
])

export function findBrowser({ platform = process.platform, env = process.env, homeDirectory, overridePath = "" } = {}) {
  const path = findChromiumBrowser({ platform, env, homeDirectory, overridePath })
  if (!path) return null
  const name = BROWSER_NAMES.get(basename(path).toLowerCase()) || "Chromium"
  return { name, path }
}

function killTree(child) {
  try {
    child.kill()
  } catch {}
}

class CdpSession {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    this.handlers = new Map()
    ws.addEventListener("message", (ev) => {
      let msg
      try {
        msg = JSON.parse(String(ev.data))
      } catch {
        return
      }
      if (msg.id) {
        const p = this.pending.get(msg.id)
        if (!p) return
        this.pending.delete(msg.id)
        if (msg.error) p.reject(new Error(msg.error.message || "CDP error"))
        else p.resolve(msg.result)
        return
      }
      const list = this.handlers.get(msg.method)
      if (!list) return
      for (const fn of list) {
        try {
          fn(msg.params)
        } catch {}
      }
    })
  }

  static async open(wsUrl, timeoutMs = 8000) {
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      let settled = false
      const close = () => {
        try {
          ws.close()
        } catch {}
      }
      const fail = (message) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        close()
        reject(new Error(message))
      }
      const timer = setTimeout(() => fail("CDP WebSocket 连接超时"), timeoutMs)
      ws.addEventListener(
        "open",
        () => {
          if (settled) return close()
          settled = true
          clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
      ws.addEventListener("error", () => fail("CDP WebSocket 连不上"), { once: true })
    })
    return new CdpSession(ws)
  }

  send(method, params = {}, timeoutMs = 10_000) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.ws.send(JSON.stringify({ id, method, params }))
      } catch (e) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(e)
      }
    })
  }

  on(method, fn) {
    const list = this.handlers.get(method) ?? []
    list.push(fn)
    this.handlers.set(method, list)
  }

  close() {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(new Error("CDP session closed"))
      this.pending.delete(id)
    }
    try {
      this.ws.close()
    } catch {}
  }
}

export const HOOK_SOURCE = String.raw`(() => {
  if (window.__novadeskFloatboatHook) return 'installed'
  window.__novadeskFloatboatHook = true
  window.__novadeskFloatboatCaptured = []
  var DEEP = /^(aoe|dsagent):\/\//i
  function push(u) {
    try {
      var s = String(u == null ? '' : u)
      if (!s) return
      if (DEEP.test(s) || (/[?&]code=/.test(s) && /[?&]state=/.test(s))) {
        if (window.__novadeskFloatboatCaptured.indexOf(s) < 0) window.__novadeskFloatboatCaptured.push(s)
      }
    } catch (e) {}
  }
  try {
    var d = Object.getOwnPropertyDescriptor(Location.prototype, 'href')
    if (d && d.set) {
      Object.defineProperty(Location.prototype, 'href', {
        configurable: true,
        enumerable: d.enumerable,
        get: function () { return d.get.call(this) },
        set: function (v) { push(v); if (DEEP.test(String(v))) return; return d.set.call(this, v) }
      })
    }
  } catch (e) {}
  try {
    ['assign', 'replace'].forEach(function (m) {
      var orig = Location.prototype[m]
      if (typeof orig !== 'function') return
      Location.prototype[m] = function (v) {
        push(v)
        if (DEEP.test(String(v))) return undefined
        return orig.call(this, v)
      }
    })
  } catch (e) {}
  try {
    var ow = window.open
    window.open = function (u) {
      push(u)
      if (DEEP.test(String(u))) return null
      return ow.apply(window, arguments)
    }
  } catch (e) {}
  try {
    var ac = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      try {
        var href = this.href || ''
        push(href)
        if (DEEP.test(href)) return undefined
      } catch (e) {}
      return ac.call(this)
    }
  } catch (e) {}
  return 'ok'
})()`

export function parseCallback(raw) {
  const text = String(raw ?? "").trim()
  if (!text) return null
  let url
  try {
    url = new URL(text)
  } catch {
    if (!/^(aoe|dsagent):/i.test(text) && !/floatboat\.ai/i.test(text)) return null
    const m = /[?&]code=([^&#]+)/.exec(text)
    const s = /[?&]state=([^&#]+)/.exec(text)
    if (!m) return null
    return { code: decodeURIComponent(m[1]), state: s ? decodeURIComponent(s[1]) : "", url: text }
  }
  const trusted =
    url.protocol === "aoe:" ||
    url.protocol === "dsagent:" ||
    url.hostname === "floatboat.ai" ||
    url.hostname.endsWith(".floatboat.ai")
  if (!trusted) return null
  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  if (!code) return null
  return { code, state: state ?? "", url: text }
}

export function ensureStateInUrl(rawUrl, state, origin = "") {
  const text = String(rawUrl ?? "")
  if (!state) return text
  try {
    const url = new URL(text)
    if (origin && url.origin !== origin) return text
    if (!/\/desktop-sign-in\/?$/.test(url.pathname)) return url.toString()
    if (url.searchParams.get("state")) return url.toString()
    url.searchParams.set("state", state)
    return url.toString()
  } catch {
    return text
  }
}

async function readJson(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

async function listPageTargets(port) {
  const targets = await readJson(`http://127.0.0.1:${port}/json/list`, 1500)
  return Array.isArray(targets) ? targets.filter((target) => target.type === "page") : []
}

export async function chromiumDeepLinkLogin({
  browser,
  url,
  timeoutMs = 5 * 60_000,
  pollIntervalMs = 1000,
  signal,
  launchImpl = launchChromiumLoginWindow,
  listPages = listPageTargets,
  openSession = (socketUrl) => CdpSession.open(socketUrl).catch(() => null),
} = {}) {
  if (!browser?.path) throw new Error("没有可用的 Chromium 浏览器")
  signal?.throwIfAborted?.()

  const loginOrigin = new URL(url).origin
  const state = new URL(url).searchParams.get("state") || ""
  const healUrl = ensureStateInUrl(url, state, loginOrigin)

  const launch = await launchImpl({ url, executable: browser.path, profilePrefix: "novadesk-floatboat-", signal })

  const sessions = new Map()
  const captured = []
  const seenUrl = new Set()
  const healedAt = new Map()
  let healExhausted = false
  let portMisses = 0
  let pageMisses = 0

  const push = (candidate) => {
    if (!candidate || typeof candidate !== "string") return
    if (seenUrl.has(candidate)) return
    seenUrl.add(candidate)
    captured.push(candidate)
  }

  const closeSessions = () => {
    for (const session of sessions.values()) session.close()
    sessions.clear()
  }

  const attachAll = async (pages) => {
    const live = new Set(pages.map((target) => target.id))
    for (const [id, session] of sessions) {
      if (live.has(id)) continue
      session.close()
      sessions.delete(id)
    }
    for (const target of pages) {
      if (!target.webSocketDebuggerUrl || sessions.has(target.id)) continue
      const session = await openSession(target.webSocketDebuggerUrl)
      if (!session) continue
      sessions.set(target.id, session)
      session.send("Page.enable").catch(() => {})
      session.send("Network.enable").catch(() => {})
      session.send("Page.addScriptToEvaluateOnNewDocument", { source: HOOK_SOURCE }).catch(() => {})
      session.send("Runtime.evaluate", { expression: HOOK_SOURCE, returnByValue: true }).catch(() => {})
      session.on("Network.requestWillBeSent", (payload) => push(payload?.request?.url))
      session.on("Page.frameRequestedNavigation", (payload) => push(payload?.url))
      session.on("Page.frameNavigated", (payload) => push(payload?.frame?.url))
    }
  }

  const readCaptured = async (session) => {
    const result = await session
      .send("Runtime.evaluate", {
        expression: `(() => {
          const h = String(location.href || '')
          const t = /desktop-sign-in/.test(h) ? String((document.body && document.body.innerText) || '').slice(0, 4000) : ''
          return JSON.stringify({ c: (window.__novadeskFloatboatCaptured || []).slice(-10), h, t })
        })()`,
        returnByValue: true,
      })
      .catch(() => null)
    const raw = result?.result?.value
    if (typeof raw !== "string") return null
    try {
      const { c, h, t } = JSON.parse(raw)
      if (Array.isArray(c)) for (const candidate of c) push(candidate)
      if (h) push(String(h))
      return { href: String(h || ""), text: String(t || "") }
    } catch {
      return null
    }
  }

  const healIfStateLost = async (sessionId, session, page) => {
    if (!page || !state) return
    let samePage = false
    try {
      const pageUrl = new URL(page.href)
      samePage = pageUrl.origin === loginOrigin && /\/desktop-sign-in\/?$/.test(pageUrl.pathname)
    } catch {}
    if (!samePage) return
    const missing = !/[?&]state=/.test(page.href)
    const shown = /Missing state/i.test(page.text)
    if (!missing && !shown) return
    const previous = healedAt.get(sessionId) ?? { at: 0, count: 0 }
    if (previous.count >= 3) {
      healExhausted = true
      return
    }
    if (Date.now() - previous.at < 2000) return
    healedAt.set(sessionId, { at: Date.now(), count: previous.count + 1 })
    await session.send("Page.navigate", { url: healUrl }).catch(() => {})
  }

  const scanCaptured = () => {
    for (const candidate of captured) {
      const parsed = parseCallback(candidate)
      if (!parsed?.code) continue
      if (state && parsed.state && parsed.state !== state) continue
      return { ...parsed, browser: browser.name }
    }
    return null
  }

  const onAbort = () => {
    closeSessions()
    launch.stop?.().catch(() => {})
  }
  signal?.addEventListener?.("abort", onAbort, { once: true })

  let hit = null
  let failure = ""
  try {
    const outcome = await waitForCondition(
      async () => {
        if (signal?.aborted) return { done: true, reason: "登录已取消" }
        let pages = null
        try {
          pages = await listPages(launch.port)
        } catch {
          pages = null
        }
        if (pages === null) {
          portMisses += 1
          pageMisses = 0
        } else {
          portMisses = 0
          pageMisses = pages.length === 0 ? pageMisses + 1 : 0
        }
        if (portMisses >= 3 || pageMisses >= 3) {
          return { done: true, reason: "登录窗口已关闭，请重新登录" }
        }
        if (pages && pages.length > 0) {
          await attachAll(pages)
          await Promise.all(
            [...sessions].map(async ([sessionId, session]) => {
              const page = await readCaptured(session)
              await healIfStateLost(sessionId, session, page)
            }),
          )
        }
        if (healExhausted) {
          return { done: true, reason: "登录页反复丢失 state，请改用「从本机导入」或重试一次浏览器登录。" }
        }
        hit = scanCaptured()
        if (hit) return { done: true, reason: "", hit }
        return { done: false, reason: "等待登录回调" }
      },
      { timeoutMs, intervalMs: pollIntervalMs, signal },
    )
    if (hit) return hit
    failure = String(outcome?.reason || "").trim()
  } finally {
    signal?.removeEventListener?.("abort", onAbort)
    closeSessions()
    await launch.stop?.().catch(() => {})
  }

  if (failure && failure !== "等待登录回调") throw new Error(failure)
  throw new Error(
    `登录超时：${Math.round(timeoutMs / 60_000)} 分钟内没等到回调。可以改用「从本机导入」，或重试一次浏览器登录。`,
  )
}
