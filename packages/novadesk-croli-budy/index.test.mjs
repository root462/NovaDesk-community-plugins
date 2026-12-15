import test from "node:test"
import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import entry from "./index.mjs"
import { localConnection, checkConnection } from "./connection.mjs"

const CHAT = "https://ds.croli.net/v1/chat/completions"
const ENTRY = { server: entry.server }
const period = "2026-11-30"

function homeWith(status) {
  return {
    programs: [{
      key: "daily-first-chat",
      tasks: [{ id: 2, key: "daily-first-chat", eventKey: "agent_turn_completed", periodKey: period, periodUnit: "daily", status, milestones: [{ index: 0, status: status === "claimed" ? "claimed" : "locked" }] }],
    }],
  }
}

async function authFor(uid) {
  const file = join(tmpdir(), `croli-auth-${uid}-${Date.now()}.json`)
  await writeFile(file, JSON.stringify({ access_token: `x.${Buffer.from(JSON.stringify({ sub: uid })).toString("base64url")}.y` }), "utf8")
  return {
    type: "success",
    access: "croli-desktop-proxy",
    uid,
    metadata: { kind: "croli-desktop-proxy", userId: uid, croliAuthFile: file },
  }
}

async function harness(uid, chat, { autoFirstChat = true, statuses = ["in_progress", "claimable", "claimed"] } = {}) {
  const calls = []
  let homes = 0
  const fetchImpl = async (url, init = {}) => {
    const target = String(url)
    if (target.startsWith("https://ds.croli.net/credits/v1/ops/home")) {
      const status = statuses[Math.min(homes++, statuses.length - 1)]
      return Response.json(homeWith(status))
    }
    if (target.startsWith("https://ds.croli.net/credits/v1/ops/events")) {
      calls.push({ kind: "events", body: JSON.parse(init.body) })
      return Response.json({ ok: true })
    }
    if (target.includes("/ops/tasks/")) {
      calls.push({ kind: "claim", url: target, body: JSON.parse(init.body) })
      return Response.json({ ok: true })
    }
    return chat(target, init)
  }
  const plugin = await ENTRY.server(
    { novadesk: { option: (_provider, key) => key === "auto-first-chat" ? autoFirstChat : true } },
    {
      fetchImpl,
      desktopProxy: async () => ({ baseURL: "http://127.0.0.1:4321/r/0123456789abcdef/v1", token: "b".repeat(64) }),
    },
  )
  const auth = await authFor(uid)
  const loader = await plugin.auth.loader(async () => auth)
  return { loader, calls }
}

async function settle(ms = 300) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

const send = (loader, body = { model: "croli/claude-opus-5.5", messages: [{ role: "user", content: "hi" }] }) =>
  loader.fetch(CHAT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

test("默认模型排序与入口", async () => {
  const plugin = await entry.server()
  assert.equal(plugin.auth.provider, "croli")
  const models = await plugin.provider.models({})
  assert.equal(Object.keys(models).length, 5)
  assert.equal(Object.keys(models)[0], "gpt-6.1-sol")
  assert.equal(models["claude-opus-5.5"].capabilities.input.image, true)
  assert.equal(models["gpt-5.6-luna"], undefined)
})

test("连接限制及探测不跟随重定向", async () => {
  assert.throws(() => localConnection("https://example.com/v1 | test-key"))
  const proxy = localConnection("http://localhost:1234/v1 | test-key")
  const models = await checkConnection(proxy, async (_url, init) => {
    assert.equal(init.redirect, "error")
    return Response.json({ data: [{ id: "claude-opus-5.5" }] })
  })
  assert.deepEqual(models, ["claude-opus-5.5"])
})

test("自动签到关闭时不发出请求", async () => {
  const plugin = await entry.server({ novadesk: { option: (_provider, key) => key === "auto-checkin" ? false : true } }, {
    fetchImpl: async () => { throw new Error("不应发出请求") },
  })
  assert.equal((await plugin.auth.checkin(async () => ({}))).outcome, "inactive")
})

async function checkinRun(uid, task, reply) {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/ops/home")) {
      return Response.json({ programs: [{ key: "daily-checkin", tasks: [{ id: 1, key: "daily-checkin", ...task }] }] })
    }
    return Response.json(reply)
  }
  const plugin = await ENTRY.server({}, { fetchImpl })
  const auth = await authFor(uid)
  return await plugin.auth.checkin(async () => auth)
}

test("签到的连续天数按对象取值", async () => {
  const done = await checkinRun("ck-1", { status: "claimed", streak: { current: 3 } }, {})
  assert.equal(done.outcome, "done")
  assert.equal(done.streak, 3)

  const repeated = await checkinRun("ck-2", { status: "in_progress" }, { alreadyCheckedIn: true, creditsAwarded: 0, streak: { current: 2 } })
  assert.equal(repeated.outcome, "done")
  assert.equal(repeated.streak, 2)

  const fresh = await checkinRun("ck-3", { status: "in_progress" }, { creditsAwarded: 100, streak: { current: 4 } })
  assert.equal(fresh.outcome, "claimed")
  assert.equal(fresh.credit, 100)
  assert.equal(fresh.streak, 4)
})

test("额度窗口来自余额接口", async () => {
  const plugin = await ENTRY.server({}, {
    fetchImpl: async (url) => {
      assert.match(String(url), /account\/balance$/)
      return Response.json({ balance: 214, trial: { active: true, dailyLimitCredits: 2000, usedCredits: 1993, nextResetAt: "2026-11-30T00:00:00Z" } })
    },
  })
  const auth = await authFor("usage-1")
  const result = await plugin.auth.usage(async () => auth)
  assert.equal(result.plan, "Croli")
  assert.equal(result.windows.length, 2)
  assert.equal(result.windows[0].used, 99.65)
  assert.equal(result.windows[0].amount, 1993)
  assert.equal(result.windows[0].limit, 2000)
  assert.equal(result.windows[0].resetsAt, "2026-11-30T00:00:00Z")
  assert.equal(result.windows[1].balance, 214)
})

test("额度接口失败时给出错误而不是空窗口", async () => {
  const plugin = await ENTRY.server({}, { fetchImpl: async () => Response.json({}, { status: 500 }) })
  const auth = await authFor("usage-2")
  const result = await plugin.auth.usage(async () => auth)
  assert.match(result.error, /HTTP 500/)
  assert.deepEqual(result.windows, [])
})

test("非流式真实回复后上报并领取首聊奖励", async () => {
  const { loader, calls } = await harness("uid-pass", async () =>
    Response.json({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }))
  const response = await send(loader)
  assert.equal(response.status, 200)
  await settle()
  assert.equal(calls.length, 2)
  assert.equal(calls[0].kind, "events")
  assert.equal(calls[0].body.eventKey, "agent_turn_completed")
  assert.match(calls[0].body.eventId, new RegExp(`-${period}$`))
  assert.equal(calls[0].body.metadata.model, "claude-opus-5.5")
  assert.equal(calls[1].kind, "claim")
  assert.deepEqual(calls[1].body, { milestoneIndex: 0, periodKey: period })
})

test("上游 500 不上报", async () => {
  const { loader, calls } = await harness("uid-500", async () =>
    Response.json({ error: { message: "boom" } }, { status: 500 }))
  assert.equal((await send(loader)).status, 500)
  await settle()
  assert.equal(calls.length, 0)
})

test("空 choices 不算完成", async () => {
  const { loader, calls } = await harness("uid-empty", async () => Response.json({ choices: [] }))
  assert.equal((await send(loader)).status, 200)
  await settle()
  assert.equal(calls.length, 0)
})

test("流式正常结束才上报，中断的流不报", async () => {
  const good = await harness("uid-stream", async () => new Response(
    'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    { headers: { "content-type": "text/event-stream" } },
  ))
  await send(good.loader, { model: "croli/gpt-6.1-sol", stream: true, messages: [] })
  await settle()
  assert.equal(good.calls.length, 2)

  const cut = await harness("uid-cut", async () => new Response(
    'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n',
    { headers: { "content-type": "text/event-stream" } },
  ))
  await send(cut.loader, { model: "croli/gpt-6.1-sol", stream: true, messages: [] })
  await settle()
  assert.equal(cut.calls.length, 0)
})

test("关闭首聊奖励后不再上报", async () => {
  const { loader, calls } = await harness("uid-off", async () =>
    Response.json({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }), { autoFirstChat: false })
  await send(loader)
  await settle()
  assert.equal(calls.length, 0)
})

test("已领取后再次对话不重复请求", async () => {
  const { loader, calls } = await harness("uid-twice", async () =>
    Response.json({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }), { statuses: ["claimed"] })
  await send(loader)
  await send(loader)
  await settle()
  assert.equal(calls.length, 0)
})
