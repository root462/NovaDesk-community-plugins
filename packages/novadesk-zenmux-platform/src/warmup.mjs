import { allowedModels } from "./models.mjs"
import { api, inferenceFetch, readList, readPlatform } from "./zenmux.mjs"

export const FIVE_HOUR_MS = 5 * 3600_000
export const SEVEN_DAY_MS = 7 * 24 * 3600_000
export const WARM_INTERVAL_MS = 5 * 60_000
export const DAILY_SLACK_MS = 60 * 60_000
export const WARM_TRIES = 3
export const WARM_RETRY_MS = 15 * 60_000
export const WARM_RETRY_MAX_MS = 4 * 3600_000

const warmupModels = ["openai/gpt-5-nano", "openai/gpt-5-mini"]
const clockPattern = /^(\d{1,2}):(\d{2})$/

const inFuture = (value, now) => typeof value === "string" && Date.parse(value) > now
const pad2 = n => String(n).padStart(2, "0")

function parseClock(text) {
  if (typeof text !== "string") return null
  const match = clockPattern.exec(text.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return { hour, minute, label: `${pad2(hour)}:${pad2(minute)}` }
}

export function parseDailyTimes(input) {
  const raw = typeof input === "string" ? [input] : Array.isArray(input) ? input : []
  const seen = new Set()
  const out = []
  for (const item of raw) {
    const parsed = parseClock(item)
    if (!parsed || seen.has(parsed.label)) continue
    seen.add(parsed.label)
    out.push(parsed.label)
  }
  return out.sort()
}

export function dayStart(times, nowMs = Date.now()) {
  const now = new Date(nowMs)
  let latest = null
  for (const text of times) {
    const clock = parseClock(text)
    if (!clock) continue
    let candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), clock.hour, clock.minute, 0, 0).getTime()
    if (candidate > nowMs) {
      candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, clock.hour, clock.minute, 0, 0).getTime()
    }
    if (latest === null || candidate > latest) latest = candidate
  }
  return latest
}

export function nextDayStart(times, nowMs = Date.now()) {
  let earliest = null
  for (const text of times) {
    const prev = dayStart([text], nowMs)
    if (prev === null) continue
    const d = new Date(prev)
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, d.getHours(), d.getMinutes(), 0, 0).getTime()
    if (earliest === null || next < earliest) earliest = next
  }
  return earliest
}

export function startKey(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function hadStart(last, key) {
  if (typeof last !== "string" || !last) return false
  return last === key || (last.length === 10 && key.startsWith(last + " "))
}

export function dailyDue(times, lastDaily, cur, nowMs = Date.now()) {
  const t = dayStart(times, nowMs)
  if (t === null || nowMs - t > DAILY_SLACK_MS) return { day: "", due: false }
  const day = startKey(t)
  return { day, due: !hadStart(lastDaily, day) && Boolean(cur?.idle) }
}

export function heldForDay(times, spanMs, nowMs = Date.now()) {
  const next = nextDayStart(times, nowMs)
  return next !== null && next - nowMs < spanMs
}

export function dayStartPassed(times, lastCheckMs, nowMs = Date.now()) {
  const t = dayStart(times, nowMs)
  return t !== null && t > lastCheckMs
}

export function emptyWindowState() {
  return {
    resetsAt: null,
    used: 0,
    warmedAt: null,
    failed: 0,
    pending: false,
    daily: "",
    idle: 0,
    retryAt: null,
  }
}

function inspectWindow(q, nowMs) {
  if (!Number.isFinite(q?.remaining_flows) || q.remaining_flows <= 0
    || !Number.isFinite(q.usage_percentage) || q.usage_percentage < 0 || q.usage_percentage >= 1) {
    return null
  }
  const idle = q.resets_at === null && q.used_flows === 0 && q.usage_percentage === 0
  if (idle) {
    return { idle: true, resetsAt: null, used: 0 }
  }
  if (!inFuture(q.resets_at, nowMs)) return null
  return {
    idle: false,
    resetsAt: new Date(Date.parse(q.resets_at)).toISOString(),
    used: Math.round(Math.max(0, q.usage_percentage) * 10000) / 100,
  }
}

// ZenMux explicitly returns null for an unstarted window. A missing or
// expired timestamp can be a partial or stale read.
export function inspectQuota(detail, nowMs = Date.now()) {
  const tier = typeof detail?.plan?.tier === "string" ? detail.plan.tier.trim().toLowerCase() : ""
  if (detail?.account_status !== "healthy" || !tier || tier === "free" || !inFuture(detail.plan?.expires_at, nowMs)) {
    return null
  }
  const fiveHour = inspectWindow(detail.quota_5_hour, nowMs)
  const sevenDay = inspectWindow(detail.quota_7_day, nowMs)
  if (!fiveHour || !sevenDay) return null
  return { tier, fiveHour, sevenDay }
}

export function warmDue(prev, seen, cur, nowMs = Date.now()) {
  if (!cur?.idle) return false
  if (!seen) return true
  if (prev.failed >= WARM_TRIES) return false
  if (prev.pending) return true
  const retryAt = typeof prev.retryAt === "string" ? Date.parse(prev.retryAt) : 0
  if (prev.idle > 0) return !Number.isFinite(retryAt) || nowMs >= retryAt
  if ((prev.used ?? 0) - cur.used >= 1) return true
  if (prev.resetsAt) return true
  return !Number.isFinite(retryAt) || nowMs >= retryAt
}

function advanceObservedWindow(prev, seen, cur) {
  const base = seen ? { ...emptyWindowState(), ...prev } : emptyWindowState()
  if (!cur.idle) {
    return {
      resetsAt: cur.resetsAt,
      used: cur.used,
      warmedAt: base.warmedAt,
      failed: 0,
      pending: false,
      daily: base.daily,
      idle: 0,
      retryAt: null,
    }
  }
  const wasRunning = Boolean(base.resetsAt) || (base.used ?? 0) > 0
  if (wasRunning) {
    return {
      resetsAt: null,
      used: 0,
      warmedAt: base.warmedAt,
      failed: 0,
      pending: false,
      daily: base.daily,
      idle: 0,
      retryAt: null,
    }
  }
  return {
    ...base,
    resetsAt: null,
    used: 0,
  }
}

export function planAccountWarmup(prevAccount, detail, config, nowMs = Date.now()) {
  const quota = inspectQuota(detail, nowMs)
  if (!quota) {
    return { eligible: false, shouldWarm: false, targets: [], dailyKey: "", next: prevAccount ?? null }
  }

  const seen5h = Boolean(prevAccount && Object.hasOwn(prevAccount, "5h"))
  const seen7d = Boolean(prevAccount && Object.hasOwn(prevAccount, "7d"))
  const prev5h = seen5h ? { ...emptyWindowState(), ...prevAccount["5h"] } : emptyWindowState()
  const prev7d = seen7d ? { ...emptyWindowState(), ...prevAccount["7d"] } : emptyWindowState()

  const next5h = advanceObservedWindow(prev5h, seen5h, quota.fiveHour)
  const next7d = advanceObservedWindow(prev7d, seen7d, quota.sevenDay)
  const next = { "5h": next5h, "7d": next7d }

  const dailyTimes = parseDailyTimes(config?.dailyTimes)
  const daily = dailyDue(dailyTimes, next5h.daily, quota.fiveHour, nowMs)
  if (daily.due && next5h.failed >= WARM_TRIES && !next5h.pending) {
    next5h.failed = 0
  }
  const hold5h = heldForDay(dailyTimes, FIVE_HOUR_MS, nowMs)
  const hold7d = hold5h && quota.fiveHour.idle

  const want5hByDaily = daily.due
  const want5hByReset = Boolean(config?.warm5h) && !hold5h && warmDue(next5h, seen5h, quota.fiveHour, nowMs)
  const want7dByReset = Boolean(config?.warm7d) && !hold7d && warmDue(next7d, seen7d, quota.sevenDay, nowMs)

  const targets = []
  if (want5hByDaily || want5hByReset) targets.push("5h")
  if (want7dByReset) targets.push("7d")

  return {
    eligible: true,
    shouldWarm: targets.length > 0,
    targets,
    dailyKey: want5hByDaily ? daily.day : "",
    next,
  }
}

export function applyWarmupOutcome(state, targets, outcome, dailyKey = "", nowMs = Date.now()) {
  const next = {
    "5h": { ...emptyWindowState(), ...state?.["5h"] },
    "7d": { ...emptyWindowState(), ...state?.["7d"] },
  }
  const nowIso = new Date(nowMs).toISOString()

  if (outcome.ok) {
    const afterQuota = outcome.after ? inspectQuota(outcome.after, nowMs) : null
    const map = { "5h": afterQuota?.fiveHour ?? null, "7d": afterQuota?.sevenDay ?? null }
    for (const key of ["5h", "7d"]) {
      const cur = map[key]
      const targeted = targets.includes(key)
      if (cur && !cur.idle) {
        next[key] = {
          resetsAt: cur.resetsAt,
          used: cur.used,
          warmedAt: targeted ? nowIso : next[key].warmedAt,
          failed: 0,
          pending: false,
          daily: key === "5h" && dailyKey ? dailyKey : next[key].daily,
          idle: 0,
          retryAt: null,
        }
      } else if (targeted) {
        const idleCount = (next[key].idle ?? 0) + 1
        const delay = Math.min(WARM_RETRY_MS * (2 ** (idleCount - 1)), WARM_RETRY_MAX_MS)
        next[key] = {
          ...next[key],
          resetsAt: null,
          used: 0,
          warmedAt: nowIso,
          failed: 0,
          pending: false,
          daily: key === "5h" && dailyKey ? dailyKey : next[key].daily,
          idle: idleCount,
          retryAt: new Date(nowMs + delay).toISOString(),
        }
      }
    }
    return next
  }

  for (const key of targets) {
    const failed = (next[key].failed ?? 0) + 1
    const exhausted = failed >= WARM_TRIES
    next[key] = {
      ...next[key],
      failed,
      pending: !exhausted,
      daily: key === "5h" && dailyKey && exhausted ? dailyKey : next[key].daily,
    }
  }
  return next
}

export async function executeWarmup({ key, platformKey, extraUsage, signal, reportUsage, account, now = Date.now }) {
  if (extraUsage()) return { ok: false, skipped: true, reason: "extra-usage" }

  const [plans, models] = await Promise.all([
    readList("plans", "", signal),
    readList("models", key, signal),
  ])
  const detail = await readPlatform("subscription", platformKey, signal)
  const quota = inspectQuota(detail, now())
  if (!quota) return { ok: false, skipped: true, reason: "ineligible" }
  if (!quota.fiveHour.idle && !quota.sevenDay.idle) {
    return { ok: true, skipped: true, after: detail }
  }

  const allowed = allowedModels(plans, quota.tier, true)
  const model = warmupModels.find(id => allowed.has(id) && models.some(entry => entry?.id === id))
  if (!model) return { ok: false, error: "No warm-up model is available for this Builder plan." }
  if (extraUsage()) return { ok: false, skipped: true, reason: "extra-usage" }

  const timeout = AbortSignal.timeout(20_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  if (requestSignal.aborted) return { ok: false, skipped: true, reason: "aborted" }

  const startedAt = now()
  let response
  try {
    response = await inferenceFetch(api.openai + "/responses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: requestSignal,
      body: JSON.stringify({
        model,
        input: "Reply OK.",
        max_output_tokens: 32,
        store: false,
        stream: false,
      }),
    }, key)
  } catch (error) {
    const message = error?.message || "Warm-up request failed or timed out."
    reportUsage?.({ kind: "warmup", model, status: 0, ms: Math.max(1, now() - startedAt), error: message, account })
    return { ok: false, error: message, model }
  }

  const elapsed = Math.max(1, now() - startedAt)
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    const message = `ZenMux refused warm-up request (HTTP ${response.status}).`
    reportUsage?.({ kind: "warmup", model, status: response.status, ms: elapsed, error: message, account })
    return { ok: false, status: response.status, error: message, model }
  }

  const result = await response.json().catch(() => null)
  if (result?.status === "failed" || result?.error) {
    const message = "ZenMux did not complete the warm-up request."
    reportUsage?.({ kind: "warmup", model, status: response.status, ms: elapsed, error: message, account })
    return { ok: false, status: response.status, error: message, model }
  }

  const usage = result?.usage ?? {}
  reportUsage?.({
    kind: "warmup",
    model,
    input: usage.input_tokens ?? usage.prompt_tokens ?? 0,
    output: usage.output_tokens ?? usage.completion_tokens ?? 0,
    status: response.status,
    ms: elapsed,
    account,
  })

  const after = await readPlatform("subscription", platformKey, signal).catch(() => null)
  return { ok: true, model, after }
}
