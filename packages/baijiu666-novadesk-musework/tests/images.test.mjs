import assert from "node:assert/strict"
import test from "node:test"

import { generateImages, imageOfPayload, imagePromptOf } from "../src/images.mjs"

function sse(event, data) {
  return `event:${event}\ndata:${JSON.stringify(data)}\n\n`
}

function imageFrames(url = "https://assets.example/a.png") {
  return [
    sse("component.start", { component_type: "reply", id: "r1", payload: {} }),
    sse("component.end", {
      component_type: "reply",
      id: "r1",
      payload: { type: "image", url, media_type: "image/png", width: 1024, height: 1024, summary: "红色圆形" },
    }),
    sse("session.idle", { session_id: "s1" }),
  ].join("")
}

function fake({ body = imageFrames(), chatStatus = null } = {}) {
  const state = { sessions: 0, deletes: 0, bodies: [] }
  const impl = async (input, init = {}) => {
    const url = String(input?.url || input)
    const method = String(init?.method || "GET").toUpperCase()
    if (url.endsWith("/api/v1/sessions") && method === "POST") {
      state.sessions += 1
      return new Response(JSON.stringify({ data: { session_id: `s-${state.sessions}`, channel_id: "c", agent_id: "a" } }), { status: 200 })
    }
    if (url.includes("/delete")) {
      state.deletes += 1
      return new Response("{}", { status: 200 })
    }
    if (url.endsWith("/api/v1/chat/completions")) {
      state.bodies.push(JSON.parse(String(init.body)))
      if (chatStatus) return new Response("{\"code\":\"BAD_REQUEST\"}", { status: chatStatus })
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } })
    }
    return new Response("{}", { status: 404 })
  }
  return { impl, state }
}

test("imagePromptOf 把尺寸、分辨率、质量写进提示", () => {
  assert.equal(imagePromptOf("红色圆形"), "红色圆形")
  assert.equal(
    imagePromptOf("红色圆形", { size: "512x512", resolution: "2K", quality: "high" }),
    "红色圆形（要求：画面尺寸 512x512，分辨率 2K，质量 high）",
  )
  assert.equal(imagePromptOf("红色圆形", { size: "auto", resolution: "auto", quality: "auto" }), "红色圆形")
})

test("imageOfPayload 只认 type=image 或 image/ mime，并且要有 URL", () => {
  assert.equal(imageOfPayload({ type: "image", url: "https://x/y.png", media_type: "image/png" }).url, "https://x/y.png")
  assert.equal(imageOfPayload({ media_type: "image/webp", thumbnail_url: "https://x/t.webp" }).url, "https://x/t.webp")
  assert.equal(imageOfPayload({ type: "text", url: "https://x/y.png" }), null)
  assert.equal(imageOfPayload({ type: "image" }), null)
  assert.equal(imageOfPayload(null), null)
})

test("generateImages 从 SSE 的 reply 工件里取图片 URL", async () => {
  const { impl, state } = fake()
  const result = await generateImages({
    fetchImpl: impl,
    token: "t",
    device: {},
    agentId: "a",
    channelId: "c",
    modelKey: "gpt-6-luna",
    prompt: "生成一张 512x512 的红色圆形图片",
    size: "512x512",
  })
  assert.equal(result.data.length, 1)
  assert.equal(result.data[0].url, "https://assets.example/a.png")
  assert.equal(result.data[0].revised_prompt, "红色圆形")
  assert.equal(typeof result.created, "number")
  assert.equal(state.sessions, 1)
  assert.equal(state.deletes, 1)
  assert.match(state.bodies[0].content[0].text, /画面尺寸 512x512/)
})

test("generateImages n=2 逐张生成，每张一个会话", async () => {
  const { impl, state } = fake()
  const result = await generateImages({
    fetchImpl: impl,
    token: "t",
    device: {},
    agentId: "a",
    channelId: "c",
    modelKey: "gpt-6-luna",
    prompt: "红色圆形",
    n: 2,
  })
  assert.equal(result.data.length, 2)
  assert.equal(state.sessions, 2)
})

test("generateImages 没有图片时报 502，并带上游错误码", async () => {
  const { impl } = fake({
    body: [
      sse("component.content", { component_type: "reply", id: "r1", payload: { content_delta: "抱歉" } }),
      sse("session.idle", { session_id: "s1" }),
    ].join(""),
  })
  await assert.rejects(
    generateImages({ fetchImpl: impl, token: "t", device: {}, agentId: "a", channelId: "c", modelKey: "m", prompt: "x" }),
    /没有生成图片/,
  )
})

test("prompt 为空时 400，不建会话", async () => {
  const { impl, state } = fake()
  await assert.rejects(
    generateImages({ fetchImpl: impl, token: "t", device: {}, agentId: "a", channelId: "c", modelKey: "m", prompt: "  " }),
    /prompt 不能为空/,
  )
  assert.equal(state.sessions, 0)
})

function pngBase64() {
  return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
}

test("readImageEditBody 解析 multipart 的 prompt 与参考图", async () => {
  const { readImageEditBody } = await import("../src/images.mjs")
  const form = new FormData()
  form.append("prompt", "把它改成蓝色圆形")
  form.append("image", new Blob([Buffer.from(pngBase64(), "base64")], { type: "image/png" }), "red.png")
  form.append("n", "1")
  const request = new Request("http://local/v1/images/edits", { method: "POST", body: form })
  const parsed = await readImageEditBody("http://local/v1/images/edits", {
    method: "POST",
    headers: { "content-type": request.headers.get("content-type") },
    body: request.body,
    duplex: "half",
  })
  assert.equal(parsed.prompt, "把它改成蓝色圆形")
  assert.equal(parsed.references.length, 1)
  assert.equal(parsed.references[0].mediaType, "image/png")
  assert.equal(parsed.references[0].data, pngBase64())
})

test("readImageEditBody 也接受 JSON 的 data URL", async () => {
  const { readImageEditBody } = await import("../src/images.mjs")
  const parsed = await readImageEditBody("http://local/v1/images/edits", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "改成蓝色", image: `data:image/png;base64,${pngBase64()}` }),
  })
  assert.equal(parsed.prompt, "改成蓝色")
  assert.equal(parsed.references.length, 1)
})

test("generateImages 带参考图时先上传到 workspace/uploads/<i>.png", async () => {
  const { impl, state } = fake()
  const uploads = []
  const wrap = async (input, init = {}) => {
    const url = String(input?.url || input)
    if (url.includes("/workspace/files/upload")) {
      const form = init.body
      uploads.push({ path: form.get("path"), agent: new URL(url).searchParams.get("agent_id"), file: form.get("file")?.name })
      return new Response(JSON.stringify({ data: { path: "/home/user/workspace/uploads/0.png", id: "1" } }), { status: 200 })
    }
    return impl(input, init)
  }
  const result = await generateImages({
    fetchImpl: wrap,
    token: "t",
    device: {},
    agentId: "a",
    channelId: "c",
    modelKey: "gpt-6-luna",
    prompt: "把它改成蓝色圆形",
    references: [{ data: pngBase64(), mediaType: "image/png", name: "red.png" }],
  })
  assert.equal(result.data.length, 1)
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].path, "uploads/0.png")
  assert.equal(uploads[0].agent, "a")
  assert.equal(uploads[0].file, "0.png")
  assert.equal(state.bodies[0].content.length, 2)
  assert.equal(state.bodies[0].content[1].type, "image")
})
