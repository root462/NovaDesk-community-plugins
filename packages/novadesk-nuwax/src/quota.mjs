import { PATHS } from "./config.mjs"
import { request, responseData } from "./http.mjs"

const UNIT = "积分"
const POOLS = Object.freeze([
  { name: "总积分", field: "totalCredit" },
  { name: "订阅积分", field: "subscriptionCredit" },
  { name: "购买积分", field: "purchaseCredit" },
  { name: "活动积分", field: "activityCredit" },
])

function balanceWindowOf(name, value) {
  if (value === null || value === undefined || value === "") return null
  const balance = Number(value)
  if (!Number.isFinite(balance)) return null
  return { name, unit: UNIT, balance, balanceText: String(balance) }
}

function expiryOf(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return date.getFullYear() - new Date().getFullYear() >= 100 ? "" : date.toISOString()
}

function subscriptionOf(data) {
  const current = Array.isArray(data?.subscriptions) ? data.subscriptions[0] : null
  const planName = typeof current?.planName === "string" ? current.planName.trim() : ""
  const result = {}
  if (planName) result.plan = planName
  const until = expiryOf(current?.endTime)
  if (until) result.until = until
  return result
}

export async function usage({ auth, signal } = {}) {
  const [summary, subscription] = await Promise.allSettled([
    request({ auth, path: PATHS.creditSummary, method: "GET", signal }).then(responseData),
    request({ auth, path: PATHS.subscriptionMy, method: "GET", signal }).then(responseData),
  ])
  if (summary.status === "rejected" && subscription.status === "rejected") throw summary.reason
  const windows =
    summary.status === "fulfilled"
      ? POOLS.map((pool) => balanceWindowOf(pool.name, summary.value?.[pool.field])).filter(Boolean)
      : []
  const plan = subscription.status === "fulfilled" ? subscriptionOf(subscription.value) : {}
  return { ...plan, windows }
}
