import test from "node:test"
import assert from "node:assert/strict"
import { createProxyServer } from "../bin/baidu-comate-api.mjs"

test("standalone proxy serves /health, /v1/models, /v1/chat/completions and enforces API key", async () => {
  const fakeFetch = async (url) => {
    const u = String(url)
    if (u.includes("/models/available")) {
      return new Response(
        JSON.stringify({ status: "OK", data: [{ modelId: "deepseek-v4_1", displayName: "DeepSeek V4" }] }),
        { headers: { "content-type": "application/json" } },
      )
    }
    if (u.endsWith("/v2/conversation")) {
      return new Response(JSON.stringify({ code: 200, data: { id: "c1" } }), {
        headers: { "content-type": "application/json" },
      })
    }
    if (u.endsWith("/v2/task")) {
      return new Response(JSON.stringify({ code: 200, data: { taskId: "t1" } }), {
        headers: { "content-type": "application/json" },
      })
    }
    if (u.endsWith("/v2/execute")) {
      const sse = `data: ${JSON.stringify({ content: { type: "ANSWER", detail: { delta: "proxy ok" } } })}\n\n`
      return new Response(sse, { headers: { "content-type": "text/event-stream" } })
    }
    throw new Error(`Unexpected url: ${u}`)
  }

  const server = createProxyServer({ license: "lic-1234", apiKey: "secret-key", fetchImpl: fakeFetch })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`

  try {
    const health = await fetch(`${base}/health`).then((r) => r.json())
    assert.equal(health.ok, true)

    const unauth = await fetch(`${base}/v1/models`)
    assert.equal(unauth.status, 401)

    const models = await fetch(`${base}/v1/models`, {
      headers: { Authorization: "Bearer secret-key" },
    }).then((r) => r.json())
    assert.equal(models.data[0].id, "deepseek-v4_1")

    const chat = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-key",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-v4_1",
        messages: [{ role: "user", content: "ping" }],
      }),
    }).then((r) => r.json())
    assert.equal(chat.choices[0].message.content, "proxy ok")
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
