import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import {
  chromiumLogin,
  findBrowser,
  mergePageRefresh,
  parseMusaAuth,
  probeLoginWindow,
  refreshTokenOf,
} from "../src/browser.mjs"
import { chromiumLaunchArguments, launchChromiumLoginWindow } from "../src/browser-runtime.mjs"

const ACCESS = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoiOTI3OTQ3Mjk0ODMifQ.sig"

function loginWindowStub() {
  const state = { stopped: 0, port: 9333 }
  return {
    state,
    launchWindow: async () => ({ get port() { return state.port }, stop: async () => { state.stopped += 1 } }),
  }
}

test("parseMusaAuth 解析 localStorage.musa_auth", () => {
  const cred = parseMusaAuth(JSON.stringify({ access_token: ACCESS, expires_at: 1826223278000 }), "10000000001")
  assert.equal(cred.access, ACCESS)
  assert.equal(cred.expires, 1826223278000)
  assert.equal(cred.uid, "10000000001")
  assert.equal(cred.source, "browser")
  assert.equal(cred.refresh, "")
})

test("parseMusaAuth 拒绝空值 / 非法 / 非 JWT", () => {
  assert.equal(parseMusaAuth(null), null)
  assert.equal(parseMusaAuth(""), null)
  assert.equal(parseMusaAuth("not-json"), null)
  assert.equal(parseMusaAuth(JSON.stringify({})), null)
  assert.equal(parseMusaAuth(JSON.stringify({ access_token: "abc" })), null)
  assert.equal(parseMusaAuth(JSON.stringify({ access_token: "" })), null)
  assert.equal(parseMusaAuth(JSON.stringify([1, 2])), null)
})

test("parseMusaAuth 缺 expires_at 时用 JWT exp（没有 exp 则为 0）", () => {
  const cred = parseMusaAuth(JSON.stringify({ access_token: ACCESS }))
  assert.equal(cred.expires, 0)
  assert.equal(cred.uid, "92794729483")
})

test("findBrowser 从 NOVADESK_MUSEWORK_BROWSER 取浏览器路径", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "musework-browser-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, "chrome.exe")
  fs.writeFileSync(file, "")
  assert.equal(findBrowser({ platform: "linux", env: { NOVADESK_MUSEWORK_BROWSER: file } }), file)
  assert.equal(findBrowser({ platform: "linux", env: { PATH: "" } }), "")
})

test("probeLoginWindow 用 /json/list 统计 page 目标", async () => {
  const targets = [{ type: "page" }, { type: "page" }, { type: "service_worker" }]
  const probe = await probeLoginWindow(9333, {
    fetchImpl: async () => new Response(JSON.stringify(targets), { status: 200 }),
  })
  assert.deepEqual(probe, { reachable: true, pageCount: 2 })
  const down = await probeLoginWindow(9333, { fetchImpl: async () => { throw new Error("ECONNREFUSED") } })
  assert.deepEqual(down, { reachable: false, pageCount: 0 })
})

test("chromiumLogin 拿到登录态后回收窗口", async () => {
  const { state, launchWindow } = loginWindowStub()
  const cred = await chromiumLogin({
    browser: "fake-browser",
    url: "https://museai.im/chat",
    launchWindow,
    probeWindow: () => ({ reachable: true, pageCount: 1 }),
    readLogin: async () => ({ access: ACCESS, refresh: "r", expires: 1, uid: "u" }),
  })
  assert.equal(cred.access, ACCESS)
  assert.equal(state.stopped, 1)
})

test("端口连续 3 次不可达即判定窗口关闭并回收", async () => {
  const { state, launchWindow } = loginWindowStub()
  await assert.rejects(
    chromiumLogin({
      browser: "fake-browser",
      url: "https://museai.im/chat",
      timeoutMs: 60_000,
      launchWindow,
      probeWindow: () => ({ reachable: false, pageCount: 0 }),
      readLogin: async () => null,
      sleepImpl: async () => {},
    }),
    /登录窗口已关闭/,
  )
  assert.equal(state.stopped, 1)
})

test("page 目标连续 3 次为 0 即判定窗口关闭；请求失败不计入 page 计数", async () => {
  const { state, launchWindow } = loginWindowStub()
  const probes = [
    { reachable: true, pageCount: 1 },
    { reachable: true, pageCount: 0 },
    { reachable: false, pageCount: 0 },
    { reachable: true, pageCount: 0 },
    { reachable: true, pageCount: 0 },
  ]
  let index = 0
  await assert.rejects(
    chromiumLogin({
      browser: "fake-browser",
      url: "https://museai.im/chat",
      timeoutMs: 60_000,
      launchWindow,
      probeWindow: () => probes[Math.min(index++, probes.length - 1)],
      readLogin: async () => null,
      sleepImpl: async () => {},
    }),
    /登录窗口已关闭/,
  )
  assert.equal(index, 4)
  assert.equal(state.stopped, 1)
})

test("窗口一直可达但没人登录会超时，并回收窗口", async () => {
  const { state, launchWindow } = loginWindowStub()
  await assert.rejects(
    chromiumLogin({
      browser: "fake-browser",
      url: "https://museai.im/chat",
      timeoutMs: 10,
      launchWindow,
      probeWindow: () => ({ reachable: true, pageCount: 1 }),
      readLogin: async () => null,
      sleepImpl: async () => {},
    }),
    /等待登录超时/,
  )
  assert.equal(state.stopped, 1)
})

test("登录期间取消会回收窗口", async () => {
  const { state, launchWindow } = loginWindowStub()
  const controller = new AbortController()
  controller.abort(new Error("用户取消"))
  await assert.rejects(
    chromiumLogin({
      browser: "fake-browser",
      url: "https://museai.im/chat",
      timeoutMs: 60_000,
      signal: controller.signal,
      launchWindow,
      probeWindow: () => ({ reachable: true, pageCount: 1 }),
      readLogin: async () => null,
      sleepImpl: async () => {},
    }),
    /取消/,
  )
  assert.equal(state.stopped, 1)
})

test("找不到浏览器时不启动窗口", async () => {
  let launched = 0
  await assert.rejects(
    chromiumLogin({
      browser: "",
      url: "https://museai.im/chat",
      findBrowserImpl: () => "",
      launchWindow: async () => { launched += 1 },
    }),
    /没有找到 Chromium 内核浏览器/,
  )
  assert.equal(launched, 0)
})

test("启动参数关闭自动化特征并复刻宿主新窗口行为", () => {
  const args = chromiumLaunchArguments({ port: 0, profile: "/tmp/profile", url: "https://museai.im/chat" })
  assert.ok(args.includes("--remote-debugging-port=0"))
  assert.ok(args.includes("--user-data-dir=/tmp/profile"))
  assert.equal(args.some((arg) => arg.startsWith("--disable-blink-features")), false)
  assert.ok(args.includes("--exclude-switches=enable-automation"))
  assert.ok(args.includes("--no-first-run"))
  assert.ok(args.includes("--no-default-browser-check"))
  assert.ok(args.includes("--new-window"))
  assert.ok(!args.some((arg) => arg.startsWith("--enable-automation")))
})

test("一次性 profile 在 stop 后删除，启动器退出不判失败", async (t) => {
  const child = new EventEmitter()
  Object.assign(child, { pid: 424242, exitCode: null, signalCode: null })
  child.kill = () => { child.exitCode = 0 }
  let profile = ""
  const spawnProcess = (_exe, args) => {
    profile = args.find((arg) => arg.startsWith("--user-data-dir=")).slice("--user-data-dir=".length)
    fs.writeFileSync(path.join(profile, "DevToolsActivePort"), "1\n/devtools/socket\n")
    queueMicrotask(() => child.emit("exit", 0))
    return child
  }
  const window = await launchChromiumLoginWindow({
    url: "https://museai.im/chat",
    executable: "fake-browser",
    profilePrefix: "novadesk-musework-test-",
    platform: "linux",
    spawnProcess,
    startupTimeoutMs: 2000,
    preparePage: async () => ({ close() {} }),
  })
  t.after(() => { try { fs.rmSync(profile, { recursive: true, force: true }) } catch {} })
  assert.equal(window.port, 1)
  assert.equal(fs.existsSync(profile), true)
  await window.stop()
  assert.equal(fs.existsSync(profile), false)
})

test("页面 cookie 无 refresh 时保留 localStorage 里的 refresh", () => {
  const cred = { refresh: "from-localstorage" }
  mergePageRefresh(cred, [])
  assert.equal(cred.refresh, "from-localstorage")
  mergePageRefresh(cred, [{ name: "refresh_token", value: "from-cookie", domain: ".museai.im" }])
  assert.equal(cred.refresh, "from-cookie")
})

test("refreshTokenOf 只认 museai.im 的 refresh_token", () => {
  const cookies = [
    { name: "refresh_token", value: "r1", domain: ".museai.im", httpOnly: true },
    { name: "refresh_token", value: "r2", domain: "evil-museai.im" },
    { name: "access_token", value: "a1", domain: ".museai.im" },
    { name: "refresh_token", value: "", domain: ".museai.im" },
  ]
  assert.equal(refreshTokenOf(cookies), "r1")
  assert.equal(refreshTokenOf([{ name: "refresh_token", value: "r2", domain: "evil-museai.im" }]), "")
  assert.equal(refreshTokenOf(null), "")
  assert.equal(refreshTokenOf([]), "")
})
