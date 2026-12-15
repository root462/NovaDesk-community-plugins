import assert from "node:assert/strict"
import test from "node:test"

import { modelEntry } from "../src/catalog.mjs"
import { _internal } from "../src/usage.mjs"

const { quotaWindowOf, amountText } = _internal

const WHITELIST = new Set([
  "name", "used", "amount", "limit", "unit", "display", "resetsAt", "resetSecs",
  "span", "model", "models", "notModels", "family", "pool", "aside", "runsOutAt",
  "runsOut", "outlasts", "credits", "balance", "balanceText", "free", "marker",
])

function randomGenerator(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

test("属性：有总量时窗口必有 limit/amount/used，used 落在 0–100", () => {
  const random = randomGenerator(20261209)
  for (let index = 0; index < 500; index += 1) {
    const total = 1 + Math.floor(random() * 1_000_000)
    const remaining = Math.floor(random() * total * 1.2)
    const window = quotaWindowOf("积分", total, remaining)
    assert.equal(window.limit, total)
    assert.equal(window.amount, Math.max(0, total - remaining))
    assert.ok(window.used >= 0 && window.used <= 100)
    assert.equal(window.marker, window.used > 0 ? window.used : undefined)
    assert.equal("display" in window, false)
    assert.equal("balance" in window, false)
  }
})

test("属性：没有总量但有剩余时给余额窗口，balanceText 是纯数字", () => {
  const random = randomGenerator(20261210)
  for (let index = 0; index < 500; index += 1) {
    const remaining = index === 0 ? 0 : 1 + Math.floor(random() * 10_000_000)
    const window = quotaWindowOf("积分", 0, remaining)
    if (remaining > 0) {
      assert.equal(window.balance, remaining)
      assert.equal(window.balanceText, amountText(remaining))
      assert.doesNotMatch(window.balanceText, /,/)
      assert.equal(window.unit, "积分")
      assert.equal("display" in window, false)
    } else {
      assert.equal(window.display, "无可用额度")
      assert.equal("balance" in window, false)
    }
    assert.equal("limit" in window, false)
    assert.equal("amount" in window, false)
    assert.equal("used" in window, false)
  }
})

test("属性：判定表七行输出只用白名单字段，画条不带 display/balance", () => {
  const random = randomGenerator(20261212)
  for (let index = 0; index < 500; index += 1) {
    const total = Math.floor(random() * 2000) - 100
    const remaining = random() < 0.2 ? null : Math.floor(random() * 2500)
    const window = quotaWindowOf("积分", total === 0 && random() < 0.5 ? 0 : total, remaining)
    for (const key of Object.keys(window)) assert.ok(WHITELIST.has(key), `多余字段 ${key}`)
    if ("limit" in window) {
      assert.ok(window.limit > 0)
      assert.equal("display" in window, false)
      assert.equal("balance" in window, false)
    }
    if ("balance" in window) {
      assert.equal(typeof window.balance, "number")
      assert.ok(window.balanceText === String(Math.round(window.balance * 100) / 100))
    }
    if ("display" in window) {
      assert.equal("limit" in window, false)
      assert.equal("amount" in window, false)
      assert.equal("used" in window, false)
    }
  }
})

test("属性：模型 limit 恒大于 0，attachment 恒为 false", () => {
  const random = randomGenerator(20261211)
  for (let index = 0; index < 500; index += 1) {
    const context = random() < 0.5 ? Math.floor(random() * 300_000) : undefined
    const output = random() < 0.5 ? Math.floor(random() * 32_000) : undefined
    const supportsImages = random() < 0.5
    const entry = modelEntry({
      key: `model-${index}`,
      supports_images: supportsImages,
      credit_usage_rate: random(),
      reasoning_efforts: ["low", "high"],
      context_window: context,
      max_output_tokens: output,
    })
    assert.ok(entry.limit.context > 0)
    assert.ok(entry.limit.output > 0)
    if (Number.isInteger(context) && context > 0) assert.equal(entry.limit.context, context)
    if (Number.isInteger(output) && output > 0) assert.equal(entry.limit.output, output)
    assert.equal(entry.capabilities.attachment, false)
    assert.equal(entry.capabilities.input.image, supportsImages)
    assert.equal(typeof entry.capabilities.input.image, "boolean")
  }
})
