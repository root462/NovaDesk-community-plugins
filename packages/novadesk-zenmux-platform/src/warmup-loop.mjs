import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { readPlatform } from "./zenmux.mjs"
import {
  WARM_INTERVAL_MS,
  applyWarmupOutcome,
  dayStartPassed,
  executeWarmup,
  parseDailyTimes,
  planAccountWarmup,
} from "./warmup.mjs"

const TICK_MS = 60_000
const INITIAL_DELAY_MS = 15_000
const STATE_FILE = "zenmux-warmup.json"
const AUTH_FILE = "plugin-auth.json"

const keyText = value => typeof value === "string" ? value.trim() : ""

export function accountStateKey(accountId, platformKey) {
  const hash = createHash("sha256").update(platformKey).digest("hex").slice(0, 12)
  return `${accountId}:${hash}`
}

function parseJsonObject(text) {
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function readBuilderAccounts(directory, providerId = "zenmux-builder") {
  if (!directory) return []
  const authPath = path.join(directory, AUTH_FILE)
  let raw = null
  for (const file of [authPath, authPath + ".bak"]) {
    try {
      raw = parseJsonObject(await readFile(file, "utf8"))
      if (raw) break
    } catch {}
  }
  if (!raw) return []

  const names = Object.keys(raw)
    .filter(name => name === providerId || name.startsWith(providerId + "#"))
    .sort((a, b) => (a === providerId ? -1 : b === providerId ? 1 : a < b ? -1 : a > b ? 1 : 0))

  const accounts = []
  for (const accountId of names) {
    const entry = raw[accountId]
    const key = keyText(entry?.key)
    const platformKey = keyText(entry?.metadata?.platformKey)
    if (!key || !platformKey) continue
    accounts.push({ accountId, key, platformKey })
  }
  return accounts
}

export async function loadWarmupState(statePath) {
  if (!statePath) return {}
  try {
    return parseJsonObject(await readFile(statePath, "utf8")) ?? {}
  } catch {
    return {}
  }
}

export async function saveWarmupState(statePath, state) {
  if (!statePath) return
  const dir = path.dirname(statePath)
  const temp = path.join(dir, `.${path.basename(statePath)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(temp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 })
    await rename(temp, statePath)
  } catch {
    await unlink(temp).catch(() => {})
  }
}

function statesEqual(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

export function createWarmupController({
  providerId = "zenmux-builder",
  directory = "",
  getConfig,
  reportUsage,
  now = Date.now,
  autoStart = true,
  initialDelayMs = INITIAL_DELAY_MS,
  tickMs = TICK_MS,
}) {
  const statePath = directory ? path.join(directory, STATE_FILE) : ""
  const activeKeys = new Set()
  let memoryState = {}
  let stateQueue = Promise.resolve()
  let lastPollMs = 0
  let polling = false
  let initialTimer = null
  let intervalTimer = null
  let stopped = false

  async function readState() {
    return statePath ? loadWarmupState(statePath) : memoryState
  }

  async function writeState(all) {
    if (statePath) await saveWarmupState(statePath, all)
    else memoryState = all
  }

  function withStateLock(fn) {
    const run = stateQueue.then(fn, fn)
    stateQueue = run.catch(() => {})
    return run
  }

  function currentConfig() {
    const raw = getConfig?.() ?? {}
    return {
      extraUsage: Boolean(raw.extraUsage),
      warm5h: Boolean(raw.warm5h),
      warm7d: Boolean(raw.warm7d),
      dailyTimes: parseDailyTimes(raw.dailyTimes),
    }
  }

  function enabled(cfg) {
    return !cfg.extraUsage && (cfg.warm5h || cfg.warm7d || cfg.dailyTimes.length > 0)
  }

  async function processAccount({ accountId, key, platformKey }, detail, signal) {
    const cfg = currentConfig()
    if (!enabled(cfg)) return { warmed: false, skipped: true }
    if (!key || !platformKey) return { warmed: false, skipped: true }
    if (activeKeys.has(key) || activeKeys.has(platformKey)) return { warmed: false, skipped: true }

    activeKeys.add(key)
    activeKeys.add(platformKey)
    const stateKey = accountStateKey(accountId, platformKey)

    try {
      const currentDetail = detail ?? await readPlatform("subscription", platformKey, signal).catch(() => null)
      if (!currentDetail) return { warmed: false, error: "subscription-read-failed" }

      const plan = await withStateLock(async () => {
        const all = await readState()
        const prev = all[stateKey] ?? null
        const computed = planAccountWarmup(prev, currentDetail, cfg, now())
        if (computed.eligible && !statesEqual(prev, computed.next)) {
          all[stateKey] = computed.next
          await writeState(all)
        }
        return computed
      })

      if (!plan.shouldWarm) return { warmed: false }

      const outcome = await executeWarmup({
        key,
        platformKey,
        extraUsage: () => currentConfig().extraUsage,
        signal,
        reportUsage,
        account: accountId,
        now,
      })

      if (outcome.skipped && !outcome.after) return { warmed: false, skipped: true }

      await withStateLock(async () => {
        const all = await readState()
        const base = all[stateKey] ?? plan.next
        const updated = applyWarmupOutcome(base, plan.targets, outcome, plan.dailyKey, now())
        if (!statesEqual(all[stateKey], updated)) {
          all[stateKey] = updated
          await writeState(all)
        }
      })

      return { warmed: Boolean(outcome.ok && !outcome.skipped), outcome }
    } finally {
      activeKeys.delete(key)
      activeKeys.delete(platformKey)
    }
  }

  async function runOnce(signal) {
    if (stopped || polling) return []
    const cfg = currentConfig()
    if (!enabled(cfg)) return []
    polling = true
    lastPollMs = now()
    try {
      const accounts = await readBuilderAccounts(directory, providerId)
      const results = []
      for (const account of accounts) {
        if (stopped || signal?.aborted) break
        results.push(await processAccount(account, null, signal))
      }
      return results
    } finally {
      polling = false
    }
  }

  function observe({ accountId = providerId, key, platformKey, detail }) {
    const cfg = currentConfig()
    if (stopped || !enabled(cfg) || !key || !platformKey || !detail) return
    void processAccount({ accountId, key, platformKey }, detail).catch(() => {})
  }

  function tick() {
    if (stopped || polling) return
    const cfg = currentConfig()
    if (!enabled(cfg)) return
    const current = now()
    const dueByInterval = lastPollMs === 0 || current - lastPollMs >= WARM_INTERVAL_MS
    const dueByDaily = lastPollMs > 0 && dayStartPassed(cfg.dailyTimes, lastPollMs, current)
    if (dueByInterval || dueByDaily) {
      void runOnce().catch(() => {})
    }
  }

  if (autoStart && directory) {
    initialTimer = setTimeout(() => {
      initialTimer = null
      tick()
    }, initialDelayMs)
    initialTimer.unref?.()

    intervalTimer = setInterval(tick, tickMs)
    intervalTimer.unref?.()
  }

  function stop() {
    stopped = true
    if (initialTimer) clearTimeout(initialTimer)
    if (intervalTimer) clearInterval(intervalTimer)
    initialTimer = null
    intervalTimer = null
  }

  return { runOnce, observe, stop }
}
