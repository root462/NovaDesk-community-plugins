import assert from "node:assert/strict"
import { test } from "node:test"
import { modelRecordCount, packHistory, readArchive } from "../history.mjs"

test("工具调用和结果保持在历史的同一侧", () => {
  const history = Array.from({ length: 16 }, (_, index) => [
    { role: "user", content: `request-${index}` },
    { type: "function_call", call_id: `call-${index}`, name: "tool", arguments: "{}" },
    { type: "function_call_output", call_id: `call-${index}`, output: "ok" },
  ]).flat()
  const result = packHistory(history, { user: 8 })
  const archived = readArchive(result[0])
  assert.ok(archived)
  assert.equal(result.filter(item => item.role === "user").length, 4)
  for (const item of result.filter(value => value.type === "function_call_output")) {
    assert.ok(result.some(value => value.type === "function_call" && value.call_id === item.call_id))
  }
})

test("跨切点的引用带回对应原始条目", () => {
  const history = [
    { role: "user", content: "old" },
    { type: "function_call", id: "call-id", call_id: "call", name: "tool", arguments: "{}" },
    { role: "assistant", content: "many steps" },
    { type: "item_reference", id: "call-id" },
    { role: "user", content: "latest" },
  ]
  const result = packHistory(history, { model: 2 })
  assert.ok(!result[0]?.content?.[0]?.text?.startsWith("ChatflowsAI conversation archive"))
})

test("多模态附件作为原生输入保留，历史 JSON 不复制其载荷", () => {
  const image = { type: "input_image", image_url: "data:image/png;base64,large" }
  const history = Array.from({ length: 12 }, (_, index) => ({ role: "user", content: index === 0
    ? [{ type: "input_text", text: "keep the diagram" }, image]
    : `request-${index}` }))
  const result = packHistory(history, { user: 6 })
  const archive = readArchive(result[0])
  assert.equal(archive.attachments.length, 1)
  assert.equal(archive.attachments[0].type, "input_image")
  assert.ok(!JSON.stringify(archive.records).includes("base64,large"))
  assert.ok(result[0].content.some(part => part.type === "input_image"))
})

test("重复封装会展开前次 JSON 并保留最新纠正", () => {
  const first = packHistory(Array.from({ length: 18 }, (_, index) => ({ role: "user", content: `request-${index}` })), { user: 10 })
  const second = packHistory([...first, ...Array.from({ length: 12 }, (_, index) => ({ role: "user", content: `followup-${index}` }))], { user: 7 })
  const archive = readArchive(second[0])
  assert.ok(!JSON.stringify(archive.records).includes("{\\\"version\\\":1"))
  assert.ok(archive.records.some(record => record.content === "request-0"))
  assert.equal(second.at(-1).content, "followup-11")
})

test("模型输出计数包含推理与工具调用，不重复数工具结果", () => {
  assert.equal(modelRecordCount([{ role: "assistant" }, { type: "reasoning" }, { type: "function_call" }, { type: "function_call_output" }]), 3)
})
