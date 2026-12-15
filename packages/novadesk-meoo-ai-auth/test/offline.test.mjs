// 离线单元测试：node --test test/offline.test.mjs
// 不碰真实 Meoo；网络行为用注入的假 fetch 验证。

import assert from "node:assert/strict"
import test from "node:test"

const mod = await import("../index.mjs")
const { _internal, MeooAIServicePlugin, MeooAgentPlugin } = mod

/* ------------------------------------------------------------ 假件 */

function fakeClient() {
  const saved = []
  return { saved, auth: { set: async (a) => saved.push(a) } }
}

function fakeFetch(routes) {
  const calls = []
  const fn = async (url, init) => {
    const u = String(url)
    calls.push({ url: u, init })
    for (const [pattern, handler] of routes) {
      if (typeof pattern === "string" ? u.includes(pattern) : pattern.test(u)) {
        return handler(u, init)
      }
    }
    throw new Error(`测试没有准备这个端点：${u}`)
  }
  return { fn, calls }
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const withFetch = async (fn, work) => {
  const real = globalThis.fetch
  globalThis.fetch = fn
  try {
    return await work()
  } finally {
    globalThis.fetch = real
  }
}

/* --------------------------------------------------------- 基础工具 */

test("splitTier：模型 id 带 @档位 时拆出来", () => {
  assert.deepEqual(_internal.splitTier("bigmodel/glm-5.4@fast"), { model: "bigmodel/glm-5.4", tier: "fast" })
  assert.deepEqual(_internal.splitTier("qwen3.8-flash"), { model: "qwen3.8-flash", tier: null })
  assert.deepEqual(_internal.splitTier("auto@deep"), { model: "auto", tier: "deep" })
})

test("parseFrame：解析 SSE 帧，忽略注释心跳", () => {
  assert.equal(_internal.parseFrame(": heartbeat"), null)
  assert.deepEqual(_internal.parseFrame('event: message.delta\ndata: {"delta":"嗨"}'), {
    event: "message.delta",
    data: { delta: "嗨" },
  })
  assert.deepEqual(_internal.parseFrame("data: plain text"), { event: "message", data: "plain text" })
})

test("messagesToText：把 chat messages 摊成一条文本，保留 assistant/system 身份", () => {
  assert.equal(
    _internal.messagesToText([
      { role: "system", content: "你是助手" },
      { role: "user", content: "你好" },
      { role: "assistant", content: "在的" },
    ]),
    "system: 你是助手\n\n你好\n\n助手: 在的"
  )
  // 多模态内容只取文本部分
  assert.equal(
    _internal.messagesToText([{ role: "user", content: [{ type: "text", text: "看图" }, { type: "image_url", image_url: {} }] }]),
    "看图"
  )
  assert.equal(_internal.messagesToText([]), "")
})

test("planLabel：套餐档位 + 并发，不写个人版/团队版", () => {
  assert.equal(_internal.planLabel({ planCode: "free", concurrency: 5 }), "Free · 并发 5")
  assert.equal(_internal.planLabel({ planCode: "max", concurrency: 50 }), "Max · 并发 50")
  assert.equal(_internal.planLabel({ planCode: "free", concurrency: Number.POSITIVE_INFINITY }), "Free")
  assert.equal(_internal.planLabel(null), "")
  assert.ok(!_internal.planLabel({ planCode: "free", concurrency: 5 }).includes("个人版"))
})

test("gatewayModel：只按名字标注能力，不编造上下文数字", () => {
  const vl = _internal.gatewayModel("qwen3-vl-plus")
  assert.equal(vl.attachment, true)
  assert.equal(vl.limit, undefined)

  const img = _internal.gatewayModel("qwen-image-2.0")
  assert.equal(img.tool_call, false)
  assert.equal(img.limit, undefined)

  const txt = _internal.gatewayModel("qwen3.8-flash")
  assert.equal(txt.tool_call, true)
  assert.equal(txt.attachment, undefined)
  assert.equal(txt.limit, undefined)
})

/* ------------------------------------------------------ 账号权益 */

test("accountInfo：读套餐档位、真实并发额度、积分", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/entitlement", () =>
      json({
        success: true,
        data: {
          planCode: "pro",
          planName: "Pro 进阶版",
          benefits: [
            { typeCode: "visits_count", quota: 20 },
            { typeCode: "daily_login", quota: 2000 },
          ],
        },
      })],
    ["/cli-compat/account/points", () =>
      json({ success: true, data: { account: { availableBalance: 1234, totalConsumed: 5678 }, activeGrants: [{ totalInitialAmount: 5000, totalRemainingAmount: 1234 }] } })],
  ])
  await withFetch(fn, async () => {
    const info = await _internal.accountInfo({ key: "meoo_ak_test_accountinfo" })
    assert.equal(info.planCode, "pro")
    assert.equal(info.concurrency, 20)
    assert.equal(info.concurrencyFinite, true)
    assert.equal(info.balance, 1234)
    assert.equal(info.consumed, 5678)
    assert.equal(info.grants.length, 1)
  })
})

test("accountInfo：visits_count = -1 视为不限，按 novadesk 上界 1000", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/entitlement", () =>
      json({ success: true, data: { planCode: "max", benefits: [{ typeCode: "visits_count", quota: -1 }] } })],
    ["/cli-compat/account/points", () => json({ success: true, data: { account: {} } })],
  ])
  await withFetch(fn, async () => {
    const info = await _internal.accountInfo({ key: "meoo_ak_test_unlimited" })
    assert.equal(info.concurrency, 1000)
    assert.equal(info.concurrencyFinite, false)
  })
})

test("accountInfo：权益接口挂了优雅降级，不把卡片搞崩", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/entitlement", () => json({ error: "down" }, 500)],
    ["/cli-compat/account/points", () => json({ error: "down" }, 500)],
  ])
  await withFetch(fn, async () => {
    const info = await _internal.accountInfo({ key: "meoo_ak_test_down" })
    assert.equal(info.planCode, null)
    assert.equal(info.concurrency, 5) // 拿不到套餐时按 free 保守处理
    assert.equal(info.balance, 0)
    assert.equal(info.consumed, 0)
  })
})

/* --------------------------------------------------------- 项目 */

test("resolveProject：个人 AK 列项目，取第一个并缓存", async () => {
  const { fn, calls } = fakeFetch([
    ["/open/v1/projects", () => json({ projects: [{ url_id: "p-one", name: "甲" }, { url_id: "p-two", name: "乙" }] })],
  ])
  await withFetch(fn, async () => {
    const auth = { key: "meoo_ak_test_project", accountId: "u-project" }
    assert.equal(await _internal.resolveProject(auth), "p-one")
    // 第二次走缓存，不再请求
    assert.equal(await _internal.resolveProject(auth), "p-one")
    assert.equal(calls.filter((c) => c.url.includes("/open/v1/projects")).length, 1)
  })
})

test("resolveProject：账号没有项目时给出人话提示", async () => {
  const { fn } = fakeFetch([["/open/v1/projects", () => json({ projects: [] })]])
  await withFetch(fn, async () => {
    await assert.rejects(() => _internal.resolveProject({ key: "meoo_ak_test_noproj", accountId: "u-noproj" }), /还没有项目/)
  })
})

/* ------------------------------------------------------ 服务凭证 */

test("resolveServiceAk：从项目云服务环境取 AK；已开时不重复开通", async () => {
  const { fn, calls } = fakeFetch([
    ["/cloud/environment", () => json({ success: true, data: { enabled: true, meooProjectApiKey: "meoo_project_service_v1.from-env" } })],
  ])
  await withFetch(fn, async () => {
    const auth = { key: "meoo_ak_test_ak", accountId: "u-ak", projectId: "p-env" }
    const sak = await _internal.resolveServiceAk(auth)
    assert.equal(sak, "meoo_project_service_v1.from-env")
    // 没有触发开通
    assert.equal(calls.some((c) => /\/cloud$/.test(c.url) && c.init?.method === "POST"), false)
  })
})

test("resolveServiceAk：云服务未开时先开通再取", async () => {
  let envCalls = 0
  const { fn, calls } = fakeFetch([
    ["/cloud/environment", () => {
      envCalls++
      return envCalls === 1
        ? json({ success: true, data: { enabled: false } })
        : json({ success: true, data: { enabled: true, meooProjectApiKey: "meoo_project_service_v1.after-enable" } })
    }],
    [/\/cloud$/, () => json({ success: true, data: { id: 1 } })],
  ])
  await withFetch(fn, async () => {
    const auth = { key: "meoo_ak_test_enable", accountId: "u-enable", projectId: "p-enable" }
    const sak = await _internal.resolveServiceAk(auth)
    assert.equal(sak, "meoo_project_service_v1.after-enable")
    assert.equal(calls.some((c) => /\/cloud$/.test(c.url) && c.init?.method === "POST"), true)
  })
})

test("resolveServiceAk：项目 AK 账号直接用自己的 key", async () => {
  const { fn, calls } = fakeFetch([])
  await withFetch(fn, async () => {
    const sak = await _internal.resolveServiceAk({ type: "project", key: "meoo_project_service_v1.direct" })
    assert.equal(sak, "meoo_project_service_v1.direct")
    assert.equal(calls.length, 0)
  })
})

/* ------------------------------------------------- Agent 模型目录 */

test("agentCapabilities：capabilities 返回的模型原样采用（不硬编码）", async () => {
  const { fn } = fakeFetch([
    ["/agent/capabilities", () =>
      json({
        object: "agent_capabilities",
        models: [
          { id: "auto", name: "Auto" },
          { id: "moonshot/kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
          { id: "bigmodel/glm-5.4", name: "GLM-5.4" },
        ],
        speed_tiers: [{ id: "fast", name: "快速" }],
        defaults: { model: "auto", speed_tier: "standard" },
      })],
  ])
  await withFetch(fn, async () => {
    const auth = { key: "meoo_ak_test_caps", accountId: "u-caps", projectId: "p-caps" }
    const caps = await _internal.agentCapabilities(auth)
    assert.equal(caps.models.length, 3)
    assert.equal(caps.models[1].id, "moonshot/kimi-k3.1-pro")
    assert.equal(caps.defaults.model, "auto")
  })
})

/* --------------------------------------------------- Agent 协议转换 */

/** 造一段 Agent SSE 流。 */
function sseResponse(frames) {
  const body = frames.map((f) => `${f.event ? `event: ${f.event}\n` : ""}data: ${JSON.stringify(f.data)}\n\n`).join("")
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

function agentRoutes(frames, extra = []) {
  return [
    ["/agent/runs/", () => sseResponse(frames)],
    [/\/agent\/runs$/, () => json({ run_id: "run_1", status: "working", model: "moonshot/kimi-k3.1-pro" })],
    ...extra,
  ]
}

test("runAgent：把 message.delta 累积成文本，并统计积分", async () => {
  const { fn } = fakeFetch(
    agentRoutes([
      { event: "run.working", data: { status: "working" } },
      { event: "message.snapshot", data: { content: "" } },
      { event: "message.delta", data: { delta: "你" } },
      { event: "message.delta", data: { delta: "好" } },
      { event: "run.usage", data: { credits_used: "120" } },
      { event: "run.completed", data: { status: "completed" } },
    ])
  )
  await withFetch(fn, async () => {
    const auth = { key: "meoo_ak_test_run", accountId: "u-run", projectId: "p-run" }
    const deltas = []
    const r = await _internal.runAgent(auth, { message: "打个招呼", model: "moonshot/kimi-k3.1-pro", onDelta: (d) => deltas.push(d) })
    assert.equal(r.text, "你好")
    assert.deepEqual(deltas, ["你", "好"])
    assert.equal(r.credits, 120)
    assert.equal(r.runId, "run_1")
  })
})

test("runAgent：快照比分片更完整时补齐差额", async () => {
  const { fn } = fakeFetch(
    agentRoutes([
      { event: "message.delta", data: { delta: "你" } },
      { event: "message.snapshot", data: { content: "你好世界" } },
      { event: "run.completed", data: { status: "completed" } },
    ])
  )
  await withFetch(fn, async () => {
    const deltas = []
    const r = await _internal.runAgent(
      { key: "meoo_ak_test_snap", accountId: "u-snap", projectId: "p-snap" },
      { message: "x", onDelta: (d) => deltas.push(d) }
    )
    assert.equal(r.text, "你好世界")
    assert.deepEqual(deltas, ["你", "好世界"])
  })
})

test("runAgent：run.input_required 自动应答，不卡住整轮", async () => {
  let answered = null
  const { fn } = fakeFetch([
    ...agentRoutes([
      { event: "message.delta", data: { delta: "要确认" } },
      { event: "run.input_required", data: { request_id: "req_9" } },
      { event: "message.delta", data: { delta: "继续了" } },
      { event: "run.completed", data: { status: "completed" } },
    ]),
    [/\/agent\/action-responses$/, (_u, init) => {
      answered = JSON.parse(init.body)
      return json({ success: true })
    }],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.runAgent({ key: "meoo_ak_test_input", accountId: "u-input", projectId: "p-input" }, { message: "x" })
    assert.equal(r.text, "要确认继续了")
    assert.equal(answered.run_id, "run_1")
    assert.equal(answered.request_id, "req_9")
  })
})

test("runAgent：run.failed 且没有正文时抛错", async () => {
  const { fn } = fakeFetch(agentRoutes([{ event: "run.failed", data: { error: { message: "额度不足" } } }]))
  await withFetch(fn, async () => {
    await assert.rejects(
      () => _internal.runAgent({ key: "meoo_ak_test_fail", accountId: "u-fail", projectId: "p-fail" }, { message: "x" }),
      /额度不足/
    )
  })
})

/* ------------------------------------------------ 两个 provider */

test("插件的两个供应商 id 与各自模型来源分开", async () => {
  const ai = await MeooAIServicePlugin({ client: fakeClient() })
  const agent = await MeooAgentPlugin({ client: fakeClient() })
  assert.equal(ai.auth.provider, "meoo-ai")
  assert.equal(agent.auth.provider, "meoo-agent")
  assert.notEqual(ai.auth.provider, agent.auth.provider)
})

test("meoo-ai：网关 /models 决定模型列表", async () => {
  const hooks = await MeooAIServicePlugin({ client: fakeClient() })
  const { fn } = fakeFetch([
    ["api.meoo.host", () => json({ models: ["qwen3.8-flash", "qwen3-vl-plus", "qwen-image-2.0"] })],
  ])
  await withFetch(fn, async () => {
    const out = await hooks.provider.models({ models: {} }, {
      auth: { type: "project", key: "meoo_project_service_v1.models" },
    })
    assert.deepEqual(Object.keys(out).sort(), ["qwen-image-2.0", "qwen3-vl-plus", "qwen3.8-flash"])
    assert.equal(out["qwen3-vl-plus"].attachment, true)
  })
})

test("meoo-agent：capabilities 决定模型列表，且带三档变体", async () => {
  const hooks = await MeooAgentPlugin({ client: fakeClient() })
  const { fn } = fakeFetch([
    ["/agent/capabilities", () =>
      json({ models: [{ id: "auto", name: "Auto" }, { id: "moonshot/kimi-k3.1-pro", name: "Kimi K3.1 Pro" }] })],
  ])
  await withFetch(fn, async () => {
    const out = await hooks.provider.models({ models: {} }, {
      auth: { key: "meoo_ak_test_agentmodels", accountId: "u-am", projectId: "p-am" },
    })
    assert.deepEqual(Object.keys(out).sort(), ["auto", "moonshot/kimi-k3.1-pro"])
    assert.deepEqual(Object.keys(out["auto"].variants).sort(), ["deep", "fast", "standard"])
  })
})

test("meoo-agent：chat completions 被改写成一次 Agent Run，流式拼回 SSE", async () => {
  const hooks = await MeooAgentPlugin({ client: fakeClient() })
  const { fn, calls } = fakeFetch(
    agentRoutes([
      { event: "message.delta", data: { delta: "答" } },
      { event: "message.delta", data: { delta: "案" } },
      { event: "run.completed", data: { status: "completed" } },
    ])
  )
  await withFetch(fn, async () => {
    const loader = await hooks.auth.loader(async () => ({ key: "meoo_ak_test_loader", accountId: "u-loader", projectId: "p-loader" }))
    const res = await loader.fetch("https://meoo.com/open/v1/projects/p-loader/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "moonshot/kimi-k3.1-pro@fast", stream: true, messages: [{ role: "user", content: "问" }] }),
    })
    const text = await res.text()
    assert.ok(text.includes('"content":"答"'))
    assert.ok(text.includes('"content":"案"'))
    assert.ok(text.includes("[DONE]"))
    // 确实改写成了 Run 请求
    const runCall = calls.find((c) => /\/agent\/runs$/.test(c.url))
    assert.ok(runCall)
    const body = JSON.parse(runCall.init.body)
    assert.equal(body.model, "moonshot/kimi-k3.1-pro")
    assert.equal(body.speed_tier, "fast")
    assert.equal(body.message, "问")
  })
})

test("meoo-agent：非流式请求返回标准 chat.completion 对象", async () => {
  const hooks = await MeooAgentPlugin({ client: fakeClient() })
  const { fn } = fakeFetch(
    agentRoutes([
      { event: "message.delta", data: { delta: "OK" } },
      { event: "run.usage", data: { credits_used: "362" } },
      { event: "run.completed", data: { status: "completed" } },
    ])
  )
  await withFetch(fn, async () => {
    const loader = await hooks.auth.loader(async () => ({ key: "meoo_ak_test_json", accountId: "u-json", projectId: "p-json" }))
    const res = await loader.fetch("https://meoo.com/open/v1/projects/p-json/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "说 OK" }] }),
    })
    const body = await res.json()
    assert.equal(body.object, "chat.completion")
    assert.equal(body.choices[0].message.content, "OK")
    assert.equal(body.choices[0].finish_reason, "stop")
    assert.equal(body.meoo.credits_used, 362)
  })
})

test("meoo-agent：非对话请求原样放行，不触发 Run", async () => {
  const hooks = await MeooAgentPlugin({ client: fakeClient() })
  const { fn, calls } = fakeFetch([["/models", () => json({ models: [] })]])
  await withFetch(fn, async () => {
    const loader = await hooks.auth.loader(async () => ({ key: "meoo_ak_test_pass", accountId: "u-pass", projectId: "p-pass" }))
    await loader.fetch("https://meoo.com/open/v1/projects/p-pass/models", { method: "GET" })
    assert.equal(calls.some((c) => /\/agent\/runs$/.test(c.url)), false)
  })
})

test("登录方式：用 password prompt 问密钥（api 方式的 authorize 只收问题回答）", async () => {
  const hooks = await MeooAIServicePlugin({ client: fakeClient() })
  const method = hooks.auth.methods[0]

  // 必须声明 password prompt，否则 novadesk 传给 authorize 的 inputs 为空
  assert.equal(method.type, "api")
  assert.ok(Array.isArray(method.prompts), "api 方式必须声明 prompts")
  assert.equal(method.prompts[0].type, "password")
  assert.equal(method.prompts[0].key, "token")

  const bad = await method.authorize({ token: "meoo_project_service_v1.wrong" })
  assert.equal(bad.type, "failed")
  assert.match(bad.error, /meoo_ak_/)

  const empty = await method.authorize({ token: "" })
  assert.equal(empty.type, "failed")
  assert.match(empty.error, /请填写/)

  // 回归：没有 prompts 时 novadesk 传空 inputs，绝不能报「请填写」以外的谜语
  const noInput = await method.authorize(undefined)
  assert.equal(noInput.type, "failed")
  assert.match(noInput.error, /请填写/)

  const { fn } = fakeFetch([
    ["/cli-compat/account/identity", () => json({ success: true, data: { name: "飞小RAN", openid: "mou_x", user_id: "3820" } })],
  ])
  await withFetch(fn, async () => {
    const ok = await method.authorize({ token: "meoo_ak_test_ok" })
    assert.equal(ok.type, "success")
    assert.equal(ok.key, "meoo_ak_test_ok")
    assert.equal(ok.accountId, "mou_x")
    assert.equal(ok.metadata.name, "飞小RAN")
  })
})

// ------------------------------------------------- 每日签到

test("checkin：今天已发每日积分 → done，带金额", async () => {
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  const { fn } = fakeFetch([
    ["/cli-compat/account/points", () => json({
      success: true,
      data: {
        account: { availableBalance: 6834 },
        activeGrants: [{
          sourceType: "DAILY_LOGIN",
          sourceTypeName: "登录赠送积分",
          totalInitialAmount: 8000,
          totalRemainingAmount: 6834,
          grantDetails: [{ remainingAmount: 2000, effectiveDate: `${today}T18:38:44.288`, expiresDate: "2026-12-10T23:59:59" }],
        }],
      },
    })],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.dailyCheckin(async () => ({ key: "meoo_ak_test_ci" }))
    assert.equal(r.outcome, "done")
    assert.equal(r.credit, 2000)
    assert.match(r.message, /已发放/)
  })
})

test("checkin：今天还没发 → inactive，并说明 Meoo 没有主动签到接口", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/points", () => json({
      success: true,
      data: {
        account: { availableBalance: 4834 },
        activeGrants: [{
          sourceType: "DAILY_LOGIN",
          grantDetails: [{ remainingAmount: 2000, effectiveDate: "2026-01-01T00:00:00" }],
        }],
      },
    })],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.dailyCheckin(async () => ({ key: "meoo_ak_test_ci2" }))
    assert.equal(r.outcome, "inactive")
    assert.match(r.message, /meoo\.com/)
  })
})

test("checkin：没有 DAILY_LOGIN 批次也返回 inactive，不报错", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/points", () => json({ success: true, data: { account: {}, activeGrants: [] } })],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.dailyCheckin(async () => ({ key: "meoo_ak_test_ci3" }))
    assert.equal(r.outcome, "inactive")
  })
})

test("checkin：两个供应商都挂了 auth.checkin", async () => {
  const ai = await MeooAIServicePlugin({ client: fakeClient() })
  const agent = await MeooAgentPlugin({ client: fakeClient() })
  assert.equal(typeof ai.auth.checkin, "function")
  assert.equal(typeof agent.auth.checkin, "function")
})

test("checkin：带 Cookie 时真正调签到接口，领到积分返回 claimed", async () => {
  const { fn, calls } = fakeFetch([
    ["/cli-compat/account/points", () => json({ success: true, data: { account: {}, activeGrants: [] } })],
    ["/api/mc/entitlement/init", () => json({ success: true, data: { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 2000 } })],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.dailyCheckin(async () => ({ key: "meoo_ak_test_cookie", metadata: { cookie: "session=abc" } }))
    assert.equal(r.outcome, "claimed")
    assert.equal(r.credit, 2000)
    const hit = calls.find((c) => c.url.includes("/api/mc/entitlement/init"))
    assert.ok(hit)
    assert.equal(hit.init.headers.cookie, "session=abc")
  })
})

test("checkin：Cookie 有效但今天已领 → done", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/points", () => json({ success: true, data: { account: {}, activeGrants: [] } })],
    ["/api/mc/entitlement/init", () => json({ success: true, data: { initialized: true, dailyLoginGranted: false, dailyLoginSkipReason: "ALREADY_GRANTED_TODAY" } })],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.dailyCheckin(async () => ({ key: "meoo_ak_test_cookie2", metadata: { cookie: "session=abc" } }))
    assert.equal(r.outcome, "done")
  })
})

test("checkin：签到接口拒绝时返回 failed 并带上原因", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/points", () => json({ success: true, data: { account: {}, activeGrants: [] } })],
    ["/api/mc/entitlement/init", () => json({ success: false, error: { message: "API_KEY_ROUTE_FORBIDDEN" } }, 403)],
  ])
  await withFetch(fn, async () => {
    const r = await _internal.dailyCheckin(async () => ({ key: "meoo_ak_test_cookie3", metadata: { cookie: "bad" } }))
    assert.equal(r.outcome, "failed")
  })
})

// ------------------------------------------------- 积分类型窗口

test("creditWindows：按 sourceType 分开，各自给出真实发放量与剩余量", () => {
  const windows = _internal.creditWindows({
    grants: [
      {
        sourceType: "DAILY_LOGIN",
        sourceTypeName: "登录赠送积分",
        totalInitialAmount: 8000,
        totalRemainingAmount: 6834,
        grantDetails: [{ remainingAmount: 2000, expiresDate: "2026-12-07T23:59:59" }],
      },
      {
        sourceType: "SUBSCRIPTION",
        sourceTypeName: "订阅会员积分",
        totalInitialAmount: 15000,
        totalRemainingAmount: 3000,
        grantDetails: [],
      },
      {
        sourceType: "INVITE",
        sourceTypeName: "邀请奖励",
        totalInitialAmount: 500,
        totalRemainingAmount: 500,
        grantDetails: [],
      },
    ],
  })
  assert.equal(windows.length, 3)
  assert.deepEqual(windows.map((w) => w.name), ["登录赠送积分", "订阅会员积分", "邀请奖励"])
  assert.deepEqual(windows.map((w) => [w.limit, w.amount]), [[8000, 1166], [15000, 12000], [500, 0]])
  assert.equal(windows[0].display, "剩 6,834 / 8,000")
  assert.equal(windows[0].runsOutAt, "2026-12-07")
})

test("creditWindows：已耗尽的批次跳过；无 grants 时返回空数组", () => {
  assert.deepEqual(
    _internal.creditWindows({ grants: [{ sourceType: "X", totalInitialAmount: 0, totalRemainingAmount: 0 }] }),
    []
  )
  assert.deepEqual(_internal.creditWindows({}), [])
  assert.deepEqual(_internal.creditWindows(null), [])
})

test("accountInfo：把 totalGranted / totalConsumed 一并给出", async () => {
  const { fn } = fakeFetch([
    ["/cli-compat/account/entitlement", () => json({ success: true, data: { planCode: "free", benefits: [] } })],
    ["/cli-compat/account/points", () => json({
      success: true,
      data: {
        account: { availableBalance: 6834, totalGranted: 17000, totalConsumed: 10166, frozenBalance: 0 },
        activeGrants: [],
      },
    })],
  ])
  await withFetch(fn, async () => {
    const info = await _internal.accountInfo({ key: "{{SECRET_gp5t2t2y}}", accountId: "u-sum" })
    assert.equal(info.balance, 6834)
    assert.equal(info.granted, 17000)
    assert.equal(info.consumed, 10166)
  })
})

// ------------------------------------------------- Cookie 续期

test("mergeCookieHeader：同名覆盖、新的追加，丢掉属性", () => {
  const merged = _internal.mergeCookieHeader(
    "a=1; b=2; login_ticket=old",
    ["login_ticket=new; Path=/; HttpOnly; Max-Age=2592000", "c=3; Path=/"]
  )
  assert.equal(merged, "a=1; b=2; login_ticket=new; c=3")
})

test("checkin：服务端刷新 Cookie 时自动存回账号记录", async () => {
  const saved = []
  const client = { auth: { set: async (a) => saved.push(a) } }
  const real = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.includes("/cli-compat/account/points")) {
      return new Response(JSON.stringify({ success: true, data: { account: {}, activeGrants: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    if (u.includes("/api/mc/entitlement/init")) {
      const h = new Headers({ "content-type": "application/json" })
      h.append("set-cookie", "login_ticket=fresh; Path=/; HttpOnly")
      return new Response(JSON.stringify({ success: true, data: { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 2000 } }), {
        status: 200,
        headers: h,
      })
    }
    throw new Error(`未准备：${u}`)
  }
  try {
    const r = await _internal.dailyCheckin(
      async () => ({ key: "meoo_ak_test_refresh", accountId: "u-refresh", metadata: { cookie: "login_ticket=old; a=1" } }),
      client
    )
    assert.equal(r.outcome, "claimed")
    assert.equal(saved.length, 1)
    assert.match(saved[0].metadata.cookie, /login_ticket=fresh/)
    assert.match(saved[0].metadata.cookie, /a=1/)
  } finally {
    globalThis.fetch = real
  }
})

test("checkin：没有 Set-Cookie 时不写账号记录", async () => {
  const saved = []
  const client = { auth: { set: async (a) => saved.push(a) } }
  const real = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.includes("/cli-compat/account/points")) {
      return new Response(JSON.stringify({ success: true, data: { account: {}, activeGrants: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    return new Response(JSON.stringify({ success: true, data: { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 2000 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }
  try {
    const r = await _internal.dailyCheckin(
      async () => ({ key: "meoo_ak_test_noref", accountId: "u-noref", metadata: { cookie: "t=1" } }),
      client
    )
    assert.equal(r.outcome, "claimed")
    assert.equal(saved.length, 0)
  } finally {
    globalThis.fetch = real
  }
})
