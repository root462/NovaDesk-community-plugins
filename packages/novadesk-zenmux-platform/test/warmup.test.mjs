import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { ZenMuxBuilder, ZenMuxPayg } from "../index.mjs"
import {
  WARM_RETRY_MAX_MS,
  WARM_RETRY_MS,
  WARM_TRIES,
  applyWarmupOutcome,
  dailyDue,
  heldForDay,
  parseDailyTimes,
  planAccountWarmup,
} from "../src/warmup.mjs"
import { createWarmupController } from "../src/warmup-loop.mjs"

const detailPath = "/api/v1/management/subscription/detail"
const plansPath = "/api/subscription/public/get_all_plans"
const modelsPath = "/api/v1/models"
const responsesPath = "/api/v1/responses"
const model = "openai/gpt-5-nano"

const localMs = (y, m, d, hh, mm) => new Date(y, m - 1, d, hh, mm, 0, 0).getTime()
const hoursFrom = (baseMs, count) => new Date(baseMs + count * 3600_000).toISOString()

function quotaWindow(resets_at, used_flows = 0) {
  return {
    resets_at,
    used_flows,
    max_flows: 100,
    remaining_flows: 100 - used_flows,
    usage_percentage: used_flows / 100,
  }
}

function subscription(fiveHours, week, nowMs = Date.now()) {
  return {
    account_status: "healthy",
    plan: { tier: "starter", expires_at: hoursFrom(nowMs, 300) },
    quota_5_hour: fiveHours ?? quotaWindow(null),
    quota_7_day: week ?? quotaWindow(hoursFrom(nowMs, 40), 10),
  }
}

function simulateZenMux(t, detailsByPlatformKey, { responseStatus = 200, responseBody = { status: "completed", usage: { input_tokens: 5, output_tokens: 2 } } } = {}) {
  const calls = []
  const queues = new Map(
    Array.isArray(detailsByPlatformKey)
      ? [["platform-key", [...detailsByPlatformKey]]]
      : Object.entries(detailsByPlatformKey).map(([k, v]) => [k, [...v]]),
  )

  t.mock.method(globalThis, "fetch", async (address, options) => {
    const url = new URL(address)
    assert.equal(url.origin, "https://zenmux.ai")
    assert.equal(options.redirect, "error")
    const auth = new Headers(options.headers).get("authorization")
    calls.push({ path: url.pathname, auth })

    switch (url.pathname) {
      case detailPath: {
        const token = auth?.replace(/^Bearer /, "")
        const list = queues.get(token)
        assert.ok(list && list.length, `Unexpected subscription lookup for ${token}`)
        return Response.json({ success: true, data: list.shift() })
      }
      case plansPath:
        assert.equal(auth, null)
        return Response.json({ success: true, data: [{ planKey: "starter", models: [{ model_slug: model }] }] })
      case modelsPath:
        return Response.json({ data: [{ id: model }] })
      case responsesPath: {
        assert.equal(options.method, "POST")
        const body = JSON.parse(options.body)
        assert.equal(body.model, model)
        assert.equal(body.input, "Reply OK.")
        assert.equal(body.max_output_tokens, 32)
        assert.equal(body.store, false)
        assert.equal(body.stream, false)
        assert.ok(options.signal instanceof AbortSignal)
        return Response.json(responseBody, { status: responseStatus })
      }
      default:
        assert.fail(`Unexpected endpoint: ${url.pathname}`)
    }
  })

  return { calls }
}

test("Builder exposes auto warm-up switches and removes manual card action", async t => {
  const nowMs = Date.now()
  const sim = simulateZenMux(t, [subscription(quotaWindow(null), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs)])
  const { auth } = await ZenMuxBuilder({ novadesk: { cardActions: true } })
  assert.deepEqual(auth.options.map(o => [o.key, o.default]), [
    ["extra-usage", false],
    ["auto-warmup-7d", false],
    ["auto-warmup-5h", false],
  ])
  assert.equal(auth.action, undefined)
  const usage = await auth.usage(async () => ({ key: "subscription-key", metadata: { platformKey: "platform-key" } }))
  assert.equal(usage.actions, undefined)
  assert.equal(sim.calls.filter(c => c.path === responsesPath).length, 0)
  assert.equal((await ZenMuxPayg()).auth.options, undefined)
  assert.equal((await ZenMuxPayg()).auth.action, undefined)
})

test("parseDailyTimes normalizes, deduplicates, sorts and ignores invalid clocks", () => {
  assert.deepEqual(parseDailyTimes(["18:00", "6:05", "06:05", "25:00", "bad", "00:00"]), ["00:00", "06:05", "18:00"])
  assert.deepEqual(parseDailyTimes("7:30"), ["07:30"])
  assert.deepEqual(parseDailyTimes(null), [])
})

test("dailyDue triggers within 1h slack, deduplicates same slot, and skips past slack", () => {
  const idle5h = { idle: true, resetsAt: null, used: 0 }
  const running5h = { idle: false, resetsAt: "2030-01-01T12:00:00.000Z", used: 5 }

  const atSix = localMs(2030, 5, 10, 6, 0)
  const d1 = dailyDue(["06:00"], "", idle5h, atSix)
  assert.deepEqual(d1, { day: "2030-05-10 06:00", due: true })

  // Same slot already handled
  assert.equal(dailyDue(["06:00"], d1.day, idle5h, localMs(2030, 5, 10, 6, 30)).due, false)
  // Running window not triggered
  assert.equal(dailyDue(["06:00"], "", running5h, localMs(2030, 5, 10, 6, 30)).due, false)
  // Wake within 1 hour slack still fires
  assert.equal(dailyDue(["06:00"], "", idle5h, localMs(2030, 5, 10, 6, 59)).due, true)
  // Past 1 hour slack is skipped
  assert.equal(dailyDue(["06:00"], "", idle5h, localMs(2030, 5, 10, 7, 1)).due, false)
  // Second time of day fires independently
  assert.deepEqual(dailyDue(["06:00", "18:00"], d1.day, idle5h, localMs(2030, 5, 10, 18, 10)), {
    day: "2030-05-10 18:00",
    due: true,
  })
})

test("heldForDay holds back 5h and co-idle 7d resets within 5h of daily time", () => {
  const atTwoAm = localMs(2030, 5, 10, 2, 0) // 4 hours before 06:00
  assert.equal(heldForDay(["06:00"], 5 * 3600_000, atTwoAm), true)

  const bothIdle = subscription(quotaWindow(null), quotaWindow(null), atTwoAm)
  const heldBoth = planAccountWarmup(null, bothIdle, { warm5h: true, warm7d: true, dailyTimes: ["06:00"] }, atTwoAm)
  assert.equal(heldBoth.shouldWarm, false)

  // If 5h is already running, 7d reset is NOT held back
  const only7dIdle = subscription(quotaWindow(hoursFrom(atTwoAm, 3), 10), quotaWindow(null), atTwoAm)
  const allow7d = planAccountWarmup(null, only7dIdle, { warm5h: true, warm7d: true, dailyTimes: ["06:00"] }, atTwoAm)
  assert.deepEqual(allow7d.targets, ["7d"])

  // At 06:00, daily warm-up fires even with warm5h switch off
  const atSix = localMs(2030, 5, 10, 6, 0)
  const dailyOnly = planAccountWarmup(null, subscription(quotaWindow(null), quotaWindow(hoursFrom(atSix, 40), 10), atSix), {
    warm5h: false,
    warm7d: false,
    dailyTimes: ["06:00"],
  }, atSix)
  assert.equal(dailyOnly.shouldWarm, true)
  assert.deepEqual(dailyOnly.targets, ["5h"])
  assert.equal(dailyOnly.dailyKey, "2030-05-10 06:00")
})

test("failure retries stop after 3 tries and unconfirmed warm-up backs off exponentially", () => {
  const t0 = localMs(2030, 5, 10, 10, 0)
  const idleDetail = subscription(quotaWindow(null), quotaWindow(hoursFrom(t0, 40), 10), t0)
  const cfg = { warm5h: true, warm7d: false, dailyTimes: [] }

  // 3 failures -> stops retrying
  let state = null
  for (let i = 0; i < WARM_TRIES; i++) {
    const plan = planAccountWarmup(state, idleDetail, cfg, t0 + i * 60_000)
    assert.equal(plan.shouldWarm, true)
    state = applyWarmupOutcome(plan.next, plan.targets, { ok: false, error: "boom" }, plan.dailyKey, t0 + i * 60_000)
  }
  assert.equal(state["5h"].failed, WARM_TRIES)
  assert.equal(planAccountWarmup(state, idleDetail, cfg, t0 + 10 * 60_000).shouldWarm, false)

  // Window running then resetting clears failure count
  const runningDetail = subscription(quotaWindow(hoursFrom(t0, 5), 1), quotaWindow(hoursFrom(t0, 40), 10), t0)
  const seenRunning = planAccountWarmup(state, runningDetail, cfg, t0 + 20 * 60_000)
  assert.equal(seenRunning.shouldWarm, false)
  const resetAgain = planAccountWarmup(seenRunning.next, idleDetail, cfg, t0 + 6 * 3600_000)
  assert.equal(resetAgain.shouldWarm, true)

  // Unconfirmed start backs off 15m -> 30m -> ... -> 4h
  let backoffState = null
  let cursor = t0
  const expectedDelays = [WARM_RETRY_MS, WARM_RETRY_MS * 2, WARM_RETRY_MS * 4, WARM_RETRY_MS * 8, WARM_RETRY_MAX_MS, WARM_RETRY_MAX_MS]
  for (const delay of expectedDelays) {
    const plan = planAccountWarmup(backoffState, idleDetail, cfg, cursor)
    assert.equal(plan.shouldWarm, true)
    backoffState = applyWarmupOutcome(plan.next, plan.targets, { ok: true, after: idleDetail }, "", cursor)
    assert.equal(planAccountWarmup(backoffState, idleDetail, cfg, cursor + delay - 1000).shouldWarm, false)
    cursor += delay
  }
  assert.equal(planAccountWarmup(backoffState, idleDetail, cfg, cursor).shouldWarm, true)
})

test("controller discovers multi-account auth, warms idle windows, persists state without secrets, and reports usage", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zenmux-warmup-"))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const nowMs = localMs(2030, 5, 10, 10, 0)
  await writeFile(path.join(dir, "plugin-auth.json"), JSON.stringify({
    "zenmux-builder": { key: "sub-key-1", metadata: { platformKey: "mgmt-key-1" } },
    "zenmux-builder#work": { key: "sub-key-2", metadata: { platformKey: "mgmt-key-2" } },
    "zenmux-builder#no-mgmt": { key: "sub-key-3" },
    "zenmux-payg": { key: "payg-key", metadata: { platformKey: "mgmt-payg" } },
  }))

  const sim = simulateZenMux(t, {
    "mgmt-key-1": [
      subscription(quotaWindow(null), quotaWindow(null), nowMs),
      subscription(quotaWindow(null), quotaWindow(null), nowMs),
      subscription(quotaWindow(hoursFrom(nowMs, 5), 0.1), quotaWindow(hoursFrom(nowMs, 168), 0.1), nowMs),
      // second runOnce sees running windows
      subscription(quotaWindow(hoursFrom(nowMs, 5), 0.1), quotaWindow(hoursFrom(nowMs, 168), 0.1), nowMs),
    ],
    "mgmt-key-2": [
      subscription(quotaWindow(hoursFrom(nowMs, 4), 10), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
      subscription(quotaWindow(hoursFrom(nowMs, 4), 10), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
    ],
  })

  const reported = []
  const controller = createWarmupController({
    directory: dir,
    autoStart: false,
    now: () => nowMs,
    getConfig: () => ({ extraUsage: false, warm5h: true, warm7d: true, dailyTimes: [] }),
    reportUsage: call => reported.push(call),
  })

  const first = await controller.runOnce()
  assert.equal(first.length, 2)
  assert.equal(first[0].warmed, true)
  assert.equal(first[1].warmed, false)
  assert.equal(sim.calls.filter(c => c.path === responsesPath).length, 1)
  assert.equal(reported.length, 1)
  assert.equal(reported[0].kind, "warmup")
  assert.equal(reported[0].model, model)
  assert.equal(reported[0].account, "zenmux-builder")
  assert.equal(reported[0].status, 200)
  assert.equal(reported[0].input, 5)
  assert.equal(reported[0].output, 2)

  // State file exists and contains no plaintext credentials
  const stateText = await readFile(path.join(dir, "zenmux-warmup.json"), "utf8")
  assert.doesNotMatch(stateText, /sub-key-1|mgmt-key-1|sub-key-2|mgmt-key-2/)
  assert.match(stateText, /"zenmux-builder:[0-9a-f]{12}"/)

  // Second run does not warm again
  const second = await controller.runOnce()
  assert.equal(second.every(r => !r.warmed), true)
  assert.equal(sim.calls.filter(c => c.path === responsesPath).length, 1)
})

test("extra-usage guard, 402 no-fallback, and concurrent key locking", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zenmux-warmup-guard-"))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const nowMs = localMs(2030, 5, 10, 10, 0)
  await writeFile(path.join(dir, "plugin-auth.json"), JSON.stringify({
    "zenmux-builder": { key: "subscription-key", metadata: { platformKey: "platform-key" } },
  }))

  // 1) Extra Usage on skips all reads & inference
  const simExtra = simulateZenMux(t, [])
  const cExtra = createWarmupController({
    directory: dir,
    autoStart: false,
    now: () => nowMs,
    getConfig: () => ({ extraUsage: true, warm5h: true, warm7d: true, dailyTimes: ["10:00"] }),
  })
  assert.deepEqual(await cExtra.runOnce(), [])
  assert.equal(simExtra.calls.length, 0)

  // 2) 402 reports error once and does not fall back
  const reported = []
  const sim402 = simulateZenMux(t, [
    subscription(quotaWindow(null), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
    subscription(quotaWindow(null), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
  ], { responseStatus: 402 })

  const c402 = createWarmupController({
    directory: dir,
    autoStart: false,
    now: () => nowMs,
    getConfig: () => ({ extraUsage: false, warm5h: true, warm7d: false, dailyTimes: [] }),
    reportUsage: call => reported.push(call),
  })
  const res = await c402.runOnce()
  assert.equal(res[0].warmed, false)
  assert.equal(sim402.calls.filter(c => c.path === responsesPath).length, 1)
  assert.equal(reported.length, 1)
  assert.equal(reported[0].status, 402)
  assert.match(reported[0].error, /402/)

  // 3) Concurrent observe() calls sharing either key send only one POST
  const dirLock = await mkdtemp(path.join(os.tmpdir(), "zenmux-warmup-lock-"))
  t.after(() => rm(dirLock, { recursive: true, force: true }))
  const idleSub = subscription(quotaWindow(null), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs)
  const startedSub = subscription(quotaWindow(hoursFrom(nowMs, 5), 0.1), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs)
  const simLock = simulateZenMux(t, {
    "mgmt-lock": [idleSub, startedSub],
    "mgmt-other": [idleSub, startedSub],
  })
  const lockReports = []
  const cLock = createWarmupController({
    directory: dirLock,
    autoStart: false,
    now: () => nowMs,
    getConfig: () => ({ extraUsage: false, warm5h: true, warm7d: false, dailyTimes: [] }),
    reportUsage: call => lockReports.push(call),
  })
  cLock.observe({ accountId: "zenmux-builder", key: "sub-lock", platformKey: "mgmt-lock", detail: idleSub })
  cLock.observe({ accountId: "zenmux-builder#dup1", key: "sub-lock", platformKey: "mgmt-other", detail: idleSub })
  cLock.observe({ accountId: "zenmux-builder#dup2", key: "sub-other", platformKey: "mgmt-lock", detail: idleSub })
  for (let i = 0; i < 40 && lockReports.length === 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(lockReports.length, 1)
  assert.equal(simLock.calls.filter(c => c.path === responsesPath).length, 1)
})

test("auth.usage triggers background auto warm-up when enabled without blocking usage return", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zenmux-warmup-usage-"))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const nowMs = Date.now()
  const sim = simulateZenMux(t, [
    subscription(quotaWindow(null), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
    subscription(quotaWindow(null), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
    subscription(quotaWindow(hoursFrom(nowMs, 5), 0.1), quotaWindow(hoursFrom(nowMs, 40), 10), nowMs),
  ])

  const reported = []
  const { auth } = await ZenMuxBuilder({
    directory: dir,
    novadesk: {
      option: (_id, key) => key === "auto-warmup-5h",
      account: () => "zenmux-builder",
      usage: (_id, call) => reported.push(call),
    },
  })

  const usage = await auth.usage(async () => ({ key: "subscription-key", metadata: { platformKey: "platform-key" } }))
  assert.equal(usage.windows.length, 2)

  // Wait briefly for the non-blocking background observe() task to finish
  for (let i = 0; i < 40 && reported.length === 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(reported.length, 1)
  assert.equal(reported[0].kind, "warmup")
  assert.equal(sim.calls.filter(c => c.path === responsesPath).length, 1)
})
