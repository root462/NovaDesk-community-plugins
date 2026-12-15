import test from "node:test"
import assert from "node:assert/strict"
import { FloatboatPlugin } from "../index.mjs"
import { json, sseResponse, withStubFetch } from "./helpers.mjs"

test("聊天请求被改写成上游 id，并带上 sk- key", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u", accountId: "t", metadata: { newapiKey: "sk-abc" } }
  const loader = await plugin.auth.loader(async () => auth, {})

  await withStubFetch(
    () => sseResponse(),
    async (calls) => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }], stream: true }),
      })
      assert.equal(res.status, 200)
      assert.match(await res.text(), /data: \[DONE\]/)

      assert.equal(calls.length, 1)
      assert.equal(calls[0].url, "https://newapi.aoe.chat/v1/chat/completions")
      assert.equal(calls[0].init.headers.get("authorization"), "Bearer sk-abc")
      const sent = JSON.parse(calls[0].init.body)
      assert.equal(sent.model, "deepseek-flash")
      assert.equal(sent.stream, true)
      assert.match(sent.prompt_cache_key, /^fbc-[0-9a-f]{24}$/)
    },
  )
})

test("网关 401 时会重取 key 并重试一次，仍失败则回 401 + sign-in 头", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-retry", accountId: "t", metadata: { newapiKey: "sk-stale" } }
  const loader = await plugin.auth.loader(async () => auth, {})

  let gatewayHits = 0
  await withStubFetch(
    (url) => {
      if (url.includes("newapi.aoe.chat")) {
        gatewayHits++
        return new Response(JSON.stringify({ error: { message: "Authentication failed." } }), { status: 401 })
      }
      if (url.includes("/api/desktop/newapi/key")) {
        return new Response(JSON.stringify({ api_key: "sk-fresh" }), { status: 200 })
      }
      return new Response("{}", { status: 200 })
    },
    async (calls) => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(res.status, 401)
      assert.equal(res.headers.get("x-novadesk-sign-in"), "expired")
      assert.equal(gatewayHits, 2)
      const authz = calls.filter((c) => c.url.includes("newapi.aoe.chat")).map((c) => c.init.headers.get("authorization"))
      assert.deepEqual(authz, ["Bearer sk-stale", "Bearer sk-fresh"])
    },
  )
})

test("baseURL 被宿主重复拼 /v1 也能收敛", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u2", metadata: { newapiKey: "sk-x" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  await withStubFetch(
    () => sseResponse(),
    async (calls) => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(res.status, 200)
      assert.equal(calls[0].url, "https://newapi.aoe.chat/v1/chat/completions")
    },
  )
})

test("model 不需要改写时 body 原样透传，不重新序列化", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u3", metadata: { newapiKey: "sk-x" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  const rawBody = '{ "model": "auto" }'
  await withStubFetch(
    () => sseResponse(),
    async (calls) => {
      await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", { method: "POST", body: rawBody })
      assert.equal(calls[0].init.body, rawBody)
    },
  )
})

test("401 重取后的新 key 留在内存缓存，后续请求不再重取", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-cache", metadata: { newapiKey: "sk-stale" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  let gatewayHits = 0
  let keyHits = 0

  await withStubFetch(
    (url, init) => {
      if (url.includes("newapi.aoe.chat")) {
        gatewayHits++
        const authz = init.headers.get("authorization")
        if (authz === "Bearer sk-stale") return new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 })
        return sseResponse()
      }
      if (url.includes("/api/desktop/newapi/key")) {
        keyHits++
        return json({ api_key: "sk-fresh" })
      }
      return json({})
    },
    async (calls) => {
      const first = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(first.status, 200)
      const second = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(second.status, 200)
      assert.equal(keyHits, 1)
      const authz = calls
        .filter((call) => call.url.includes("newapi.aoe.chat"))
        .map((call) => call.init.headers.get("authorization"))
      assert.deepEqual(authz, ["Bearer sk-stale", "Bearer sk-fresh", "Bearer sk-fresh"])
      assert.equal(gatewayHits, 3)
    },
  )
})

test("客户端自带 prompt_cache_key 时不覆盖", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-cache-own", metadata: { newapiKey: "sk-x" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  await withStubFetch(
    () => sseResponse(),
    async (calls) => {
      await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({
          model: "lite",
          messages: [{ role: "user", content: "hi" }],
          prompt_cache_key: "client-own",
        }),
      })
      const sent = JSON.parse(calls[0].init.body)
      assert.equal(sent.prompt_cache_key, "client-own")
    },
  )
})

test("重取 key 也 401 时仍带 x-novadesk-sign-in", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-key-401", metadata: { newapiKey: "sk-stale" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  await withStubFetch(
    (url) => {
      if (url.includes("newapi.aoe.chat")) return json({ error: { message: "bad key" } }, 401)
      if (url.includes("/api/desktop/newapi/key")) return json({ error: { message: "expired" } }, 401)
      return json({})
    },
    async () => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [{ role: "user", content: "hi" }] }),
      })
      assert.equal(res.status, 401)
      assert.equal(res.headers.get("x-novadesk-sign-in"), "expired")
    },
  )
})

test("重取 key 遇到 503 不误报登录过期", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-key-503", metadata: { newapiKey: "sk-stale" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  await withStubFetch(
    (url) => {
      if (url.includes("newapi.aoe.chat")) return json({ error: { message: "bad key" } }, 401)
      if (url.includes("/api/desktop/newapi/key")) return json({ error: { message: "temporarily unavailable" } }, 503)
      return json({})
    },
    async () => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(res.status, 503)
      assert.equal(res.headers.get("x-novadesk-sign-in"), null)
      assert.equal((await res.json()).error.code, "upstream_error")
    },
  )
})

test("402 转成可执行的余额不足错误，不自己重试", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const auth = { access: "tok", uid: "u-402", metadata: { newapiKey: "sk-x" } }
  const loader = await plugin.auth.loader(async () => auth, {})
  let hits = 0
  await withStubFetch(
    () => {
      hits++
      return json({ error: { message: "credits_exhausted" } }, 402)
    },
    async () => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] }),
      })
      assert.equal(res.status, 402)
      const body = await res.json()
      assert.equal(body.error.code, "insufficient_quota")
      assert.match(body.error.message, /402|余额不足/)
      assert.match(body.error.message, /compact/)
      assert.match(body.error.message, /上游原文/)
      assert.equal(hits, 1)
    },
  )
})

test("getAuth 抛错时返回 401 Response，而不是让 loader.fetch 拒绝", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const loader = await plugin.auth.loader(async () => {
    throw new Error("storage down")
  }, {})
  let hits = 0

  await withStubFetch(
    () => {
      hits++
      return json({})
    },
    async () => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(res.status, 401)
      assert.equal(res.headers.get("x-novadesk-sign-in"), "expired")
      const body = await res.json()
      assert.equal(body.error.code, "sign_in_required")
      assert.equal(hits, 0)
    },
  )
})

test("usage 成功路径返回真实余额，不触发签到或换 key", async () => {
  const plugin = await FloatboatPlugin({}, {})
  await withStubFetch(
    (url) => {
      assert.match(url, /\/api\/desktop\/user\/me$/)
      return json({ code: 0, data: { user: { id: "u1", email: "u@example.com" }, credits: { remainingCredits: 321 } } })
    },
    async (calls) => {
      const result = await plugin.auth.usage(async () => ({ access: "tok", uid: "u1" }), "floatboat", {})
      assert.equal(result.windows.length, 1)
      assert.deepEqual(result.windows[0], { name: "积分", balance: 321, unit: "积分", balanceText: "321" })
      assert.equal(result.error, undefined)
      assert.equal(calls.length, 1)
    },
  )
})

test("usage：getAuth 抛错时返回错误卡片，而不是抛异常", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const usage = await plugin.auth.usage(async () => {
    throw new Error("storage down")
  }, "floatboat", {})
  assert.equal(usage.signIn, "expired")
  assert.match(usage.error, /登录状态不可用/)
  assert.deepEqual(usage.windows, [])
})
