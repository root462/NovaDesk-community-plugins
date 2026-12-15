// tests/tool-schema.test.mjs —— Marvis 工具 schema 兼容
//
// 实测：DSH 的 bash 工具 parameters 省略了 type:"object"，Marvis 直接 400
// invalid parameter；补上后 57 个工具 + reasoning_effort + 流式全部 200。

import test from "node:test"
import assert from "node:assert/strict"

import { withObjectType, normalizeTools } from "../src/marvis/tool-schema.mjs"

const BASH = {
  type: "function",
  function: {
    name: "bash",
    description: "run",
    parameters: {
      additionalProperties: false,
      properties: {
        command: { type: "string" },
        description: { type: "string" },
        idle_seconds: { maximum: 900, minimum: 1, type: "integer" },
      },
      required: ["command", "description"],
    },
  },
}

test("缺少 type 的 parameters 补成 object，且不动 additionalProperties", () => {
  const out = withObjectType(BASH.function.parameters)
  assert.equal(out.type, "object")
  assert.equal(out.additionalProperties, false)
  assert.deepEqual(out.required, ["command", "description"])
  assert.equal(out.properties.command.type, "string")
})

test("递归补嵌套 object", () => {
  const schema = {
    properties: {
      opts: { properties: { level: { type: "integer" } } },
      list: { type: "array", items: { properties: { x: { type: "string" } } } },
    },
  }
  const out = withObjectType(schema)
  assert.equal(out.type, "object")
  assert.equal(out.properties.opts.type, "object")
  assert.equal(out.properties.list.items.type, "object")
})

test("已经有 type 时原样返回（同一引用）", () => {
  const schema = { type: "object", properties: { a: { type: "string" } } }
  assert.equal(withObjectType(schema), schema)
})

test("normalizeTools：只改需要改的工具，返回新数组", () => {
  const typed = { type: "function", function: { name: "x", parameters: { type: "object", properties: {} } } }
  const out = normalizeTools([BASH, typed])
  assert.notEqual(out, undefined)
  assert.equal(out[0].function.parameters.type, "object")
  assert.equal(out[1], typed, "已合规的工具保持原对象")
})

test("normalizeTools：全部合规时返回原数组", () => {
  const tools = [{ type: "function", function: { name: "x", parameters: { type: "object", properties: {} } } }]
  assert.equal(normalizeTools(tools), tools)
  assert.equal(normalizeTools(undefined), undefined)
})

// —— 第二类 3000101：\p{…} / \P{…} 正则 ——
// 现场：BaoCut 的 mcp__baocut__skills_read 在 properties.id.pattern 里用了
// ^[\p{Ll}\p{Lo}…]+$，marvis/deepseek-v4-1-flash-261017（main-auto）整轮 400。

const UNICODE_PATTERN = "^[\\p{Ll}\\p{Lo}\\p{Lm}\\p{M}\\p{Nd}]+(?:-[\\p{Ll}\\p{Lo}]+)*$"

test("删掉含 \\p{…} 的 pattern，其余字段原样保留", () => {
  const schema = {
    type: "object",
    properties: {
      id: { type: "string", maxLength: 64, pattern: UNICODE_PATTERN, description: "id" },
      path: { type: "string", pattern: "^[a-z0-9/._-]+$", minLength: 1 },
    },
    required: ["id"],
    additionalProperties: false,
  }
  const out = withObjectType(schema)
  assert.equal("pattern" in out.properties.id, false)
  assert.equal(out.properties.id.maxLength, 64)
  assert.equal(out.properties.id.description, "id")
  assert.equal(out.properties.path.pattern, "^[a-z0-9/._-]+$", "ASCII 正则不动")
  assert.deepEqual(out.required, ["id"])
  assert.equal(out.additionalProperties, false)
})

test("删 \\P{…}，也删嵌套数组里的 \\p{…}", () => {
  const schema = {
    type: "object",
    properties: {
      a: { type: "string", pattern: "\\P{L}+" },
      b: { type: "array", items: { type: "string", pattern: "^\\p{Lu}$" } },
    },
  }
  const out = withObjectType(schema)
  assert.equal("pattern" in out.properties.a, false)
  assert.equal("pattern" in out.properties.b.items, false)
})

test("没有 \\p{…} 的 pattern 原样返回（同一引用）", () => {
  const schema = { type: "object", properties: { a: { type: "string", pattern: "^a+$" } } }
  assert.equal(withObjectType(schema), schema)
})

test("normalizeTools：支持 anthropic 的 input_schema", () => {
  const tools = [{
    name: "mcp__baocut__skills_read",
    description: "read a skill",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", pattern: UNICODE_PATTERN } },
      required: ["id"],
      additionalProperties: false,
    },
  }]
  const out = normalizeTools(tools)
  assert.notEqual(out, tools)
  assert.equal("pattern" in out[0].input_schema.properties.id, false)
  assert.deepEqual(out[0].input_schema.required, ["id"])
})

test("normalizeTools：支持 responses 的平铺 parameters", () => {
  const tools = [{ type: "function", name: "x", parameters: { properties: { id: { type: "string", pattern: "\\p{L}" } } } }]
  const out = normalizeTools(tools)
  assert.notEqual(out, tools)
  assert.equal(out[0].parameters.type, "object")
  assert.equal("pattern" in out[0].parameters.properties.id, false)
})
