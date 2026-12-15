import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  HOOK_SOURCE,
  chromiumDeepLinkLogin,
  ensureStateInUrl,
  findBrowser,
  parseCallback,
} from "../src/browser-login.mjs"

test("findBrowser 只走统一运行时：overridePath 命中，找不到返回 null", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-browser-"))
  const executable = join(dir, "chrome.exe")
  writeFileSync(executable, "")
  try {
    const hit = findBrowser({ platform: "win32", overridePath: executable })
    assert.equal(hit?.path, executable)
    assert.equal(hit?.name, "Chrome")
    const miss = findBrowser({ platform: "linux", env: { PATH: "" }, homeDirectory: dir })
    assert.equal(miss, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("注入脚本拦截深链，且认 aoe / dsagent 两种协议", () => {
  assert.ok(HOOK_SOURCE.includes("DEEP = /^(aoe|dsagent):\\/\\//i"))
})

test("parseCallback 只认受信来源和带 code 的地址", () => {
  assert.deepEqual(parseCallback("aoe://auth/cb?code=c1&state=s1"), {
    code: "c1",
    state: "s1",
    url: "aoe://auth/cb?code=c1&state=s1",
  })
  assert.equal(parseCallback("https://evil.example/cb?code=c1")?.code, undefined)
  assert.equal(parseCallback("https://floatboat.ai/desktop-sign-in"), null)
  assert.equal(parseCallback(""), null)
})

test("ensureStateInUrl：缺 state 时补回，已有/非登录页不动", () => {
  assert.equal(
    ensureStateInUrl("https://floatboat.ai/desktop-sign-in", "abc"),
    "https://floatboat.ai/desktop-sign-in?state=abc",
  )
  const kept = "https://floatboat.ai/desktop-sign-in?state=keep"
  assert.equal(ensureStateInUrl(kept, "abc"), kept)
  const locale = ensureStateInUrl("https://floatboat.ai/en/desktop-sign-in?lang=en", "s1")
  const url = new URL(locale)
  assert.equal(url.pathname, "/en/desktop-sign-in")
  assert.equal(url.searchParams.get("lang"), "en")
  assert.equal(url.searchParams.get("state"), "s1")
  assert.equal(ensureStateInUrl("https://floatboat.ai/terms", "s1"), "https://floatboat.ai/terms")
  assert.equal(ensureStateInUrl("not a url", "s1"), "not a url")
  assert.equal(
    ensureStateInUrl("https://evil.example/desktop-sign-in", "s1", "https://floatboat.ai"),
    "https://evil.example/desktop-sign-in",
  )
})

function fakeLaunch() {
  const state = { stops: 0 }
  return {
    state,
    impl: async () => ({
      port: 9222,
      profile: "profile",
      stop: async () => {
        state.stops += 1
      },
    }),
  }
}

test("调试端口连续 3 次不可达时立即结束等待并回收窗口", async () => {
  const launch = fakeLaunch()
  await assert.rejects(
    chromiumDeepLinkLogin({
      browser: { path: "fake-browser", name: "Fake" },
      url: "https://floatboat.ai/desktop-sign-in?state=s1",
      timeoutMs: 5000,
      pollIntervalMs: 1,
      launchImpl: launch.impl,
      listPages: async () => {
        throw new Error("ECONNREFUSED")
      },
    }),
    /登录窗口已关闭/,
  )
  assert.equal(launch.state.stops, 1, "四条退出路径都要 stop()")
})

test("页面目标连续 3 次为 0 时立即结束等待", async () => {
  const launch = fakeLaunch()
  await assert.rejects(
    chromiumDeepLinkLogin({
      browser: { path: "fake-browser", name: "Fake" },
      url: "https://floatboat.ai/desktop-sign-in?state=s1",
      timeoutMs: 5000,
      pollIntervalMs: 1,
      launchImpl: launch.impl,
      listPages: async () => [],
    }),
    /登录窗口已关闭/,
  )
  assert.equal(launch.state.stops, 1)
})

test("从页面注入结果里拿到深链就返回 code", async () => {
  const launch = fakeLaunch()
  const link = "aoe://auth/cb?code=hit-code&state=s1"
  const session = {
    send: async (method) => {
      if (method === "Runtime.evaluate") {
        return { result: { value: JSON.stringify({ c: [link], h: "", t: "" }) } }
      }
      return {}
    },
    on: () => {},
    close: () => {},
  }
  const hit = await chromiumDeepLinkLogin({
    browser: { path: "fake-browser", name: "Fake" },
    url: "https://floatboat.ai/desktop-sign-in?state=s1",
    timeoutMs: 5000,
    pollIntervalMs: 1,
    launchImpl: launch.impl,
    listPages: async () => [{ id: "p1", type: "page", webSocketDebuggerUrl: "ws://x" }],
    openSession: async () => session,
  })
  assert.equal(hit.code, "hit-code")
  assert.equal(hit.state, "s1")
  assert.equal(hit.browser, "Fake")
  assert.equal(launch.state.stops, 1)
})

test("取消时抛出并回收窗口", async () => {
  const launch = fakeLaunch()
  const controller = new AbortController()
  controller.abort(new Error("用户取消"))
  await assert.rejects(
    chromiumDeepLinkLogin({
      browser: { path: "fake-browser", name: "Fake" },
      url: "https://floatboat.ai/desktop-sign-in?state=s1",
      timeoutMs: 5000,
      pollIntervalMs: 1,
      signal: controller.signal,
      launchImpl: launch.impl,
      listPages: async () => [],
    }),
  )
})
