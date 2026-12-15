/**
 * Chromium transport — 让请求从真 Chromium 网络栈发出。
 *
 * 背景：2026-12-07 起 Dia 服务端的反滥用层按「传输层指纹」判定请求来源。
 * 同一台机器、同一个出口 IP、同一份 header 与 body：
 *   Node fetch（undici / node:https）→ HTTP 470 suspicious_activity
 *   真 Chromium 页面上下文 fetch     → 200 / 401（正常业务响应）
 * 因此 BCNY 加密继续在 Node 里算，只把「最后一跳 HTTP」交给一个后台 headless
 * Chromium 执行，即可恢复 0.3.7 的直连体验（无 UI 自动化、不抢焦点、支持流式）。
 *
 * 实现要点：
 * - 自动发现 Chrome / Chromium / Edge / Brave（或 DIA_CHROMIUM_BIN 指定）
 * - 独立 profile（持久化 Cloudflare cookie），随机端口 + CDP
 * - 每个 origin 复用一条 tab，保证请求是同源（含 cookie、无 CORS 预检）
 * - 页面内 fetch 用 ReadableStream 逐块经 Runtime.addBinding 回传（base64），
 *   因此在 Node 侧仍是标准流式 Response
 */
import { spawn } from "node:child_process"
import fsSync from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"

export const CHROMIUM_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"

const BROWSER_CANDIDATES = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/Applications/Dia.app/Contents/MacOS/Dia",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/snap/bin/chromium",
  ],
}

export function defaultChromiumProfileDir() {
  const xdg = process.env.XDG_CONFIG_HOME
  const base = xdg || path.join(os.homedir(), process.env.XDG_CONFIG_HOME ? "" : ".config")
  return path.join(base, "dia-bridge", "chromium-profile")
}

export function findChromiumBinary({ platform = process.platform, existsSync = fsSync.existsSync } = {}) {
  const explicit = String(process.env.DIA_CHROMIUM_BIN || "").trim()
  if (explicit) return existsSync(explicit) ? explicit : null
  for (const candidate of BROWSER_CANDIDATES[platform] || []) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function chromiumAvailable(options = {}) {
  return findChromiumBinary(options) !== null
}

// Chrome 不会让我们设置这些 header（属于 forbidden header names）
const FORBIDDEN_HEADERS = new Set([
  "accept-charset",
  "accept-encoding",
  "access-control-request-headers",
  "access-control-request-method",
  "connection",
  "content-length",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "host",
  "keep-alive",
  "origin",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "via",
])

export function filterFetchHeaders(headers) {
  const out = {}
  if (!headers) return out
  const entries = typeof headers.entries === "function" ? [...headers.entries()] : Object.entries(headers)
  for (const [key, value] of entries) {
    if (value === undefined || value === null) continue
    const name = String(key)
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) continue
    if (name.toLowerCase().startsWith("proxy-") || name.toLowerCase().startsWith("sec-")) continue
    out[name] = String(value)
  }
  return out
}

export function toBase64(buffer) {
  return Buffer.from(buffer).toString("base64")
}

export function fromBase64(text) {
  return Buffer.from(String(text || ""), "base64")
}

/**
 * 页面内执行的取数脚本：把 status/headers/分块正文通过 binding 回传。
 * 返回一个表达式字符串，执行后立即返回 promise 句柄（不阻塞 CDP）。
 */
export function buildFetchExpression({ rid, url, method, headers, bodyBase64, bindingName }) {
  return `(async () => {
  const rid = ${JSON.stringify(rid)};
  const push = (payload) => { try { ${bindingName}(JSON.stringify(Object.assign({ rid }, payload))) } catch {} };
  const ctl = new AbortController();
  (globalThis.__diaBridgeAborts ||= {})[rid] = () => ctl.abort();
  try {
    const init = {
      method: ${JSON.stringify(method)},
      headers: ${JSON.stringify(headers)},
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      signal: ctl.signal,
    };
    const b64 = ${JSON.stringify(bodyBase64 || "")};
    if (b64) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      init.body = bytes;
      init.duplex = "half";
    }
    const res = await fetch(${JSON.stringify(url)}, init);
    const hdrs = [];
    res.headers.forEach((value, name) => hdrs.push([name, value]));
    push({ phase: "head", status: res.status, headers: hdrs, type: res.type });
    if (!res.body) { push({ phase: "end" }); return; }
    const reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      let bin = "";
      for (let i = 0; i < value.length; i++) bin += String.fromCharCode(value[i]);
      push({ phase: "chunk", b64: btoa(bin) });
    }
    push({ phase: "end" });
  } catch (err) {
    push({ phase: "error", message: String((err && err.message) || err) });
  } finally {
    try { delete (globalThis.__diaBridgeAborts || {})[rid] } catch {}
  }
})()`
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

const CDP_ENDPOINT_FILE = "cdp-endpoint.json"

export function isSingletonLockError(text) {
  return /ProcessSingleton|SingletonLock|profile directory|already in use/i.test(String(text || ""))
}

async function probeCdpEndpoint(port, { timeoutMs = 1500, signal } = {}) {
  if (!Number.isInteger(port) || port <= 0) return null
  try {
    const timer = AbortSignal.timeout(timeoutMs)
    const combined = signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timer]) : timer
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: combined })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err?.code === "EPERM"
  }
}

function readEndpointRecord(profileDir) {
  try {
    const raw = fsSync.readFileSync(path.join(profileDir, CDP_ENDPOINT_FILE), "utf8")
    const parsed = JSON.parse(raw)
    if (parsed && Number.isInteger(parsed.port) && parsed.port > 0) return parsed
  } catch {
    // missing or corrupt
  }
  return null
}

function writeEndpointRecord(profileDir, record) {
  try {
    fsSync.writeFileSync(path.join(profileDir, CDP_ENDPOINT_FILE), JSON.stringify(record), { mode: 0o600 })
  } catch {
    // best-effort
  }
}

function removeEndpointRecord(profileDir, pid) {
  try {
    const file = path.join(profileDir, CDP_ENDPOINT_FILE)
    const existing = readEndpointRecord(profileDir)
    if (existing && pid && existing.pid && existing.pid !== pid) return
    fsSync.rmSync(file, { force: true })
  } catch {
    // ignore
  }
}

async function waitForCdp(port, { timeoutMs = 20000, signal, isExited } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("chromium start aborted")
    if (isExited?.()) {
      throw new Error(`Chromium exited before CDP endpoint came up on 127.0.0.1:${port}`)
    }
    const version = await probeCdpEndpoint(port, { timeoutMs: 1500, signal })
    if (version) return version
    if (isExited?.()) {
      throw new Error(`Chromium exited before CDP endpoint came up on 127.0.0.1:${port}`)
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Chromium CDP endpoint did not come up on 127.0.0.1:${port}`)
}

class CdpTab {
  constructor(tabId, wsUrl) {
    this.tabId = tabId
    this.wsUrl = wsUrl
    this.ws = null
    this.nextId = 0
    this.pending = new Map()
    this.listeners = new Set()
    this.closeListeners = new Set()
    this.queue = Promise.resolve()
    this.bindingName = null
  }

  #failPendingAndNotify(reason) {
    const err = reason instanceof Error ? reason : new Error(String(reason || "CDP websocket closed"))
    for (const { reject } of this.pending.values()) {
      try {
        reject(err)
      } catch {
        // ignore
      }
    }
    this.pending.clear()
    for (const listener of [...this.closeListeners]) {
      try {
        listener(err)
      } catch {
        // ignore
      }
    }
  }

  async open() {
    const ws = new WebSocket(this.wsUrl)
    this.ws = ws
    ws.addEventListener("message", (ev) => {
      let msg
      try {
        msg = JSON.parse(ev.data)
      } catch {
        return
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
        return
      }
      if (msg.method === "Runtime.bindingCalled") {
        for (const listener of this.listeners) listener(msg.params)
      }
    })
    let opened = false
    await new Promise((resolve, reject) => {
      ws.addEventListener(
        "open",
        () => {
          opened = true
          resolve()
        },
        { once: true },
      )
      ws.addEventListener("error", () => reject(new Error("CDP websocket failed")), { once: true })
    })
    ws.addEventListener("close", () => {
      if (opened) this.#failPendingAndNotify(new Error("CDP websocket closed unexpectedly"))
    })
    ws.addEventListener("error", () => {
      if (opened) this.#failPendingAndNotify(new Error("CDP websocket error"))
    })
    return this
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) {
        reject(new Error("CDP websocket is not open"))
        return
      }
      const id = ++this.nextId
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  onBinding(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onClose(listener) {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  close() {
    try {
      this.ws?.close()
    } catch {
      // ignore
    }
  }
}

export function createChromiumTransport({
  bin = null,
  profileDir = null,
  userAgent = CHROMIUM_UA,
  idleTimeoutMs = 10 * 60 * 1000,
  startTimeoutMs = 20000,
} = {}) {
  let browser = null
  let starting = null
  let idleTimer = null
  const tabs = new Map() // origin -> CdpTab

  const clearIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
  }
  const scheduleIdle = () => {
    clearIdle()
    if (!browser || idleTimeoutMs <= 0) return
    idleTimer = setTimeout(() => {
      shutdown()
    }, idleTimeoutMs)
    idleTimer.unref?.()
  }

  function shutdown({ force = false } = {}) {
    clearIdle()
    const current = browser
    browser = null
    starting = null
    for (const tab of tabs.values()) {
      if (current?.external && current.port && tab.tabId) {
        fetch(`http://127.0.0.1:${current.port}/json/close/${encodeURIComponent(tab.tabId)}`).catch(() => {})
      }
      tab.close()
    }
    tabs.clear()
    if (current?.proc) {
      removeEndpointRecord(current.profileDir, current.proc.pid)
      if (!current.proc.killed) {
        const proc = current.proc
        try {
          proc.kill(force ? "SIGKILL" : "SIGTERM")
        } catch {
          // ignore
        }
        if (!force) {
          const killTimer = setTimeout(() => {
            try {
              proc.kill("SIGKILL")
            } catch {
              // ignore
            }
          }, 1500)
          killTimer.unref?.()
        }
      }
    }
    if (current?.ephemeralProfileDir) {
      try {
        fsSync.rmSync(current.ephemeralProfileDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    }
  }

  async function tryAttachExisting(resolvedProfile, binary) {
    const record = readEndpointRecord(resolvedProfile)
    if (!record) return null
    if (!isPidAlive(record.pid)) {
      removeEndpointRecord(resolvedProfile, record.pid)
      return null
    }
    if (record.bin && binary && record.bin !== binary) return null
    const version = await probeCdpEndpoint(record.port, { timeoutMs: 1200 })
    if (!version || typeof version.webSocketDebuggerUrl !== "string" || !version.webSocketDebuggerUrl.startsWith("ws://")) {
      return null
    }
    return {
      bin: record.bin || binary,
      port: record.port,
      proc: null,
      external: true,
      version,
      profileDir: resolvedProfile,
      ephemeralProfileDir: null,
    }
  }

  async function launchOnProfile(binary, targetProfile, { ephemeral = false } = {}) {
    fsSync.mkdirSync(targetProfile, { recursive: true, mode: 0o700 })
    const port = await freePort()
    const args = [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${targetProfile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-features=Translate,MediaRouter,OptimizationHints",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--window-size=1280,900",
      "about:blank",
    ]
    const proc = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"] })
    let stderr = ""
    let exited = false
    let spawnError = null
    proc.stderr?.setEncoding("utf8")
    proc.stderr?.on("data", (chunk) => {
      stderr += chunk
    })
    proc.on("error", (err) => {
      spawnError = err
      exited = true
    })
    proc.on("exit", () => {
      exited = true
      if (browser?.proc === proc) {
        removeEndpointRecord(targetProfile, proc.pid)
        browser = null
      }
    })
    const version = await waitForCdp(port, { timeoutMs: startTimeoutMs, isExited: () => exited }).catch((err) => {
      try {
        proc.kill("SIGKILL")
      } catch {
        // ignore
      }
      const detail = spawnError ? ` :: ${spawnError.message}` : stderr ? ` :: ${stderr.slice(-300)}` : ""
      const wrapped = new Error(`${err.message}${detail}`)
      wrapped.stderr = stderr
      throw wrapped
    })
    if (!ephemeral) {
      writeEndpointRecord(targetProfile, { pid: proc.pid, port, bin: binary, startedAt: Date.now() })
    }
    return {
      bin: binary,
      port,
      proc,
      external: false,
      version,
      profileDir: targetProfile,
      ephemeralProfileDir: ephemeral ? targetProfile : null,
    }
  }

  async function start() {
    if (browser) return browser
    if (starting) return starting
    starting = (async () => {
      const binary = bin || findChromiumBinary()
      if (!binary) {
        throw new Error(
          "找不到 Chromium 内核浏览器：安装 Chrome / Chromium / Edge，或用 DIA_CHROMIUM_BIN 指定可执行文件",
        )
      }
      const resolvedProfile = profileDir || defaultChromiumProfileDir()
      const existing = await tryAttachExisting(resolvedProfile, binary)
      if (existing) {
        browser = existing
        scheduleIdle()
        return browser
      }
      try {
        browser = await launchOnProfile(binary, resolvedProfile)
      } catch (err) {
        if (!isSingletonLockError(err?.stderr || err?.message)) throw err
        // 另一个进程（或刚启动完成的同机实例）占着默认 profile：先尝试复用其 CDP，不行就切到隔离临时 profile
        const raced = await tryAttachExisting(resolvedProfile, binary)
        if (raced) {
          browser = raced
        } else {
          const fallbackProfile = path.join(os.tmpdir(), `dia-bridge-chromium-${process.pid}-${Date.now()}`)
          browser = await launchOnProfile(binary, fallbackProfile, { ephemeral: true })
        }
      }
      scheduleIdle()
      return browser
    })()
    try {
      return await starting
    } finally {
      starting = null
    }
  }

  async function tabFor(origin) {
    const current = tabs.get(origin)
    if (current && current.ws?.readyState === 1 && current.origin === origin) return current
    let instance = await start()
    let res
    try {
      res = await fetch(`http://127.0.0.1:${instance.port}/json/new?about:blank`, { method: "PUT" })
    } catch (err) {
      if (!instance.external) throw err
      // 复用的外部 Chromium 已退出：清状态后重新拉起一次
      shutdown()
      instance = await start()
      res = await fetch(`http://127.0.0.1:${instance.port}/json/new?about:blank`, { method: "PUT" })
    }
    if (!res.ok) throw new Error(`Chromium 无法新建标签页：HTTP ${res.status}`)
    const info = await res.json()
    const tab = await new CdpTab(info.id, info.webSocketDebuggerUrl).open()
    await tab.send("Runtime.enable")
    const bindingName = "__diaBridgeChunk"
    await tab.send("Runtime.addBinding", { name: bindingName })
    try {
      await tab.send("Emulation.setUserAgentOverride", { userAgent })
    } catch {
      // older CDP builds: UA override is best-effort
    }
    // 必须等文档真正提交到目标 origin：about:blank 上发请求会变成 CORS 失败
    await navigateToOrigin(tab, origin)
    tab.bindingName = bindingName
    tab.origin = origin
    tabs.set(origin, tab)
    return tab
  }

  async function navigateToOrigin(tab, origin, { timeoutMs = 15000 } = {}) {
    try {
      await tab.send("Page.enable")
    } catch {
      // Page domain may be unavailable in some builds
    }
    await tab
      .send("Page.navigate", { url: `${origin}/` })
      .catch(() => {})
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const probe = await tab
        .send("Runtime.evaluate", {
          expression: "location.origin",
          returnByValue: true,
        })
        .catch(() => null)
      const current = probe?.result?.value
      if (current === origin) return
      await new Promise((r) => setTimeout(r, 150))
    }
    throw new Error(`Chromium 标签页未能进入源 ${origin}（可能被网络/证书拦住）`)
  }

  async function request(url, init = {}) {
    const target = new URL(url)
    const origin = target.origin
    const tab = await tabFor(origin)
    clearIdle()

    const method = String(init.method || "GET").toUpperCase()
    const headers = filterFetchHeaders(init.headers)
    let bodyBase64 = ""
    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body === "string") bodyBase64 = toBase64(Buffer.from(init.body, "utf8"))
      else if (init.body instanceof Uint8Array) bodyBase64 = toBase64(init.body)
      else if (typeof init.body === "object" && typeof init.body.getReader === "function") {
        bodyBase64 = toBase64(Buffer.from(await new Response(init.body).arrayBuffer()))
      } else bodyBase64 = toBase64(Buffer.from(String(init.body), "utf8"))
    }

    const rid = `r${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const signal = init.signal

    const run = async () => {
      let settleHead
      let rejectHead
      const headPromise = new Promise((resolve, reject) => {
        settleHead = resolve
        rejectHead = reject
      })
      // Prevent unhandledRejection if tab.send() rejects before headPromise is awaited.
      headPromise.catch(() => {})
      const chunks = []
      const waiters = []
      let head = null
      let finished = false
      let endError = null
      let cleanedUp = false

      const wake = () => {
        while (waiters.length > 0) {
          const waiter = waiters.shift()
          try {
            waiter()
          } catch {
            // ignore
          }
        }
      }

      const detach = tab.onBinding((params) => {
        if (params.name !== tab.bindingName) return
        let payload
        try {
          payload = JSON.parse(params.payload)
        } catch {
          return
        }
        if (payload.rid !== rid) return
        if (payload.phase === "head") {
          head = payload
          settleHead(head)
        } else if (payload.phase === "chunk") {
          chunks.push(fromBase64(payload.b64))
          wake()
        } else {
          finished = true
          if (payload.phase === "error") {
            endError = new Error(payload.message || "Chromium fetch failed")
            if (!head) rejectHead(endError)
          }
          wake()
        }
      })

      const detachClose = tab.onClose((err) => {
        if (finished) return
        finished = true
        endError = err || new Error("CDP websocket closed unexpectedly")
        if (!head) rejectHead(endError)
        wake()
      })

      const onAbort = () => {
        tab
          .send("Runtime.evaluate", {
            expression: `try{(globalThis.__diaBridgeAborts||{})[${JSON.stringify(rid)}]()}catch(e){}`,
          })
          .catch(() => {})
      }

      const cleanup = () => {
        if (cleanedUp) return
        cleanedUp = true
        detach()
        detachClose()
        signal?.removeEventListener("abort", onAbort)
        scheduleIdle()
      }

      const expression = buildFetchExpression({
        rid,
        url: target.toString(),
        method,
        headers,
        bodyBase64,
        bindingName: tab.bindingName,
      })
      try {
        await tab.send("Runtime.evaluate", {
          expression,
          awaitPromise: false,
          returnByValue: false,
          userGesture: true,
        })
      } catch (err) {
        cleanup()
        throw err
      }

      signal?.addEventListener("abort", onAbort, { once: true })

      let headResult
      try {
        headResult = await headPromise
      } catch (err) {
        cleanup()
        throw err
      }
      if (!headResult) headResult = { status: 0, headers: [] }

      const responseHeaders = new Headers()
      for (const [name, value] of headResult.headers || []) {
        try {
          responseHeaders.append(name, value)
        } catch {
          // ignore invalid header
        }
      }
      const status = headResult.status || 0

      // 非流式：等页面把 body 读完，一次性返回（登录类接口）
      if (init.forceText === true || method === "HEAD") {
        while (!finished) await new Promise((resolve) => waiters.push(resolve))
        cleanup()
        if (endError) throw endError
        return new Response(Buffer.concat(chunks), { status, headers: responseHeaders })
      }

      // 流式：chunk 一到就 enqueue，SSE 能实时转发
      const body = new ReadableStream({
        async pull(controller) {
          for (;;) {
            if (chunks.length > 0) {
              controller.enqueue(new Uint8Array(chunks.shift()))
              return
            }
            if (finished) {
              cleanup()
              if (endError) controller.error(endError)
              else controller.close()
              return
            }
            await new Promise((resolve) => waiters.push(resolve))
          }
        },
        cancel() {
          onAbort()
          cleanup()
        },
      })
      return new Response(body, { status, headers: responseHeaders })
    }

    // 同一个 tab 串行执行，避免 CDP 会话互相踩
    const result = tab.queue.then(run, run)
    tab.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  // 立即取完整个响应体（登录类接口只需要 body）
  async function fetchJson(url, init = {}) {
    const res = await request(url, init)
    const headers = new Headers(res.headers)
    const buf = Buffer.from(await res.arrayBuffer())
    return new Response(buf, { status: res.status, headers })
  }

  return {
    fetch: request,
    fetchJson,
    start,
    shutdown,
    async status() {
      return browser ? { running: true, port: browser.port, bin: browser.bin, profileDir: browser.profileDir } : { running: false }
    },
  }
}

const sharedTransports = new Map()
let exitHookRegistered = false

export function getSharedChromiumTransport(options = {}) {
  const key = `${options.bin || ""}::${options.profileDir || ""}`
  let transport = sharedTransports.get(key)
  if (!transport) {
    transport = createChromiumTransport(options)
    sharedTransports.set(key, transport)
    if (!exitHookRegistered && typeof process !== "undefined" && typeof process.once === "function") {
      exitHookRegistered = true
      process.once("exit", () => {
        for (const t of sharedTransports.values()) t.shutdown({ force: true })
      })
    }
  }
  return transport
}

/** 包成 drop-in 的 fetch 签名：async (input, init) => Response */
export function createChromiumFetch(options = {}) {
  const transport = options.transport || getSharedChromiumTransport(options)
  return async function chromiumFetch(input, init = {}) {
    const url = typeof input === "string" ? input : input?.url || String(input)
    const merged = {
      ...init,
      method: init.method || (typeof input === "object" ? input?.method : undefined) || "GET",
    }
    return transport.fetch(url, merged)
  }
}
