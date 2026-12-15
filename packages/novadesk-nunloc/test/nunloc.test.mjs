import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import * as mod from "../index.mjs"
import { NunLocPlugin, _internal } from "../index.mjs"

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })
}

function makeMockInput(saved = []) {
  return {
    directory: ROOT,
    worktree: ROOT,
    client: {
      auth: {
        set: async ({ body }) => {
          saved.push(body)
          return { data: true }
        },
      },
    },
  }
}

async function runCodeSignIn(method, code, meta) {
  const flow = await method.authorize(undefined, meta)
  assert.equal(flow.method, "code")
  return await flow.callback(code, meta)
}

test("manifest and exports satisfy the NovaDesk plugin contract", () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"))
  assert.equal(pkg.type, "module")
  assert.equal(pkg.main, "./index.mjs")
  assert.equal(pkg.exports["."], "./index.mjs")
  assert.equal(pkg.novadesk.name, "NunLoc 中转站")
  assert.match(pkg.novadesk.icon, /^data:image\/svg\+xml;base64,/)
  assert.ok(pkg.novadesk.summary.zh.length > 0)
  assert.ok(pkg.novadesk.summary.en.length > 0)
  assert.ok(pkg.files.includes("index.mjs"))

  const exportedFns = [...new Set(Object.values(mod).filter((v) => typeof v === "function"))]
  assert.deepEqual(exportedFns, [NunLocPlugin])
})

test("icon data URI matches icon.svg", () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"))
  const svg = readFileSync(resolve(ROOT, "icon.svg"))
  const decoded = Buffer.from(pkg.novadesk.icon.split(",")[1], "base64")
  assert.deepEqual(decoded, svg)
})

test("cookie inputs are normalized", () => {
  assert.equal(_internal.cookieFromInput("Cookie: session=abc; cf=1"), "session=abc; cf=1")
  assert.equal(_internal.cookieFromInput("session=abc"), "session=abc")
  assert.equal(_internal.cookieFromInput('{"cookie":"session=abc"}'), "session=abc")
  assert.equal(_internal.cookieFromInput("not a cookie"), "")
})

test("cookie strings merge without duplicates", () => {
  assert.equal(
    _internal.mergeCookies("session=one; theme=dark", "session=two; cf=1"),
    "session=two; theme=dark; cf=1",
  )
})

test("set-cookie headers become a cookie string", () => {
  const headers = new Headers()
  headers.append("set-cookie", "session=abc; Path=/; HttpOnly")
  headers.append("set-cookie", "cf=1; Path=/")
  assert.equal(_internal.cookiesFromResponse({ headers }), "session=abc; cf=1")
})

test("normalizeMe reads the panel fields", () => {
  const me = _internal.normalizeMe({
    user: { name: "hooweiwei_fd" },
    key: { value: "om-1", hint: "om-1…" },
    site: { base_url: "https://api.nun.loc.cc/path/v1/" },
    models: ["Apex Atlas"],
    balance: { value: 12.5 },
    used: { value: 0.5 },
    requests: { total: 7 },
  })
  assert.equal(me.user.name, "hooweiwei_fd")
  assert.equal(me.key.value, "om-1")
  assert.equal(me.baseUrl, "https://api.nun.loc.cc/path/v1")
  assert.deepEqual(me.models, ["Apex Atlas"])
  assert.equal(me.balance, 12.5)
  assert.equal(me.used, 0.5)
  assert.equal(me.requests, 7)
})

test("cookie sign-in reads the account and its key", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/me") {
      return jsonResponse({
        user: { name: "hooweiwei_fd" },
        key: { value: "om-key-1", hint: "om-key…" },
        site: { base_url: "https://api.nun.loc.cc/path/v1" },
        models: ["Apex Atlas"],
        balance: { value: 10 },
        used: { value: 1 },
        requests: { total: 3 },
      })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await NunLocPlugin(makeMockInput())
  const res = await runCodeSignIn(plugin.auth.methods[1], "session=abc")
  assert.equal(res.type, "success")
  assert.equal(res.access, "om-key-1")
  assert.equal(res.refresh, "session=abc")
  assert.equal(res.uid, "hooweiwei_fd")
  assert.equal(res.metadata.cookie, "session=abc")
  assert.equal(res.metadata.baseUrl, "https://api.nun.loc.cc/path/v1")
})

test("cookie sign-in creates a key when the account has none", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/me") {
      return jsonResponse({ user: { name: "u" }, key: null, site: { base_url: "https://api.nun.loc.cc/x/v1" } })
    }
    if (u.pathname === "/api/key/create") {
      return jsonResponse({
        user: { name: "u" },
        key: { value: "om-created" },
        site: { base_url: "https://api.nun.loc.cc/x/v1" },
      })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await NunLocPlugin(makeMockInput())
  const res = await runCodeSignIn(plugin.auth.methods[1], "session=abc")
  assert.equal(res.type, "success")
  assert.equal(res.access, "om-created")
})

test("cookie sign-in rejects an invalid cookie", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async () => jsonResponse({ error: "unauthorized" }, 401)

  const plugin = await NunLocPlugin(makeMockInput())
  const res = await runCodeSignIn(plugin.auth.methods[1], "session=bad")
  assert.equal(res.type, "failed")
  assert.match(res.error, /Cookie 无效或已过期/)
})

test("loader hands the gateway key and base URL to the SDK", async () => {
  const plugin = await NunLocPlugin(makeMockInput())
  const loader = await plugin.auth.loader(async () => ({
    type: "api",
    key: "om-key",
    metadata: { baseUrl: "https://api.nun.loc.cc/path/v1" },
  }))
  assert.equal(loader.apiKey, "om-key")
  assert.equal(loader.baseURL, "https://api.nun.loc.cc/path/v1")
})

test("loader refuses to send requests without a key", async () => {
  const plugin = await NunLocPlugin(makeMockInput())
  const loader = await plugin.auth.loader(async () => ({ type: "api", key: "" }))
  await assert.rejects(() => loader.fetch("https://example.com"), /尚未配置 API Key/)
})

test("usage shows balance, used and requests from the panel", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/me") {
      return jsonResponse({
        user: { name: "hooweiwei_fd" },
        key: { value: "om-key" },
        balance: { value: 9.5 },
        used: { value: 0.5 },
        requests: { total: 12 },
      })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await NunLocPlugin(makeMockInput())
  const usage = await plugin.auth.usage(async () => ({
    type: "oauth",
    access: "om-key",
    refresh: "session=abc",
    metadata: { cookie: "session=abc" },
  }))
  assert.equal(usage.plan, "hooweiwei_fd")
  assert.deepEqual(
    usage.windows.map((w) => w.name),
    ["余额", "已用", "请求"],
  )
})

test("usage marks an expired panel session", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async () => jsonResponse({ error: "unauthorized" }, 401)

  const plugin = await NunLocPlugin(makeMockInput())
  const usage = await plugin.auth.usage(async () => ({
    type: "oauth",
    access: "om-key",
    refresh: "session=abc",
    metadata: { cookie: "session=abc" },
  }))
  assert.equal(usage.signIn, "expired")
})

test("models hook maps the gateway's model ids", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/path/v1/models") {
      return jsonResponse({ data: [{ id: "apex-atlas", name: "Apex Atlas" }] })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await NunLocPlugin(makeMockInput())
  const provider = { models: { seed: { id: "seed", name: "Seed" } } }
  const models = await plugin.provider.models(provider, {
    auth: { key: "om-key", metadata: { baseUrl: "https://api.nun.loc.cc/path/v1" } },
  })
  assert.deepEqual(Object.keys(models), ["apex-atlas"])
})

test("API key method accepts a plain key", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })
  globalThis.fetch = async () => jsonResponse({ data: [] })

  const plugin = await NunLocPlugin(makeMockInput())
  const res = await plugin.auth.methods[2].authorize({ key: "om-key" })
  assert.equal(res.type, "success")
  assert.equal(res.key, "om-key")
  assert.equal(res.metadata.baseUrl, "https://api.nun.loc.cc")
})
