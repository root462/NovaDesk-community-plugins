export const ended = (state) => ["complete", "failed", "cancelled", "expired"].includes(state)

function amount(value) {
  if ((typeof value !== "number" && typeof value !== "string") || typeof value === "string" && !value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0) throw new Error("invalid official request cost")
  return Number(value)
}

// Deduplicate by the vendor's event ID, never by timestamp (two charges
// can share a timestamp). A later snapshot replaces costs, it does not add them.
export function taskCharges(events, conversation, since) {
  const found = new Map()
  for (const event of events) {
    if (event.conversationId !== conversation || amount(event.timestamp) < since) continue
    if (typeof event.usageEventId !== "string" || !event.usageEventId) throw new Error("missing official event ID")
    const previous = found.get(event.usageEventId)
    if (previous && JSON.stringify(previous) !== JSON.stringify(event)) throw new Error("conflicting official event ID")
    found.set(event.usageEventId, event)
  }
  let requests = 0, tokenBased = 0
  for (const event of found.values()) {
    if (event.isTokenBasedCall === true) { tokenBased++; continue }
    if (event.isTokenBasedCall !== false) throw new Error("unknown billing mode")
    requests += amount(event.requestsCosts)
  }
  return { requests, events: found.size, tokenBased }
}

export async function beforeRun(read, now = Date.now()) {
  // Background polls must retain the host's account and provider proxy scope.
  const within = AsyncLocalStorage.snapshot()
  const original = read
  read = (range) => within(original, range)
  const day = new Date(now); day.setHours(0, 0, 0, 0)
  const start = day.getTime()
  try {
    const result = await read({ start })
    return { read, start, before: { total: amount(result.total), at: result.at } }
  } catch { return { read, start, before: null } }
}

export function createBillingRecord(preflight, { clock = Date.now } = {}) {
  const { read, start, before } = preflight
  let busy = false, next = 0, endAt = null, first = null
  const data = { status: "pending", windowStart: start, before, after: null, task: null, first: null, checkedAt: null, endedAt: null, pollingEnded: false, error: null }
  return {
    data,
    async tick(run) {
      const now = clock()
      if (ended(run.state)) endAt ??= now
      data.endedAt = endAt
      // Bounded background reconciliation; never turn an unposted charge into zero.
      if (endAt !== null && now - endAt > 600000) { data.pollingEnded = true; return }
      if (busy || now < next || !run.billingConversationId) return
      busy = true; next = now + 15000
      try {
        const result = await read({ start, eventsSince: run.openedAt })
        const total = amount(result.total)
        const task = taskCharges(result.events, run.billingConversationId, run.openedAt)
        if (task.events && !first) first = { requests: task.requests, feedbackRounds: run.feedbackRounds ?? run.feedback?.status().rounds ?? 0, at: result.at }
        data.after = { total, at: result.at }
        data.task = task; data.first = first; data.checkedAt = result.at; data.error = null
        data.status = !task.events ? "pending" : task.tokenBased ? "token-based" : "observed"
      } catch {
        data.error = "官方用量读取失败或记录不完整；保留上次结果，不按 0 计算。"
        data.status = "unavailable"
      } finally { busy = false }
    },
  }
}
import { AsyncLocalStorage } from "node:async_hooks"
