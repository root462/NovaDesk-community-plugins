import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import * as mod from "../index.mjs"
import { JarvisAiPlugin, _internal } from "../index.mjs"
import {
  browserApiKeyPickerExpression,
  browserArgs,
  chooseBrowserApiKey,
  findBrowser,
  playwrightChromiumCandidates,
  waitForBrowserSession,
} from "../browser.mjs"

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function makeMockInput(saved = [], options = {}) {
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
    novadesk: {
      option: (_provider, key) => (key in options ? options[key] : true),
    },
  }
}

async function runCodeSignIn(method, code, meta) {
  const flow = await method.authorize(undefined, meta)
  assert.equal(flow.method, "code")
  return await flow.callback(code, meta)
}

// ---------------- manifest / export contract ----------------

test("manifest and module exports satisfy Agent2API / NovaDesk loader contract", () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"))
  assert.equal(pkg.type, "module")
  assert.equal(pkg.main, "./index.mjs")
  assert.equal(pkg.exports["."], "./index.mjs")
  assert.equal(pkg.novadesk.name, "贾维斯公益站")
  assert.match(pkg.novadesk.icon, /^data:image\/png;base64,/)
  assert.equal(typeof pkg.novadesk.summary, "object")
  assert.ok(pkg.novadesk.summary.zh.length > 0)
  assert.ok(pkg.novadesk.summary.en.length > 0)
  assert.ok(Buffer.byteLength(pkg.novadesk.summary.zh, "utf8") < 300)
  assert.ok(Buffer.byteLength(pkg.novadesk.summary.en, "utf8") < 300)
  assert.ok(Number.isInteger(pkg.novadesk.maxConcurrency) && pkg.novadesk.maxConcurrency > 0)
  assert.ok(pkg.files.includes("index.mjs"))
  assert.ok(pkg.files.includes("browser.mjs"))

  // 只有主工厂函数可以以 function 形式出现在模块导出里
  const exportedFns = [...new Set(Object.values(mod).filter((v) => typeof v === "function"))]
  assert.deepEqual(exportedFns, [JarvisAiPlugin])
})

test("icon data URI byte-for-byte matches icon.png", () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"))
  const png = readFileSync(resolve(ROOT, "icon.png"))
  assert.match(pkg.novadesk.icon, /^data:image\/png;base64,/)
  const decoded = Buffer.from(pkg.novadesk.icon.split(",")[1], "base64")
  assert.deepEqual(decoded, png)
})

test("plugin exposes gateway config, seeded models and auth options", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  const cfg = {}
  await plugin.config(cfg)
  const provider = cfg.provider[_internal.PROVIDER]
  assert.equal(provider.name, "贾维斯公益站")
  assert.equal(provider.npm, "@ai-sdk/openai")
  assert.equal(provider.api, "https://jarvisai.to/v1")
  assert.ok(provider.models["gpt-6.1-sol"])
  assert.equal(provider.models["gpt-6.1-sol"].api.npm, "@ai-sdk/openai")
  assert.equal(provider.models["gpt-6.1-sol"].api.url, "https://jarvisai.to/v1")

  assert.deepEqual(
    plugin.auth.options.map((item) => item.key),
    ["openBoxes", "autoCreateKey", "useDefaultBrowser"],
  )
  assert.equal(plugin.auth.options[0].default, true)
  assert.equal(plugin.auth.methods.length, 3)
  assert.equal(plugin.auth.methods[0].type, "oauth")
  assert.equal(plugin.auth.methods[1].type, "oauth")
  assert.equal(plugin.auth.methods[2].placeholder, "sk-...")
})

// ---------------- helpers ----------------

test("url helpers normalize panel api and gateway roots", () => {
  assert.equal(_internal.panelApiBase("https://jarvisai.to"), "https://jarvisai.to/api/v1")
  assert.equal(_internal.panelApiBase("https://jarvisai.to/api/v1/"), "https://jarvisai.to/api/v1")
  assert.equal(_internal.gatewayRoot("https://jarvisai.to/v1/"), "https://jarvisai.to/v1")
  assert.equal(_internal.gatewayRoot(""), "https://jarvisai.to/v1")
})

test("jwtExpMs reads exp and rejects opaque tokens", () => {
  const exp = 1810000000
  const payload = Buffer.from(JSON.stringify({ exp })).toString("base64url")
  assert.equal(_internal.jwtExpMs(`xx.${payload}.yy`), exp * 1000)
  assert.equal(_internal.jwtExpMs("opaque-token"), 0)
  assert.equal(_internal.jwtExpMs("a.b"), 0)
})

test("beijing date helpers roll over at midnight CST", () => {
  assert.equal(_internal.shiftIsoDate("2026-12-14", 1), "2026-12-15")
  assert.equal(_internal.shiftIsoDate("2026-12-31", 1), "2027-01-01")
  assert.equal(_internal.shiftIsoDate("2026-02-28", 1), "2026-03-01")
  assert.equal(
    _internal.nextBeijingMidnightIso("2026-12-14"),
    "2026-12-15T00:00:00+08:00",
  )
})

test("formatUsd keeps money readable", () => {
  assert.equal(_internal.formatUsd(300), "$300")
  assert.equal(_internal.formatUsd(236.5), "$236.50")
  assert.equal(_internal.formatUsd(12.4), "$12.40")
  assert.equal(_internal.formatUsd("abc"), "$0")
})

test("parseTokenInput accepts raw jwt, Bearer, JSON and cookie-style input", () => {
  assert.deepEqual(_internal.parseTokenInput("Bearer abc.def.ghi"), {
    accessToken: "abc.def.ghi",
    refreshToken: "",
    apiKey: "",
    expiresAt: 0,
  })
  assert.deepEqual(
    _internal.parseTokenInput(
      JSON.stringify({ auth_token: "jwt-1", refresh_token: "rt-1", token_expires_at: 1799999999000 }),
    ),
    { accessToken: "jwt-1", refreshToken: "rt-1", apiKey: "", expiresAt: 1799999999000 },
  )
  assert.deepEqual(_internal.parseTokenInput("auth_token=jwt-2; refresh_token=rt-2"), {
    accessToken: "jwt-2",
    refreshToken: "rt-2",
    apiKey: "",
    expiresAt: 0,
  })
  assert.deepEqual(_internal.parseTokenInput('{"access_token":"jwt-3","api_key":"sk-3"}'), {
    accessToken: "jwt-3",
    refreshToken: "",
    apiKey: "sk-3",
    expiresAt: 0,
  })
  assert.equal(_internal.parseTokenInput("   "), null)
  assert.equal(_internal.parseTokenInput("{bad-json"), null)
})

test("yyyymmdd conversion and month counting match the perks calendar", () => {
  assert.equal(_internal.yyyymmddToIso("20261214"), "2026-12-14")
  assert.equal(_internal.yyyymmddToIso("2026-12-14"), "2026-12-14")
  assert.equal(_internal.yyyymmddToIso("bad"), "")
  assert.equal(
    _internal.countMonthDays(["20261130", "20261201", "20261214", "20251214"], "2026-12-14"),
    2,
  )
})

test("normalizePerksStatus maps the perks status payload", () => {
  const state = _internal.normalizePerksStatus({
    user: { id: 42, name: "cedsp", banned: false },
    checkin: {
      done: false,
      amount: 320,
      streak: 1,
      tomorrow: 340,
      ladder: [300, 320, 340, 360, 380, 400, 420],
      month: ["20261203", "20261213"],
      today: "20261214",
    },
    spend: 236.5,
    rebate: { times: 2, usd: 100, every: 100, pay: 50, max: 10 },
    astra: { cap: 46.2, used: 12.4, left: 33.8, sol_yday: 231, floor: 100, ratio: 0.3, new_days: 3 },
    boxes: { 1: 2, 2: 1, 3: 0 },
    box_at: { 1: 50, 2: 200, 3: 500 },
    invite: { link: "https://jarvisai.to/register?aff=x", count: 3, paid: 2, usd: 200, max_usd: 100000 },
    tg: "@cedsp",
  })

  assert.equal(state.user.id, "42")
  assert.equal(state.todayIso, "2026-12-14")
  assert.equal(state.checkin.done, false)
  assert.equal(state.checkin.amount, 320)
  assert.equal(state.checkin.monthDays, 2)
  assert.equal(state.spend, 236.5)
  assert.equal(state.astra.cap, 46.2)
  assert.equal(state.astra.left, 33.8)
  assert.equal(state.boxes[1], 2)
  assert.equal(state.boxes[3], 0)
  assert.equal(state.boxAt[2], 200)
  assert.equal(state.telegram, "@cedsp")
  assert.equal(_internal.boxSummary(state.boxes), "Mark I ×2 · Mark II ×1")
})

test("describeBoxes summarises opened supply boxes", () => {
  const text = _internal.describeBoxes(
    [
      { tier: 1, rarity: "legend", amount: 100 },
      { tier: 3, rarity: "normal", amount: 450 },
    ],
    550,
  )
  assert.match(text, /开箱 2 个共 \$550/)
  assert.match(text, /含 1 个传说/)
  assert.match(text, /Mark I·传说 \$100/)
  assert.equal(_internal.describeBoxes([], 0), "")
})

test("normalizeSessionUser tolerates sparse profiles", () => {
  const user = _internal.normalizeSessionUser({ id: 7, email: "a@b.com", balance: "12.5" })
  assert.equal(user.id, "7")
  assert.equal(user.name, "a@b.com")
  assert.equal(user.balance, 12.5)
  assert.equal(_internal.normalizeSessionUser(null).name, "JarvisAI")
})

// ---------------- web token sign-in ----------------

test("web token sign-in verifies /auth/me and resolves an existing API key", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/me") {
      return jsonResponse({
        code: 0,
        data: { id: 42, email: "user@example.com", username: "garvey", balance: 300 },
      })
    }
    if (u.pathname === "/api/v1/keys") {
      return jsonResponse({
        code: 0,
        data: { items: [{ id: 1, key: "sk-existing-123", group_id: 7, status: "active" }] },
      })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const webMethod = plugin.auth.methods[1]
  const res = await runCodeSignIn(
    webMethod,
    '{"auth_token":"jwt-token-1","refresh_token":"rt-1"}',
  )
  assert.equal(res.type, "success")
  assert.equal(res.access, "sk-existing-123")
  assert.equal(res.uid, "42")
  assert.equal(res.email, "user@example.com")
  assert.equal(res.name, "garvey")
  assert.equal(res.metadata.panelToken, "jwt-token-1")
  assert.equal(res.metadata.refreshToken, "rt-1")
  assert.equal(res.metadata.apiKeyId, "1")
  assert.deepEqual(res.metadata.availableApiKeys, [
    {
      id: "1",
      name: "Key #1",
      groupId: 7,
      groupName: "分组 7",
      maskedKey: "sk-exi...-123",
      status: "active",
    },
  ])
  assert.equal(Object.hasOwn(res.metadata.availableApiKeys[0], "key"), false)
})

test("web token sign-in picks the Codex key when several keys exist", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const keys = [
    { id: 11, name: "images", key: "sk-images-secret", group_id: 3, group_name: "生图", status: "active" },
    { id: 22, name: "codex", key: "sk-codex-secret", group_id: 9, group_name: "Codex(GPT)", status: "active" },
  ]
  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/me") {
      return jsonResponse({ code: 0, data: { id: 42, email: "user@example.com" } })
    }
    if (u.pathname === "/api/v1/keys") return jsonResponse({ code: 0, data: { items: keys } })
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const webMethod = plugin.auth.methods[1]

  const picked = await runCodeSignIn(webMethod, "jwt-token-1")
  assert.equal(picked.type, "success")
  assert.equal(picked.access, "sk-codex-secret")

  // 两把密钥都属于 Codex 分组时无法判断该用哪一把，必须让用户显式指定。
  keys[0].group_name = "Codex(GPT)"
  const ambiguous = await runCodeSignIn(webMethod, "jwt-token-1")
  assert.equal(ambiguous.type, "failed")
  assert.match(ambiguous.error, /多把可用 API 密钥/)

  const explicit = await runCodeSignIn(webMethod, '{"auth_token":"jwt-token-1","api_key":"sk-images-secret"}')
  assert.equal(explicit.type, "success")
  assert.equal(explicit.access, "sk-images-secret")
})

test("web token sign-in retries with refresh_token when the token expired", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  let calls = 0
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/refresh") {
      const body = JSON.parse(String(init.body))
      assert.equal(body.refresh_token, "rt-old")
      return jsonResponse({
        code: 0,
        data: { access_token: "jwt-new", refresh_token: "rt-new", expires_in: 3600 },
      })
    }
    if (u.pathname === "/api/v1/auth/me") {
      calls += 1
      const auth = String(init?.headers?.authorization ?? "")
      if (auth !== "Bearer jwt-new") {
        return jsonResponse({ code: "UNAUTHORIZED", message: "Invalid token" }, 401)
      }
      return jsonResponse({ code: 0, data: { id: 9, email: "new@example.com" } })
    }
    if (u.pathname === "/api/v1/keys") {
      return jsonResponse({ code: 0, data: { items: [{ id: 5, key: "sk-a", status: "active" }] } })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await runCodeSignIn(
    plugin.auth.methods[1],
    '{"auth_token":"jwt-old","refresh_token":"rt-old"}',
  )
  assert.equal(res.type, "success")
  assert.equal(res.metadata.panelToken, "jwt-new")
  assert.equal(res.metadata.refreshToken, "rt-new")
  assert.equal(calls, 2)
})

// ---------------- refresh ----------------

test("auth.refresh renews the panel session and keeps the API key", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/refresh") {
      return jsonResponse({ code: 0, data: { access_token: "jwt-2", refresh_token: "rt-2", expires_in: 60 } })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const refreshed = await plugin.auth.refresh({
    type: "oauth",
    access: "sk-kept",
    refresh: "rt-1",
    expires: 0,
    metadata: { panelToken: "jwt-1" },
  })
  assert.equal(refreshed.access, "sk-kept")
  assert.equal(refreshed.refresh, "rt-2")
  assert.equal(refreshed.panelToken, "jwt-2")
  assert.ok(refreshed.expires > Date.now())
})

test("auth.refresh marks expired only on a definitive rejection", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  let mode = "invalid"
  globalThis.fetch = async () => {
    if (mode === "invalid") return jsonResponse({ code: 401, message: "invalid refresh token" }, 401)
    throw Object.assign(new Error("network down"), { name: "TypeError" })
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  await assert.rejects(
    () => plugin.auth.refresh({ type: "oauth", access: "sk", refresh: "rt", metadata: {} }),
    (err) => err.signIn === "expired",
  )

  mode = "network"
  await assert.rejects(
    () => plugin.auth.refresh({ type: "oauth", access: "sk", refresh: "rt", metadata: {} }),
    (err) => err.signIn !== "expired",
  )
})

test("auth.same deduplicates accounts deterministically", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  assert.equal(plugin.auth.same({ uid: "1", email: "a@b.com" }, { uid: "1" }), true)
  assert.equal(plugin.auth.same({ uid: "1" }, { uid: "2" }), false)
  assert.equal(plugin.auth.same({ email: "A@B.com" }, { email: "a@b.com" }), true)
  assert.equal(plugin.auth.same({ access: "sk-1" }, { access: "sk-1" }), true)
  assert.equal(plugin.auth.same({}, {}), undefined)
})

// ---------------- checkin ----------------

function perksStatusBody(overrides = {}) {
  return {
    user: { id: 42, name: "cedsp", banned: false },
    checkin: {
      done: true,
      amount: 340,
      streak: 2,
      tomorrow: 360,
      ladder: [300, 320, 340, 360, 380, 400, 420],
      month: ["20261213", "20261214"],
      today: "20261214",
    },
    spend: 236.5,
    rebate: { times: 2, usd: 100, every: 100, pay: 50, max: 10 },
    astra: { cap: 46.2, used: 12.4, left: 33.8, sol_yday: 231, floor: 100, ratio: 0.3, new_days: 3 },
    boxes: { 1: 0, 2: 0, 3: 0 },
    box_at: { 1: 50, 2: 200, 3: 500 },
    invite: { link: "", count: 0, paid: 0, usd: 200, max_usd: 100000 },
    tg: null,
    ...overrides,
  }
}

test("checkin returns done when the account already checked in today", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const paths = []
  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    paths.push(u.pathname)
    if (u.pathname === "/perks/api/status") return jsonResponse(perksStatusBody())
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const auth = { type: "oauth", access: "sk-1", refresh: "", panelToken: "jwt-1", metadata: {} }
  const res = await plugin.auth.checkin(async () => auth)
  assert.equal(res.outcome, "done")
  assert.equal(res.streak, 2)
  assert.match(res.message, /今日已签到/)
  assert.match(res.message, /本月 2 天/)
  assert.match(res.message, /明天可领 \$360/)
  assert.equal(res.until, "2026-12-15T00:00:00+08:00")
  assert.deepEqual(paths, ["/perks/api/status"])
})
test("checkin claims, then opens earned boxes", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  let statusCalls = 0
  let opened = []
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/perks/api/status") {
      statusCalls += 1
      if (statusCalls === 1) {
        return jsonResponse(
          perksStatusBody({
            checkin: {
              done: false,
              amount: 320,
              streak: 1,
              tomorrow: 340,
              ladder: [300, 320, 340, 360, 380, 400, 420],
              month: ["20261213"],
              today: "20261214",
            },
            boxes: { 1: 2, 2: 0, 3: 0 },
          }),
        )
      }
      return jsonResponse(
        perksStatusBody({
          checkin: {
            done: true,
            amount: 340,
            streak: 2,
            tomorrow: 360,
            ladder: [300, 320, 340, 360, 380, 400, 420],
            month: ["20261213", "20261214"],
            today: "20261214",
          },
          boxes: { 1: 0, 2: 0, 3: 0 },
        }),
      )
    }
    if (u.pathname === "/perks/api/checkin" && init?.method === "POST") {
      return jsonResponse({ amount: 340, streak: 2 })
    }
    if (u.pathname === "/perks/api/open/1" && init?.method === "POST") {
      opened.push(1)
      return jsonResponse({ box_id: 1, tier: 1, rarity: "rare", amount: 55, left: opened.length === 1 ? 1 : 0 })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const auth = { type: "oauth", access: "sk-1", refresh: "", panelToken: "jwt-1", metadata: {} }
  const res = await plugin.auth.checkin(async () => auth)
  assert.equal(res.outcome, "claimed")
  assert.equal(res.credit, 450) // 340 签到 + 55 * 2 开箱
  assert.equal(res.streak, 2)
  assert.match(res.message, /签到成功，获得 \$340/)
  assert.match(res.message, /开箱 2 个共 \$110/)
  assert.deepEqual(opened, [1, 1])
})

test("checkin skips box opening when the option is disabled", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  let openCalls = 0
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/perks/api/status") {
      return jsonResponse(perksStatusBody({ boxes: { 1: 3, 2: 1, 3: 1 } }))
    }
    if (u.pathname.startsWith("/perks/api/open/")) {
      openCalls += 1
      return jsonResponse({ amount: 30, rarity: "normal", left: 0 })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput([], { openBoxes: false }))
  const auth = { type: "oauth", access: "sk-1", panelToken: "jwt-1", metadata: {} }
  const res = await plugin.auth.checkin(async () => auth)
  assert.equal(res.outcome, "done")
  assert.equal(openCalls, 0)
  assert.equal(res.credit, undefined)
})

test("checkin refreshes an expired token and persists the new credential", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const saved = []
  let refreshed = false
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/refresh") {
      refreshed = true
      return jsonResponse({ code: 0, data: { access_token: "jwt-2", refresh_token: "rt-2", expires_in: 60 } })
    }
    if (u.pathname === "/perks/api/status") {
      const authHeader = String(init?.headers?.authorization ?? "")
      if (authHeader !== "Bearer jwt-2") {
        return jsonResponse({ error: "请先登录" }, 401)
      }
      return jsonResponse(perksStatusBody())
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput(saved))
  const auth = {
    type: "oauth",
    access: "sk-1",
    refresh: "rt-1",
    panelToken: "jwt-1",
    metadata: { panelToken: "jwt-1" },
  }
  const res = await plugin.auth.checkin(async () => auth)
  assert.equal(refreshed, true)
  assert.equal(res.outcome, "done")
  assert.equal(saved.length, 1)
  assert.equal(saved[0].metadata.panelToken, "jwt-2")
  assert.equal(saved[0].metadata.refreshToken, "rt-2")
})

test("checkin requires a web session token", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  const auth = { type: "api", key: "sk-1", metadata: {} }
  const res = await plugin.auth.checkin(async () => auth)
  assert.equal(res.outcome, "ineligible")
  assert.match(res.message, /API Key/)
})

test("checkin reports banned accounts as ineligible", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async () =>
    jsonResponse(perksStatusBody({ user: { id: 1, name: "x", banned: true } }))
  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await plugin.auth.checkin(async () => ({
    type: "oauth",
    access: "sk",
    panelToken: "jwt",
  }))
  assert.equal(res.outcome, "ineligible")
  assert.match(res.message, /停用/)
})

test("checkin maps captcha and rate-limit responses", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  let mode = "captcha"
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/perks/api/status") {
      return jsonResponse(
        perksStatusBody({
          checkin: {
            done: false,
            amount: 300,
            streak: 0,
            tomorrow: 320,
            ladder: [300, 320],
            month: [],
            today: "20261214",
          },
        }),
      )
    }
    if (u.pathname === "/perks/api/checkin") {
      if (mode === "captcha") return jsonResponse({ error: "请先完成人机验证" }, 400)
      return jsonResponse({ error: "操作太频繁，请稍后再试" }, 429)
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const auth = { type: "oauth", access: "sk", panelToken: "jwt", metadata: {} }
  const captcha = await plugin.auth.checkin(async () => auth)
  assert.equal(captcha.outcome, "captcha")

  mode = "rate"
  const limited = await plugin.auth.checkin(async () => auth)
  assert.equal(limited.outcome, "failed")
  assert.ok(limited.retryAt > Date.now())
})

test("checkin treats an already-claimed response as done", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/perks/api/status") {
      return jsonResponse(
        perksStatusBody({
          checkin: {
            done: false,
            amount: 300,
            streak: 0,
            tomorrow: 320,
            ladder: [300, 320],
            month: [],
            today: "20261214",
          },
        }),
      )
    }
    if (u.pathname === "/perks/api/checkin") {
      return jsonResponse({ error: "今天已经签到过了" }, 400)
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await plugin.auth.checkin(async () => ({
    type: "oauth",
    access: "sk",
    panelToken: "jwt",
    metadata: {},
  }))
  assert.equal(res.outcome, "done")
  assert.match(res.message, /今日已签到/)
})

test("checkin reports a capped check-in honestly", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/perks/api/status") {
      return jsonResponse(
        perksStatusBody({
          checkin: {
            done: false,
            amount: 300,
            streak: 0,
            tomorrow: 320,
            ladder: [300, 320],
            month: [],
            today: "20261214",
          },
          boxes: { 1: 0, 2: 0, 3: 0 },
        }),
      )
    }
    if (u.pathname === "/perks/api/checkin") {
      return jsonResponse({ amount: 0, streak: 1, capped: true, cap: 5000 })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await plugin.auth.checkin(async () => ({
    type: "oauth",
    access: "sk",
    panelToken: "jwt",
    metadata: {},
  }))
  assert.equal(res.outcome, "claimed")
  assert.equal(res.credit, undefined)
  assert.match(res.message, /上限/)
})

// ---------------- usage ----------------

test("usage reports balance, Astra quota and check-in state", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/me") {
      return jsonResponse({ code: 0, data: { id: 42, email: "user@example.com", balance: 288.4 } })
    }
    if (u.pathname === "/perks/api/status") return jsonResponse(perksStatusBody())
    if (u.pathname === "/api/v1/usage/dashboard/stats") {
      return jsonResponse({
        code: 0,
        data: { today_actual_cost: 12.4, total_actual_cost: 236.5, total_requests: 88, total_tokens: 120000 },
      })
    }
    if (u.pathname === "/api/v1/subscriptions/active") {
      return jsonResponse({ code: 0, data: [] })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await plugin.auth.usage(async () => ({
    type: "oauth",
    access: "sk",
    panelToken: "jwt",
    metadata: {},
  }))
  assert.equal(res.balance, 288.4)
  assert.equal(typeof res.balance, "number")
  assert.equal(res.user, "user@example.com")

  const astra = res.windows.find((w) => w.name === "Astra 今日额度")
  assert.equal(astra.limit, 46.2)
  assert.equal(astra.amount, 12.4)
  assert.equal(astra.display, "剩余 $33.80 / $46.20")
  assert.equal(astra.resetsAt, "2026-12-15T00:00:00+08:00")

  const checkin = res.windows.find((w) => w.name === "每日签到")
  assert.match(checkin.display, /今日已签到/)
  assert.match(checkin.display, /连续 2 天/)

  const boxes = res.windows.find((w) => w.name === "补给箱")
  assert.match(boxes.display, /暂无补给箱/)

  const spend = res.windows.find((w) => w.name === "今日消耗")
  assert.match(spend.display, /\$236\.50/)
  assert.match(spend.display, /2\/10 次/)
})

test("usage honours refresh_token when the panel session expired", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const saved = []
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/refresh") {
      return jsonResponse({ code: 0, data: { access_token: "jwt-2", refresh_token: "rt-2", expires_in: 60 } })
    }
    const authHeader = String(init?.headers?.authorization ?? "")
    if (authHeader !== "Bearer jwt-2") {
      return jsonResponse({ code: "UNAUTHORIZED", message: "Invalid token" }, 401)
    }
    if (u.pathname === "/api/v1/auth/me") {
      return jsonResponse({ code: 0, data: { id: 1, email: "x@y.com", balance: 10 } })
    }
    if (u.pathname === "/perks/api/status") return jsonResponse(perksStatusBody({ boxes: { 1: 0, 2: 0, 3: 0 } }))
    if (u.pathname === "/api/v1/usage/dashboard/stats") return jsonResponse({ code: 0, data: {} })
    if (u.pathname === "/api/v1/subscriptions/active") return jsonResponse({ code: 0, data: [] })
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput(saved))
  const res = await plugin.auth.usage(async () => ({
    type: "oauth",
    access: "sk",
    refresh: "rt-1",
    panelToken: "jwt-1",
    metadata: { panelToken: "jwt-1" },
  }))
  assert.equal(res.balance, 10)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].metadata.panelToken, "jwt-2")
})

test("usage explains the API-key-only mode", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await plugin.auth.usage(async () => ({ type: "api", key: "sk-1", metadata: {} }))
  assert.equal(res.plan, "API Key")
  assert.equal(res.windows[0].display.includes("仅 API Key"), true)
})

// ---------------- loader / models ----------------

test("loader returns the gateway base url and the resolved key", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  const loader = await plugin.auth.loader(async () => ({
    type: "api",
    key: "sk-live",
    metadata: {},
  }))
  assert.equal(loader.apiKey, "sk-live")
  assert.equal(loader.baseURL, "https://jarvisai.to/v1")
})

test("models uses the codex catalog and falls back to seeded models", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    assert.match(u.pathname, /\/v1\/models$/)
    if (u.searchParams.get("format") === "codex") {
      return jsonResponse({
        models: [
          { slug: "gpt-6.3-astra", display_name: "GPT-6.3 Astra", context_window: 1050000 },
          { slug: "gpt-6.1-sol", display_name: "GPT-6.1 Sol" },
        ],
      })
    }
    return jsonResponse({ data: [] })
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const info = { models: { "seed-model": { id: "seed-model" } } }
  const models = await plugin.provider.models(info, {
    auth: { type: "api", key: "sk-1", metadata: {} },
  })
  assert.ok(models["gpt-6.3-astra"])
  assert.equal(models["gpt-6.3-astra"].api.npm, "@ai-sdk/openai")
  assert.equal(models["gpt-6.3-astra"].api.url, "https://jarvisai.to/v1")
  assert.ok(models["gpt-6.1-sol"])
  assert.equal(models["gpt-6.1-sol"].name, "GPT-6.1 Sol")
  assert.equal(Object.hasOwn(models, "seed-model"), false)
})

test("models falls back to info.models when the gateway rejects the key", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async () => jsonResponse({ code: "INVALID_API_KEY" }, 401)
  const plugin = await JarvisAiPlugin(makeMockInput())
  const info = { models: { seeded: { id: "seeded" } } }
  const models = await plugin.provider.models(info, {
    auth: { type: "api", key: "sk-1", metadata: {} },
  })
  assert.deepEqual(models, info.models)
})

// ---------------- auto key creation ----------------

test("pickCodexGroup prefers the OpenAI Codex group and skips image groups", () => {
  const groups = [
    { id: 1, name: "GPT 生图", platform: "openai" },
    { id: 2, name: "Claude 满血", platform: "anthropic" },
    { id: 3, name: "Codex (GPT)", platform: "openai" },
    { id: 4, name: "GPT 备用", platform: "openai" },
  ]
  assert.equal(_internal.pickCodexGroup(groups).id, 3)
  assert.equal(_internal.isCodexGroup(groups[0]), false)
  assert.equal(_internal.isCodexGroup(groups[1]), false)
  assert.equal(_internal.isCodexGroup(groups[2]), true)
  assert.equal(_internal.pickCodexGroup([]), null)
})

test("pickCodexGroup falls back to a GPT group when Codex is absent", () => {
  const groups = [
    { id: 5, name: "GPT 全模型", platform: "openai" },
    { id: 6, name: "Codex 已停用", platform: "openai", status: "disabled" },
  ]
  assert.equal(_internal.pickCodexGroup(groups).id, 5)
})

test("web token sign-in auto-creates a Codex key when none exists", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  let createdWith = null
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/me") {
      return jsonResponse({ code: 0, data: { id: 42, email: "user@example.com" } })
    }
    if (u.pathname === "/api/v1/keys" && (!init?.method || init.method === "GET")) {
      return jsonResponse({ code: 0, data: { items: [] } })
    }
    if (u.pathname === "/api/v1/groups/available") {
      return jsonResponse({
        code: 0,
        data: {
          items: [
            { id: 1, name: "GPT 生图", platform: "openai" },
            { id: 3, name: "Codex (GPT)", platform: "openai" },
          ],
        },
      })
    }
    if (u.pathname === "/api/v1/keys" && init?.method === "POST") {
      createdWith = JSON.parse(String(init.body))
      return jsonResponse({
        code: 0,
        data: { id: 77, name: createdWith.name, key: "sk-created-abc", status: "active" },
      })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await runCodeSignIn(plugin.auth.methods[1], "jwt-1")
  assert.equal(res.type, "success")
  assert.equal(res.access, "sk-created-abc")
  assert.equal(createdWith.group_id, 3)
  assert.equal(res.metadata.apiKeyId, "77")
  assert.equal(res.metadata.groupId, 3)
  assert.equal(res.metadata.groupName, "Codex (GPT)")
})

test("web token sign-in reports a clear error when auto-create cannot find a Codex group", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  globalThis.fetch = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/auth/me") {
      return jsonResponse({ code: 0, data: { id: 42, email: "user@example.com" } })
    }
    if (u.pathname === "/api/v1/keys") return jsonResponse({ code: 0, data: { items: [] } })
    if (u.pathname === "/api/v1/groups/available") return jsonResponse({ code: 0, data: { items: [] } })
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput())
  const res = await runCodeSignIn(plugin.auth.methods[1], "jwt-1")
  assert.equal(res.type, "failed")
  assert.match(res.error, /自动创建 API 密钥失败/)
  assert.match(res.error, /没有.*Codex/)
})

test("loader self-heals a saved account that has no API key yet", async (t) => {
  const origFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const saved = []
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === "/api/v1/keys" && (!init?.method || init.method === "GET")) {
      return jsonResponse({ code: 0, data: { items: [] } })
    }
    if (u.pathname === "/api/v1/groups/available") {
      return jsonResponse({ code: 0, data: { items: [{ id: 9, name: "Codex (GPT)", platform: "openai" }] } })
    }
    if (u.pathname === "/api/v1/keys" && init?.method === "POST") {
      return jsonResponse({ code: 0, data: { id: 88, name: "agent2api-jarvisai", key: "sk-healed-xyz" } })
    }
    throw new Error(`Unexpected fetch: ${u.href}`)
  }

  const plugin = await JarvisAiPlugin(makeMockInput(saved))
  const loader = await plugin.auth.loader(async () => ({
    type: "oauth",
    access: "",
    refresh: "",
    panelToken: "jwt-1",
    metadata: { panelToken: "jwt-1" },
  }))
  assert.equal(loader.apiKey, "sk-healed-xyz")
  assert.equal(saved.length, 1)
  assert.equal(saved[0].metadata.apiKey, "sk-healed-xyz")
  assert.equal(saved[0].metadata.apiKeyId, "88")
})

// ---------------- browser ----------------

test("browser sign-in is an oauth method with its own authorize", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  assert.equal(plugin.auth.methods[0].type, "oauth")
  assert.equal(typeof plugin.auth.methods[0].authorize, "function")
})

test("browser sign-in opens the default browser and asks for the token", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  const flow = await plugin.auth.methods[0].authorize()
  assert.equal(flow.url, "https://jarvisai.to/login")
  assert.equal(flow.method, "code")
  assert.equal(flow.opened, undefined)
})

test("web token sign-in shows a code field without opening a browser", async () => {
  const plugin = await JarvisAiPlugin(makeMockInput())
  const flow = await plugin.auth.methods[1].authorize()
  assert.equal(flow.method, "code")
  assert.equal(flow.opened, true)
  assert.equal(flow.url, "")
})

test("findBrowser uses a browser named by the environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvisai-browser-"))
  const exe = join(dir, "custom-chrome")
  writeFileSync(exe, "")
  assert.equal(findBrowser("darwin", { JARVISAI_BROWSER: exe, HOME: "/nonexistent" }), exe)
})

test("playwrightChromiumCandidates finds the cached Chrome for Testing", () => {
  const root = mkdtempSync(join(tmpdir(), "jarvisai-pw-"))
  const exe = join(
    root,
    "chromium-1234",
    "chrome-mac-arm64",
    "Google Chrome for Testing.app",
    "Contents",
    "MacOS",
    "Google Chrome for Testing",
  )
  mkdirSync(dirname(exe), { recursive: true })
  writeFileSync(exe, "")
  const candidates = playwrightChromiumCandidates(
    { HOME: "/nonexistent", PLAYWRIGHT_BROWSERS_PATH: root },
    "darwin",
  )
  assert.ok(candidates.includes(exe))
})

test("browserArgs targets a dedicated profile and debugging port", () => {
  const args = browserArgs("C:\\tmp\\profile", 9222, "https://jarvisai.to/login")
  assert.ok(args.includes("--user-data-dir=C:\\tmp\\profile"))
  assert.ok(args.includes("--remote-debugging-port=9222"))
  assert.equal(args.at(-1), "https://jarvisai.to/login")
})

test("waitForBrowserSession reads the jarvisai localStorage keys", async () => {
  const calls = []
  const session = await waitForBrowserSession(
    async (expr) => {
      calls.push(expr)
      return {
        access: "jwt-1",
        refresh: "rt-1",
        user: JSON.stringify({ id: 5, email: "a@b.com" }),
        expiresAt: "1800000000000",
      }
    },
    1000,
  )
  assert.equal(session.accessToken, "jwt-1")
  assert.equal(session.refreshToken, "rt-1")
  assert.equal(session.email, "a@b.com")
  assert.equal(session.expiresAt, 1800000000000)
  assert.match(calls[0], /auth_token/)
  assert.match(calls[0], /refresh_token/)
})

test("waitForBrowserSession returns null on abort", async () => {
  const controller = new AbortController()
  controller.abort()
  const session = await waitForBrowserSession(async () => ({ access: "" }), 1000, {
    signal: controller.signal,
  })
  assert.equal(session, null)
})

test("browser key picker only reports a confirmed selection", async () => {
  const expression = browserApiKeyPickerExpression([
    { id: 1, name: "codex", groupName: "Codex(GPT)", maskedKey: "sk-a...b" },
    { id: 2, name: "images", groupName: "生图", maskedKey: "sk-c...d" },
  ])
  assert.match(expression, /__novadesk_jarvisai_key_picker__/)
  assert.match(expression, /Codex\(GPT\)/)

  let state = { selected: "2", confirmed: false, visible: true, count: 2 }
  const picked = await chooseBrowserApiKey(
    async () => state,
    [
      { id: 1, name: "codex" },
      { id: 2, name: "images" },
    ],
    2000,
    { pollMs: 10, emptyGraceMs: 500 },
  )
  assert.equal(picked, null)

  state = { selected: "2", confirmed: true, visible: true, count: 2 }
  const confirmed = await chooseBrowserApiKey(
    async () => state,
    [
      { id: 1, name: "codex" },
      { id: 2, name: "images" },
    ],
    2000,
    { pollMs: 10, emptyGraceMs: 500 },
  )
  assert.equal(confirmed, "2")
})
