// Diagnostic: open a temporary Edge/Chrome with CDP, wait for the WorkRally
// login, and report what the browser ends up holding. Prints cookie NAMES
// and lengths only — never values, never a full header.
//
//   bun scripts/diagnose-login.mjs

import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { LOGIN_CALLBACK, LOGIN_PATH, ORIGIN } from "../lib/config.mjs"

const LOGIN_URL = `${ORIGIN}${LOGIN_PATH}`

function findBrowser() {
  const env = process.env.WORKRALLY_BROWSER
  const candidates = env
    ? [env]
    : [
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      ]
  for (const p of candidates) if (existsSync(p)) return p
  return null
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

class Cdp {
  static async connect(wsUrl) {
    const c = new Cdp()
    c.ws = new WebSocket(wsUrl)
    c.id = 0
    c.pending = new Map()
    c.listeners = []
    await new Promise((res, rej) => {
      c.ws.onopen = res
      c.ws.onerror = (e) => rej(new Error("cdp connect failed"))
    })
    c.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && c.pending.has(msg.id)) {
        const { res, rej } = c.pending.get(msg.id)
        c.pending.delete(msg.id)
        if (msg.error) rej(new Error(msg.error.message))
        else res(msg.result)
      } else if (msg.method) {
        for (const fn of c.listeners) fn(msg)
      }
    }
    return c
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          rej(new Error("cdp timeout " + method))
        }
      }, 15000)
    })
  }
  on(fn) {
    this.listeners.push(fn)
  }
  close() {
    try {
      this.ws.close()
    } catch {}
  }
}

async function httpJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(url + " -> " + res.status)
  return res.json()
}

const exe = findBrowser()
if (!exe) {
  console.error("no Edge/Chrome found")
  process.exit(1)
}
console.log("browser:", exe)

const profile = mkdtempSync(join(tmpdir(), "workrally-diag-"))
// Same launch shape as lib/login.mjs so the diagnosis matches the real flow.
const child = spawn(exe, [
  `--user-data-dir=${profile}`,
  "--remote-debugging-port=0",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  LOGIN_URL,
], { stdio: "ignore", detached: false, env: { ...process.env, WORKRALLY_LOGIN: "1" } })

let port = null
const { readFileSync } = await import("node:fs")
for (let i = 0; i < 120 && !port; i++) {
  await sleep(500)
  const f = join(profile, "DevToolsActivePort")
  if (existsSync(f)) {
    try {
      const first = readFileSync(f, "utf8").split(/\r?\n/)[0].trim()
      if (first) port = Number(first)
    } catch {}
  }
}
if (!port) {
  console.error("the browser never opened a debug port (DevToolsActivePort missing)")
  try { child.kill() } catch {}
  process.exit(1)
}
console.log("cdp port:", port)

const endpoint = await httpJson(`http://127.0.0.1:${port}/json/version`)
const cdp = await Cdp.connect(endpoint.webSocketDebuggerUrl)
const { targetInfos = [] } = await cdp.send("Target.getTargets")
const page = targetInfos.find((t) => t.type === "page")
const attached = await cdp.send("Target.attachToTarget", { targetId: page.targetId, flatten: true })
const sessionId = attached.sessionId
await cdp.send("Network.enable", {}, sessionId).catch(() => {})

const seen = []
cdp.on((msg) => {
  if (msg.method !== "Network.responseReceived") return
  const url = String(msg.params?.response?.url ?? "")
  if (url.includes(LOGIN_CALLBACK)) {
    const h = msg.params?.response?.headers ?? {}
    const sc = h["set-cookie"] ?? h["Set-Cookie"]
    seen.push({ at: Date.now(), url, setCookie: sc === undefined ? "none" : Array.isArray(sc) ? sc.length + " lines" : "1 line" })
    console.log("CALLBACK RESPONSE:", url, "set-cookie:", seen.at(-1).setCookie)
  }
})

console.log("\n>>> 请在打开的窗口里完成 WorkRally 登录（最多 5 分钟）\n")
const deadline = Date.now() + 5 * 60_000
let last = ""
while (Date.now() < deadline) {
  await sleep(3000)
  try {
    const r = await cdp.send("Network.getCookies", { urls: [`${ORIGIN}/`] }, sessionId)
    const list = (r.cookies ?? []).map((c) => `${c.name}(len=${String(c.value ?? "").length})`)
    const now = list.sort().join("; ")
    if (now !== last) {
      last = now
      console.log(`[${new Date().toLocaleTimeString()}] cookies:`, now)
    }
  } catch (e) {
    console.log("read error:", e.message)
  }
}

console.log("\n=== FINAL COOKIES ===")
try {
  const r = await cdp.send("Network.getCookies", { urls: [`${ORIGIN}/`] }, sessionId)
  for (const c of r.cookies ?? []) {
    console.log(`  ${c.name}  len=${String(c.value ?? "").length}  httpOnly=${c.httpOnly}  domain=${c.domain}`)
  }
} catch (e) {
  console.log("final read error:", e.message)
}

cdp.close()
try {
  child.kill()
} catch {}
await sleep(1000)
try {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
} catch {}
console.log("done")
