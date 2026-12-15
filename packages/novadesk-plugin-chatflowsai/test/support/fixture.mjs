import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { ChatflowsAiPlugin } from "../../index.mjs"
import { modelRecordCount } from "../../history.mjs"

export async function fixture(t, options = {}) {
  const root = fileURLToPath(new URL("../../.local/", import.meta.url))
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, "regression-"))
  const state = { claimed: false, reward: "50", balance: 75, invalidKeys: false, emptyKeys: false, expired: false,
    claimFailure: false, userLimit: undefined, modelLimit: undefined, rejectUA: false, toolSupport: true, keysCreated: 0, renewals: 0 }
  const calls = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
    const url = new URL(request.url, "http://localhost")
    const token = request.headers.authorization?.slice(7)
    const account = /two/.test(token ?? "") ? "two" : "one"
    calls.push({ path: url.pathname, query: url.search, method: request.method, body, headers: request.headers, token })
    const json = (data, status = 200) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(data)) }
    const panel = data => json({ code: 0, message: "success", data })
    if (url.pathname.startsWith("/api/") && url.pathname !== "/api/v1/auth/refresh" && (!token?.startsWith("panel-") || state.expired && !token.endsWith("renewed"))) {
      json({ code: 401, message: "expired" }, 401); return
    }
    if (url.pathname === "/api/v1/auth/me") return panel({ id: account === "one" ? 1 : 2, email: `${account}@chatflowsai.test`, balance: state.balance,
      ...(state.dedicated === undefined ? {} : { dedicated_balance: state.dedicated }) })
    if (url.pathname === "/api/v1/groups/available") return panel([
      { id: 1, name: "标准", status: "active", platform: "openai", rate_multiplier: 1 },
      { id: 2, name: "专属", status: "active", platform: "openai", rate_multiplier: 0.3, balance_source: "dedicated", max_reasoning_effort: "high" },
    ])
    if (url.pathname === "/api/v1/keys" && request.method === "POST") {
      state.keysCreated++
      return panel({ key: `sk-${account}-g${body.group_id}` })
    }
    if (url.pathname === "/api/v1/keys") return panel({ page: 1, page_size: 100, pages: 1, total: state.invalidKeys ? 5 : state.emptyKeys ? 0 : 2,
      items: state.emptyKeys ? [] : [1, 2].map(id => ({ id, key: `sk-${account}-g${id}`, status: "active", group_id: id, quota: 0 })) })
    if (url.pathname === "/api/v1/auth/refresh") {
      state.renewals++
      return panel({ access_token: `panel-${body.refresh_token.includes("two") ? "two" : "one"}-renewed`, refresh_token: "refresh-renewed", expires_in: 3600 })
    }
    if (url.pathname === "/api/checkin/status") return panel({ balance: state.balance, period_key: "2026-12-07", amount: 50,
      can_checkin: !state.claimed && state.eligible !== false, checked_in: state.claimed, next_reset_at: "2026-12-08T12:00:00+08:00", enabled: state.enabled !== false })
    if (url.pathname === "/api/checkin") {
      if (state.conflict) return json({ code: 409, message: "already claimed" }, 409)
      state.claimed = true
      if (state.claimFailure) return json({ code: 503, message: "reply lost after commit" }, 503)
      state.balance += 50
      return panel({ amount: state.reward })
    }
    if (url.pathname.startsWith("/v1/") && !token?.startsWith("sk-")) return json({ error: { message: "invalid key" } }, 401)
    if (url.pathname === "/v1/models") return json({ data: [
      { id: "gpt-6.1-sol", display_name: "GPT-6.1 Sol" }, ...(token.endsWith("g2") ? [{ id: "gpt-6-astra" }] : []), { id: "gpt-image-1" },
    ] })
    if (url.pathname === "/v1/usage") return json({ balance: state.balance, unit: "USD", usage: {
      today: { actual_cost: 2, requests: 3, total_tokens: 200 }, total: { actual_cost: 25 },
    }, ...(state.quota ? { quota: state.quota } : {}) })
    if (url.pathname === "/v1/responses") {
      if (body.tool_choice?.name === "connectivity_check") {
        if (!state.toolSupport) return json({ error: { message: "This account only supports Chat Completions for tool calls" } }, 400)
        return json({ status: "completed", output: [{ type: "function_call", name: "connectivity_check", arguments: '{"ok":true}', call_id: "probe" }] })
      }
      if (state.rejectUA && request.headers["user-agent"] !== "opencode/1.19.6") return json({ error: { code: "client_not_allowed", message: "client rejected" } }, 403)
      const users = Array.isArray(body.input) ? body.input.filter(item => item.role === "user").length : 1
      const models = Array.isArray(body.input) ? modelRecordCount(body.input) : 0
      const exceeded = state.userLimit && users > state.userLimit || state.modelLimit && models > state.modelLimit
      const error = state.error ?? (exceeded ? { code: "session_turn_limit_exceeded", message: state.userLimit && users > state.userLimit ?
        `当前会话已满 ${state.userLimit} 轮。This conversation has reached ${state.userLimit} turns.` : `当前会话模型已回复 ${models} 轮。` } : undefined)
      if (!body.stream) return json(error ? { error } : { status: "completed", output: [{ role: "assistant", content: [{ type: "output_text", text: "OK" }] }] }, error ? 400 : 200)
      response.writeHead(200, { "content-type": "text/event-stream" })
      const event = (type, value) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`
      if (state.outputBeforeError) response.write(event("response.output_text.delta", { delta: "already output" }))
      response.end(error ? event("response.failed", { response: { error } }) : event("response.output_text.delta", { delta: "OK" }) + event("response.completed", { response: { status: "completed" } }))
      return
    }
    if (url.pathname === "/v1/chat/completions") return json(body)
    return json({ error: { message: "not found" } }, 404)
  })
  await new Promise(done => server.listen(0, "127.0.0.1", done))
  const origin = `http://127.0.0.1:${server.address().port}`
  let auth = { type: "api", key: "sk-one-g1" }
  const saved = []
  const plugin = await ChatflowsAiPlugin({ directory, client: { auth: { async set({ body }) { saved.push(body); auth = body } } } },
    { baseUrl: origin + "/v1", probeToolSupport: false, ...options })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    assert.equal(dirname(await realpath(directory)), await realpath(root))
    await rm(directory, { recursive: true, force: true })
  })
  return { state, calls, directory, origin, plugin, saved, server,
    getAuth: async () => auth,
    setAuth: value => { auth = value },
    async login(account = "one", extra = {}) {
      const result = await plugin.auth.methods[2].authorize({ accessToken: JSON.stringify({ access_token: `panel-${account}`, refresh_token: `refresh-${account}`, expires_at: Date.now() + 3600000 }), ...extra })
      assert.equal(result.type, "success", result.error)
      const { type: _type, ...rest } = result
      auth = { type: "oauth", ...rest }
      return auth
    },
    async send(input, extra = {}, headers = {}) {
      const loader = await plugin.auth.loader(async () => auth)
      return loader.fetch(origin + "/v1/responses", { method: "POST", headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ model: "gpt-6.1-sol", input, ...extra }) })
    },
  }
}

export const toolHistory = count => [{ role: "user", content: "marker; retry_limit=3" }, { role: "user", content: "Correction: retry_limit=7" },
  ...Array.from({ length: count }, (_, index) => [
    { type: "function_call", name: "step", call_id: `call-${index}`, arguments: JSON.stringify({ step: index }) },
    { type: "function_call_output", call_id: `call-${index}`, output: JSON.stringify({ step: index, complete: true }) },
  ]).flat(), { role: "user", content: "Continue task" }]
