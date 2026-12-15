import "./vendor/nonet.mjs"
import { afterEach, expect, test } from "bun:test"
import { beforeRun, createBillingRecord, taskCharges } from "./billing.mjs"
import { readOfficialUsage } from "./vendor/index.mjs"

const fetchSaved = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchSaved })
const event = (extra = {}) => ({ usageEventId: "official-one", conversationId: "conversation-one", timestamp: "1000", requestsCosts: 2, isTokenBasedCall: false, ...extra })
const observation = { state: "running", openedAt: 1000, billingConversationId: "conversation-one", feedbackRounds: 1 }

test("billing matches the actual conversation and time, deduplicates IDs, and separates token billing", () => {
  expect(taskCharges([event(), event(), event({ conversationId: "another", usageEventId: "other", requestsCosts: 99 }), event({ timestamp: "999", usageEventId: "old" })], "conversation-one", 1000)).toEqual({ requests: 2, events: 1, tokenBased: 0 })
  expect(taskCharges([event({ isTokenBasedCall: true, requestsCosts: 0.123 })], "conversation-one", 1000)).toEqual({ requests: 0, events: 1, tokenBased: 1 })
  for (const requestsCosts of [undefined, null, "-", " ", -1, NaN, Infinity]) expect(() => taskCharges([event({ requestsCosts })], "conversation-one", 1000)).toThrow()
  expect(() => taskCharges([event({ isTokenBasedCall: undefined })], "conversation-one", 1000)).toThrow()
  expect(() => taskCharges([event(), event({ requestsCosts: 4 })], "conversation-one", 1000)).toThrow("conflicting")
})

test("before and after snapshots preserve the baseline while multiple feedback rounds keep the same charge", async () => {
  let now = 1000, total = 20, events = [], reads = 0
  const read = async () => { reads++; return { total, events, at: now } }
  const baseline = await beforeRun(read, now)
  const record = createBillingRecord(baseline, { clock: () => now })
  total = 22; events = [event()]
  await record.tick(observation)
  expect(record.data.before.total).toBe(20)
  expect(record.data.task.requests).toBe(2)
  expect(record.data.first.feedbackRounds).toBe(1)
  const once = reads
  await record.tick(observation)
  expect(reads).toBe(once)
  now += 15000
  await record.tick({ ...observation, state: "complete", feedbackRounds: 10 })
  expect(record.data.after.total - record.data.before.total).toBe(2)
  expect(record.data.task.requests - record.data.first.requests).toBe(0)
  expect(record.data.task.events).toBe(1)
  now += 15000; total = 24; events = [event(), event({ usageEventId: "extra-charge", timestamp: "1100" })]
  await record.tick({ ...observation, state: "complete", feedbackRounds: 10 })
  expect(record.data.task.requests).toBe(4)
  expect(record.data.task.requests - record.data.first.requests).toBe(2)
})

test("unposted, invalid and failed reads never claim zero billing; delayed records reconcile after completion", async () => {
  let now = 1000, bad = false, events = []
  const read = async () => { if (bad) throw new Error("private token or server body"); return { total: 22, events, at: now } }
  const record = createBillingRecord(await beforeRun(read, now), { clock: () => now })
  await record.tick({ ...observation, state: "complete" })
  expect(record.data.status).toBe("pending")
  now += 15000; events = [event()]
  await record.tick({ ...observation, state: "complete" })
  expect(record.data.status).toBe("observed")
  now += 15000; bad = true
  await record.tick({ ...observation, state: "complete" })
  expect(record.data.status).toBe("unavailable")
  expect(record.data.task.requests).toBe(2)
  expect(JSON.stringify(record.data)).not.toContain("private token")
  now += 600001
  await record.tick({ ...observation, state: "complete" })
  expect(record.data.pollingEnded).toBe(true)
  const unknown = await beforeRun(async () => ({ total: undefined }))
  expect(unknown.before).toBeNull()
})

test("accounts retain separate official readers and baselines", async () => {
  const first = createBillingRecord(await beforeRun(async () => ({ total: 20, at: 1000, events: [event()] })))
  const second = createBillingRecord(await beforeRun(async () => ({ total: 50, at: 1000, events: [event({ requestsCosts: 7 })] })))
  await Promise.all([first.tick(observation), second.tick(observation)])
  expect(first.data.before.total).toBe(20)
  expect(second.data.before.total).toBe(50)
  expect(first.data.task.requests).toBe(2)
  expect(second.data.task.requests).toBe(7)
})

test("official reader traverses every page and refuses truncated or overlapping billing", async () => {
  const pages = []
  const events = Array.from({ length: 101 }, (_, i) => event({ usageEventId: String(i) }))
  let truncated = false, overlap = false
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith("GetAggregatedUsageEvents")) return Response.json({ totalRequestCost: 202 })
    pages.push(body.page)
    const rows = body.page === 1 ? events.slice(0, 100) : truncated ? [] : overlap ? events.slice(0, 1) : events.slice(100)
    return Response.json({ totalUsageEventsCount: 101, usageEventsDisplay: rows })
  }
  const result = await readOfficialUsage("synthetic", { start: 0, eventsSince: 1000 })
  expect(pages).toEqual([1, 2])
  expect(result.events).toHaveLength(101)
  truncated = true
  await expect(readOfficialUsage("synthetic", { start: 0, eventsSince: 1000 })).rejects.toThrow("incomplete")
  truncated = false; overlap = true
  await expect(readOfficialUsage("synthetic", { start: 0, eventsSince: 1000 })).rejects.toThrow("overlapping")
  globalThis.fetch = async () => Response.json({}, { status: 401 })
  await expect(readOfficialUsage("synthetic", { start: 0 })).rejects.toThrow("unavailable")
})

test("background official reads retain the original provider proxy and account context", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks")
  const proxy = new AsyncLocalStorage()
  const observed = []
  const preflight = await proxy.run("account-one-proxy", () => beforeRun(async () => {
    observed.push(proxy.getStore())
    return { total: 2, events: [event()], at: 1000 }
  }))
  const record = createBillingRecord(preflight)
  await proxy.run("another-account", () => record.tick(observation))
  expect(observed).toEqual(["account-one-proxy", "account-one-proxy"])
})
