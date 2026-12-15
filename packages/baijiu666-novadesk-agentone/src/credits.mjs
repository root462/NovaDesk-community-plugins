import { CUSTOMER_STATE_PATH, ORIGIN, REQUEST_TIMEOUT_MS } from "./provider.mjs"
import { request } from "./http.mjs"

export async function readCustomerState(token, { fetchImpl = globalThis.fetch, origin = ORIGIN, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const res = await request(`${origin}${CUSTOMER_STATE_PATH}`, {
    token,
    fetchImpl,
    timeout,
    headers: { accept: "application/json" },
  })
  return res
}

const num = (value) => {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function isoOr(value) {
  const text = String(value ?? "").trim()
  if (!text) return undefined
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

export function usageFromCustomer(state) {
  const customer = state && typeof state === "object" ? state : {}
  const sub = Array.isArray(customer.active_subscriptions) ? customer.active_subscriptions[0] : null
  const meters = Array.isArray(customer.active_meters) ? customer.active_meters.filter(Boolean) : []

  const periodEnd = isoOr(sub?.current_period_end ?? meters[0]?.current_period_end)
  const amount = num(sub?.amount)
  const currency = String(sub?.currency ?? "").trim().toUpperCase()
  const plan = !sub ? "Free" : amount && amount > 0 ? `${currency || "USD"} ${amount}/${sub?.recurring_interval || "mo"}` : "Free"

  let consumed = 0
  let credited = 0
  let balance = 0
  let hasLimit = false
  let hasBalance = false
  for (const meter of meters) {
    const c = num(meter.consumed_units)
    const l = num(meter.credited_units)
    const b = num(meter.balance)
    if (c !== null) consumed += c
    if (l !== null) {
      credited += l
      if (l > 0) hasLimit = true
    }
    if (b !== null) {
      balance += b
      hasBalance = true
    }
  }
  consumed = round2(consumed)
  credited = round2(credited)
  balance = round2(balance)

  const windows = []
  if (hasLimit) {
    windows.push({
      name: "Credits",
      used: Math.max(0, round2((consumed / credited) * 100)),
      amount: consumed,
      limit: credited,
      unit: "credits",
      display: `${fmt(consumed)} / ${fmt(credited)} credits`,
      ...(periodEnd ? { resetsAt: periodEnd } : {}),
    })
  } else if (hasBalance) {
    windows.push({
      name: "Credits",
      balance,
      unit: "Credits",
      display: `${fmt(balance)} credits`,
    })
  }

  return {
    plan,
    ...(customer.name || customer.email ? { user: String(customer.name || customer.email) } : {}),
    ...(periodEnd ? { until: periodEnd } : {}),
    ...(sub ? { renew: sub.cancel_at_period_end ? "off" : "auto" } : {}),
    windows,
  }
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function fmt(value) {
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })
}

export async function readUsage(token, { fetchImpl = globalThis.fetch } = {}) {
  if (!token) return { windows: [], error: "没有登录态", signIn: "expired" }
  let res
  try {
    res = await readCustomerState(token, { fetchImpl })
  } catch (error) {
    return { windows: [], error: `读取额度失败：${error?.message ?? error}` }
  }
  if (res.status === 401 || res.status === 403) {
    return { windows: [], error: "登录已失效，请重新登录", signIn: "expired" }
  }
  if (!res.ok || !res.json) {
    return { windows: [], error: `读取额度失败：HTTP ${res.status}` }
  }
  try {
    return usageFromCustomer(res.json)
  } catch (error) {
    return { windows: [], error: `额度数据解析失败：${error?.message ?? error}` }
  }
}
