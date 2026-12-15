import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import { usage } from "../src/quota.mjs"

const originalFetch = globalThis.fetch
const AUTH = { access: "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl" }

afterEach(() => {
  globalThis.fetch = originalFetch
})

function envelope(data) {
  return new Response(JSON.stringify({ code: "0000", message: "成功", data }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function stubQuota({ summary, subscription }) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const key = `${request.method} ${new URL(request.url).pathname}`
    calls.push(key)
    if (key === "GET /api/credit/summary") return summary()
    if (key === "GET /api/subscription/my") return subscription()
    throw new Error(`未预期的请求：${key}`)
  }
  return calls
}

test("四个积分窗口的字段与数值", async () => {
  const calls = stubQuota({
    summary: () => envelope({ totalCredit: 1338.53, subscriptionCredit: 0, purchaseCredit: 1338.53, activityCredit: 0, manualCredit: 9 }),
    subscription: () => envelope({ subscriptions: [] }),
  })
  const result = await usage({ auth: AUTH })
  assert.deepEqual(calls.sort(), ["GET /api/credit/summary", "GET /api/subscription/my"])
  assert.deepEqual(result.windows, [
    { name: "总积分", unit: "积分", balance: 1338.53, balanceText: "1338.53" },
    { name: "订阅积分", unit: "积分", balance: 0, balanceText: "0" },
    { name: "购买积分", unit: "积分", balance: 1338.53, balanceText: "1338.53" },
    { name: "活动积分", unit: "积分", balance: 0, balanceText: "0" },
  ])
})

test("缺字段时不出窗口，也不写 0", async () => {
  stubQuota({
    summary: () => envelope({ totalCredit: 5 }),
    subscription: () => envelope({ subscriptions: [] }),
  })
  const result = await usage({ auth: AUTH })
  assert.equal(result.windows.length, 1)
  assert.equal(result.windows[0].name, "总积分")
  assert.equal(result.windows[0].balance, 5)
  assert.equal(result.windows.some((window) => window.balance === 0), false)
})

test("全部字段缺失时窗口为空数组", async () => {
  stubQuota({ summary: () => envelope({}), subscription: () => envelope({}) })
  const result = await usage({ auth: AUTH })
  assert.deepEqual(result.windows, [])
})

test("非数字额度不出窗口", async () => {
  stubQuota({
    summary: () => envelope({ totalCredit: "abc", subscriptionCredit: null, purchaseCredit: "", activityCredit: "12.5" }),
    subscription: () => envelope({}),
  })
  const result = await usage({ auth: AUTH })
  assert.equal(result.windows.length, 1)
  assert.equal(result.windows[0].name, "活动积分")
  assert.equal(result.windows[0].balance, 12.5)
})

test("plan 取 subscriptions[0].planName", async () => {
  stubQuota({
    summary: () => envelope({ totalCredit: 1 }),
    subscription: () => envelope({ subscriptions: [{ planName: "免费版" }, { planName: "至尊版" }], currentSubscription: null }),
  })
  const result = await usage({ auth: AUTH })
  assert.equal(result.plan, "免费版")
  assert.equal("until" in result, false)
})

test("endTime 为 100 年后不写 until，正常结束时间写 ISO", async () => {
  stubQuota({
    summary: () => envelope({ totalCredit: 1 }),
    subscription: () => envelope({ subscriptions: [{ planName: "免费版", endTime: "2126-12-14T00:00:00.000Z" }] }),
  })
  const forever = await usage({ auth: AUTH })
  assert.equal("until" in forever, false)

  stubQuota({
    summary: () => envelope({ totalCredit: 1 }),
    subscription: () => envelope({ subscriptions: [{ planName: "进阶版", endTime: "2027-01-01T00:00:00.000Z" }] }),
  })
  const monthly = await usage({ auth: AUTH })
  assert.equal(monthly.plan, "进阶版")
  assert.equal(monthly.until, "2027-01-01T00:00:00.000Z")
})

test("subscriptions 为空或缺失时不写 plan", async () => {
  stubQuota({ summary: () => envelope({ totalCredit: 1 }), subscription: () => envelope({ subscriptions: [] }) })
  assert.equal("plan" in (await usage({ auth: AUTH })), false)

  stubQuota({ summary: () => envelope({ totalCredit: 1 }), subscription: () => envelope(null) })
  assert.equal("plan" in (await usage({ auth: AUTH })), false)
})

test("套餐接口失败不影响窗口", async () => {
  stubQuota({
    summary: () => envelope({ totalCredit: 7 }),
    subscription: () => new Response("", { status: 500 }),
  })
  const result = await usage({ auth: AUTH })
  assert.equal(result.windows.length, 1)
  assert.equal(result.windows[0].balance, 7)
})

test("两个接口都失败时抛错", async () => {
  stubQuota({
    summary: () => new Response("", { status: 500 }),
    subscription: () => new Response("", { status: 500 }),
  })
  await assert.rejects(() => usage({ auth: AUTH }), (error) => error.status === 500)
})

test("额度请求带 ticket Cookie 与 x-client-type", async () => {
  const headers = []
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    headers.push(Object.fromEntries(request.headers))
    return envelope({})
  }
  await usage({ auth: AUTH })
  assert.equal(headers.length, 2)
  for (const entry of headers) {
    assert.equal(entry.cookie, `ticket=${AUTH.access}`)
    assert.equal(entry["x-client-type"], "nuwax")
  }
})
