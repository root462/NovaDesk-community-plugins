import assert from "node:assert/strict"
import { test } from "node:test"
import { inspectStream } from "../stream-limits.mjs"

const encoder = new TextEncoder()
const failure = 'event: response.failed\r\ndata: {"type":"response.failed","response":{"error":{"code":"session_turn_limit_exceeded","message":"当前会话已满 20 轮😀"}}}\r\n\r\n'

test("分片 UTF-8 和 CRLF SSE 完整保留且读取轮次", async () => {
  const bytes = encoder.encode(failure)
  const stream = new ReadableStream({ start(controller) {
    for (let index = 0; index < bytes.length; index++) controller.enqueue(bytes.subarray(index, index + 1))
    controller.close()
  } })
  const remembered = []
  const result = await inspectStream(new Response(stream, { headers: { "content-type": "text/event-stream" } }), async value => remembered.push(value))
  assert.deepEqual(result.feedback, { metric: "user", limit: 20 })
  assert.equal(await result.response.text(), failure)
  assert.deepEqual(remembered, [{ metric: "user", limit: 20 }])
})

test("慢流开头超时不阻塞，后续失败仍记录且不改写字节", async () => {
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(encoder.encode(": keepalive\n\n"))
    setTimeout(() => { controller.enqueue(encoder.encode(failure)); controller.close() }, 80)
  } })
  const remembered = []
  const started = Date.now()
  const result = await inspectStream(new Response(stream, { headers: { "content-type": "text/event-stream" } }), async value => remembered.push(value), { timeoutMs: 10 })
  assert.ok(Date.now() - started < 70)
  assert.equal(result.feedback, undefined)
  assert.equal(await result.response.text(), ": keepalive\n\n" + failure)
  assert.equal(remembered.length, 1)
})

test("文本和工具输出后的超限不会作为可重试的开头错误", async () => {
  for (const type of ["response.output_text.delta", "response.output_item.added"]) {
    const prefix = `event: ${type}\ndata: ${JSON.stringify({ type, delta: "text" })}\n\n`
    const result = await inspectStream(new Response(prefix + failure, { headers: { "content-type": "text/event-stream" } }), async () => {})
    assert.equal(result.feedback, undefined)
    assert.equal(await result.response.text(), prefix + failure)
  }
})

test("下游取消会取消上游读取", async () => {
  let cancelled = false
  const stream = new ReadableStream({ pull() {}, cancel() { cancelled = true } })
  const result = await inspectStream(new Response(stream, { headers: { "content-type": "text/event-stream" } }), async () => {}, { peek: false })
  await result.response.body.cancel()
  assert.equal(cancelled, true)
})
