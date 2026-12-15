import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEFAULT_CLI_BUILD, DEFAULT_CLI_MARKETING, DEFAULT_PROXY, detectCliVersion, resolveProxy } from "../lib/config.mjs"
import { clearFetchImpl, httpFetch, isLoopbackHost, nodeProxyRequest, setFetchImpl } from "../lib/http.mjs"
import { createTokenManager, jwtExpiresAt, refreshAccessToken } from "../lib/auth.mjs"

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return `${header}.${body}.sig`
}

test("resolveProxy respects full precedence chain and disable tokens", () => {
  assert.equal(resolveProxy("http://127.0.0.1:9999", { JUNIE_REQUEST_PROXY: "http://1.1.1.1:80" }), "http://127.0.0.1:9999")
  assert.equal(resolveProxy(false, { HTTPS_PROXY: "http://1.1.1.1:80" }), false)
  assert.equal(resolveProxy("off", { HTTPS_PROXY: "http://1.1.1.1:80" }), false)
  assert.equal(resolveProxy("NONE", {}), false)
  assert.equal(resolveProxy("direct", {}), false)

  assert.equal(
    resolveProxy(undefined, {
      JUNIE_BRIDGE_PROXY: "http://10.0.0.0:8080",
      JUNIE_REQUEST_PROXY: "http://10.0.0.1:8080",
    }),
    "http://10.0.0.0:8080",
  )
  assert.equal(
    resolveProxy(undefined, {
      JUNIE_REQUEST_PROXY: "http://10.0.0.1:8080",
      JUNIE_PROXY: "http://10.0.0.2:8080",
    }),
    "http://10.0.0.1:8080",
  )
  assert.equal(
    resolveProxy(undefined, {
      JUNIE_PROXY: "http://10.0.0.2:8080",
      NOVADESK_HTTPS_PROXY: "http://10.0.0.3:8080",
    }),
    "http://10.0.0.2:8080",
  )
  assert.equal(
    resolveProxy(undefined, {
      NOVADESK_HTTPS_PROXY: "http://10.0.0.3:8080",
      HTTPS_PROXY: "http://10.0.0.4:8080",
    }),
    "http://10.0.0.3:8080",
  )
  assert.equal(resolveProxy(undefined, { NOVADESK_https_proxy: "http://10.0.0.31:8080" }), "http://10.0.0.31:8080")
  assert.equal(resolveProxy(undefined, { https_proxy: "http://10.0.0.5:8080" }), "http://10.0.0.5:8080")
  assert.equal(resolveProxy(undefined, { JUNIE_PROXY: "off" }), false)
  assert.equal(DEFAULT_PROXY, false)
  assert.equal(resolveProxy(undefined, {}), false)
})

test("detectCliVersion handles symlink, plain file, and missing directory fallback", () => {
  const dir = mkdtempSync(join(tmpdir(), "junie-ver-test-"))
  try {
    // Missing -> fallback
    const fallback = detectCliVersion(join(dir, "missing"))
    assert.equal(fallback.build, DEFAULT_CLI_BUILD)
    assert.equal(fallback.marketing, DEFAULT_CLI_MARKETING)
    assert.equal(fallback.grazieAgent, `{"name":"junie:cli","version":"${DEFAULT_CLI_BUILD}:${DEFAULT_CLI_BUILD}"}`)
    assert.equal(fallback.userAgent, `junie-cli-batch:${DEFAULT_CLI_MARKETING}`)

    // Symlink -> versions/4399.7
    const symRoot = join(dir, "sym")
    const target = join(symRoot, "versions", "4399.7")
    mkdirSync(target, { recursive: true })
    symlinkSync(target, join(symRoot, "current"))
    const fromSymlink = detectCliVersion(symRoot)
    assert.equal(fromSymlink.build, "4399.7")
    assert.equal(fromSymlink.grazieAgent, '{"name":"junie:cli","version":"4399.7:4399.7"}')

    // Regular file
    const fileRoot = join(dir, "file")
    mkdirSync(fileRoot, { recursive: true })
    writeFileSync(join(fileRoot, "current"), "4512.1\n", "utf8")
    const fromFile = detectCliVersion(fileRoot)
    assert.equal(fromFile.build, "4512.1")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("isLoopbackHost and httpFetch override", async () => {
  assert.equal(isLoopbackHost("127.0.0.1"), true)
  assert.equal(isLoopbackHost("localhost"), true)
  assert.equal(isLoopbackHost("::1"), true)
  assert.equal(isLoopbackHost("[::1]"), true)
  assert.equal(isLoopbackHost("ingrazzio-cloud-prod.labs.jb.gg"), false)

  let captured = null
  setFetchImpl(async (url, init, opts) => {
    captured = { url, init, opts }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })
  try {
    const res = await httpFetch("https://example.com/test", { method: "GET" }, { proxy: "http://127.0.0.1:8080" })
    assert.equal(res.status, 200)
    assert.equal(captured.opts.proxy, "http://127.0.0.1:8080")
  } finally {
    clearFetchImpl()
  }
})

test("nodeProxyRequest forwards HTTP requests with streaming chunks, 204 null body, and AbortSignal", async () => {
  const seen = []
  const proxyServer = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers["proxy-authorization"] })
    if (req.url.endsWith("/no-content")) {
      res.writeHead(204)
      res.end()
      return
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    res.write("data: chunk1\n\n")
    setTimeout(() => {
      res.write("data: chunk2\n\n")
      res.end()
    }, 10)
  })
  proxyServer.on("connect", (_req, socket) => {
    socket.write("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n")
    socket.destroy()
  })

  await new Promise((resolve) => proxyServer.listen(0, "127.0.0.1", resolve))
  const { port } = proxyServer.address()

  try {
    const proxyUrl = `http://user:pass@127.0.0.1:${port}`
    const streamRes = await nodeProxyRequest(new URL("http://remote.example/stream"), { method: "POST", body: "hello" }, proxyUrl)
    assert.equal(streamRes.status, 200)
    const chunks = []
    const reader = streamRes.body.getReader()
    const dec = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(dec.decode(value))
    }
    assert.equal(chunks.join(""), "data: chunk1\n\ndata: chunk2\n\n")
    assert.ok(seen[0].auth.startsWith("Basic "))

    const noContent = await nodeProxyRequest(new URL("http://remote.example/no-content"), { method: "GET" }, proxyUrl)
    assert.equal(noContent.status, 204)
    assert.equal(noContent.body, null)

    await assert.rejects(
      () => nodeProxyRequest(new URL("https://remote.example/secure"), { method: "GET" }, proxyUrl),
      /CONNECT failed with status 407/,
    )

    const ac = new AbortController()
    ac.abort(new Error("cancelled-by-test"))
    await assert.rejects(
      () => nodeProxyRequest(new URL("http://remote.example/stream"), { method: "GET", signal: ac.signal }, proxyUrl),
      /cancelled-by-test/,
    )
  } finally {
    await new Promise((resolve) => proxyServer.close(resolve))
  }
})

test("nodeProxyRequest routes HTTPS through CONNECT proxy with TLS ClientHello and closes socket cleanly", async () => {
  let connectCount = 0
  let connectTarget = ""
  let sawTlsClientHello = false
  let proxySocketClosed = false

  const proxyServer = http.createServer()
  proxyServer.on("connect", (req, socket) => {
    connectCount++
    connectTarget = req.url
    socket.on("close", () => {
      proxySocketClosed = true
    })
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
    socket.once("data", (chunk) => {
      // TLS handshake record content type is 0x16 (ClientHello)
      sawTlsClientHello = chunk.length > 0 && chunk[0] === 0x16
      socket.destroy()
    })
  })

  await new Promise((resolve) => proxyServer.listen(0, "127.0.0.1", resolve))
  const { port } = proxyServer.address()

  try {
    // Non-routable .invalid domain ensures any proxy bypass would fail DNS before hitting proxy
    await assert.rejects(() =>
      nodeProxyRequest(new URL("https://nonexistent.invalid/auth/test"), { method: "GET" }, `http://127.0.0.1:${port}`),
    )
    assert.equal(connectCount, 1)
    assert.equal(connectTarget, "nonexistent.invalid:443")
    assert.equal(sawTlsClientHello, true)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(proxySocketClosed, true)
  } finally {
    await new Promise((resolve) => proxyServer.close(resolve))
  }
})

test("jwtExpiresAt parses exp claim safely", () => {
  const expSec = 1900000000
  assert.equal(jwtExpiresAt(makeJwt({ exp: expSec })), expSec * 1000)
  assert.equal(jwtExpiresAt(makeJwt({ sub: "abc" })), null)
  assert.equal(jwtExpiresAt("not-a-jwt"), null)
})

test("refreshAccessToken prioritizes id_token and flags invalid_grant as expired", async () => {
  const newExp = Math.floor(Date.now() / 1000) + 3600
  const freshIdToken = makeJwt({ exp: newExp, email: "user@example.com" })

  setFetchImpl(async (url, init) => {
    assert.ok(String(url).includes("/oauth2/token"))
    assert.ok(String(init.body).includes("grant_type=refresh_token"))
    return new Response(
      JSON.stringify({
        id_token: freshIdToken,
        access_token: "oauth-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in: 3600,
      }),
      { status: 200 },
    )
  })
  try {
    const out = await refreshAccessToken({ refresh: "old-refresh" }, { proxy: false })
    assert.equal(out.access, freshIdToken)
    assert.equal(out.key, freshIdToken)
    assert.equal(out.accessToken, "oauth-access-token")
    assert.equal(out.refresh, "rotated-refresh-token")
    assert.equal(out.expires, newExp * 1000)
  } finally {
    clearFetchImpl()
  }

  setFetchImpl(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }))
  try {
    await assert.rejects(
      () => refreshAccessToken({ refresh: "expired-refresh" }, { proxy: false }),
      (err) => err.signIn === "expired" && err.status === 401,
    )
  } finally {
    clearFetchImpl()
  }
})

test("createTokenManager enforces single-flight refresh lock, caches refreshed token, and never leaks secrets", async () => {
  let refreshCalls = 0
  const freshExp = Math.floor(Date.now() / 1000) + 3600
  const freshToken = makeJwt({ exp: freshExp, email: "user@example.com" })
  const staleToken = makeJwt({ exp: Math.floor(Date.now() / 1000) - 10 })

  setFetchImpl(async () => {
    refreshCalls++
    await new Promise((r) => setTimeout(r, 20))
    return new Response(
      JSON.stringify({
        id_token: freshToken,
        access_token: "access-123",
        refresh_token: "refresh-new",
        expires_in: 3600,
      }),
      { status: 200 },
    )
  })

  try {
    // getAuth intentionally keeps returning stale auth to simulate unpersisted NovaDesk auth
    const staleAuth = {
      type: "oauth",
      access: staleToken,
      refresh: "refresh-old",
      expires: Date.now() - 1000,
      accountId: "user@example.com",
      email: "user@example.com",
      metadata: { source: "test" },
    }
    const tm = createTokenManager({ getAuth: async () => staleAuth, proxy: false })

    const results = await Promise.all([
      tm.getToken(),
      tm.getToken(),
      tm.getToken(),
      tm.getToken({ forceRefresh: true }),
      tm.getToken({ forceRefresh: true }),
    ])
    assert.equal(refreshCalls, 1)
    for (const tok of results) assert.equal(tok, freshToken)

    // Subsequent call reuses cached fresh token without another refresh
    const again = await tm.getToken()
    assert.equal(again, freshToken)
    assert.equal(refreshCalls, 1)

    const info = tm.getAccountInfo()
    const serialized = JSON.stringify(info)
    assert.equal(info.authenticated, true)
    assert.equal(info.email, "user@example.com")
    assert.ok(!serialized.includes(freshToken))
    assert.ok(!serialized.includes("refresh-new"))
    assert.ok(!serialized.includes("refresh-old"))
    assert.ok(!serialized.includes("access-123"))
  } finally {
    clearFetchImpl()
  }
})
