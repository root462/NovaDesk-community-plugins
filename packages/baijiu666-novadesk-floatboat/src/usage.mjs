import { PROVIDER_META } from "./manifest.mjs"

const PLAN_LEVEL_INDEX = { free: 0, lite: 1, plus: 2, pro: 3, max: 4 }

const CREDIT_WINDOW_NAME = "积分"
const CREDIT_UNIT = "积分"
const CREDIT_DISPLAY = Object.freeze({ missing: "未提供额度数据" })
const KILO = 1024
const MEGA = KILO * KILO
const SEPARATOR_PATTERN = /[\s,\u00a0\u2009，]/g
const CURRENCY_PATTERN = /^[$¥￥€£]/
const UNIT_SUFFIX_PATTERN = /^[kKmM]/

function plansOf() {
  const plans = PROVIDER_META.subscription?.plans
  return Array.isArray(plans) && plans.length > 0 ? plans : ["Free"]
}

function planNameOf(user, plans = plansOf()) {
  const level = String(user?.membershipLevel ?? "").trim().toLowerCase()
  const index = PLAN_LEVEL_INDEX[level]
  if (index !== undefined && plans[index]) return plans[index]
  if (user?.hasActiveSubscription === true) return plans[plans.length - 1] ?? plans[0]
  return plans[0]
}

export function creditAmountOf(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (value === null || value === undefined) return null
  let text = String(value).trim().replace(SEPARATOR_PATTERN, "").replace(CURRENCY_PATTERN, "")
  if (!text) return null
  const suffix = text.match(UNIT_SUFFIX_PATTERN)
  if (suffix !== null) text = text.slice(suffix[0].length)
  const number = Number(text)
  if (!Number.isFinite(number)) return null
  return suffix === null ? number : number * (suffix[0].toLowerCase() === "k" ? KILO : MEGA)
}

function creditText(value) {
  return String(Math.round(value * 100) / 100)
}

export function buildUsage(user, { accountId } = {}) {
  const credits = creditAmountOf(user?.credits)

  const windows =
    credits === null
      ? [{ name: CREDIT_WINDOW_NAME, unit: CREDIT_UNIT, display: CREDIT_DISPLAY.missing }]
      : [{ name: CREDIT_WINDOW_NAME, balance: credits, unit: CREDIT_UNIT, balanceText: creditText(credits) }]

  const until = typeof user?.expiresAt === "string" && user.expiresAt ? new Date(user.expiresAt) : null
  const untilIso = until && Number.isFinite(until.getTime()) ? until.toISOString() : ""

  return {
    plan: planNameOf(user),
    user: accountId || user?.email || user?.name || undefined,
    windows,
    ...(untilIso ? { until: untilIso } : {}),
  }
}

export function usageError(message, { signIn } = {}) {
  return {
    error: String(message ?? "读取额度失败"),
    windows: [],
    ...(signIn === "expired" || signIn === "kept" || signIn === "renewed" ? { signIn } : {}),
  }
}
