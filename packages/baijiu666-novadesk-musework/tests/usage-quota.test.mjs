import assert from "node:assert/strict"
import test from "node:test"

import { clearUsageCache, computeUsage } from "../src/usage.mjs"

const WHITELIST = new Set([
  "name", "used", "amount", "limit", "unit", "display", "resetsAt", "resetSecs",
  "span", "model", "models", "notModels", "family", "pool", "aside", "runsOutAt",
  "runsOut", "outlasts", "credits", "balance", "balanceText", "free", "marker",
])

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
}

function rowsFetch(rows) {
  return async (input) => {
    const url = String(input?.url || input)
    if (url.endsWith("/credits/balance")) return json({ data: rows, result: "ok" })
    if (url.endsWith("/subscription")) return json({ data: { tier_label: "Free" }, result: "ok" })
    return json({ code: "NOT_FOUND" })
  }
}

async function usageOf(rows, accountId) {
  clearUsageCache()
  const value = await computeUsage({ fetchImpl: rowsFetch(rows), token: `token-${accountId}`, accountId })
  clearUsageCache()
  return value
}

test("判定表第 1 行：没有总量只有剩余时给余额窗口，主窗口与池窗口都给 balanceText", async () => {
  const usage = await usageOf([{ credit_type: "bonus", remaining_credits: 1200 }], "row1")
  assert.deepEqual(usage.windows.map((window) => window.name), ["积分", "奖励余额"])
  for (const window of usage.windows) {
    assert.equal(window.balance, 1200)
    assert.equal(window.balanceText, "1200")
    assert.equal(window.unit, "积分")
    assert.equal("limit" in window, false)
    assert.equal("amount" in window, false)
    assert.equal("used" in window, false)
  }
  assert.equal("aside" in usage.windows[1], false)
  assert.equal(usage.windows[1].pool, "积分")
  assert.equal("pool" in usage.windows[0], false)
})

test("判定表第 2 行：总量与剩余画条，不给 display", async () => {
  const usage = await usageOf([
    { credit_type: "daily", total_credits: 100, remaining_credits: 91 },
    { credit_type: "bonus", total_credits: 200, remaining_credits: 200 },
  ], "row2")
  const [main, daily, bonus] = usage.windows
  assert.deepEqual(usage.windows.map((window) => window.name), ["积分", "每日刷新积分", "奖励余额"])
  assert.equal(main.amount, 9)
  assert.equal(main.limit, 300)
  assert.equal(main.used, 3)
  assert.equal("display" in main, false)
  assert.equal(daily.amount, 9)
  assert.equal(daily.limit, 100)
  assert.deepEqual(["aside" in daily, "aside" in bonus], [false, false])
  assert.ok(daily.resetsAt)
})

test("判定表第 4 行：总量与剩余都为 0 显示无可用额度", async () => {
  const usage = await usageOf([{ credit_type: "daily", total_credits: 0, remaining_credits: 0 }], "row4")
  for (const window of usage.windows) {
    assert.equal(window.display, "无可用额度")
    assert.equal("balance" in window, false)
    assert.equal("limit" in window, false)
  }
})

test("判定表第 6 行：额度字段全缺失显示未提供额度数据", async () => {
  const usage = await usageOf([{ credit_type: "daily" }], "row6")
  assert.equal(usage.windows[0].display, "未提供额度数据")
  assert.equal(usage.windows[1].display, "未提供额度数据")
  assert.equal("amount" in usage.windows[1], false)
  assert.equal("used" in usage.windows[1], false)
})

test("判定表第 5 行：总量为负显示未设上限", async () => {
  const { quotaWindowOf } = (await import("../src/usage.mjs"))._internal
  assert.deepEqual(quotaWindowOf("积分", -1, 5), { name: "积分", unit: "积分", display: "未设上限" })
})

test("余额数组为空时只给一条未提供额度数据的文字窗口", async () => {
  const usage = await usageOf([], "empty")
  assert.deepEqual(usage.windows, [{ name: "积分", unit: "积分", display: "未提供额度数据" }])
})

test("缺失值不写 0：有总量没有剩余时不画条", async () => {
  const usage = await usageOf([{ credit_type: "bonus", total_credits: 300 }], "missing")
  for (const window of usage.windows) {
    assert.equal(window.display, "未提供额度数据")
    assert.equal("amount" in window, false)
    assert.equal("used" in window, false)
    assert.equal("marker" in window, false)
  }
})

test("同单位多窗口：主窗口不写 pool，池窗口带 pool 且不写 aside", async () => {
  const usage = await usageOf([
    { credit_type: "daily", total_credits: 100, remaining_credits: 91 },
    { credit_type: "bonus", total_credits: 200, remaining_credits: 150 },
    { credit_type: "monthly", total_credits: 500, remaining_credits: 500 },
  ], "pool")
  assert.equal(usage.windows.length, 4)
  const [main, ...pools] = usage.windows
  assert.equal("pool" in main, false)
  assert.equal("aside" in main, false)
  for (const window of pools) {
    assert.equal(window.pool, "积分")
    assert.equal("aside" in window, false)
  }
  assert.equal(new Set(usage.windows.map((window) => window.name)).size, 4)
})

test("只有一个窗口时不写 pool", async () => {
  const usage = await usageOf([], "single")
  assert.equal(usage.windows.length, 1)
  assert.equal("pool" in usage.windows[0], false)
})

test("窗口只用宿主白名单字段", async () => {
  const samples = [
    [{ credit_type: "daily", total_credits: 100, remaining_credits: 91 }],
    [{ credit_type: "bonus", remaining_credits: 1200 }],
    [{ credit_type: "monthly", total_credits: 0, remaining_credits: 0 }],
    [{ credit_type: "daily" }],
    [],
  ]
  for (const [index, rows] of samples.entries()) {
    const usage = await usageOf(rows, `whitelist-${index}`)
    for (const window of usage.windows) {
      for (const key of Object.keys(window)) assert.ok(WHITELIST.has(key), `多余字段 ${key}`)
    }
  }
})
