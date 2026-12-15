import { remember } from "./cache.mjs"
import { fetchBalance, fetchSubscription } from "./catalog.mjs"

const USAGE_TTL = 60_000
const usageCache = new Map()
const pending = new Map()
const generations = new Map()

const UNIT = "积分"
const MAIN_WINDOW = "积分"
const POOL_LABELS = new Map([
  ["daily", "每日刷新积分"],
  ["bonus", "奖励余额"],
  ["monthly", "每月积分余额"],
])
const POOL_ORDER = ["daily", "bonus", "monthly"]

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function amountText(value) {
  return String(round2(value))
}

function barOf(name, amount, limit, annotations = {}) {
  const used = round2((amount / limit) * 100)
  return {
    name,
    ...annotations,
    unit: UNIT,
    amount: round2(amount),
    limit,
    used,
    ...(used > 0 ? { marker: used } : {}),
  }
}

function balanceOf(name, balance, annotations = {}) {
  const rounded = round2(balance)
  return { name, ...annotations, unit: UNIT, balance: rounded, balanceText: amountText(rounded) }
}

function textOf(name, display, annotations = {}) {
  return { name, ...annotations, unit: UNIT, display }
}

function quotaWindowOf(name, total, remaining, annotations = {}) {
  if (total > 0) {
    if (remaining === null) return textOf(name, "未提供额度数据", annotations)
    return barOf(name, Math.max(0, total - remaining), total, annotations)
  }
  if (total < 0) return textOf(name, "未设上限", annotations)
  if (remaining !== null) {
    return remaining > 0 ? balanceOf(name, remaining, annotations) : textOf(name, "无可用额度", annotations)
  }
  return textOf(name, "未提供额度数据", annotations)
}

function nextBeijingMidnight(now = Date.now()) {
  const beijing = new Date(now + 8 * 3600_000)
  const next = Date.UTC(
    beijing.getUTCFullYear(),
    beijing.getUTCMonth(),
    beijing.getUTCDate() + 1,
    0, 0, 0, 0,
  ) - 8 * 3600_000
  return new Date(next).toISOString()
}

function poolRowsOf(balance) {
  const rows = new Map()
  for (const item of balance) {
    const type = String(item.credit_type ?? "").trim().toLowerCase() || "other"
    const row = rows.get(type) ?? { total: null, remaining: null }
    const total = numberOrNull(item.total_credits)
    const remaining = numberOrNull(item.remaining_credits)
    if (total !== null) row.total = (row.total ?? 0) + total
    if (remaining !== null) row.remaining = (row.remaining ?? 0) + remaining
    rows.set(type, row)
  }
  return rows
}

function poolLabelOf(type, usedLabels) {
  const base = POOL_LABELS.get(type) ?? UNIT
  const label = usedLabels.has(base) ? `${base} ${type}` : base
  usedLabels.add(label)
  return label
}

function orderedTypesOf(rows) {
  const known = POOL_ORDER.filter((type) => rows.has(type))
  const rest = [...rows.keys()].filter((type) => !POOL_ORDER.includes(type))
  return [...known, ...rest]
}

export async function computeUsage({ fetchImpl, token, device, signal, accountId = "", onSubscription } = {}) {
  const key = String(accountId || token || "").slice(-64)
  const hit = usageCache.get(key)
  if (hit && Date.now() - hit.at < USAGE_TTL) {
    remember(usageCache, key, hit)
    if (hit.subscription && typeof onSubscription === "function") onSubscription(hit.subscription)
    return hit.value
  }
  const generation = generations.get(key) || 0
  const inflight = pending.get(key)
  if (inflight?.token === token && inflight.generation === generation) {
    const value = await inflight.task
    if ((generations.get(key) || 0) === inflight.generation
        && inflight.subscription && typeof onSubscription === "function") {
      onSubscription(inflight.subscription)
    }
    return value
  }

  const task = (async () => {
    const [balance, subscription] = await Promise.all([
      fetchBalance(fetchImpl, { token, device, signal }),
      fetchSubscription(fetchImpl, { token, device, signal }).catch(() => null),
    ])

    const rows = poolRowsOf(balance)
    let aggregateLimit = null
    let aggregateAmount = null
    let remainingSum = null
    for (const row of rows.values()) {
      if (row.total !== null) aggregateLimit = (aggregateLimit ?? 0) + row.total
      if (row.total !== null && row.remaining !== null) {
        aggregateAmount = (aggregateAmount ?? 0) + Math.max(0, row.total - row.remaining)
      }
      if (row.remaining !== null) remainingSum = (remainingSum ?? 0) + row.remaining
    }
    const periodEnd = subscription?.currentPeriodEnd > 0
      ? new Date(subscription.currentPeriodEnd).toISOString()
      : undefined

    const mainWindow = aggregateLimit !== null && aggregateLimit > 0 && aggregateAmount !== null
      ? barOf(MAIN_WINDOW, aggregateAmount, aggregateLimit)
      : remainingSum !== null && remainingSum > 0
        ? balanceOf(MAIN_WINDOW, remainingSum)
        : textOf(MAIN_WINDOW, remainingSum === null ? "未提供额度数据" : "无可用额度")

    const usedLabels = new Set([MAIN_WINDOW])
    const poolWindows = []
    for (const type of orderedTypesOf(rows)) {
      const row = rows.get(type)
      const label = poolLabelOf(type, usedLabels)
      const annotations = {}
      if (type === "daily") annotations.resetsAt = nextBeijingMidnight()
      if (type === "monthly" && periodEnd) annotations.resetsAt = periodEnd
      poolWindows.push(quotaWindowOf(label, row.total, row.remaining, annotations))
    }

    const windows = [mainWindow, ...poolWindows]
    for (const window of poolWindows) window.pool = UNIT

    const value = {
      ...(accountId ? { user: String(accountId) } : {}),
      ...(subscription?.plan ? { plan: subscription.plan } : {}),
      windows,
    }
    return { value, subscription }
  })()
  const record = { token, task, subscription: null, generation }
  pending.set(key, record)
  try {
    const { value, subscription } = await task
    record.subscription = subscription
    if ((generations.get(key) || 0) === generation && pending.get(key) === record) {
      if (subscription && typeof onSubscription === "function") onSubscription(subscription)
      remember(usageCache, key, { at: Date.now(), value, subscription })
    }
    return value
  } finally {
    if (pending.get(key) === record) pending.delete(key)
    if (!pending.has(key) && !usageCache.has(key)) generations.delete(key)
  }
}

export function clearUsageCache(accountKey = "") {
  const key = String(accountKey).slice(-64)
  if (key) {
    usageCache.delete(key)
    if (pending.has(key)) generations.set(key, (generations.get(key) || 0) + 1)
    else generations.delete(key)
    return
  }
  usageCache.clear()
  for (const pendingKey of pending.keys()) {
    generations.set(pendingKey, (generations.get(pendingKey) || 0) + 1)
  }
}

export const _internal = Object.freeze({ barOf, balanceOf, textOf, quotaWindowOf, amountText })
