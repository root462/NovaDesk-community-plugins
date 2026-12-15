import test from "node:test"
import assert from "node:assert/strict"

import { readUsage, usageFromCustomer } from "../src/credits.mjs"

const STATE = {
  id: "0d8bc7ab-1ee9-465d-904b-dec1a916817d",
  name: "白九",
  email: "someone@example.com",
  active_subscriptions: [
    {
      status: "active",
      amount: 0,
      currency: "usd",
      recurring_interval: "month",
      current_period_end: "2026-12-29T06:20:00.779466Z",
      cancel_at_period_end: false,
    },
  ],
  active_meters: [{ consumed_units: 0.4, credited_units: 100, balance: 99.6 }],
}

test("免费档：credits 窗口、used 是百分比、resetsAt 是 ISO", () => {
  const usage = usageFromCustomer(STATE)
  assert.equal(usage.plan, "Free")
  assert.equal(usage.renew, "auto")
  assert.equal(usage.until, "2026-12-29T06:20:00.779Z")
  assert.equal(usage.windows.length, 1)
  const [win] = usage.windows
  assert.equal(win.name, "Credits")
  assert.equal(win.used, 0.4)
  assert.equal(win.amount, 0.4)
  assert.equal(win.limit, 100)
  assert.equal(win.unit, "credits")
  assert.equal(win.display, "0.4 / 100 credits")
  assert.equal(win.resetsAt, "2026-12-29T06:20:00.779Z")
  assert.equal(win.aside, undefined)
})

test("不再单列 balance：它和 credits 窗口是同一个数，卡片上会重复", () => {
  const usage = usageFromCustomer(STATE)
  assert.equal("balance" in usage, false)
})

test("付费档：plan 用金额展示，取消续费时 renew=off", () => {
  const usage = usageFromCustomer({
    ...STATE,
    active_subscriptions: [{ ...STATE.active_subscriptions[0], amount: 8.99, cancel_at_period_end: true }],
  })
  assert.equal(usage.plan, "USD 8.99/month")
  assert.equal(usage.renew, "off")
})

test("额度耗尽：used 是 100 而不是缺省 0（否则会被顶到路由队首）", () => {
  const usage = usageFromCustomer({ ...STATE, active_meters: [{ consumed_units: 100, credited_units: 100, balance: 0 }] })
  const [win] = usage.windows
  assert.equal(win.used, 100)
  assert.equal(win.display, "100 / 100 credits")
})

test("超额：used 可以 > 100", () => {
  const usage = usageFromCustomer({ ...STATE, active_meters: [{ consumed_units: 120, credited_units: 100, balance: -20 }] })
  assert.equal(usage.windows[0].used, 120)
})

test("没有 meter：不出假窗口", () => {
  const usage = usageFromCustomer({ ...STATE, active_meters: [] })
  assert.deepEqual(usage.windows, [])
})

test("没有上限但有余额：给可路由的钱包窗口，不带 used/amount/limit", () => {
  const usage = usageFromCustomer({ ...STATE, active_meters: [{ consumed_units: 12.5, credited_units: 0, balance: 87.5 }] })
  const [win] = usage.windows
  assert.equal(win.name, "Credits")
  assert.equal(win.balance, 87.5)
  assert.equal(win.unit, "Credits")
  assert.equal(win.display, "87.5 credits")
  assert.equal("used" in win, false)
  assert.equal("aside" in win, false)
  assert.equal("amount" in win, false)
  assert.equal("limit" in win, false)
})

test("钱包窗口：多个无上限 meter 的余额相加", () => {
  const usage = usageFromCustomer({
    ...STATE,
    active_meters: [
      { consumed_units: 1, credited_units: 0, balance: 40 },
      { consumed_units: 2, credited_units: 0, balance: 60.5 },
    ],
  })
  assert.equal(usage.windows.length, 1)
  assert.equal(usage.windows[0].balance, 100.5)
})

test("meter 只有消耗没有余额：同样不出窗口", () => {
  const usage = usageFromCustomer({ ...STATE, active_meters: [{ consumed_units: 3 }] })
  assert.deepEqual(usage.windows, [])
})

test("多个 meter：合并 credited/consumed", () => {
  const usage = usageFromCustomer({
    ...STATE,
    active_meters: [
      { consumed_units: 10, credited_units: 100, balance: 90 },
      { consumed_units: 30, credited_units: 300, balance: 270 },
    ],
  })
  const [win] = usage.windows
  assert.equal(win.amount, 40)
  assert.equal(win.limit, 400)
  assert.equal(win.used, 10)
})

test("完全没有 active_subscriptions：plan=Free，没有 renew", () => {
  const usage = usageFromCustomer({ active_meters: [{ consumed_units: 0, credited_units: 100, balance: 100 }] })
  assert.equal(usage.plan, "Free")
  assert.equal("renew" in usage, false)
  assert.equal(usage.windows[0].used, 0)
})

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

test("readUsage：401 → 标记过期并给 error", async () => {
  const usage = await readUsage("token-1234567890abcdef", { fetchImpl: async () => jsonResponse({ error: "unauthorized" }, 401) })
  assert.equal(usage.signIn, "expired")
  assert.ok(usage.error.includes("登录已失效"))
  assert.equal(usage.windows.length, 0)
})

test("readUsage：没有 token 时不发请求", async () => {
  let called = false
  const usage = await readUsage("", { fetchImpl: async () => ((called = true), jsonResponse(STATE)) })
  assert.equal(called, false)
  assert.ok(usage.error)
})

test("readUsage：网络异常退化成 error，不抛", async () => {
  const usage = await readUsage("token-1234567890abcdef", {
    fetchImpl: async () => {
      throw new Error("connection reset")
    },
  })
  assert.ok(usage.error.includes("connection reset"))
})
