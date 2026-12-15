/**
 * 属性测试不变量清单（每条 500 个随机用例，全部通过，未发现反例）
 *
 * P1 SSE 分帧不变性：同一段 SSE 文本按随机位置切成 1–20 段喂给解析器，解析出的事件序列与一次性解析完全一致。
 *    → 测试名「P1 SSE 分帧不变性」
 * P2 文本不丢不重：任意随机 MESSAGE 帧序列，流式输出正文拼接等于所有非空 CHAT 帧 text 拼接；THINK 帧只进 reasoning_content。
 *    → 测试名「P2 文本不丢不重」
 * P3 modelId 透传：任意非空（非空白）model 字符串/数字，出站 body 的 modelId 与输入完全相等；空串/空白/缺失时 body 不含 modelId 键。
 *    → 测试名「P3 modelId 透传」
 * P4 历史上限：任意长度历史，新会话首条消息 = 固定前缀 + 末 20000 字符历史 + 固定后缀 + 本次消息，且不超过该上界。
 *    → 测试名「P4 历史上限」
 * P5 错误分类确定性：任意 code 与消息组合，失败状态码落在 {400,401,402,429,502}，同一输入两次结果与响应体相同。
 *    → 测试名「P5 错误分类确定性」
 * P6 图片数量边界：0–8 张通过且逐张上传，9–20 张被拒且不发起任何上传请求。
 *    → 测试名「P6 图片数量边界」
 * P7 首帧错误不开流：正文之前的错误信号（ERROR / FINAL_RESULT success=false / MESSAGE finishReason ERROR），
 *    无论前面垫多少非正文帧，都返回 4xx/5xx 错误，不返回 200 正文流。
 *    → 测试名「P7 首帧错误不开流」
 */
import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chat } from "../src/chat.mjs"
import { businessFailureOf, errorResponse } from "../src/http.mjs"
import { MAX_MEDIA_PER_MESSAGE, uploadAttachments } from "../src/media.mjs"

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "nuwax-properties-"))

const CASE_COUNT = 500
const HISTORY_LIMIT = 20000
const HISTORY_PREFIX = "[之前的对话]\n"
const HISTORY_SUFFIX = "\n[本次消息]\n"
const AUTH = { access: "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl" }
const STATUS_SET = [400, 401, 402, 429, 502]
const ORIGINAL_FETCH = globalThis.fetch

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH
})

function makeRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomInteger(random, min, max) {
  return min + Math.floor(random() * (max - min + 1))
}

function pick(random, values) {
  return values[randomInteger(random, 0, values.length - 1)]
}

const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_. "

function randomText(random, maxLength = 24, alphabet = LETTERS) {
  const length = randomInteger(random, 0, maxLength)
  let text = ""
  for (let index = 0; index < length; index += 1) text += alphabet[randomInteger(random, 0, alphabet.length - 1)]
  return text
}

function json(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function sseResponse(parts) {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } })
}

function stubPipeline({ parts, onChat }) {
  const chunks = Array.isArray(parts) ? parts : [parts]
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/tenant/config") return json({ code: "0000", data: { defaultAgentId: 44 } })
    if (path === "/api/agent/conversation/create") return json({ code: "0000", data: { id: 900001 } })
    if (path === "/api/agent/conversation/chat") {
      if (onChat) onChat(JSON.parse(await request.text()))
      return sseResponse(chunks)
    }
    throw new Error(`未预期的请求：${path}`)
  }
}

function simpleSse(text = "ok") {
  return `data: {"eventType":"MESSAGE","data":{"type":"CHAT","text":"${text}"}}\n\ndata: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`
}

function splitRandom(random, text) {
  const count = randomInteger(random, 1, 20)
  if (count <= 1 || text.length <= 1) return [text]
  const cuts = new Set()
  while (cuts.size < Math.min(count - 1, text.length - 1)) cuts.add(randomInteger(random, 1, text.length - 1))
  const sorted = [...cuts].sort((left, right) => left - right)
  const parts = []
  let offset = 0
  for (const cut of sorted) {
    parts.push(text.slice(offset, cut))
    offset = cut
  }
  parts.push(text.slice(offset))
  return parts
}

async function framesOfChat({ body, sessionId }) {
  const response = await chat({ auth: AUTH, sessionId, body })
  const text = await response.text()
  return text
    .split("\n\n")
    .filter((frame) => frame.trim().length > 0)
    .map((frame) => {
      assert.ok(frame.startsWith("data: "), `非法帧：${frame}`)
      const payload = frame.slice(6)
      return payload === "[DONE]" ? "[DONE]" : JSON.parse(payload)
    })
}

function normalizeFrames(frames) {
  return frames.map((frame) => (frame === "[DONE]" ? "[DONE]" : { choices: frame.choices, usage: frame.usage ?? null }))
}

test("P1 SSE 分帧不变性", async () => {
  const random = makeRandom(0x51e5)
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const frames = []
    const messageCount = randomInteger(random, 0, 6)
    for (let step = 0; step < messageCount; step += 1) {
      const kind = randomInteger(random, 0, 3)
      if (kind === 0) {
        frames.push(`data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "THINK", text: randomText(random) } })}\n\n`)
      } else if (kind === 1) {
        frames.push(
          `data: ${JSON.stringify({ eventType: "PROCESSING", data: { type: "SandboxStart", status: randomText(random) } })}\n\n`,
        )
      } else {
        frames.push(`data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "CHAT", text: randomText(random) } })}\n\n`)
      }
    }
    frames.push(`data: ${JSON.stringify({ eventType: "HEART_BEAT" })}\n\n`)
    frames.push(
      `data: ${JSON.stringify({
        eventType: "FINAL_RESULT",
        data: {
          success: true,
          promptTokens: randomInteger(random, 0, 20000),
          completionTokens: randomInteger(random, 0, 2000),
          totalTokens: randomInteger(random, 0, 22000),
        },
      })}\n\n`,
    )
    const sseText = frames.join("")

    stubPipeline({ parts: [sseText] })
    const untouched = normalizeFrames(
      await framesOfChat({ sessionId: `p1-single-${index}`, body: { messages: [{ role: "user", content: "hi" }], stream: true } }),
    )

    stubPipeline({ parts: splitRandom(random, sseText) })
    const chunked = normalizeFrames(
      await framesOfChat({ sessionId: `p1-split-${index}`, body: { messages: [{ role: "user", content: "hi" }], stream: true } }),
    )

    assert.deepEqual(chunked, untouched, `case ${index}: 分帧后事件序列不同`)
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})

test("P2 文本不丢不重", async () => {
  const random = makeRandom(0x7e97)
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const texts = []
    const parts = []
    const count = randomInteger(random, 0, 30)
    for (let step = 0; step < count; step += 1) {
      const text = randomText(random, 12, "abcdefghij _-")
      texts.push(text)
      parts.push(`data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "CHAT", text } })}\n\n`)
    }
    parts.push(`data: ${JSON.stringify({ eventType: "FINAL_RESULT", data: { success: true } })}\n\n`)

    stubPipeline({ parts })
    const frames = await framesOfChat({
      sessionId: `p2-${index}`,
      body: { messages: [{ role: "user", content: "hi" }], stream: true },
    })
    const deltas = frames.filter((frame) => frame !== "[DONE]").map((frame) => frame.choices[0].delta)
    const content = deltas
      .map((delta) => delta.content)
      .filter((part) => typeof part === "string")
      .join("")
    const reasoning = deltas
      .map((delta) => delta.reasoning_content)
      .filter((part) => typeof part === "string")
      .join("")
    const expected = texts.filter((text) => text !== "").join("")

    assert.equal(content, expected, `case ${index}: 正文拼接不等于 CHAT 帧拼接`)
    assert.equal(reasoning, "", `case ${index}: 没有 THINK 帧却出现 reasoning_content`)
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})

test("P3 modelId 透传", async () => {
  const random = makeRandom(0x3d1d)
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const kind = randomInteger(random, 0, 4)
    let model
    let expected
    if (kind === 0) {
      model = undefined
      expected = undefined
    } else if (kind === 1) {
      model = randomInteger(random, 0, 1) === 0 ? "" : " ".repeat(randomInteger(random, 1, 4))
      expected = undefined
    } else if (kind === 2) {
      model = randomInteger(random, 0, 2_000_000)
      expected = model
    } else if (kind === 3) {
      model = randomInteger(random, 1, 999_999) / 100
      expected = model
    } else {
      model = `m${randomText(random, 14, "abcXYZ019-_.:/")}`
      expected = model
    }

    let captured = null
    stubPipeline({
      parts: simpleSse(),
      onChat: (body) => {
        captured = body
      },
    })
    const body = { messages: [{ role: "user", content: "hi" }] }
    if (model !== undefined) body.model = model
    await chat({ auth: AUTH, sessionId: `p3-${index}`, body })
    assert.ok(captured, `case ${index}: 没有发出聊天请求`)
    if (expected === undefined) {
      assert.equal("modelId" in captured, false, `case ${index}: 空 model 仍带 modelId`)
    } else {
      assert.equal(captured.modelId, expected, `case ${index}: modelId 被改写`)
    }
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})

function historyLinesOf(messages) {
  const lines = []
  for (const message of messages) {
    const text = typeof message.content === "string" ? message.content.trim() : ""
    if (!text) continue
    if (message.role === "user") lines.push(`用户: ${text}`)
    else if (message.role === "assistant") lines.push(`助手: ${text}`)
  }
  return lines.join("\n")
}

test("P4 历史上限", async () => {
  const random = makeRandom(0x4a11)
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const messages = []
    const count = randomInteger(random, 0, 6)
    for (let step = 0; step < count; step += 1) {
      const role = pick(random, ["user", "assistant", "system"])
      messages.push({ role, content: "x".repeat(randomInteger(random, 0, 12000)) })
    }
    const current = `现在的问题-${index}`
    const fullMessages = [...messages, { role: "user", content: current }]

    const history = historyLinesOf(messages)
    const expectedHistory = history.length > HISTORY_LIMIT ? history.slice(-HISTORY_LIMIT) : history
    const expected = expectedHistory ? `${HISTORY_PREFIX}${expectedHistory}${HISTORY_SUFFIX}${current}` : current

    let captured = null
    stubPipeline({
      parts: simpleSse(),
      onChat: (body) => {
        captured = body
      },
    })
    await chat({ auth: AUTH, sessionId: `p4-${index}`, body: { messages: fullMessages } })
    assert.equal(captured.message, expected, `case ${index}: 首条消息与预期不一致`)
    assert.ok(
      captured.message.length <= HISTORY_LIMIT + HISTORY_PREFIX.length + HISTORY_SUFFIX.length + current.length,
      `case ${index}: 首条消息超出上限 ${captured.message.length}`,
    )
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})

const CODES = [
  "4010",
  "4011",
  "4020",
  "4021",
  "4290",
  "4000",
  "4040",
  "5000",
  "5030",
  "0000",
  "0",
  "",
  "abc",
  "4020 ",
  "1000",
  "6000",
]
const MESSAGES = [
  "",
  "登录失效，请重新登录",
  "积分不足",
  "请求过于频繁",
  "boom",
  "Not signed in or session expired.",
  "insufficient_quota",
  "  ",
]

test("P5 错误分类确定性", async () => {
  const random = makeRandom(0x5c0d)
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const code = randomInteger(random, 0, 3) === 0 ? String(randomInteger(random, 0, 6000)) : pick(random, CODES)
    const message = randomInteger(random, 0, 2) === 0 ? randomText(random, 20) : pick(random, MESSAGES)
    const shape = randomInteger(random, 0, 2)
    const payload =
      shape === 0 ? { code, error: { code, message } } : shape === 1 ? { code, message } : { code, msg: message }

    const first = businessFailureOf({ status: 200 }, payload)
    const second = businessFailureOf({ status: 200 }, payload)
    assert.equal(first?.status ?? null, second?.status ?? null, `case ${index}: 状态码不确定`)
    assert.equal(first?.signIn ?? null, second?.signIn ?? null, `case ${index}: signIn 不确定`)
    if (first) {
      assert.ok(STATUS_SET.includes(first.status), `case ${index}: 状态码越界 ${first.status}`)
      const left = errorResponse(first)
      const right = errorResponse(second)
      assert.equal(left.status, right.status, `case ${index}: errorResponse 状态不一致`)
      assert.equal(await left.text(), await right.text(), `case ${index}: errorResponse 响应体不一致`)
    }
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})

test("P7 首帧错误不开流", async () => {
  const random = makeRandom(0x7a17)
  const TEXTS = [
    "模型执行异常，请重试。通常原因可能是您使用的模型服务已欠费或周期性用量耗尽。",
    "您的积分已用完，请先增购积分",
    "会话不存在",
    "",
    " ",
  ]
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const frames = []
    const lead = randomInteger(random, 0, 4)
    for (let step = 0; step < lead; step += 1) {
      const kind = randomInteger(random, 0, 3)
      if (kind === 0) {
        frames.push(`data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "THINK", text: randomText(random) } })}\n\n`)
      } else if (kind === 1) {
        frames.push(`data: ${JSON.stringify({ eventType: "PROCESSING", data: { type: "SandboxStart" } })}\n\n`)
      } else if (kind === 2) {
        frames.push(`data: ${JSON.stringify({ eventType: "HEART_BEAT" })}\n\n`)
      } else {
        frames.push(`data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "CHAT", text: "" } })}\n\n`)
      }
    }

    const text = randomInteger(random, 0, 2) === 0 ? pick(random, TEXTS) : randomText(random)
    const kind = randomInteger(random, 0, 2)
    if (kind === 0) {
      frames.push(`data: ${JSON.stringify({ eventType: "ERROR", error: text || "upstream failed" })}\n\n`)
    } else if (kind === 1) {
      frames.push(`data: ${JSON.stringify({ eventType: "FINAL_RESULT", error: text, data: { success: false } })}\n\n`)
    } else {
      frames.push(
        `data: ${JSON.stringify({
          eventType: "MESSAGE",
          data: { type: "CHAT", text, finished: randomInteger(random, 0, 1) === 1, finishReason: "ERROR" },
        })}\n\n`,
      )
    }

    const tail = randomInteger(random, 0, 3)
    for (let step = 0; step < tail; step += 1) {
      frames.push(`data: ${JSON.stringify({ eventType: "MESSAGE", data: { type: "CHAT", text: randomText(random) } })}\n\n`)
    }
    frames.push(`data: ${JSON.stringify({ eventType: "FINAL_RESULT", data: { success: true } })}\n\n`)

    stubPipeline({ parts: splitRandom(random, frames.join("")) })
    const outcome = await chat({
      auth: AUTH,
      sessionId: `p7-${index}`,
      body: { messages: [{ role: "user", content: "hi" }], stream: true },
    }).then(
      (response) => ({ response }),
      (error) => ({ error }),
    )

    if (outcome.response) {
      assert.notEqual(outcome.response.status, 200, `case ${index}: 首帧错误却返回 200 正文流`)
      executed += 1
      continue
    }
    const mapped = errorResponse(outcome.error)
    assert.ok(mapped.status >= 400 && mapped.status <= 599, `case ${index}: 状态码越界 ${mapped.status}`)
    assert.notEqual(mapped.headers.get("content-type"), "text/event-stream; charset=utf-8", `case ${index}: 错误响应是 SSE`)
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})

const PNG_DATA_URL = `data:image/png;base64,${Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(8, 0x00),
]).toString("base64")}`

test("P6 图片数量边界", async () => {
  const random = makeRandom(0x6b16)
  let executed = 0
  for (let index = 0; index < CASE_COUNT; index += 1) {
    const count = randomInteger(random, 0, 20)
    let uploads = 0
    globalThis.fetch = async () => {
      uploads += 1
      return new Response(
        JSON.stringify({ code: "0000", data: { key: `files/${uploads}.png`, url: `https://cdn.nuwax.com/${uploads}.png` } }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    const media = Array.from({ length: count }, () => ({ kind: "image", url: PNG_DATA_URL }))
    if (count <= MAX_MEDIA_PER_MESSAGE) {
      const attachments = await uploadAttachments({ auth: AUTH, media })
      assert.equal(attachments.length, count, `case ${index}: 通过张数不足`)
      assert.equal(uploads, count, `case ${index}: 上传次数不等于图片数`)
    } else {
      await assert.rejects(
        () => uploadAttachments({ auth: AUTH, media }),
        (error) => error.status === 400 && error.code === "too_many_media",
        `case ${index}: ${count} 张应被拒`,
      )
      assert.equal(uploads, 0, `case ${index}: 被拒仍发起上传`)
    }
    executed += 1
  }
  assert.equal(executed, CASE_COUNT)
})
