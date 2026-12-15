// 离线测试：假 fetch + 假 client，不碰真实网络（浏览器登录的 loopback 回调用真实 fetch 打本机端口）。
// 覆盖：模型目录解析、AK 四种登录路径、默认浏览器切换账号清会话、多项目选择、续期与轮换、请求体瘦身、usage/checkin/loader/config 契约。
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { createCipheriv, createHash, randomBytes } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"

const { MeooAuthPlugin, _internal } = await import("../index.mjs")

const {
  parseGatewayModels,
  manualKeySignIn,
  reuseSignIn,
  readLegacyState,
  pickProject,
  resolveServiceAk,
  currentAuth,
  fetchGatewayModels,
  resetCatalogCache,
  configModels,
  runtimeModel,
  browserSignIn,
  browserSyncSignIn,
  bindCookieSignIn,
  clientIdFor,
  isStale,
  dailyLoginOf,
  soonestLapse,
  shrinkChatBody,
  gatewayFetch,
  bytesOf,
  checkinAccount,
  runWebInitEntitlement,
  formatMeooCookieHeader,
  decryptChromiumValue,
  hasDailyLoginGrantToday,
  beijingDayOf,
  hasSavedMeooAccount,
} = _internal

const GATEWAY = "https://gw.test/meoo/v1"

// ---- 工具 -------------------------------------------------------------------

function fakeFetch(routes) {
  const calls = []
  const fn = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    for (const [match, reply] of routes) {
      if (typeof match === "string" ? url.includes(match) : match.test(url)) {
        const r = typeof reply === "function" ? await reply(url, init) : reply
        return r
      }
    }
    return new Response("no route: " + url, { status: 599 })
  }
  fn.calls = calls
  return fn
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } })

function fakeClient() {
  const saved = []
  return {
    saved,
    auth: {
      async set(arg) {
        saved.push({ id: arg?.path?.id, body: arg?.body })
        return { data: true }
      },
      async get() {
        return { data: undefined }
      },
    },
  }
}

const OK_TOKEN = { access_token: "acc-1", refresh_token: "ref-1", expires_in: 3600 }

// 控制面全链路的假后端：换票 → 身份 → 项目列表 → 云服务 environment → 网关 /models
function meooBackend({ identity, projects, env, cloudPosted, gatewayModels, gatewayStatus = 200 }) {
  let cloudCalls = 0
  return fakeFetch([
    [/\/oauth\/token/, () => json(OK_TOKEN)],
    [/\/api\/v1\/user\/me/, () => json({ data: identity })],
    [/\/account\/identity/, () => json({ data: identity })],
    [/\/projects\?/, () => json({ data: { list: projects } })],
    [/\/cloud\/environment/, () => json({ data: env ?? {} })],
    [/\/cloud$/, () => {
      cloudCalls++
      return cloudPosted ? json({ data: {} }) : new Response("no cloud", { status: 400 })
    }],
    [/\/models/, () => (gatewayStatus === 200 ? json({ models: gatewayModels }) : new Response("denied", { status: gatewayStatus }))],
  ])
}

/** 换上假 fetch 跑 fn(mock)；fn 拿到的第二个参数是真实 fetch（loopback 回调要用它）。 */
async function withFetch(fn, routes) {
  const real = globalThis.fetch
  const mock = fakeFetch(routes)
  globalThis.fetch = mock
  try {
    return await fn(mock, real)
  } finally {
    globalThis.fetch = real
  }
}

// ---- 模型目录 ---------------------------------------------------------------

test("parseGatewayModels：字符串条目、对象条目、models/data 两种包法、去重", () => {
  assert.deepEqual(parseGatewayModels({ models: ["glm-5.2", { id: "qwen3.8-max", name: "Qwen3.8-Max" }, "glm-5.2"] }).map((m) => [m.id, m.name]), [
    ["glm-5.2", "GLM-5.2"],
    ["qwen3.8-max", "Qwen3.8-Max"],
  ])
  assert.deepEqual(parseGatewayModels({ data: [{ id: "glm-5.2" }] })[0].name, "GLM-5.2")
  assert.deepEqual(parseGatewayModels({ data: [{ id: "whatever-x" }] })[0].name, "whatever-x")
  assert.deepEqual(parseGatewayModels({ data: [{ id: "m1", name: "M1", max_tokens: 8000 }] })[0].output, 8000)
  assert.deepEqual(parseGatewayModels({}), [])
})

test("fetchGatewayModels：带 AK 请求网关并缓存；目录外的候选各探一次", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  resetCatalogCache()
  await withFetch(async (fetchMock) => {
    const ms = await fetchGatewayModels("ak-1")
    assert.equal(ms.length, 2)
    assert.equal(fetchMock.calls[0].url, `${GATEWAY}/models`)
    assert.equal(fetchMock.calls[0].init.headers.authorization, "Bearer ak-1")
    // 目录外的候选（kimi/glm-5.3/minimax/vl…）各探一次；全被网关拒 → 一个都不补
    const probes = fetchMock.calls.filter((c) => c.url.includes("/chat/completions"))
    assert.ok(probes.length >= 6, `候选应该各探一次，实际 ${probes.length}`)
    for (const p of probes) assert.match(String(p.init.body), /"max_tokens":1/)
    // 第二次命中缓存，不再发请求
    const before = fetchMock.calls.length
    await fetchGatewayModels("ak-1")
    assert.equal(fetchMock.calls.length, before)
  }, [
    [/\/models/, () => json({ models: [{ id: "glm-5.2" }, { id: "qwen3.8-max" }] })],
    [/\/chat\/completions/, () => json({ error: { message: "unsupported" } }, 400)],
  ])
})

test("fetchGatewayModels：网关接受的目录外模型补进目录（qwen3-vl-plus），拒绝的不进", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  resetCatalogCache()
  await withFetch(async (fetchMock) => {
    const ms = await fetchGatewayModels("ak-1")
    const vl = ms.find((m) => m.id === "qwen3-vl-plus")
    assert.ok(vl, "视觉模型应该被补进目录")
    assert.equal(vl.context, 262_144)
    assert.equal(vl.output, 32_768)
    assert.equal(vl.image, true)
    // 文档里写了但网关不接的（Kimi/GLM-5.3/MiniMax）不该混进来
    assert.equal(ms.find((m) => m.id === "kimi-k3"), undefined)
    assert.equal(ms.find((m) => m.id === "glm-5.3"), undefined)
    const probe = fetchMock.calls.find((c) => c.url.includes("/chat/completions") && String(c.init.body).includes("qwen3-vl-plus"))
    assert.ok(probe, "应该探过 qwen3-vl-plus")
  }, [
    [/\/models/, () => json({ models: ["glm-5.2"] })],
    [/\/chat\/completions/, (url, init) => (String(init.body).includes("qwen3-vl-plus") ? json({ choices: [{ message: { content: "H" } }] }) : json({ error: { message: "当前仅支持配置模型" } }, 400))],
  ])
})

test("fetchGatewayModels：MEOO_EXTRA_MODELS 里的 id 也要过网关那一探", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  process.env.MEOO_EXTRA_MODELS = "my-private-model, qwen3-vl-plus"
  resetCatalogCache()
  try {
    await withFetch(async (fetchMock) => {
      const ms = await fetchGatewayModels("ak-1")
      assert.ok(ms.find((m) => m.id === "my-private-model"), "自己塞的 id 网关接了就应该出现")
      const probe = fetchMock.calls.find((c) => String(c.init.body).includes("my-private-model"))
      assert.ok(probe)
    }, [
      [/\/models/, () => json({ models: ["glm-5.2"] })],
      [/\/chat\/completions/, (url, init) => (String(init.body).includes("my-private-model") ? json({ choices: [] }) : json({ error: {} }, 400))],
    ])
  } finally {
    delete process.env.MEOO_EXTRA_MODELS
    resetCatalogCache()
  }
})

test("configModels/runtimeModel：规格表给出真实上限，视觉模型按图片能力", () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const cm = configModels()
  assert.equal(cm["glm-5.2"].name, "GLM-5.2")
  // 之前写死 200k，实际 GLM-5.2 是 1M 上下文 / 128K 输出
  assert.equal(cm["glm-5.2"].limit.context, 1_000_000)
  assert.equal(cm["glm-5.2"].limit.output, 128_000)
  assert.equal(cm["deepseek-v4-pro-0813"].limit.context, 1_000_000)
  assert.equal(cm["deepseek-v4-pro-0813"].limit.output, 384_000)
  assert.equal(cm["qwen3.8-max"].limit.output, 131_072)
  assert.equal(cm["glm-5.2"].tool_call, true)
  // 视觉模型：目录里没有，但规格表里有，预登录阶段就该看得见
  assert.equal(cm["qwen3-vl-plus"].limit.context, 262_144)
  assert.equal(cm["qwen3-vl-plus"].attachment, true)
  assert.deepEqual(cm["qwen3-vl-plus"].modalities.input, ["text", "image"])
  assert.equal(cm["glm-5.2"].attachment, false)
  // 思考档位三档：映射成 AI SDK 的 reasoningEffort
  assert.deepEqual(cm["glm-5.2"].variants, {
    low: { reasoningEffort: "low" },
    medium: { reasoningEffort: "medium" },
    high: { reasoningEffort: "high" },
  })
  const provider = { id: "meoo" }
  const rm = runtimeModel(provider, { id: "glm-5.2", name: "GLM-5.2" })
  assert.equal(rm.providerID, "meoo")
  assert.equal(rm.api.npm, "@ai-sdk/openai-compatible")
  assert.equal(rm.api.url, GATEWAY)
  assert.equal(rm.capabilities.toolcall, true)
  assert.equal(rm.limit.context, 1_000_000)
  // 目录里的未知 id 走保守默认，不把 1M 乱许出去
  const unk = runtimeModel(provider, { id: "brand-new-model" })
  assert.equal(unk.limit.context, 200_000)
  assert.equal(unk.limit.output, 64_000)
  assert.equal(unk.capabilities.input.image, false)
  assert.deepEqual(rm.variants, {
    low: { reasoningEffort: "low" },
    medium: { reasoningEffort: "medium" },
    high: { reasoningEffort: "high" },
  })
})

// ---- 手填 AK ----------------------------------------------------------------

test("manualKeySignIn：meoo_ak_ 前缀被拒绝，合法 AK 通过网关校验后保存", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const m = manualKeySignIn()
  assert.equal(m.method, "code")

  const empty = await m.callback("  ")
  assert.equal(empty.type, "failed")

  const userKey = await m.callback("meoo_ak_abcdef")
  assert.equal(userKey.type, "failed")
  assert.match(userKey.error, /用户 Key/)

  await withFetch(async (fetchMock) => {
    const ok = await m.callback("meoo_project_service_v1.abc")
    assert.equal(ok.type, "success")
    assert.equal(ok.key, "meoo_project_service_v1.abc")
    assert.match(ok.accountId, /^Meoo 项目服务 AK · [0-9a-f]{6}$/)
    assert.match(ok.uid, /^ak-[0-9a-f]{6}$/)
    assert.match(fetchMock.calls[0].url, /\/models$/)
    assert.equal(fetchMock.calls[0].init.headers.authorization, "Bearer meoo_project_service_v1.abc")

    const ok2 = await m.callback("meoo_project_service_v1.xyz")
    assert.notEqual(ok2.accountId, ok.accountId)
    assert.notEqual(ok2.uid, ok.uid)
  }, [[/\/models/, () => json({ models: ["glm-5.2"] })]])

  await withFetch(async () => {
    const bad = await m.callback("meoo_project_service_v1.wrong")
    assert.equal(bad.type, "failed")
    assert.match(bad.error, /被网关拒绝/)
  }, [[/\/models/, () => new Response("no", { status: 401 })]])
})

// ---- 本机登录态复用 -----------------------------------------------------------

test("readLegacyState：dsh 优先、proxy 互填、两处都没有返回 null", async () => {
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const dir = mkdtempSync(join(tmpdir(), "meoo-test-"))
  try {
    mkdirSync(join(dir, "proxy"), { recursive: true })
    const stateFile = join(dir, "state.json")
    const proxyFile = join(dir, "proxy", "config.json")
    writeFileSync(stateFile, JSON.stringify({ refreshToken: "ref-dsh", username: "陈同学", projectUrlId: "proj-a", serviceAk: null, accessExpiresAt: 0 }))
    writeFileSync(proxyFile, JSON.stringify({ refreshToken: "ref-proxy", serviceAk: "meoo_project_service_v1.p", serviceAkProjectId: "proj-b" }))

    const onlyDsh = readLegacyState({ dshState: stateFile, proxyConfig: join(dir, "nope.json") })
    assert.equal(onlyDsh.refreshToken, "ref-dsh")
    assert.equal(onlyDsh.username, "陈同学")
    assert.equal(onlyDsh.projectUrlId, "proj-a")
    assert.equal(onlyDsh.serviceAk, null)

    const onlyProxy = readLegacyState({ dshState: join(dir, "nope.json"), proxyConfig: proxyFile })
    assert.equal(onlyProxy.refreshToken, "ref-proxy")
    assert.equal(onlyProxy.serviceAk, "meoo_project_service_v1.p")
    assert.equal(onlyProxy.apiBase, "https://meoo.com")

    const none = readLegacyState({ dshState: join(dir, "nope.json"), proxyConfig: join(dir, "also-nope.json") })
    assert.equal(none, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("reuseSignIn：没有任何本机登录态 → 失败并说明找过哪里", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const dir = mkdtempSync(join(tmpdir(), "meoo-test-"))
  const origDsh = process.env.DSH_HOME
  const origProxy = process.env.MEOO_PROXY_HOME
  process.env.DSH_HOME = join(dir, "empty-dsh")
  process.env.MEOO_PROXY_HOME = join(dir, "empty-proxy")
  try {
    const missing = await reuseSignIn().callback()
    assert.equal(missing.type, "failed")
    assert.match(missing.error, /未找到本机 Meoo 登录态/)
  } finally {
    if (origDsh === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = origDsh
    if (origProxy === undefined) delete process.env.MEOO_PROXY_HOME
    else process.env.MEOO_PROXY_HOME = origProxy
    rmSync(dir, { recursive: true, force: true })
  }
})

test("reuseSignIn：带 refresh token 的旧登录态会续期并解析 AK", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const dir = mkdtempSync(join(tmpdir(), "meoo-test-"))
  const origDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, "meoo"), { recursive: true })
    writeFileSync(join(dir, "meoo", "state.json"), JSON.stringify({
      apiBaseUrl: "https://meoo.com",
      refreshToken: "ref-reuse",
      accessToken: "acc-old",
      accessExpiresAt: 0, // 已过期 → 触发续期
      username: "陈同学",
      projectUrlId: "proj-a",
    }))
    const backend = meooBackend({
      identity: { name: "陈同学", user_id: "u1", project_url_id: "proj-a" },
      projects: [{ url_id: "proj-a", name: "默认" }],
      env: { meooProjectApiKey: "meoo_project_service_v1.new" },
      gatewayModels: [{ id: "glm-5.2" }],
    })
    const prev = globalThis.fetch
    globalThis.fetch = backend
    try {
      const result = await reuseSignIn().callback()
      assert.equal(result.type, "success", JSON.stringify(result))
      assert.equal(result.username, "陈同学")
      assert.equal(result.access, "acc-1") // 续期后的 token
      assert.equal(result.serviceAk, "meoo_project_service_v1.new")
      assert.equal(result.projectUrlId, "proj-a")
      // 续期请求打到 OAuth token 端点
      assert.ok(backend.calls.some((c) => c.url.endsWith("/oauth/token")))
    } finally {
      globalThis.fetch = prev
    }
  } finally {
    process.env.DSH_HOME = origDshHome
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---- 项目选择与 AK 解析 --------------------------------------------------------

const AUTH = { apiBase: "https://meoo.test", access: "acc-1", refresh: "ref-cur", expires: Date.now() + 3600_000 }

test("pickProject：显式 > 记录 > 身份默认 > 唯一项目；多项目报错列出可选项", async () => {
  await withFetch(async () => {
    assert.equal(await pickProject({ client: null }, AUTH, "explicit-1"), "explicit-1")
    assert.equal(await pickProject({ client: null }, { ...AUTH, projectUrlId: "saved" }), "saved")
  }, [])

  // 身份有默认项目
  await withFetch(async () => {
    assert.equal(await pickProject({ client: null }, AUTH), "from-identity")
  }, [
    [/\/account\/identity/, () => json({ data: { name: "陈同学", project_url_id: "from-identity" } })],
  ])

  // 多个项目 → 报错并列出
  await withFetch(async () => {
    await assert.rejects(() => pickProject({ client: null }, AUTH), (e) => {
      assert.match(e.message, /多个项目/)
      assert.match(e.message, /p1（A）/)
      assert.match(e.message, /p2（B）/)
      return true
    })
  }, [
    [/\/account\/identity/, () => json({ data: { project_url_id: null } })],
    [/\/projects\?/, () => json({ data: { list: [{ url_id: "p1", name: "A" }, { url_id: "p2", name: "B" }] } })],
  ])

  // 没有项目 → 自动创建（先带名字，失败退回空请求体）
  await withFetch(async (fetchMock) => {
    assert.equal(await pickProject({ client: null }, AUTH), "new-1")
    const posts = fetchMock.calls.filter((c) => c.init.method === "POST" && c.url.endsWith("/projects"))
    assert.equal(posts.length, 1)
    assert.deepEqual(JSON.parse(posts[0].init.body), { name: "AI 服务" })
  }, [
    [/\/account\/identity/, () => json({ data: { project_url_id: null } })],
    [/\/projects\?/, () => json({ data: { list: [] } })],
    [/\/projects$/, () => json({ data: { url_id: "new-1", name: "AI 服务" } })],
  ])

  // 自动创建也失败 → 报错提示手动建项目
  await withFetch(async () => {
    await assert.rejects(() => pickProject({ client: null }, AUTH), /自动创建也失败/)
  }, [
    [/\/account\/identity/, () => json({ data: { project_url_id: null } })],
    [/\/projects\?/, () => json({ data: { list: [] } })],
    [/\/projects$/, () => new Response("denied", { status: 400 })],
  ])

  // 唯一项目 → 直接选它
  await withFetch(async () => {
    assert.equal(await pickProject({ client: null }, AUTH), "only-1")
  }, [
    [/\/account\/identity/, () => json({ data: { project_url_id: null } })],
    [/\/projects\?/, () => json({ data: { list: [{ url_id: "only-1", name: "唯一" }] } })],
  ])
})

test("resolveServiceAk：environment 有 AK 直接用；没有就自动开通云服务再取", async () => {
  await withFetch(async (fetchMock) => {
    const r1 = await resolveServiceAk({ client: null }, AUTH, { projectUrlId: "p1" })
    assert.equal(r1.ak, "meoo_project_service_v1.env")
    assert.equal(r1.urlId, "p1")
    assert.equal(fetchMock.calls.filter((c) => c.url.includes("/cloud/environment")).length, 1)
    assert.equal(fetchMock.calls.filter((c) => c.init.method === "POST" && c.url.endsWith("/cloud")).length, 0)
  }, [
    [/\/cloud\/environment/, () => json({ data: { meooProjectApiKey: "meoo_project_service_v1.env" } })],
  ])

  await withFetch(async (fetchMock) => {
    const r2 = await resolveServiceAk({ client: null }, AUTH, { projectUrlId: "p1" })
    assert.equal(r2.ak, "meoo_project_service_v1.after")
    assert.equal(fetchMock.calls.filter((c) => c.init.method === "POST" && c.url.endsWith("/cloud")).length, 1)
  }, (() => {
    const posts = { n: 0 }
    return [
      [/\/cloud\/environment/, () => json({ data: posts.n ? { meooProjectApiKey: "meoo_project_service_v1.after" } : {} })],
      [/\/cloud$/, () => {
        posts.n++
        return json({ data: {} })
      }],
    ]
  })())

  await withFetch(async () => {
    await assert.rejects(() => resolveServiceAk({ client: null }, AUTH, { projectUrlId: "p1" }), /还没开通 Meoo AI 服务/)
  }, [
    [/\/cloud\/environment/, () => json({ data: {} })],
    [/\/cloud$/, () => new Response("denied", { status: 400 })],
  ])

  // Meoo 的业务错误走 HTTP 200 + success:false（如 QUOTA_EXCEEDED），错误信息要透传出来
  await withFetch(async () => {
    await assert.rejects(
      () => resolveServiceAk({ client: null }, AUTH, { projectUrlId: "p1" }),
      (e) => {
        assert.match(e.message, /还没开通 Meoo AI 服务/)
        assert.match(e.message, /实例数已达上限/)
        return true
      },
    )
  }, [
    [/\/cloud\/environment/, () => json({ data: { enabled: false, instance: null } })],
    [/\/cloud$/, () => json({ success: false, errCode: "QUOTA_EXCEEDED", message: "云服务实例数已达上限，请提醒升级套餐或释放实例后再试。" })],
  ])
})

// ---- 续期 -------------------------------------------------------------------

test("currentAuth：新鲜 token 原样返回；过期走续期并持久化", async () => {
  const fresh = { ...AUTH, expires: Date.now() + 1800_000 }
  const client = fakeClient()
  const r1 = await currentAuth({ client }, fresh)
  assert.equal(r1.didRenew, false)
  assert.equal(r1.a.access, "acc-1")
  assert.equal(client.saved.length, 0)

  const stale = { ...AUTH, expires: Date.now() - 1000, access: "acc-old", refresh: "ref-stale-only" }
  await withFetch(async () => {
    const r2 = await currentAuth({ client }, stale)
    assert.equal(r2.didRenew, true)
    assert.equal(r2.a.access, "acc-1")
    assert.equal(r2.a.refresh, "ref-1")
    assert.equal(client.saved.length, 1)
    assert.equal(client.saved[0].id, "meoo")
    assert.equal(client.saved[0].body.access, "acc-1")
  }, [[/\/oauth\/token/, () => json(OK_TOKEN)]])

  await assert.rejects(() => currentAuth({ client }, { ...AUTH, refresh: "", access: "x", expires: Date.now() - 1000 }), (e) => e.signIn === "expired")
})

test("isStale：没有 expires 视为过期（与 dsh 的 ensureAccessToken 语义一致）", () => {
  assert.equal(isStale({ expires: 0, access: "x" }), true)
  assert.equal(isStale({ expires: Date.now() + 120_000 }), false)
  assert.equal(isStale({ expires: Date.now() + 10_000 }), true) // 60 秒提前量内算临期
})

test("clientIdFor：meoo.com 用生产 client_id，其他用测试", () => {
  assert.equal(clientIdFor("https://meoo.com"), "meoo_app_tdWlRbpvAxN1EjmZ8XICxdTh")
  assert.equal(clientIdFor("https://meoo-dev.example"), "meoo_app_SFNvmHUFNePxyyfGjCd9hyaE")
})

// ---- 插件契约（novadesk 1.x host 的入口）----------------------------------------

async function plugin(client = fakeClient()) {
  const hooks = await MeooAuthPlugin({ client })
  return { hooks, client }
}

test("config：注册 meoo provider（name/npm/api/兜底模型）", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const { hooks } = await plugin()
  const config = {}
  await hooks.config(config)
  const p = config.provider.meoo
  // 外层显示名与 package.json novadesk.name 一致（秒悟Meoo），完整包名/仓库由宿主的插件 spec 呈现（novadesk-meoo-auth）。
  assert.equal(p.name, "秒悟Meoo")
  assert.equal(p.npm, "@ai-sdk/openai-compatible")
  assert.equal(p.api, GATEWAY)
  assert.ok(p.models["glm-5.2"])
})

test("provider.models：api 账号用 key，失败回落原模型表", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  resetCatalogCache()
  const { hooks } = await plugin()
  const provider = { id: "meoo", models: { "fallback-1": { name: "F1" } } }

  await withFetch(async (fetchMock) => {
    const ms = await hooks.provider.models(provider, { auth: { type: "api", key: "meoo_project_service_v1.k" } })
    assert.ok(ms["glm-5.2"])
    assert.equal(fetchMock.calls[0].init.headers.authorization, "Bearer meoo_project_service_v1.k")
  }, [[/\/models/, () => json({ models: [{ id: "glm-5.2", name: "GLM-5.2" }] })]])

  // 网关挂了（先清缓存强制重发）→ 回落 provider.models 并标记 novadesk.fellBack
  resetCatalogCache()
  await withFetch(async () => {
    const ms = await hooks.provider.models(provider, { auth: { type: "api", key: "meoo_project_service_v1.k" } })
    assert.deepEqual(ms, provider.models)
    assert.equal(ms[Symbol.for("novadesk.fellBack")], true)
  }, [[/\/models/, () => new Response("x", { status: 500 })]])

  // 登录彻底过期时抛出带 signIn:"expired" 的错误
  await assert.rejects(
    () => hooks.provider.models(provider, { auth: { type: "oauth", access: "x", refresh: "", expires: Date.now() - 1000 } }),
    (e) => e.signIn === "expired",
  )

  // 没有可用的 auth → 原样返回
  const none = await hooks.provider.models(provider, {})
  assert.deepEqual(none, provider.models)
})

test("loader：api 账号给 baseURL+apiKey+gatewayFetch；oauth 账号续期后用缓存的 AK", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const client = fakeClient()
  const { hooks } = await plugin(client)

  const l1 = await hooks.auth.loader(async () => ({ type: "api", key: "meoo_project_service_v1.k" }))
  assert.equal(l1.baseURL, GATEWAY)
  assert.equal(l1.apiKey, "meoo_project_service_v1.k")
  assert.equal(typeof l1.fetch, "function")

  const staleAuth = {
    type: "oauth", apiBase: "https://meoo.test", access: "acc-old", refresh: "ref-loader",
    expires: Date.now() - 1000, projectUrlId: "proj-a", serviceAk: "meoo_project_service_v1.cached", serviceAkProjectId: "proj-a",
  }
  const backend = meooBackend({ identity: {}, projects: [], env: {}, gatewayModels: [] })
  const prev = globalThis.fetch
  globalThis.fetch = backend
  try {
    const l2 = await hooks.auth.loader(async () => staleAuth)
    assert.equal(l2.baseURL, GATEWAY)
    assert.equal(l2.apiKey, "meoo_project_service_v1.cached") // serviceAk 与项目匹配 → 用缓存
    assert.equal(client.saved.length, 1) // 续期结果持久化
    assert.equal(client.saved[0].body.access, "acc-1")
  } finally {
    globalThis.fetch = prev
  }
})

test("loader：登录态彻底过期时返回合成 401 fetch，让宿主提示重新登录", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const { hooks } = await plugin()
  const l = await hooks.auth.loader(async () => ({ type: "oauth", access: "acc", refresh: "", expires: Date.now() - 1000 }))
  assert.equal(typeof l.fetch, "function")
  const res = await l.fetch("https://irrelevant")
  assert.equal(res.status, 401)
  const body = await res.json()
  assert.equal(body.error.type, "authentication_error")
})

test("refresh 钩子：oauth 账号续期并保留 AK/项目字段；api 账号不适用", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  const client = fakeClient()
  const { hooks } = await plugin(client)
  assert.equal(await hooks.auth.refresh({ type: "api", key: "k" }), undefined)

  const auth = {
    type: "oauth", apiBase: "https://meoo.test", access: "acc-old", refresh: "ref-refresh",
    expires: Date.now() - 1000, serviceAk: "ak", serviceAkProjectId: "proj-a", projectUrlId: "proj-a",
    webCookie: "oneday_sid=s-keep; login_oneday_ticket=t-keep",
  }
  await withFetch(async () => {
    const next = await hooks.auth.refresh(auth)
    assert.equal(next.access, "acc-1")
    assert.equal(next.refresh, "ref-1")
    assert.equal(next.serviceAk, "ak")
    assert.equal(next.apiBase, "https://meoo.test")
    assert.equal(next.webCookie, "oneday_sid=s-keep; login_oneday_ticket=t-keep")
    assert.equal(client.saved.length, 1)
  }, [[/\/oauth\/token/, () => json(OK_TOKEN)]])
})

// ---- 余额（usage）-----------------------------------------------------------

test("usage：按赠送来源拆进度条、带 runsOutAt/runsOut、plan 与每日登录", async () => {
  const { hooks } = await plugin(fakeClient())
  const auth = {
    type: "oauth", apiBase: "https://meoo.test", access: "acc-1", refresh: "ref-1",
    expires: Date.now() + 3600_000, username: "meoo-user", userId: "u1",
  }
  const points = {
    data: {
      account: { availableBalance: 9688, frozenBalance: 100, totalGranted: 10000, totalConsumed: 312 },
      activeGrants: [
        {
          sourceType: "subscription",
          sourceTypeName: "订阅赠送积分",
          totalInitialAmount: 5000,
          totalRemainingAmount: 4688,
          grantDetails: [
            { remainingAmount: 4688, expiresDate: "2026-12-02T23:59:59" },
            { remainingAmount: 0, expiresDate: "2026-11-01T23:59:59" },
          ],
        },
        {
          sourceType: "invite",
          sourceTypeName: "邀请奖励积分",
          totalInitialAmount: 5000,
          totalRemainingAmount: 5000,
          grantDetails: [{ remainingAmount: 5000, expiresDate: "2026-12-20T23:59:59" }],
        },
      ],
    },
  }
  const entitlement = {
    data: {
      dailyLoginGranted: true,
      benefits: [{ typeCode: "daily_login", typeName: "每日登录赠送积分", quota: 2000, unit: "积分" }],
    },
  }
  await withFetch(async (mock) => {
    const u = await hooks.auth.usage(async () => auth)
    assert.equal(u.user, "meoo-user")
    assert.equal(u.plan, "个人版")
    assert.equal(u.balance, "9,688 积分")
    assert.equal(u.windows[0].name, "订阅赠送积分")
    assert.equal(u.windows[0].amount, 312)
    assert.equal(u.windows[0].limit, 5000)
    assert.equal(u.windows[0].unit, "积分")
    assert.equal(u.windows[0].runsOutAt, "2026-12-02")
    assert.equal(u.windows[0].runsOut, 4688)
    assert.equal(u.windows[1].name, "邀请奖励积分")
    assert.equal(u.windows[1].used, 0)
    assert.equal(u.windows[2].name, "冻结")
    assert.equal(u.windows[2].aside, true)
    assert.equal(u.windows[3].name, "每日登录")
    assert.equal(u.windows[3].display, "2,000 积分/日 · 今日已到账")
    assert.equal(u.windows[3].aside, true)
    const call = mock.calls.find((c) => c.url.includes("/account/points"))
    assert.equal(call.init.headers.authorization, "Bearer acc-1")
  }, [
    [/\/account\/points/, () => json(points)],
    [/\/account\/entitlement/, () => json(entitlement)],
    [/\/account\/identity/, () => json({ data: { edition: "personal" } })],
  ])
})

test("usage：无 activeGrants 明细时退回聚合窗口", async () => {
  const { hooks } = await plugin(fakeClient())
  const auth = {
    type: "oauth", apiBase: "https://meoo.test", access: "acc-2", refresh: "ref-2",
    expires: Date.now() + 3600_000, username: "team-user", userId: "u2",
  }
  await withFetch(async () => {
    const u = await hooks.auth.usage(async () => auth)
    assert.equal(u.plan, "团队版")
    assert.equal(u.windows[0].name, "积分用量")
    assert.equal(u.windows[0].amount, 200)
    assert.equal(u.windows[0].limit, 1000)
  }, [
    [/\/account\/points/, () => json({ data: { account: { availableBalance: 800, frozenBalance: 0, totalConsumed: 200 }, activeGrants: [] } })],
    [/\/account\/entitlement/, () => new Response("nope", { status: 404 })],
    [/\/account\/identity/, () => json({ data: { edition: "team" } })],
  ])
})

test("usage：api 账号（手填 AK）读不到积分，明确报错", async () => {
  const { hooks } = await plugin(fakeClient())
  await assert.rejects(
    () => hooks.auth.usage(async () => ({ type: "api", key: "meoo_project_service_v1.x" })),
    /项目服务 AK/,
  )
})

// ---- 浏览器 PKCE 登录（loopback 回调全流程，回调用真实 fetch 打本机端口）----------

test("browserSignIn：授权 URL 带齐 PKCE 参数；回调 state 校验；换票后自动解析身份与 AK", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const backend = meooBackend({
    identity: { name: "陈同学", user_id: "u1", project_url_id: "proj-a" },
    projects: [{ url_id: "proj-a", name: "默认" }],
    env: { meooProjectApiKey: "meoo_project_service_v1.auto" },
    gatewayModels: [{ id: "glm-5.2" }],
  })
  const prev = globalThis.fetch
  globalThis.fetch = backend
  try {
    const m = await browserSignIn(60_000)
    assert.equal(m.method, "auto")
    const url = new URL(m.url)
    assert.equal(url.origin + url.pathname, "https://meoo.test/oauth/authorize")
    assert.equal(url.searchParams.get("response_type"), "code")
    assert.equal(url.searchParams.get("scope"), "cli.compat")
    assert.equal(url.searchParams.get("code_challenge_method"), "S256")
    const redirect = url.searchParams.get("redirect_uri")
    assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/)
    const state = url.searchParams.get("state")

    // 错误 state 被拒（真实 fetch 打 loopback）
    const bad = await prev(`${redirect}?code=x&state=wrong`)
    assert.equal(bad.status, 400)

    // 正确回调：换票 + 身份 + AK 全链路成功
    const good = await prev(`${redirect}?code=the-code&state=${encodeURIComponent(state)}`)
    assert.equal(good.status, 200)
    const result = await m.callback()
    assert.equal(result.type, "success", JSON.stringify(result))
    assert.equal(result.access, "acc-1")
    assert.equal(result.accountId, "陈同学")
    assert.equal(result.serviceAk, "meoo_project_service_v1.auto")
    assert.equal(result.projectUrlId, "proj-a")
    const tokenCall = backend.calls.find((c) => c.url.endsWith("/oauth/token"))
    assert.ok(tokenCall)
    const body = new URLSearchParams(tokenCall.init.body)
    assert.equal(body.get("grant_type"), "authorization_code")
    assert.equal(body.get("redirect_uri"), redirect)
    assert.ok(body.get("code_verifier"))
  } finally {
    globalThis.fetch = prev
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

test("browserSignIn：授权被拒 → failed；回调服务器会收尾", async () => {
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const prev = globalThis.fetch
  globalThis.fetch = fakeFetch([])
  try {
    const m = await browserSignIn(60_000)
    const url = new URL(m.url)
    const redirect = url.searchParams.get("redirect_uri")
    await prev(`${redirect}?error=access_denied&state=${encodeURIComponent(url.searchParams.get("state"))}`)
    const result = await m.callback()
    assert.equal(result.type, "failed")
    assert.match(result.error, /授权被取消/)
  } finally {
    globalThis.fetch = prev
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

const pendingOr = (p, ms = 30) =>
  Promise.race([p.then(() => "settled"), new Promise((r) => setTimeout(() => r("pending"), ms))])

test("browserSignIn：账号下多个项目 → 回调页给选择表单，POST 选中的项目后完成登录", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const backend = meooBackend({
    identity: { name: "陈同学", user_id: "u1", project_url_id: null },
    projects: [
      { url_id: "proj-a", name: "功能简介" },
      { url_id: "proj-b", name: "AI能力展示" },
    ],
    env: { meooProjectApiKey: "meoo_pick_v1.bbb" },
    gatewayModels: [{ id: "glm-5.2" }],
  })
  const prev = globalThis.fetch
  globalThis.fetch = backend
  try {
    const m = await browserSignIn(60_000)
    const url = new URL(m.url)
    const redirect = url.searchParams.get("redirect_uri")
    const state = url.searchParams.get("state")

    // 回调：不是报错，而是给一张带项目清单的选择页
    const page = await prev(`${redirect}?code=the-code&state=${encodeURIComponent(state)}`)
    assert.equal(page.status, 200)
    assert.match(page.headers.get("content-type"), /text\/html/)
    const html = await page.text()
    assert.match(html, /选择一个项目/)
    assert.match(html, /value="proj-a"/)
    assert.match(html, /value="proj-b"/)
    assert.match(html, /AI能力展示/)
    assert.equal(await pendingOr(m.callback()), "pending", "选项目之前不能有结果")

    // 刷新选择页不该被当成重复回调
    const again = await prev(`${redirect}?code=the-code&state=${encodeURIComponent(state)}`)
    assert.equal(again.status, 200)
    assert.match(await again.text(), /选择一个项目/)

    // 空提交 → 留在选择页并提示
    const empty = await prev(redirect, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ state }).toString(),
    })
    assert.equal(empty.status, 200)
    assert.match(await empty.text(), /请先在列表里选一个项目/)

    // 选 proj-b → 用这个项目取 AK，登录完成
    const posted = await prev(redirect, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ state, project: "proj-b" }).toString(),
    })
    assert.equal(posted.status, 200)
    assert.match(await posted.text(), /proj-b/)
    const result = await m.callback()
    assert.equal(result.type, "success", JSON.stringify(result))
    assert.equal(result.projectUrlId, "proj-b")
    assert.equal(result.serviceAk, "meoo_pick_v1.bbb")
    assert.equal(result.username, "陈同学")
    assert.match(
      backend.calls.map((c) => c.url).join("\n"),
      /projects\/proj-b\/cloud\/environment/,
      "AK 应该按选中的项目去取",
    )
  } finally {
    globalThis.fetch = prev
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

test("browserSignIn：选中的项目取不到 AK（没开云服务）→ 留在选择页并显示原因", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const backend = meooBackend({
    identity: { name: "陈同学", user_id: "u1", project_url_id: null },
    projects: [
      { url_id: "proj-a", name: "功能简介" },
      { url_id: "proj-b", name: "空项目" },
    ],
    env: {},
    cloudPosted: false,
  })
  const prev = globalThis.fetch
  globalThis.fetch = backend
  try {
    const m = await browserSignIn(1500)
    const url = new URL(m.url)
    const redirect = url.searchParams.get("redirect_uri")
    const state = url.searchParams.get("state")
    await prev(`${redirect}?code=the-code&state=${encodeURIComponent(state)}`)

    const posted = await prev(redirect, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ state, custom: "proj-b" }).toString(),
    })
    assert.equal(posted.status, 200)
    const html = await posted.text()
    assert.match(html, /没能取到 AK/)
    assert.match(html, /value="proj-a"/, "换一个项目还能继续选")
    assert.equal(await pendingOr(m.callback(), 40), "pending", "取 AK 失败不结束本次登录")
    // 不选就一直等到超时：这时才收尾并把服务器关掉
    const expired = await m.callback()
    assert.equal(expired.type, "failed")
    assert.match(expired.error, /超时/)
  } finally {
    globalThis.fetch = prev
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

// ---- 多账号默认浏览器切换清会话 & AbortSignal & uid ------------------------

test("browserSignIn：switchAccount 返回 /oauth/start 清会话页（含 logout 与阿里云 SSO）并支持完整回调", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.com"
  const backend = meooBackend({
    identity: { name: "同名用户", user_id: "uid-222", project_url_id: "proj-2" },
    projects: [{ url_id: "proj-2", name: "第二账号" }],
    env: { meooProjectApiKey: "meoo_project_service_v1.second" },
    gatewayModels: [{ id: "glm-5.2" }],
  })
  const prev = globalThis.fetch
  globalThis.fetch = backend
  try {
    const m = await browserSignIn({ switchAccount: true, timeoutMs: 60_000 })
    const startUrl = new URL(m.url)
    assert.equal(startUrl.hostname, "127.0.0.1")
    assert.equal(startUrl.pathname, "/oauth/start")

    // 错误 state 拒绝
    const badStart = await prev(`${startUrl.origin}/oauth/start?state=wrong`)
    assert.equal(badStart.status, 400)

    // 正常打开 /oauth/start：包含 Meoo 登出、阿里云 SSO 登出、PKCE 授权地址和 CSP nonce
    const okStart = await prev(startUrl.toString())
    assert.equal(okStart.status, 200)
    const csp = okStart.headers.get("content-security-policy") || ""
    assert.match(csp, /script-src 'nonce-[^']+'/)
    const html = await okStart.text()
    assert.match(html, /清除上一个账号登录态并登录新账号/)
    assert.match(html, /https:\/\/meoo\.com\/api\/auth\/logout/)
    assert.match(html, /https:\/\/account\.aliyun\.com\/logout\/logout\.htm/)
    const authMatch = html.match(/href="(https:\/\/meoo\.com\/oauth\/authorize\?[^"]+)"/)
    assert.ok(authMatch, "页面里必须带保留会话直接授权的链接")
    const authUrl = new URL(authMatch[1].replaceAll("&amp;", "&"))
    const redirect = authUrl.searchParams.get("redirect_uri")
    const state = authUrl.searchParams.get("state")

    const cb = await prev(`${redirect}?code=code-2&state=${encodeURIComponent(state)}`)
    assert.equal(cb.status, 200)
    const cbHtml = await cb.text()
    assert.match(cbHtml, /同名用户/)
    const result = await m.callback()
    assert.equal(result.type, "success")
    assert.equal(result.uid, "uid-222")
    assert.equal(result.userId, "uid-222")
    assert.equal(result.accountId, "同名用户")
    assert.equal(result.serviceAk, "meoo_project_service_v1.second")
  } finally {
    globalThis.fetch = prev
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

test("browserSignIn：AbortSignal 取消时立即结束并关闭回环服务器", async () => {
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const ac = new AbortController()
  try {
    const m = await browserSignIn({ timeoutMs: 60_000, signal: ac.signal })
    const p = m.callback()
    ac.abort()
    const res = await p
    assert.equal(res.type, "failed")
    assert.match(res.error, /取消/)
  } finally {
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

test("MeooAuthPlugin：已有账号时，主登录方式自动切换为 /oauth/start 清会话流程；另有显式切换入口", async () => {
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const dir = mkdtempSync(join(tmpdir(), "meoo-plugin-dir-"))
  try {
    // 0 账号时直接跳 /oauth/authorize
    const hooks0 = await MeooAuthPlugin({ client: fakeClient(), directory: dir })
    assert.equal(hooks0.auth.rotating, true)
    assert.equal(hooks0.auth.methods.length, 6)
    const ac0 = new AbortController()
    const m0 = await hooks0.auth.methods[0].authorize(undefined, { signal: ac0.signal })
    assert.equal(new URL(m0.url).origin + new URL(m0.url).pathname, "https://meoo.test/oauth/authorize")
    ac0.abort()
    await m0.callback()

    // 即使重启后，只要 plugin-auth.json 里有 meoo 账号（仅检查键名），主登录方式自动开启清会话页
    writeFileSync(join(dir, "plugin-auth.json"), JSON.stringify({ meoo: { type: "oauth" } }))
    assert.equal(hasSavedMeooAccount(dir), true)
    const hooks1 = await MeooAuthPlugin({ client: fakeClient(), directory: dir })
    const ac1 = new AbortController()
    const m1 = await hooks1.auth.methods[0].authorize(undefined, { signal: ac1.signal })
    assert.equal(new URL(m1.url).pathname, "/oauth/start")
    ac1.abort()
    await m1.callback()

    // 显式切换入口始终打开 /oauth/start
    const hooks2 = await MeooAuthPlugin({ client: fakeClient() })
    const ac2 = new AbortController()
    const m2 = await hooks2.auth.methods[1].authorize(undefined, { signal: ac2.signal })
    assert.equal(new URL(m2.url).pathname, "/oauth/start")
    ac2.abort()
    await m2.callback()
  } finally {
    delete process.env.MEOO_MAIN_SITE_URL
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---- 轮换保护（rotating / invalid_grant / save 失败不进缓存）-----------------

test("tokenRequest & renewToken：invalid_grant 标记 expired；save 失败抛 expired 且不缓存死 token", async () => {
  await withFetch(async () => {
    await assert.rejects(
      () => _internal.tokenRequest("https://meoo.test", { grant_type: "refresh_token", refresh_token: "dead" }),
      (e) => e.signIn === "expired" && e.code === "invalid_grant",
    )
  }, [[/\/oauth\/token/, () => json({ error: "invalid_grant" }, 400)]])

  const badClient = {
    auth: {
      async set() {
        throw new Error("disk read-only")
      },
    },
  }
  const stale = {
    type: "oauth",
    apiBase: "https://meoo.test",
    access: "acc-old",
    refresh: "ref-fail-save",
    expires: Date.now() - 1000,
  }
  let tokenCalls = 0
  await withFetch(async () => {
    await assert.rejects(
      () => currentAuth({ client: badClient }, stale),
      (e) => e.signIn === "expired",
    )
    // 因为上次 save 抛错，renewed 不应该缓存；下一次调用仍会真实请求一次 /oauth/token
    await assert.rejects(
      () => currentAuth({ client: badClient }, stale),
      (e) => e.signIn === "expired",
    )
    assert.equal(tokenCalls, 2)
  }, [[/\/oauth\/token/, () => {
    tokenCalls++
    return json({ access_token: "acc-new", refresh_token: "ref-new", expires_in: 3600 })
  }]])
})

// ---- 请求体瘦身 & gatewayFetch ------------------------------------------------

test("shrinkChatBody & gatewayFetch：超限自动裁剪历史图/超长文本/旧轮次，413 自动再压重试一次", async () => {
  const bigImg = "data:image/png;base64," + "A".repeat(400_000)
  const longText = "中😀文".repeat(30_000)
  const body = {
    model: "qwen3.8-max",
    tools: [{ type: "function", function: { name: "ping" } }],
    messages: [
      { role: "system", content: "keep system" },
      { role: "user", content: [{ type: "text", text: "old" }, { type: "image_url", image_url: { url: bigImg } }] },
      { role: "assistant", content: null, tool_calls: [{ id: "tc-1", type: "function", function: { name: "ping", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "tc-1", content: longText },
      { role: "user", content: [{ type: "text", text: "latest" }, { type: "image_url", image_url: { url: "data:image/png;base64,short" } }] },
    ],
  }
  const shrunk = shrinkChatBody(body, 60_000)
  assert.ok(bytesOf(shrunk) <= 60_000, `shrunk size ${bytesOf(shrunk)} <= 60000`)
  assert.equal(shrunk.messages[0].role, "system")
  assert.equal(shrunk.tools.length, 1)
  // tool_calls 与 tool 成对处理，不会留下孤立的 tool 消息
  for (let i = 0; i < shrunk.messages.length; i++) {
    if (shrunk.messages[i].role === "tool") {
      assert.equal(shrunk.messages[i - 1]?.role, "assistant")
    }
  }

  // gatewayFetch 遇到 413 再压一次重试（含 Request 对象形式）
  const gf = gatewayFetch()
  const huge = {
    model: "qwen3.8-max",
    messages: Array.from({ length: 24 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: String.fromCharCode(65 + (i % 26)).repeat(45_000),
    })),
  }
  let attempts = 0
  await withFetch(async (mock) => {
    const req = new Request(`${GATEWAY}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(huge),
    })
    const res = await gf(req)
    assert.equal(res.status, 200)
    assert.equal(attempts, 2)
    assert.ok(Buffer.byteLength(mock.calls[0].init.body) <= 900 * 1024)
    assert.ok(Buffer.byteLength(mock.calls[1].init.body) <= 450 * 1024)
  }, [[/\/chat\/completions/, () => {
    attempts++
    return attempts === 1 ? new Response("too big", { status: 413 }) : json({ ok: true })
  }]])
})

// ---- 每日签到（纯 HTTP + 本机 Cookie 自动匹配 + CDP 同步授权 + Cookie 绑定）----

test("checkinAccount：已到账→done；无 cookie→ineligible；有 webCookie→调 entitlement/init", async () => {
  const apiRes = await checkinAccount({ client: null }, { type: "api", key: "meoo_project_service_v1.x" })
  assert.equal(apiRes.outcome, "ineligible")

  const oauthAuth = {
    type: "oauth", apiBase: "https://meoo.test", access: "acc-1", refresh: "ref-1",
    expires: Date.now() + 3600_000,
  }
  await withFetch(async () => {
    const r = await checkinAccount({ client: null }, oauthAuth, { discoverCookie: false })
    assert.equal(r.outcome, "done")
  }, [[/\/account\/entitlement/, () => json({ data: { dailyLoginGranted: true } })]])

  await withFetch(async () => {
    const r = await checkinAccount({ client: null }, oauthAuth, { discoverCookie: false })
    assert.equal(r.outcome, "ineligible")
  }, [[/\/account\/entitlement/, () => json({ data: { dailyLoginGranted: false } })]])

  const cookieAuth = { ...oauthAuth, webCookie: "oneday_sid=s1; login_oneday_ticket=t1" }
  await withFetch(async (mock) => {
    const claimed = await checkinAccount({ client: null }, cookieAuth, { discoverCookie: false })
    assert.equal(claimed.outcome, "claimed")
    assert.equal(claimed.credit, 2000)
    assert.equal(mock.calls[0].init.headers.cookie, "oneday_sid=s1; login_oneday_ticket=t1")
  }, [[/\/api\/mc\/entitlement\/init/, () => json({ data: { dailyLoginGranted: true, dailyLoginGrantAmount: 2000 } })]])

  await withFetch(async () => {
    const done = await checkinAccount({ client: null }, cookieAuth, { discoverCookie: false })
    assert.equal(done.outcome, "done")
  }, [[/\/api\/mc\/entitlement\/init/, () => json({ data: { dailyLoginGranted: false, dailyLoginSkipReason: "ALREADY_GRANTED_TODAY" } })]])

  await withFetch(async () => {
    const expired = await checkinAccount({ client: null }, cookieAuth, { discoverCookie: false })
    assert.equal(expired.outcome, "failed")
  }, [[/\/api\/mc\/entitlement\/init/, () => json({ success: false, errCode: "NEED_LOGIN" }, 401)]])
})

test("checkinAccount：按 uid 自动找回本机匹配的 webCookie 并持久化；以及按 DAILY_LOGIN 账本判定今日已签", async () => {
  const client = fakeClient()
  const oauthWithUid = {
    type: "oauth", apiBase: "https://meoo.test", access: "acc-1", refresh: "ref-1",
    expires: Date.now() + 3600_000, uid: "uid-888", accountId: "测试号",
  }
  await withFetch(async (mock) => {
    let savedUpdated = null
    const r = await checkinAccount({ client }, oauthWithUid, {
      discoverCookie: async ({ uid }) => {
        assert.equal(uid, "uid-888")
        return "oneday_sid=adopted; login_oneday_ticket=ticket-adopted"
      },
      onUpdated: (u) => { savedUpdated = u },
    })
    assert.equal(r.outcome, "claimed")
    assert.equal(r.credit, 2000)
    assert.equal(mock.calls[0].init.headers.cookie, "oneday_sid=adopted; login_oneday_ticket=ticket-adopted")
    assert.equal(client.saved.length, 1)
    assert.equal(client.saved[0].body.webCookie, "oneday_sid=adopted; login_oneday_ticket=ticket-adopted")
    assert.equal(savedUpdated.webCookie, "oneday_sid=adopted; login_oneday_ticket=ticket-adopted")
  }, [[/\/api\/mc\/entitlement\/init/, () => json({ data: { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 2000 } })]])

  // DAILY_LOGIN 账本日历识别（北京时间 naive 字符串与 UTC ISO 均准确）
  assert.equal(beijingDayOf("2026-11-30T00:10:00"), "2026-11-30")
  assert.equal(beijingDayOf("2026-11-29T16:30:00Z"), "2026-11-30")
  const fixedNow = Date.parse("2026-11-30T01:00:00Z")
  assert.equal(hasDailyLoginGrantToday([
    { sourceType: "DAILY_LOGIN", grantDetails: [{ effectiveDate: "2026-11-30T08:15:00" }] },
  ], fixedNow), true)
  assert.equal(hasDailyLoginGrantToday([
    { sourceType: "DAILY_LOGIN", grantDetails: [{ effectiveDate: "2026-11-29T23:59:59" }] },
  ], fixedNow), false)

  await withFetch(async () => {
    const done = await checkinAccount({ client: null }, oauthWithUid, { discoverCookie: false, nowMs: fixedNow })
    assert.equal(done.outcome, "done")
  }, [
    [/\/account\/entitlement/, () => json({ data: { benefits: [] } })],
    [/\/account\/points/, () => json({ data: { account: { availableBalance: 2000 }, activeGrants: [{ sourceType: "DAILY_LOGIN", grantDetails: [{ effectiveDate: "2026-11-30T08:15:00" }] }] } })],
  ])
})

test("runWebInitEntitlement：initialized=false 时按 SPA 退避重查直至就绪", async () => {
  let calls = 0
  const delays = []
  await withFetch(async () => {
    const r = await runWebInitEntitlement("https://meoo.test", "oneday_sid=s; login_oneday_ticket=t", async (ms) => { delays.push(ms) })
    assert.equal(r.outcome, "claimed")
    assert.equal(r.credit, 2000)
    assert.deepEqual(delays, [500, 1000])
    assert.equal(calls, 3)
  }, [[/\/api\/mc\/entitlement\/init/, () => {
    calls++
    return calls < 3
      ? json({ data: { initialized: false } })
      : json({ data: { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 2000 } })
  }]])
})

test("browserSyncSignIn & bindCookieSignIn：隔离浏览器同步拿 Cookie + 粘贴绑定保留 OAuth 凭据", async () => {
  process.env.MEOO_GATEWAY_BASE_URL = GATEWAY
  process.env.MEOO_MAIN_SITE_URL = "https://meoo.test"
  const backend = meooBackend({
    identity: { name: "同步用户", user_id: "uid-sync", project_url_id: "proj-s" },
    projects: [{ url_id: "proj-s", name: "SyncProj" }],
    env: { meooProjectApiKey: "meoo_project_service_v1.sync" },
  })
  let launchedUrl = ""
  let closed = false
  const prevFetch = globalThis.fetch
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (u.startsWith("http://127.0.0.1:")) return await realFetch(input, init)
    return await backend(input, init)
  }
  try {
    const session = await browserSyncSignIn({
      launchBrowser: async (url) => {
        launchedUrl = url
        return {
          readCookies: async () => "oneday_sid=cdp-s1; login_oneday_ticket=cdp-t1",
          close: async () => { closed = true },
        }
      },
    })
    assert.equal(session.opened, true)
    assert.equal(launchedUrl, session.url)
    const u = new URL(session.url)
    const redirect = u.searchParams.get("redirect_uri")
    const state = u.searchParams.get("state")
    const cbRes = await realFetch(`${redirect}?code=sync-code&state=${encodeURIComponent(state)}`)
    assert.equal(cbRes.status, 200)
    const result = await session.callback()
    assert.equal(result.type, "success")
    assert.equal(result.uid, "uid-sync")
    assert.equal(result.serviceAk, "meoo_project_service_v1.sync")
    assert.equal(result.webCookie, "oneday_sid=cdp-s1; login_oneday_ticket=cdp-t1")
    assert.equal(closed, true)

    // bindCookieSignIn：通过 /api/v1/user/me 校验 Cookie，并保留原账号 OAuth + AK
    const hooks = await MeooAuthPlugin({ client: fakeClient() })
    await hooks.auth.checkin(async () => ({ ...result, webCookie: undefined }))
    const bindRes = await (await hooks.auth.methods[3].authorize({
      webCookie: "Cookie: oneday_sid=pasted-s; login_oneday_ticket=pasted-t\n",
    })).callback()
    assert.equal(bindRes.type, "success")
    assert.equal(bindRes.uid, "uid-sync")
    assert.equal(bindRes.access, result.access)
    assert.equal(bindRes.serviceAk, "meoo_project_service_v1.sync")
    assert.equal(bindRes.webCookie, "oneday_sid=pasted-s; login_oneday_ticket=pasted-t")

    // 不含必须字段拒绝
    const badBind = await (await hooks.auth.methods[3].authorize({ webCookie: "lang=zh" })).callback()
    assert.equal(badBind.type, "failed")
  } finally {
    globalThis.fetch = prevFetch
    delete process.env.MEOO_MAIN_SITE_URL
  }
})

test("decryptChromiumValue & formatMeooCookieHeader：准确剥离 32B 域哈希且跳过 v20", () => {
  const host = ".meoo.com"
  const masterKey = randomBytes(32)
  const iv = randomBytes(12)
  const domainDigest = createHash("sha256").update(host).digest()
  const payload = Buffer.concat([domainDigest, Buffer.from("zh", "utf8")])
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv)
  const enc = Buffer.concat([cipher.update(payload), cipher.final()])
  const tag = cipher.getAuthTag()
  const v10 = Buffer.concat([Buffer.from("v10"), iv, enc, tag])

  assert.equal(decryptChromiumValue(masterKey, v10, host, "", "win32"), "zh")
  assert.equal(decryptChromiumValue(masterKey, Buffer.from("v20abcdef"), host, "", "win32"), "")
  assert.equal(formatMeooCookieHeader([
    { domain: ".meoo.com", name: "login_oneday_ticket", value: "t1" },
    { domain: "meoo.com", name: "oneday_sid", value: "s1" },
    { domain: "other.com", name: "evil", value: "x" },
  ]), "oneday_sid=s1; login_oneday_ticket=t1")
})

// ---- OpenCode 1.x / 2.x 入口契约 ---------------------------------------------

test("opencode.mjs 与 opencode2.mjs 导出形状符合宿主契约", async () => {
  const v1 = await import("../opencode.mjs")
  for (const [k, v] of Object.entries(v1)) {
    assert.equal(typeof v, "function", `opencode.mjs 只能导出插件函数，发现 ${k}`)
  }
  const v2 = (await import("../opencode2.mjs")).default
  assert.equal(typeof v2.id, "string")
  assert.equal(typeof v2.setup, "function")
})
