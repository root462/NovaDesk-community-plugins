import { spawn, execFile } from "node:child_process"
import { existsSync, rmSync } from "node:fs"
import { chmod, mkdtemp, mkdir, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { LOGIN_URL, PANEL_ORIGIN } from "./http.mjs"

const execFileAsync = promisify(execFile)
const activeSessions = new Set()
let exitHandlerInstalled = false

function candidates(platform, env) {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      path.join(env.HOME || os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      path.join(env.HOME || os.homedir(), "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
    ]
  }
  if (platform === "win32") {
    const win = path.win32
    return [
      env.PROGRAMFILES && win.join(env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
      env["PROGRAMFILES(X86)"] && win.join(env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
      env.LOCALAPPDATA && win.join(env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
      env.PROGRAMFILES && win.join(env.PROGRAMFILES, "Microsoft/Edge/Application/msedge.exe"),
      env["PROGRAMFILES(X86)"] && win.join(env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe"),
      env.LOCALAPPDATA && win.join(env.LOCALAPPDATA, "Microsoft/Edge/Application/msedge.exe"),
      env.PROGRAMFILES && win.join(env.PROGRAMFILES, "Chromium/Application/chrome.exe"),
      env.LOCALAPPDATA && win.join(env.LOCALAPPDATA, "BraveSoftware/Brave-Browser/Application/brave.exe"),
      env.PROGRAMFILES && win.join(env.PROGRAMFILES, "BraveSoftware/Brave-Browser/Application/brave.exe"),
    ]
  }
  return [
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium",
    "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable",
    "/usr/bin/brave-browser", "/snap/bin/chromium", "/opt/google/chrome/chrome",
    "/opt/microsoft/msedge/msedge",
  ]
}

export function findBrowser(platform = process.platform, env = process.env) {
  const custom = typeof env.OPENMINDS_BROWSER === "string" ? env.OPENMINDS_BROWSER.trim() : ""
  if (custom && existsSync(custom)) return custom
  for (const candidate of candidates(platform, env).filter(Boolean)) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function browserProfileRoot(env = process.env, platform = process.platform) {
  if (env.OPENMINDS_PROFILE) return path.resolve(env.OPENMINDS_PROFILE)
  if (platform === "win32") {
    return path.win32.join(env.LOCALAPPDATA || path.win32.join(env.USERPROFILE || os.homedir(), "AppData/Local"), "novadesk/openminds-browser")
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), ".config"), "novadesk/openminds-browser")
}

export function browserArgs(profileDir, port, url) {
  return [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-default-apps",
    "--disable-background-mode",
    "--new-window",
    url,
  ]
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close((error) => error ? reject(error) : resolve(address.port))
    })
  })
}

export async function cdpTarget(port, targetPrefix) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) })
  if (!response.ok) throw new Error(`Chrome DevTools HTTP ${response.status}`)
  const targets = await response.json()
  const target = targets.find((item) => item.type === "page" && typeof item.url === "string" && item.url.startsWith(targetPrefix) && item.webSocketDebuggerUrl)
  if (!target) throw new Error(`No browser page found for ${targetPrefix}`)
  return target.webSocketDebuggerUrl
}

export function cdpEvaluate(webSocketUrl, expression, timeout = 3000, WebSocketImpl = globalThis.WebSocket) {
  if (typeof WebSocketImpl !== "function") return Promise.reject(new Error("WebSocket is unavailable; use Node.js 20+ or provide a WebSocket implementation"))
  return new Promise((resolve, reject) => {
    let socket
    let settled = false
    const id = 1
    const timer = setTimeout(() => finish(new Error("Chrome DevTools evaluation timed out")), timeout)
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket?.close() } catch {}
      error ? reject(error) : resolve(value)
    }
    try {
      socket = new WebSocketImpl(webSocketUrl)
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }))
      }, { once: true })
      socket.addEventListener("message", (event) => {
        let message
        try { message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) } catch { return }
        if (message.id !== id) return
        if (message.error) return finish(new Error(message.error.message || "Chrome DevTools protocol error"))
        const result = message.result?.result
        if (message.result?.exceptionDetails) {
          const detail = message.result.exceptionDetails
          return finish(new Error(detail.exception?.description || detail.text || "Browser evaluation failed"))
        }
        finish(null, result?.value)
      })
      socket.addEventListener("error", () => finish(new Error("Chrome DevTools WebSocket error")), { once: true })
      socket.addEventListener("close", () => { if (!settled) finish(new Error("Chrome DevTools WebSocket closed")) }, { once: true })
    } catch (error) { finish(error) }
  })
}

const SESSION_EXPRESSION = `(() => { const keys = ["auth_token", "refresh_token", "auth_user", "token_expires_at"]; const out = {}; for (const key of keys) out[key] = localStorage.getItem(key); return out })()`

export async function waitForBrowserSession(evaluate, timeoutMs, { isActive = () => true, pollMs = 750, fatalGraceMs = 4000 } = {}) {
  const startedAt = Date.now()
  let firstSecurityErrorAt = 0
  let lastTransientError
  while (Date.now() - startedAt < timeoutMs) {
    if (!isActive()) throw new Error("Browser session was closed before sign-in completed")
    try {
      const data = await evaluate(SESSION_EXPRESSION)
      firstSecurityErrorAt = 0
      lastTransientError = undefined
      const accessToken = typeof data?.auth_token === "string" ? data.auth_token.trim() : ""
      if (accessToken) {
        let user = data?.auth_user
        if (typeof user === "string") { try { user = JSON.parse(user) } catch {} }
        const rawExpiry = Number(data?.token_expires_at)
        const expiresAtMs = Number.isFinite(rawExpiry) && rawExpiry > 0 ? Math.trunc(rawExpiry > 1e12 ? rawExpiry : rawExpiry * 1000) : 0
        return {
          accessToken,
          refreshToken: typeof data?.refresh_token === "string" ? data.refresh_token.trim() : "",
          email: typeof user === "string" ? user : (user?.email || user?.user?.email || ""),
          expiresAtMs,
        }
      }
    } catch (error) {
      if (/securityerror|blocked.*origin|access.*localstorage/i.test(String(error?.message || error))) {
        if (!firstSecurityErrorAt) firstSecurityErrorAt = Date.now()
        lastTransientError = error
        if (Date.now() - firstSecurityErrorAt > fatalGraceMs) throw error
      } else {
        throw error
      }
    }
    const remaining = timeoutMs - (Date.now() - startedAt)
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, remaining)))
  }
  if (lastTransientError && Date.now() - firstSecurityErrorAt <= fatalGraceMs) throw lastTransientError
  throw new Error("Timed out waiting for OpenMinds browser sign-in")
}

function trackSession(child, profilePath) {
  const entry = { child, profilePath }
  activeSessions.add(entry)
  child.once("exit", () => activeSessions.delete(entry))
  if (!exitHandlerInstalled) {
    exitHandlerInstalled = true
    process.once("exit", () => {
      for (const item of activeSessions) {
        try { item.child.kill("SIGKILL") } catch {}
        try { rmSync(item.profilePath, { recursive: true, force: true }) } catch {}
      }
    })
  }
  return entry
}

export async function openBrowserSession(url = LOGIN_URL, { targetPrefix = `${PANEL_ORIGIN}/`, profileRoot = browserProfileRoot() } = {}) {
  const executable = findBrowser()
  if (!executable) throw new Error("找不到 Chrome、Edge、Chromium 或 Brave；请设置 OPENMINDS_BROWSER 指向浏览器可执行文件")
  await mkdir(profileRoot, { recursive: true, mode: 0o700 })
  const profilePath = await mkdtemp(path.join(profileRoot, "login-"))
  await chmod(profilePath, 0o700)
  const port = await freePort()
  let child
  let tracked
  try {
    child = spawn(executable, browserArgs(profilePath, port, url), { stdio: "ignore", windowsHide: true })
    tracked = trackSession(child, profilePath)
  } catch (error) {
    await rm(profilePath, { recursive: true, force: true })
    throw error
  }
  let closed = false
  const evaluate = async (expression, timeout = 3000) => {
    const deadline = Date.now() + timeout
    let lastError
    while (!closed && Date.now() < deadline) {
      try {
        const wsUrl = await cdpTarget(port, targetPrefix)
        return await cdpEvaluate(wsUrl, expression, Math.max(1, deadline - Date.now()))
      } catch (error) {
        lastError = error
        if (child.exitCode !== null || child.signalCode !== null) throw new Error("Browser exited before a DevTools page became available", { cause: error })
        await new Promise((resolve) => setTimeout(resolve, 150))
      }
    }
    throw lastError || new Error("Browser session is closed")
  }
  return {
    profilePath,
    evaluate,
    waitForSession(timeoutMs) {
      return waitForBrowserSession((expression) => evaluate(expression), timeoutMs, { isActive: () => !closed && child.exitCode === null && child.signalCode === null })
    },
    async close() {
      if (closed) return
      closed = true
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === "win32" && child.pid) {
          try { await execFileAsync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }) } catch {}
        } else {
          try { child.kill("SIGTERM") } catch {}
          await Promise.race([
            new Promise((resolve) => child.once("exit", resolve)),
            new Promise((resolve) => setTimeout(resolve, 2500)),
          ])
          if (child.exitCode === null && child.signalCode === null) { try { child.kill("SIGKILL") } catch {} }
        }
      }
      if (tracked) activeSessions.delete(tracked)
      await rm(profilePath, { recursive: true, force: true })
    },
  }
}
