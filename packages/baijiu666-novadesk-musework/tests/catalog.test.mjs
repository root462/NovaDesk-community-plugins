import assert from "node:assert/strict"
import test from "node:test"

import {
  clearAgentCache,
  fetchCatalog,
  modelEntry,
  modelKeyOf,
  modelMapOf,
  modelsResponse,
  resolveAgentChannel,
  staticModels,
} from "../src/catalog.mjs"

const RAW = {
  key: "gpt-6-luna",
  name: "GPT-6 Luna",
  description: "Efficient for focused, high-volume tasks",
  category: "basic",
  available: true,
  credit_usage_rate: 0.3,
  supports_images: true,
  reasoning_efforts: ["low", "medium", "high"],
  default_reasoning_effort: "medium",
}

test("modelEntry 保留 key/name/rate 与能力字段", () => {
  const entry = modelEntry(RAW)
  assert.equal(entry.id, "gpt-6-luna")
  assert.equal(entry.name, "GPT-6 Luna")
  assert.equal(entry.rate, 0.3)
  assert.equal(entry.free, false)
  assert.equal(entry.capabilities.reasoning, true)
  assert.equal(entry.capabilities.attachment, false)
  assert.equal(entry.capabilities.toolcall, false)
  assert.equal(entry.capabilities.input.image, true)
  assert.equal(entry.limit.context, 128000)
  assert.equal(entry.limit.output, 8192)
  assert.deepEqual(Object.keys(entry.variants), ["low", "medium", "high"])
})

test("目录给出上下文与输出上限时按接口字段取值", () => {
  const entry = modelEntry({ ...RAW, context_window: 256000, max_output_tokens: 16000 })
  assert.equal(entry.limit.context, 256000)
  assert.equal(entry.limit.output, 16000)
})

test("supports_images=false 时关闭图片能力", () => {
  const entry = modelEntry({ ...RAW, supports_images: false })
  assert.equal(entry.capabilities.attachment, false)
  assert.equal(entry.capabilities.input.image, false)
})

test("没有 reasoning_efforts 时不开思考档位", () => {
  const entry = modelEntry({ ...RAW, reasoning_efforts: [] })
  assert.equal(entry.capabilities.reasoning, false)
  assert.equal(entry.variants, undefined)
})

test("缺少 key 的条目被丢弃", () => {
  assert.equal(modelEntry({ name: "no key" }), null)
  assert.deepEqual(Object.keys(modelMapOf([RAW, { name: "x" }])), ["gpt-6-luna"])
})

test("deepseek-v4-1-flash 实测忽略图片：即使目录 supports_images=true 也关闭 image", () => {
  const entry = modelEntry({ ...RAW, key: "deepseek-v4-1-flash", supports_images: true })
  assert.equal(entry.capabilities.input.image, false)
})

test("staticModels 覆盖真实目录的全部 5 个模型", () => {
  const models = staticModels()
  assert.deepEqual(Object.keys(models).sort(), [
    "deepseek-v4-1-flash",
    "gpt-6-luna",
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
  ])
  for (const entry of Object.values(models)) {
    assert.equal(entry.attachment, false)
    assert.equal(entry.tool_call, false)
    assert.ok(entry.limit.context > 0)
    assert.ok(entry.limit.output > 0)
  }
})

test("modelsResponse 是 OpenAI /v1/models 形状", async () => {
  const response = modelsResponse(staticModels())
  assert.equal(response.status, 200)
  const json = await response.json()
  assert.equal(json.object, "list")
  assert.equal(json.data.length, 5)
  assert.ok(json.data.every((item) => item.object === "model" && item.owned_by === "musework"))
})

test("modelKeyOf 去掉 provider 前缀", () => {
  assert.equal(modelKeyOf("musework/deepseek-v4-1-flash"), "deepseek-v4-1-flash")
  assert.equal(modelKeyOf("deepseek-v4-1-flash"), "deepseek-v4-1-flash")
  assert.equal(modelKeyOf(""), "")
  assert.equal(modelKeyOf(undefined), "")
})

test("agent single-flight 不因一个调用方取消而拖垮其他调用方", async () => {
  clearAgentCache()
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const impl = async () => {
    calls += 1
    await gate
    return new Response(JSON.stringify({
      data: { agents: [{ agent_id: "a", agent_status: "active", channels: [{ channel_id: "c", channel_type: "web" }] }] },
    }), { status: 200 })
  }
  const controller = new AbortController()
  const first = resolveAgentChannel(impl, { token: "token", cacheKey: "same", signal: controller.signal })
  const second = resolveAgentChannel(impl, { token: "token", cacheKey: "same" })
  await new Promise((resolve) => setImmediate(resolve))
  controller.abort(new Error("cancel-one"))
  release()
  await assert.rejects(first, /cancel-one/)
  assert.deepEqual(await second, { agentId: "a", channelId: "c" })
  assert.equal(calls, 1)
})

test("fetchCatalog 返回目录中的全部模型，包括 available:false", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    data: {
      models: [
        { key: "gpt-6-astra", name: "GPT-6 Astra", available: false, credit_usage_rate: 5, supports_images: true, reasoning_efforts: ["medium"] },
        { key: "gpt-6-luna", name: "GPT-6 Luna", available: true, credit_usage_rate: 0.3, supports_images: true, reasoning_efforts: ["medium"] },
      ],
      default_basic: "gpt-6-luna",
    },
  }), { status: 200, headers: { "Content-Type": "application/json" } })

  const { models } = await fetchCatalog(fetchImpl, { token: "t", device: { id: "d" }, locale: "zh-CN" })
  assert.deepEqual(Object.keys(models), ["gpt-6-astra", "gpt-6-luna", "gpt-image-2"])
  assert.equal(models["gpt-6-astra"].available, false)
  assert.equal(models["gpt-6-astra"].tag, "订阅门槛")
  assert.equal(models["gpt-6-luna"].available, true)
  assert.equal(models["gpt-6-luna"].tag, undefined)
})

test("fetchCatalog 只有不可用模型时也全部返回", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    data: {
      models: [
        { key: "gpt-6-astra", name: "GPT-6 Astra", available: false, credit_usage_rate: 5, supports_images: true, reasoning_efforts: ["medium"] },
      ],
    },
  }), { status: 200, headers: { "Content-Type": "application/json" } })

  const { models } = await fetchCatalog(fetchImpl, { token: "t", device: { id: "d" } })
  assert.deepEqual(Object.keys(models), ["gpt-6-astra", "gpt-image-2"])
  assert.equal(models["gpt-6-astra"].available, false)
})

test("工具调用实测不支持：所有模型 toolcall 为 false", () => {
  for (const [id, entry] of Object.entries(staticModels())) {
    assert.equal(entry.capabilities.toolcall, false, `${id} toolcall 应为 false`)
    assert.equal(entry.tool_call, false, `${id} tool_call 应为 false`)
  }
})

test("目录额外提供生图模型 gpt-image-2：输出 image，不混进静态兜底", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    data: { models: [{ key: "gpt-6-luna", name: "Luna", available: true, credit_usage_rate: 0.3, supports_images: true, reasoning_efforts: ["medium"] }] },
  }), { status: 200, headers: { "Content-Type": "application/json" } })
  const { models } = await fetchCatalog(fetchImpl, { token: "t", device: { id: "d" } })
  const image = models["gpt-image-2"]
  assert.ok(image)
  assert.equal(image.capabilities.output.image, true)
  assert.equal(image.capabilities.output.text, false)
  assert.equal(image.capabilities.input.text, true)
  assert.equal(image.available, true)
  assert.equal(Object.hasOwn(staticModels(), "gpt-image-2"), false)
})
