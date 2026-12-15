import assert from "node:assert/strict"
import { test } from "node:test"
import {
  applySample,
  configToOptions,
  decide,
  DEFAULTS,
  joinUrl,
  median,
  normalizeUrl,
  optionsToConfig,
  pickBest,
  sanitizeConfig,
  scoreOf,
} from "../lib/decision.mjs"

const cfg = {
  intervalSec: 60,
  timeoutMs: 4000,
  switchGainPct: 30,
  confirmRounds: 3,
  cooldownSec: 300,
  failRounds: 2,
  concurrency: 3,
  maxSamples: 10,
  autoSwitch: true,
}

const ok = (ms, at = 1) => ({ ok: true, ms, status: 401, at, error: "" })
const bad = (ms, at = 1) => ({ ok: false, ms, status: 0, at, error: "timeout" })

function statsOf(entries) {
  const out = {}
  for (const [url, samples] of Object.entries(entries)) {
    out[url] = samples.reduce(
      (stat, sample) => applySample(stat, sample, cfg.maxSamples, cfg.failRounds),
      undefined,
    )
  }
  return out
}

test("normalizeUrl keeps a base URL and refuses the rest", () => {
  assert.equal(normalizeUrl("  https://api.example.com/v1/  "), "https://api.example.com/v1")
  assert.equal(normalizeUrl("http://127.0.0.1:3457/nyro/x"), "http://127.0.0.1:3457/nyro/x")
  assert.equal(normalizeUrl("ftp://example.com"), "")
  assert.equal(normalizeUrl("example.com"), "")
  assert.equal(normalizeUrl("https://example.com/?a=1"), "")
  assert.equal(normalizeUrl("https://example.com/#x"), "")
  assert.equal(normalizeUrl(""), "")
  assert.equal(normalizeUrl(null), "")
})

test("joinUrl does not double the slash", () => {
  assert.equal(joinUrl("https://a.example/v1/", "/models"), "https://a.example/v1/models")
  assert.equal(joinUrl("https://a.example", "models"), "https://a.example/models")
})

test("median of an even count is the mean of the middle two", () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 2, 3]), 2.5)
  assert.equal(median([]), Infinity)
  assert.equal(median(undefined), Infinity)
})

test("one failure keeps the samples, an outage starts the URL afresh", () => {
  let stat = applySample(undefined, ok(100), cfg.maxSamples)
  stat = applySample(stat, ok(120), cfg.maxSamples)
  assert.deepEqual(stat.samples, [100, 120])
  stat = applySample(stat, bad(4000), cfg.maxSamples)
  assert.deepEqual(stat.samples, [100, 120])
  assert.equal(stat.fails, 1)
  assert.equal(stat.error, "timeout")
  stat = applySample(stat, bad(4000), cfg.maxSamples)
  assert.equal(stat.fails, 2)
  stat = applySample(stat, ok(90), cfg.maxSamples)
  assert.equal(stat.fails, 0)
  assert.deepEqual(stat.samples, [90])
})

test("samples are capped at maxSamples", () => {
  let stat
  for (let i = 0; i < 15; i += 1) stat = applySample(stat, ok(100 + i), cfg.maxSamples)
  assert.equal(stat.samples.length, cfg.maxSamples)
  assert.equal(stat.samples.at(-1), 114)
})

test("pickBest takes the fastest usable URL", () => {
  const urls = [
    { url: "https://a", enabled: true },
    { url: "https://b", enabled: true },
    { url: "https://c", enabled: true },
    { url: "https://d", enabled: false },
  ]
  const stats = statsOf({
    "https://a": [ok(300)],
    "https://b": [ok(120)],
    "https://c": [bad(4000), bad(4000)],
    "https://d": [ok(50)],
  })
  assert.deepEqual(pickBest(urls, stats, cfg.failRounds), { url: "https://b", score: 120 })
  assert.equal(scoreOf(stats["https://c"]), Infinity)
})

test("a URL novadesk has that is not configured is left alone", () => {
  const verdict = decide({
    current: "https://elsewhere",
    urls: [{ url: "https://a", enabled: true }],
    stats: statsOf({ "https://a": [ok(100)] }),
    now: 10_000,
    lastSwitchAt: 0,
    streak: 0,
    cfg,
  })
  assert.deepEqual(verdict, { action: "keep", reason: "unmanaged", streak: 0 })
})

test("a dead current URL is left for the fastest one", () => {
  const verdict = decide({
    current: "https://a",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [bad(4000), bad(4000)], "https://b": [ok(150)] }),
    now: 100_000,
    lastSwitchAt: 0,
    streak: 0,
    cfg,
  })
  assert.equal(verdict.action, "switch")
  assert.equal(verdict.to, "https://b")
  assert.equal(verdict.reason, "current-down")
})

test("a dead current URL waits out the short guard after a switch", () => {
  const verdict = decide({
    current: "https://a",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [bad(4000), bad(4000)], "https://b": [ok(150)] }),
    now: 100_000,
    lastSwitchAt: 90_000,
    streak: 0,
    cfg,
  })
  assert.equal(verdict.action, "keep")
  assert.equal(verdict.reason, "current-down-cooldown")
})

test("one failure is not enough to call a URL down", () => {
  const verdict = decide({
    current: "https://a",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [ok(200), bad(4000)], "https://b": [ok(100)] }),
    now: 100_000,
    lastSwitchAt: 0,
    streak: 0,
    cfg,
  })
  assert.equal(verdict.action, "keep")
  assert.equal(verdict.reason, "confirming")
})

test("a small gain is not worth a switch", () => {
  const verdict = decide({
    current: "https://a",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [ok(200)], "https://b": [ok(180)] }),
    now: 100_000,
    lastSwitchAt: 0,
    streak: 0,
    cfg,
  })
  assert.equal(verdict.action, "keep")
  assert.equal(verdict.reason, "gain-too-small")
})

test("a real gain waits for its rounds, then switches once the cooldown is over", () => {
  const urls = [
    { url: "https://a", enabled: true },
    { url: "https://b", enabled: true },
  ]
  const stats = statsOf({ "https://a": [ok(300)], "https://b": [ok(100)] })
  const base = { current: "https://a", urls, stats, lastSwitchAt: 0, cfg }

  const first = decide({ ...base, now: 1_000_000, streak: 0 })
  assert.equal(first.action, "keep")
  assert.equal(first.reason, "confirming")
  assert.equal(first.streak, 1)

  const second = decide({ ...base, now: 1_060_000, streak: first.streak })
  assert.equal(second.action, "keep")
  assert.equal(second.streak, 2)

  const third = decide({ ...base, now: 1_120_000, streak: second.streak })
  assert.equal(third.action, "switch")
  assert.equal(third.to, "https://b")
  assert.equal(third.reason, "faster")
  assert.equal(third.streak, 0)
})

test("the cooldown holds a confirmed switch back", () => {
  const verdict = decide({
    current: "https://a",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [ok(300)], "https://b": [ok(100)] }),
    now: 1_000_000,
    lastSwitchAt: 900_000,
    streak: 5,
    cfg,
  })
  assert.equal(verdict.action, "keep")
  assert.equal(verdict.reason, "cooldown")
})

test("nothing is switched when every URL is down", () => {
  const verdict = decide({
    current: "https://a",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [bad(4000), bad(4000)], "https://b": [bad(4000), bad(4000)] }),
    now: 100_000,
    lastSwitchAt: 0,
    streak: 0,
    cfg,
  })
  assert.equal(verdict.action, "keep")
  assert.equal(verdict.reason, "no-candidate")
})

test("the fastest URL already in use is kept", () => {
  const verdict = decide({
    current: "https://b",
    urls: [
      { url: "https://a", enabled: true },
      { url: "https://b", enabled: true },
    ],
    stats: statsOf({ "https://a": [ok(300)], "https://b": [ok(100)] }),
    now: 100_000,
    lastSwitchAt: 0,
    streak: 0,
    cfg,
  })
  assert.equal(verdict.action, "keep")
  assert.equal(verdict.reason, "already-best")
})

test("sanitizeConfig clamps, filters and de-duplicates", () => {
  const out = sanitizeConfig({
    intervalSec: 1,
    timeoutMs: 999999,
    switchGainPct: "45",
    autoSwitch: false,
    providers: {
      "good-id": {
        urls: [
          { url: "https://a.example/v1/" },
          { url: "https://a.example/v1" },
          { url: "nope" },
          { url: "https://b.example", enabled: false },
        ],
      },
      "Bad Id": { urls: [{ url: "https://c.example" }] },
      "": { urls: [] },
    },
  })
  assert.equal(out.intervalSec, 15)
  assert.equal(out.timeoutMs, 30000)
  assert.equal(out.switchGainPct, 45)
  assert.equal(out.autoSwitch, false)
  assert.deepEqual(Object.keys(out.providers), ["good-id"])
  assert.deepEqual(out.providers["good-id"].urls, [
    { url: "https://a.example/v1", enabled: true },
    { url: "https://b.example", enabled: false },
  ])
})

test("sanitizeConfig keeps the base config's numbers for what is missing", () => {
  const out = sanitizeConfig({ providers: {} }, cfg)
  assert.equal(out.intervalSec, 60)
  assert.equal(out.failRounds, 2)
  assert.equal(out.maxSamples, 10)
})

test("optionsToConfig reads the plugin's options as a config", () => {
  const out = optionsToConfig({
    intervalSec: 30,
    autoSwitch: false,
    providers: {
      nyroapi: { urls: ["https://a.example/v1/", "https://a.example/v1", "nope"], off: ["https://b.example"] },
      "Bad Id": { urls: ["https://c.example"] },
      nyro2: ["https://d.example"],
    },
  })
  assert.equal(out.intervalSec, 30)
  assert.equal(out.autoSwitch, false)
  assert.deepEqual(Object.keys(out.providers), ["nyroapi", "nyro2"])
  assert.deepEqual(out.providers.nyroapi.urls, [{ url: "https://a.example/v1", enabled: true }])
  assert.deepEqual(out.providers.nyro2.urls, [{ url: "https://d.example", enabled: true }])
})

test("an off list switches a URL off, and an old {url, enabled} entry still loads", () => {
  const out = optionsToConfig({
    providers: {
      nyroapi: {
        urls: ["https://a.example", "https://b.example"],
        off: ["https://b.example"],
      },
      nyro2: { urls: [{ url: "https://c.example", enabled: false }] },
    },
  })
  assert.deepEqual(out.providers.nyroapi.urls, [
    { url: "https://a.example", enabled: true },
    { url: "https://b.example", enabled: false },
  ])
  assert.deepEqual(out.providers.nyro2.urls, [{ url: "https://c.example", enabled: false }])
})

test("configToOptions writes plain URLs and keeps what the plugin does not know", () => {
  const out = configToOptions(
    {
      intervalSec: 45,
      autoSwitch: true,
      providers: {
        nyroapi: {
          urls: [
            { url: "https://a.example", enabled: true },
            { url: "https://b.example", enabled: false },
          ],
        },
        nyro2: { urls: [{ url: "https://c.example", enabled: true }] },
      },
    },
    { port: 3461, somethingElse: 1 },
  )
  assert.equal(out.port, 3461)
  assert.equal(out.somethingElse, 1)
  assert.equal(out.intervalSec, 45)
  assert.deepEqual(out.providers.nyroapi, { urls: ["https://a.example", "https://b.example"], off: ["https://b.example"] })
  assert.deepEqual(out.providers.nyro2, { urls: ["https://c.example"] })
})

test("what the panel writes is read back as the config it came from", () => {
  const cfgIn = sanitizeConfig({
    intervalSec: 90,
    providers: {
      nyroapi: {
        urls: [
          { url: "https://a.example", enabled: true },
          { url: "https://b.example", enabled: false },
        ],
      },
    },
  })
  const back = optionsToConfig(configToOptions(cfgIn))
  assert.deepEqual(back.providers, cfgIn.providers)
  assert.equal(back.intervalSec, 90)
})

test("what the UI sends is kept as the config it wrote", () => {
  const cfgIn = sanitizeConfig({
    intervalSec: 90,
    providers: { nyroapi: { urls: [{ url: "https://a.example", enabled: false }] } },
  })
  const back = sanitizeConfig(JSON.parse(JSON.stringify(cfgIn)))
  assert.deepEqual(back, cfgIn)
})
