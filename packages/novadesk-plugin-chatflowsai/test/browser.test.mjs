import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { findBrowser, openBrowserSession, profileRoot } from "../browser.mjs"

test("临时登录 profile 按平台及专用环境变量选择", () => {
  assert.equal(profileRoot({ LOCALAPPDATA: "C:/Local" }, "win32"), join("C:/Local", "novadesk", "chatflowsai-browser"))
  assert.equal(profileRoot({ XDG_CONFIG_HOME: "/tmp/config" }, "linux"), join("/tmp/config", "novadesk", "chatflowsai-browser"))
  assert.equal(profileRoot({ CHATFLOWSAI_PROFILE: "/custom/profile" }, "linux"), "/custom/profile")
})

test("浏览器环境变量只接受已存在的可执行文件", () => {
  assert.equal(findBrowser({ CHATFLOWSAI_BROWSER: "C:/Windows/System32/notepad.exe" }, "win32"), "C:/Windows/System32/notepad.exe")
  assert.equal(findBrowser({ CHATFLOWSAI_BROWSER: "X:/not-installed/browser.exe" }, "win32"), "")
})

test("真实 Chrome 两次登录均为空白 profile，正确接收会话并清理临时目录", { skip: process.env.CHATFLOWSAI_BROWSER_TEST !== "1" }, async () => {
  const parent = fileURLToPath(new URL("../.local/", import.meta.url))
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, "browser-"))
  const previous = []
  const server = createServer((request, response) => {
    if (request.url.startsWith("/observed")) {
      previous.push(new URL(request.url, "http://localhost").searchParams.get("value"))
      response.end("OK"); return
    }
    response.setHeader("content-type", "text/html")
    response.end('<!doctype html><title>ChatflowsAI login integration test</title><script>fetch("/observed?value="+Boolean(localStorage.getItem("auth_token"))).then(()=>{localStorage.setItem("auth_token","browser-test-token");localStorage.setItem("refresh_token","browser-test-refresh");localStorage.setItem("token_expires_at",String(Date.now()+3600000))})</script>')
  })
  await new Promise(done => server.listen(0, "127.0.0.1", done))
  try {
    for (let login = 0; login < 2; login++) {
      const session = await openBrowserSession(`http://127.0.0.1:${server.address().port}`, { root: directory, timeoutMs: 20000, headless: true })
      try {
        const token = await session.session()
        assert.equal(token.access_token, "browser-test-token")
        assert.equal(token.refresh_token, "browser-test-refresh")
        assert.ok(token.expires_at > Date.now())
      } finally { await session.close() }
      assert.deepEqual(await readdir(directory), [])
    }
    assert.deepEqual(previous, ["false", "false"])
  } finally {
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    assert.equal(dirname(await realpath(directory)), await realpath(parent))
    await rm(directory, { recursive: true, force: true })
  }
})
