import test from "node:test"
import assert from "node:assert/strict"
import { buildUsage, usageError } from "../src/usage.mjs"

test("只有余额时给 balance + balanceText，不伪造总量与已用", () => {
  const usage = buildUsage(
    { credits: 448, membershipLevel: "free", hasActiveSubscription: false, email: "a@b.c" },
    { accountId: "a@b.c" },
  )
  assert.equal(usage.plan, "Free")
  assert.equal(usage.user, "a@b.c")
  assert.equal(usage.balance, undefined)
  assert.equal(usage.windows.length, 1)
  assert.deepEqual(usage.windows[0], { name: "积分", balance: 448, unit: "积分", balanceText: "448" })
})

test("大数字 balanceText 是纯数字，不用 toLocaleString", () => {
  const window = buildUsage({ credits: 12996 }).windows[0]
  assert.equal(window.balance, 12996)
  assert.equal(window.balanceText, "12996")
})

test("字符串与千分位余额按 8.0 归一", () => {
  assert.deepEqual(buildUsage({ credits: "1,299.5" }).windows[0], { name: "积分", balance: 1299.5, unit: "积分", balanceText: "1299.5" })
  assert.deepEqual(buildUsage({ credits: "448" }).windows[0], { name: "积分", balance: 448, unit: "积分", balanceText: "448" })
})

test("余额为 0 时显示 0，不当成缺失", () => {
  assert.deepEqual(buildUsage({ credits: 0 }).windows[0], { name: "积分", balance: 0, unit: "积分", balanceText: "0" })
})

test("上游没说余额时给标准文案，不用 aside 冒充附加窗口", () => {
  const usage = buildUsage({}, {})
  assert.equal(usage.balance, undefined)
  assert.deepEqual(usage.windows, [{ name: "积分", unit: "积分", display: "未提供额度数据" }])
})

test("套餐名来自清单的 plans，按 membershipLevel 取", () => {
  assert.equal(buildUsage({ credits: 1, membershipLevel: "free" }).plan, "Free")
  assert.equal(buildUsage({ credits: 1, membershipLevel: "pro" }).plan, "Pro")
  assert.equal(buildUsage({ credits: 1, membershipLevel: "max" }).plan, "Max")
  assert.equal(buildUsage({ credits: 1, membershipLevel: "unknown" }).plan, "Free")
  assert.equal(buildUsage({ credits: 1, hasActiveSubscription: true }).plan, "Max")
})

test("到期时间来自 billing.expiresAt", () => {
  const usage = buildUsage({ credits: 1, expiresAt: "2026-12-31T00:00:00.000Z" })
  assert.equal(usage.until, "2026-12-31T00:00:00.000Z")
  assert.equal(buildUsage({ credits: 1 }).until, undefined)
})

test("错误卡片不夹带 token，signIn 只认契约三个值", () => {
  const usage = usageError("登录过期了", { signIn: "expired" })
  assert.equal(usage.error, "登录过期了")
  assert.equal(usage.signIn, "expired")
  assert.deepEqual(usage.windows, [])
  assert.equal(usageError("x", { signIn: "whatever" }).signIn, undefined)
})
