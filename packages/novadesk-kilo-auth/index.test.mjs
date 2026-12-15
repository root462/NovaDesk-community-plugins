import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import kiloPlugin, { __internals } from "./index.mjs"

const {
  newSessionId,
  realSession,
  sessionId,
  kiloClientHeaders,
  ownRequest,
  tokenExpiry,
  normalizeProjectId,
  getKiloProjectId,
  getMachineId,
  KILO_VERSION,
  EDITOR_NAME,
  GATEWAY,
  WORK_DIR_HEADER,
  NOVADESK_ONLY,
  byokAvailable,
  kiloFetch,
  edgeDenied,
} = __internals

const originalFetch = globalThis.fetch
const originalMachineId = process.env.KILO_MACHINE_ID

// 真实 Kilo CLI 在一次网关对话请求上发的客户端标识
// （Kilo-Org/kilocode 的 packages/opencode/src/session/llm/request.ts
//   与 packages/kilo-gateway/src/{headers,provider}.ts）
const KILO_CLIENT_HEADERS = [
  "user-agent",
  "http-referer",
  "x-title",
  "x-kilocode-editorname",
  "x-kilocode-machineid",
  "x-kilocode-mode",
  "x-kilocode-taskid",
  "x-session-affinity",
  "x-session-id",
]

/** 造一个带指定 exp 的 JWT，用于验证过期时间读取 */
function jwt(exp) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ exp })}.sig`
}

test.afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalMachineId === undefined) delete process.env.KILO_MACHINE_ID
  else process.env.KILO_MACHINE_ID = originalMachineId
})

test("exports a NovaDesk plugin with Kilo auth and provider hooks", async () => {
  const hooks = await kiloPlugin({})
  assert.equal(hooks.auth.provider, "kilo")
  assert.equal(hooks.auth.methods[0].type, "oauth")
  assert.equal(hooks.provider.id, "kilo")
  assert.equal(typeof hooks.auth.loader, "function")
  assert.equal(typeof hooks.auth.usage, "function")
  assert.equal(typeof hooks["chat.headers"], "function")
})

test("declares static GPT models before sign-in", async () => {
  const hooks = await kiloPlugin({})
  const config = {}
  await hooks.config(config)
  assert.deepEqual(Object.keys(config.provider), ["kilo"])
  assert.ok(config.provider.kilo.models["openai/gpt-5.3-codex"])
})

test("a previous config cannot drop the static models", async () => {
  const hooks = await kiloPlugin({})
  const config = { provider: { kilo: { models: { "openai/gpt-live": { id: "openai/gpt-live" } } } } }
  await hooks.config(config)
  assert.ok(config.provider.kilo.models["openai/gpt-live"], "上一次目录里的模型要保留")
  assert.ok(config.provider.kilo.models["openai/gpt-5.3-codex"], "静态兜底模型不能被覆盖掉")
})

test("uses the gateway the real client defaults to", () => {
  // resolveKiloOpenRouterBaseUrl 只在 token 里带自定义 URL 时才改写成
  // /api/openrouter；device-auth token 不带，所以是 ai-gateway.kilo.ai/api/v1
  assert.equal(GATEWAY, "https://ai-gateway.kilo.ai/api/v1")
})

test("maps Kilo's public model catalog", async () => {
  globalThis.fetch = async (input) => {
    assert.equal(String(input), `${GATEWAY}/models`)
    return new Response(JSON.stringify({
      data: [{
        id: "openai/gpt-test",
        name: "OpenAI: GPT Test",
        context_length: 1000,
        top_provider: { max_completion_tokens: 100 },
        supported_parameters: ["reasoning", "reasoning_effort", "tools"],
        architecture: { input_modalities: ["text"], output_modalities: ["text"] },
        pricing: { prompt: "0", completion: "0" },
        hasUserByokAvailable: true,
      }],
    }), { status: 200, headers: { "content-type": "application/json" } })
  }
  const hooks = await kiloPlugin({})
  const catalog = await hooks.provider.models({}, { auth: { type: "oauth", access: "t" } })
  assert.equal(catalog["openai/gpt-test"].name, "OpenAI: GPT Test")
  assert.ok(catalog["openai/gpt-5.3-codex"])
})

test("takes max output from top_provider, where Kilo keeps it", async () => {
  // Kilo 顶层的 max_completion_tokens 是 null，真值在 top_provider 下
  globalThis.fetch = async () =>
    new Response(JSON.stringify({
      data: [
        {
          id: "openai/gpt-6.1-sol",
          name: "Sol",
          context_length: 1050000,
          max_completion_tokens: null,
          top_provider: { max_completion_tokens: 128000 },
          supported_parameters: ["reasoning", "reasoning_effort", "temperature"],
          architecture: { input_modalities: ["text", "image", "pdf"] },
          pricing: {},
          hasUserByokAvailable: true,
        },
        {
          id: "openai/gpt-old",
          name: "Old",
          context_length: 128000,
          max_completion_tokens: 4096,
          supported_parameters: ["max_tokens"],
          architecture: { input_modalities: ["text"] },
          pricing: {},
          hasUserByokAvailable: true,
        },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } })
  const hooks = await kiloPlugin({})
  const cat = await hooks.provider.models({}, { auth: { type: "oauth", access: "t" } })
  assert.equal(cat["openai/gpt-6.1-sol"].output, 128000, "顶层是 null 时要读 top_provider")
  assert.equal(cat["openai/gpt-6.1-sol"].context, 1050000)
  assert.equal(cat["openai/gpt-old"].output, 4096, "顶层有值时用它")
})

test("reads reasoning and temperature from the upstream's parameters", async () => {
  // gpt-4o 名字里有 gpt，但 Kilo 的 supported_parameters 里没有 reasoning，
  // 发了会被上游拒绝：Unsupported parameter: 'reasoning.effort'
  globalThis.fetch = async () =>
    new Response(JSON.stringify({
      data: [
        {
          id: "openai/gpt-4o-2024-11-20",
          name: "GPT-4o",
          context_length: 128000,
          top_provider: { max_completion_tokens: 16384 },
          supported_parameters: ["max_tokens", "temperature", "top_p", "tools"],
          architecture: { input_modalities: ["text", "image", "pdf"] },
          pricing: {},
          hasUserByokAvailable: true,
        },
        {
          id: "openai/gpt-6.1-sol",
          name: "Sol",
          context_length: 1050000,
          top_provider: { max_completion_tokens: 128000 },
          supported_parameters: ["reasoning", "reasoning_effort", "tools"],
          architecture: { input_modalities: ["text", "image", "pdf"] },
          pricing: {},
          hasUserByokAvailable: true,
        },
        {
          id: "openai/no-params",
          name: "No Params",
          context_length: 1000,
          architecture: {},
          pricing: {},
          hasUserByokAvailable: true,
        },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } })
  const hooks = await kiloPlugin({})
  const cat = await hooks.provider.models({}, { auth: { type: "oauth", access: "t" } })

  const fourO = cat["openai/gpt-4o-2024-11-20"]
  assert.equal(fourO.capabilities.reasoning, false, "gpt-4o 不是 reasoning 模型，不能按名字猜")
  assert.equal(fourO.capabilities.temperature, true)

  const sol = cat["openai/gpt-6.1-sol"]
  assert.equal(sol.capabilities.reasoning, true)
  assert.equal(sol.capabilities.temperature, false, "上游没列 temperature 就是不支持")

  const bare = cat["openai/no-params"]
  assert.equal(bare.capabilities.reasoning, false)
  assert.equal(bare.capabilities.temperature, false)
})

test("leaves out models the subscription doesn't serve", async () => {
  const data = [
    { id: "openai/gpt-6.1-sol", name: "Sol", hasUserByokAvailable: true, architecture: {}, pricing: {} },
    { id: "openai/gpt-6.1-sol-pro", name: "Sol Pro", hasUserByokAvailable: false, architecture: {}, pricing: {} },
    { id: "openai/gpt-chat-latest", name: "Chat Latest", hasUserByokAvailable: false, architecture: {}, pricing: {} },
    { id: "anthropic/claude-opus-5.5", name: "Opus", hasUserByokAvailable: false, architecture: {}, pricing: {} },
  ]
  let sentAuth
  globalThis.fetch = async (_input, init = {}) => {
    sentAuth = new Headers(init.headers).get("authorization")
    return new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } })
  }
  const auth = { type: "oauth", access: "kilo-token" }

  // 默认只列订阅能用的
  const on = await kiloPlugin({})
  const kept = await on.provider.models({}, { auth })
  assert.equal(sentAuth, "Bearer kilo-token", "目录请求要带上 token，否则拿不到 hasUserByokAvailable")
  assert.ok(kept["openai/gpt-6.1-sol"])
  assert.equal(kept["openai/gpt-6.1-sol-pro"], undefined, "-pro 只能用 Kilo credits，不该出现")
  assert.equal(kept["openai/gpt-chat-latest"], undefined)
  assert.equal(kept["anthropic/claude-opus-5.5"], undefined)

  // 选项关掉后全部列出
  const off = await kiloPlugin({ novadesk: { option: () => false } })
  const all = await off.provider.models({}, { auth })
  assert.ok(all["openai/gpt-6.1-sol-pro"])
  assert.ok(all["openai/gpt-chat-latest"])
  assert.ok(all["anthropic/claude-opus-5.5"])

  // 未登录时不滤：匿名目录里没有 hasUserByokAvailable，滤了就什么都不剩
  const anon = await on.provider.models({}, {})
  assert.ok(anon["openai/gpt-6.1-sol-pro"], "没有 token 时不过滤")

  // 开关声明给 novadesk，让它知道这个选项会改模型列表
  const opt = on.auth.options.find((o) => o.key === "byok-only")
  assert.equal(opt.default, true)
  assert.equal(opt.filtersModels, true)
})

test("reads the option lazily, after the hooks are registered", async () => {
  // 插件函数在 hooks 数组填完之前就执行，此时读选项拿到的是 false。
  // 所以选项必须在 models() 里读，不能在插件函数体里读。
  let asked = 0
  const option = () => {
    asked += 1
    return true
  }
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } })
  const hooks = await kiloPlugin({ novadesk: { option } })
  assert.equal(asked, 0, "插件函数执行时不该读选项")
  await hooks.provider.models({}, { auth: { type: "oauth", access: "t" } })
  assert.ok(asked > 0, "models() 里才读")
})

test("reads the byok flag as on unless it is explicitly off", () => {
  assert.equal(byokAvailable({ hasUserByokAvailable: true }), true)
  assert.equal(byokAvailable({ hasUserByokAvailable: false }), false)
  assert.equal(byokAvailable({}), false, "字段缺失按不可用处理")
  assert.equal(byokAvailable(undefined), false)
})

test("returns device authorization and polls until approval", async () => {
  let polls = 0
  const token = jwt(1951496961)
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    if (url.endsWith("/api/device-auth/codes")) {
      assert.equal(init.method, "POST")
      return new Response(JSON.stringify({ code: "ABC", user_code: "WXYZ-1234", verificationUrl: "https://app.kilo.ai/device-auth?code=WXYZ-1234", expiresIn: 30 }), { status: 200 })
    }
    if (url === "https://api.kilo.ai/api/profile") {
      return new Response(JSON.stringify({ user: { email: "user@example.com" } }), { status: 200 })
    }
    assert.equal(url, "https://api.kilo.ai/api/device-auth/codes/ABC")
    polls += 1
    if (polls === 1) return new Response(null, { status: 202 })
    return new Response(JSON.stringify({ status: "approved", token, userEmail: "user@example.com" }), { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const flow = await hooks.auth.methods[0].authorize()
  assert.equal(flow.url, "https://app.kilo.ai/device-auth?code=WXYZ-1234")
  // 提示里给用户输入的必须是 user_code，轮询用的 code 不能露出去
  assert.match(flow.instructions, /WXYZ-1234/)
  assert.ok(!flow.instructions.includes("code: ABC"), "不能把轮询用的 code 当成用户要输入的码")
  const result = await flow.callback()
  assert.equal(result.type, "success")
  assert.equal(result.provider, "kilo")
  assert.equal(result.access, token)
  assert.equal(result.accountId, "user@example.com")
  // 过期时间取 token 自己的 exp，不是写死的一年
  assert.equal(result.expires, 1951496961 * 1000)
})

test("sends the Kilo CLI client identity upstream", async () => {
  let seen
  globalThis.fetch = async (input, init = {}) => {
    seen = { input: String(input), headers: new Headers(init.headers) }
    return new Response("ok", { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const loaded = await hooks.auth.loader(async () => ({ type: "oauth", access: "secret-token", accountId: "user@example.com" }))
  assert.equal(loaded.baseURL, GATEWAY)
  assert.equal(loaded.apiKey, "secret-token")
  await loaded.fetch(`${GATEWAY}/responses`, { method: "POST" })
  assert.equal(seen.headers.get("authorization"), "Bearer secret-token")
  assert.equal(seen.headers.get("user-agent"), `Kilo-Code/${KILO_VERSION}`)
  assert.equal(seen.headers.get("http-referer"), "https://kilocode.ai")
  assert.equal(seen.headers.get("x-title"), "Kilo Code")
  assert.equal(seen.headers.get("x-kilocode-editorname"), EDITOR_NAME)
  // novadesk 自己的标识不能泄漏给上游
  assert.equal(seen.headers.get("x-novadesk-conversation"), null)
  assert.equal(seen.headers.get("x-novadesk-effort"), null)
  // 个人账户没有组织，真实客户端同样不发这个头
  assert.equal(seen.headers.get("x-kilocode-organizationid"), null)
})

test("overrides a relay User-Agent novadesk left on the request", async () => {
  let seen
  globalThis.fetch = async (input, init = {}) => {
    seen = new Headers(init.headers)
    return new Response("ok", { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const loaded = await hooks.auth.loader(async () => ({ type: "oauth", access: "secret-token" }))
  await loaded.fetch(`${GATEWAY}/responses`, {
    method: "POST",
    headers: { "User-Agent": "novadesk/0.1.3699", "x-api-key": "placeholder", "x-goog-api-key": "placeholder" },
  })
  assert.equal(seen.get("user-agent"), `Kilo-Code/${KILO_VERSION}`, "中转方的 UA 必须被覆盖掉")
  assert.equal(seen.get("x-api-key"), null, "宿主的占位凭据不能带到上游")
  assert.equal(seen.get("x-goog-api-key"), null)
})

test("drops every novadesk-only header before the vendor", async () => {
  let seen
  globalThis.fetch = async (input, init = {}) => {
    seen = new Headers(init.headers)
    return new Response("ok", { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const loaded = await hooks.auth.loader(async () => ({ type: "oauth", access: "secret-token" }))
  const given = {}
  for (const name of NOVADESK_ONLY) given[name] = "leak"
  given["x-novadesk-work-dir"] = encodeURIComponent(os.tmpdir())
  await loaded.fetch(`${GATEWAY}/responses`, { method: "POST", headers: given })
  for (const name of NOVADESK_ONLY) {
    assert.equal(seen.get(name), null, `${name} 不能到达上游`)
  }
})

test("keeps the session headers chat.headers wrote", async () => {
  let seen
  globalThis.fetch = async (input, init = {}) => {
    seen = new Headers(init.headers)
    return new Response("ok", { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const out = { headers: {} }
  hooks["chat.headers"]({ sessionID: "conversation-1", agent: "build" }, out)
  const loaded = await hooks.auth.loader(async () => ({ type: "oauth", access: "secret-token" }))
  await loaded.fetch(`${GATEWAY}/responses`, { method: "POST", headers: out.headers })
  for (const name of KILO_CLIENT_HEADERS) {
    assert.ok(seen.get(name), `缺少 ${name}`)
  }
  const task = seen.get("x-kilocode-taskid")
  assert.equal(seen.get("x-session-affinity"), task)
  assert.equal(seen.get("x-session-id"), task)
  // 真实客户端发的是 agent 名，不是固定值
  assert.equal(seen.get("x-kilocode-mode"), "build")
})

test("takes the mode from the agent name the way the real client does", () => {
  const hooks = { "chat.headers": null }
  return kiloPlugin({}).then((h) => {
    hooks["chat.headers"] = h["chat.headers"]
    for (const [agent, want] of [["Build", "build"], ["PLAN", "plan"], ["code", "code"]]) {
      const out = { headers: {} }
      hooks["chat.headers"]({ sessionID: "s", agent }, out)
      assert.equal(out.headers["x-kilocode-mode"], want)
    }
    const none = { headers: {} }
    hooks["chat.headers"]({ sessionID: "s" }, none)
    assert.equal("x-kilocode-mode" in none.headers, false, "没有 agent 名就不发这个头")
  })
})

test("别的插件的请求上不写 Kilo 身份头", async () => {
  const hooks = await kiloPlugin({})
  const hook = hooks["chat.headers"]
  // novadesk 的宿主按「有没有 chat.headers 钩子」筛选插件，不按 provider 筛选
  // （internal/plugin/host.js 的 said），所以别的插件的请求也会走到这里。
  // 不认领就会把 Kilo 的身份头写到别人的请求上。
  const foreign = [
    { message: { model: { providerID: "factory", modelID: "claude-sonnet-5-5" } } },
    { provider: { source: "custom", info: { id: "factory" } } },
    { model: { providerID: "opencode-factory-auth" } },
    { message: { model: { providerID: "factory" } }, provider: { info: { id: "factory" } } },
  ]
  for (const f of foreign) {
    const out = { headers: {} }
    hook({ sessionID: "s", agent: "build", ...f }, out)
    assert.deepEqual(out.headers, {}, `别人的请求上不能出现 Kilo 的头：${JSON.stringify(f)}`)
  }
})

test("自己的 provider 两种 id 都认", async () => {
  const hooks = await kiloPlugin({})
  // novadesk 的 PluginID 在 kilo 被内置订阅占用时把它改写成 kilo-plugin
  for (const id of ["kilo", "kilo-plugin"]) {
    const out = { headers: {} }
    hooks["chat.headers"](
      { sessionID: "s", agent: "build", message: { model: { providerID: id, modelID: "openai/gpt-5.3-codex" } } },
      out,
    )
    for (const name of KILO_CLIENT_HEADERS) {
      const key = Object.keys(out.headers).find((k) => k.toLowerCase() === name)
      assert.ok(key, `${id} 的请求缺少 ${name}`)
    }
  }
})

test("认不出 provider 时仍写身份头", async () => {
  const hooks = await kiloPlugin({})
  const out = { headers: {} }
  hooks["chat.headers"]({ sessionID: "s", agent: "build" }, out)
  assert.ok(out.headers["X-KILOCODE-TASKID"], "宿主没给 provider 信息时不能把自己的头也丢掉")
})

test("ownRequest 只认自己的 provider", () => {
  assert.equal(ownRequest({ message: { model: { providerID: "kilo-plugin" } } }), true)
  assert.equal(ownRequest({ provider: { info: { id: "kilo" } } }), true)
  assert.equal(ownRequest({ model: { providerID: "factory" } }), false)
  assert.equal(ownRequest({ message: { model: { providerID: "kilocode" } } }), false)
  assert.equal(ownRequest({ message: { model: { providerID: "" } } }), true)
  assert.equal(ownRequest({}), true)
  assert.equal(ownRequest(undefined), true)
})

test("one conversation keeps one session id across turns", async () => {
  const hooks = await kiloPlugin({})
  const first = { headers: {} }
  const second = { headers: {} }
  const other = { headers: {} }
  hooks["chat.headers"]({ sessionID: "conversation-1" }, first)
  hooks["chat.headers"]({ sessionID: "conversation-1" }, second)
  hooks["chat.headers"]({ sessionID: "conversation-2" }, other)
  assert.equal(first.headers["X-KILOCODE-TASKID"], second.headers["X-KILOCODE-TASKID"], "同一会话要复用 id，否则 prompt 缓存全丢")
  assert.notEqual(first.headers["X-KILOCODE-TASKID"], other.headers["X-KILOCODE-TASKID"])
  assert.ok(realSession(first.headers["X-KILOCODE-TASKID"]))
})

test("makes session ids of OpenCode's shape", () => {
  const id = newSessionId()
  assert.match(id, /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/)
  assert.ok(realSession(id), "生成的 id 要能通过上游的形状校验")
  // 低 12 位取反后对应同毫秒计数，OpenCode 的校验要求它小于 16
  const low = Number.parseInt(id.slice(13, 16), 16)
  assert.ok(0xfff - low < 16)
})

test("passes through a session id that is already OpenCode's", () => {
  const id = newSessionId()
  assert.equal(sessionId(id), id)
  assert.equal(realSession("ses_not-hex"), false)
  assert.equal(realSession("openai/gpt-5.3-codex"), false)
  assert.equal(realSession(undefined), false)
})

test("makes a fresh id when there is no conversation", () => {
  const a = sessionId("")
  const b = sessionId("")
  assert.ok(realSession(a))
  assert.ok(realSession(b))
  assert.notEqual(a, b)
})

test("client headers carry no session when none is given", () => {
  const headers = kiloClientHeaders()
  assert.equal(headers["User-Agent"], `Kilo-Code/${KILO_VERSION}`)
  assert.equal(headers["X-KILOCODE-EDITORNAME"], EDITOR_NAME)
  assert.ok(headers["X-KILOCODE-MACHINEID"], "机器 id 是安装标识，每次都要带")
  for (const name of ["x-kilocode-mode", "X-KILOCODE-TASKID", "x-session-affinity", "X-Session-Id"]) {
    assert.equal(name in headers, false, `${name} 不该在无会话时出现`)
  }
})

test("machine id is one stable installation id, not a hardware fingerprint", async () => {
  // getMachineId 按真实客户端那样在进程内缓存，所以要拿一份全新的模块实例
  // 才能验证 KILO_MACHINE_ID 覆盖
  process.env.KILO_MACHINE_ID = "fixed-machine-id"
  const fresh = await import("./index.mjs?machine-id-override")
  assert.equal(fresh.__internals.getMachineId(), "fixed-machine-id")
  assert.equal(fresh.__internals.kiloClientHeaders()["X-KILOCODE-MACHINEID"], "fixed-machine-id")

  // 没有覆盖时是一个持久化的随机 UUID，同一进程内稳定
  delete process.env.KILO_MACHINE_ID
  const plain = await import("./index.mjs?machine-id-plain")
  const id = plain.__internals.getMachineId()
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  assert.equal(plain.__internals.getMachineId(), id, "同一个进程内要稳定")
  assert.equal(plain.__internals.kiloClientHeaders()["X-KILOCODE-MACHINEID"], id)
})

test("normalizes a project id the way the real client does", () => {
  assert.equal(normalizeProjectId("https://github.com/owner/repo.git"), "repo")
  assert.equal(normalizeProjectId("git@github.com:owner/repo.git"), "repo")
  assert.equal(normalizeProjectId("https://gitlab.xaminim.com/group/sub/proj"), "proj")
  assert.equal(normalizeProjectId("plain-name"), "plain-name")
  assert.equal(normalizeProjectId(`  spaced  `), "spaced")
  assert.equal(normalizeProjectId("x".repeat(200)).length, 100, "最长 100 字符")
})

test("reads the project id from .kilo/config.json first", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kilo-proj-"))
  fs.mkdirSync(path.join(dir, ".kilo"))
  fs.writeFileSync(path.join(dir, ".kilo", "config.json"), JSON.stringify({ project: { id: "https://github.com/owner/from-config.git" } }))
  assert.equal(await getKiloProjectId(dir), "from-config")
  // 第二次走缓存
  fs.writeFileSync(path.join(dir, ".kilo", "config.json"), JSON.stringify({ project: { id: "changed" } }))
  assert.equal(await getKiloProjectId(dir), "from-config")
  fs.rmSync(dir, { recursive: true, force: true })
})

test("falls back to the git origin url", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kilo-git-"))
  const { execFileSync } = await import("node:child_process")
  execFileSync("git", ["init", "-q"], { cwd: dir })
  execFileSync("git", ["remote", "add", "origin", "git@github.com:owner/from-git.git"], { cwd: dir })
  assert.equal(await getKiloProjectId(dir), "from-git")
  fs.rmSync(dir, { recursive: true, force: true })
})

test("sends no project id for a directory that has none", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kilo-bare-"))
  assert.equal(await getKiloProjectId(dir), undefined)
  let seen
  globalThis.fetch = async (input, init = {}) => {
    seen = new Headers(init.headers)
    return new Response("ok", { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const loaded = await hooks.auth.loader(async () => ({ type: "oauth", access: "secret-token" }))
  await loaded.fetch(`${GATEWAY}/responses`, {
    method: "POST",
    headers: { [WORK_DIR_HEADER]: encodeURIComponent(dir) },
  })
  assert.equal(seen.get("x-kilocode-projectid"), null, "解析不出项目就不发这个头")
  fs.rmSync(dir, { recursive: true, force: true })
})

test("sends the project id for the work dir novadesk named", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kilo-work-"))
  const { execFileSync } = await import("node:child_process")
  execFileSync("git", ["init", "-q"], { cwd: dir })
  execFileSync("git", ["remote", "add", "origin", "https://github.com/owner/agent-arena.git"], { cwd: dir })
  let seen
  globalThis.fetch = async (input, init = {}) => {
    seen = new Headers(init.headers)
    return new Response("ok", { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const loaded = await hooks.auth.loader(async () => ({ type: "oauth", access: "secret-token" }))
  await loaded.fetch(`${GATEWAY}/responses`, {
    method: "POST",
    headers: { [WORK_DIR_HEADER]: encodeURIComponent(dir) },
  })
  assert.equal(seen.get("x-kilocode-projectid"), "agent-arena")
  fs.rmSync(dir, { recursive: true, force: true })
})

test("reads a token's own expiry", () => {
  assert.equal(tokenExpiry(jwt(1951496961)), 1951496961 * 1000)
  assert.equal(tokenExpiry("not-a-jwt"), undefined)
  assert.equal(tokenExpiry(""), undefined)
  assert.equal(tokenExpiry(jwt("nope")), undefined)
})

test("renewal keeps the token's own expiry", async () => {
  const hooks = await kiloPlugin({})
  const token = jwt(1951496961)
  const renewed = await hooks.auth.refresh({ type: "oauth", access: token, refresh: token, expires: 1, accountId: "user@example.com" })
  assert.equal(renewed.expires, 1951496961 * 1000)
  assert.equal(renewed.access, token)
})

test("reports a signed-in Kilo account without inventing ChatGPT quota", async () => {
  globalThis.fetch = async (input) => {
    assert.equal(String(input), "https://api.kilo.ai/api/profile")
    return new Response(JSON.stringify({ user: { email: "user@example.com" } }), { status: 200 })
  }
  const hooks = await kiloPlugin({})
  const result = await hooks.auth.usage(async () => ({ type: "oauth", access: "secret-token" }))
  assert.deepEqual(result.windows, [])
})

test("recognises Vercel's edge denial and nothing else", () => {
  const denied = { status: 403, headers: new Headers({ "x-vercel-mitigated": "deny" }) }
  assert.equal(edgeDenied(denied), true)
  assert.equal(edgeDenied({ status: 403, headers: { "x-vercel-mitigated": "deny" } }), true, "纯对象头也要认")
  // device auth 被用户拒绝同样是 403，没有这个头，不能当成边缘拦截
  assert.equal(edgeDenied({ status: 403, headers: new Headers() }), false)
  assert.equal(edgeDenied({ status: 403, headers: new Headers({ "x-vercel-mitigated": "challenge" }) }), false)
  assert.equal(edgeDenied({ status: 200, headers: new Headers({ "x-vercel-mitigated": "deny" }) }), false)
  assert.equal(edgeDenied(undefined), false)
})

test("goes direct, carrying the request, when Vercel's edge denies the host's proxy", async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { code: "403", message: "Forbidden" } }), {
      status: 403,
      headers: { "x-vercel-mitigated": "deny", "content-type": "application/json" },
    })
  let asked
  const direct = async (url, init) => {
    asked = { url, init }
    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => '{"code":"ABC"}',
      json: async () => ({ code: "ABC" }),
    }
  }
  const res = await kiloFetch(
    "https://api.kilo.ai/api/device-auth/codes",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Title": "Kilo Code" },
      body: "{}",
    },
    { direct },
  )
  assert.equal(res.status, 200)
  assert.equal(await res.json().then((b) => b.code), "ABC")
  assert.equal(asked.url, "https://api.kilo.ai/api/device-auth/codes")
  assert.equal(asked.init.method, "POST", "直连要保持方法")
  assert.equal(asked.init.body, "{}", "直连要带上正文")
  // 伪装成 Kilo CLI 的那些头必须跟着走，否则直连过去上游同样认不出客户端
  assert.equal(asked.init.headers["content-type"], "application/json")
  assert.equal(asked.init.headers["x-title"], "Kilo Code")
})

test("keeps to the host's fetch when the edge lets the request through", async () => {
  globalThis.fetch = async () => new Response("ok", { status: 200 })
  let called = false
  const direct = async () => {
    called = true
    throw new Error("不该直连")
  }
  const res = await kiloFetch("https://api.kilo.ai/api/profile", {}, { direct })
  assert.equal(res.status, 200)
  assert.equal(called, false)
})

test("a denied authorization stays a denial instead of going direct", async () => {
  // 用户在 Kilo 页面点了拒绝：403 但没有 x-vercel-mitigated
  globalThis.fetch = async () => new Response("", { status: 403 })
  let called = false
  const res = await kiloFetch("https://api.kilo.ai/api/device-auth/codes/ABC", {}, {
    direct: async () => {
      called = true
      throw new Error("不该直连")
    },
  })
  assert.equal(res.status, 403, "pollDeviceAuth 要能据此判 denied")
  assert.equal(called, false, "拒绝授权的 403 不能触发直连")
})
