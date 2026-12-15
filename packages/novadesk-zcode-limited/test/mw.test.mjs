import test from "node:test"
import assert from "node:assert/strict"

const mw = await import("../mw.middleware.js")
const { _internal } = mw

// A fixed moment is built from its UTC+8 wall clock, so the tests speak
// the same clock the window is written in.
const at = (y, m, d, h, min) => new Date(Date.UTC(y, m - 1, d, h - 8, min))

function ctxAt(date, extra = {}) {
  mw.setClock(() => date)
  return {
    options: { peakEnabled: true },
    state: {},
    reject: (status, message) => ({ status, body: JSON.stringify({ error: { message } }) }),
    ...extra,
  }
}

function bodyFor(model) {
  return { model, messages: [{ role: "user", content: "hi" }] }
}

test("window edges: 13:59 off, 14:00 on, 17:59 on, 18:00 off (UTC+8)", () => {
  assert.equal(mw.isPeak(at(2026, 12, 7, 13, 59)), false, "Mon 13:59")
  assert.equal(mw.isPeak(at(2026, 12, 7, 14, 0)), true, "Mon 14:00")
  assert.equal(mw.isPeak(at(2026, 12, 7, 17, 59)), true, "Mon 17:59")
  assert.equal(mw.isPeak(at(2026, 12, 7, 18, 0)), false, "Mon 18:00")
})

test("weekdays only: Mon–Fri in window, Sat and Sun off", () => {
  // 2026-12: 7 Mon, 11 Fri, 12 Sat, 13 Sun
  for (const d of [7, 8, 9, 10, 11]) assert.equal(mw.isPeak(at(2026, 12, d, 15, 0)), true, `day ${d}`)
  assert.equal(mw.isPeak(at(2026, 12, 12, 15, 0)), false, "Sat")
  assert.equal(mw.isPeak(at(2026, 12, 13, 15, 0)), false, "Sun")
})

test("late weekday evening reads as its own day, not UTC's Sunday morning", () => {
  // Mon 23:30 UTC+8 is Mon 15:30 UTC — inside the UTC clock but outside the
  // UTC+8 window; the shift must run before the day is read.
  assert.equal(mw.isPeak(at(2026, 12, 7, 23, 30)), false)
  // Fri 23:30 UTC+8 is Fri 15:30 UTC — a weekday inside the UTC-shaped
  // window; still off, because 23:30 UTC+8 is not 14–18h.
  assert.equal(mw.isPeak(at(2026, 12, 11, 23, 30)), false)
})

test("switch off (default) → hooks never act", () => {
  mw.setClock(() => at(2026, 12, 9, 15, 0)) // Wed 15:00 UTC+8, peak
  const zcode = { provider: "zcode", ref: "a".repeat(32) }
  assert.equal(mw.onAccount(zcode, { options: undefined, state: {} }), undefined)
  assert.equal(mw.onAccount(zcode, { options: {}, state: {} }), undefined)
  assert.equal(mw.onAccount(zcode, { options: { peakEnabled: false }, state: {} }), undefined)
  assert.equal(mw.onRequest(bodyFor("zcode/glm-5.2"), { options: { peakEnabled: false }, state: {} }), undefined)
})

test("onAccount skips only zcode subscription accounts", () => {
  const d = at(2026, 12, 9, 15, 0)
  assert.deepEqual(mw.onAccount({ provider: "zcode", ref: "a".repeat(32) }, ctxAt(d)), { skip: true })
  assert.deepEqual(mw.onAccount({ provider: "ZCode" }, ctxAt(d)), { skip: true }, "case-insensitive")
  assert.equal(mw.onAccount({ provider: "anthropic" }, ctxAt(d)), undefined)
  assert.equal(mw.onAccount({ provider: "zcode-free" }, ctxAt(d)), undefined)
  assert.equal(mw.onAccount(undefined, ctxAt(d)), undefined)
  assert.deepEqual(mw.onAccount({ provider: { id: "zcode" } }, ctxAt(d)), { skip: true }, "shaped provider")
})

test("onRequest rejects explicit zcode models, lets everything else pass", () => {
  const d = at(2026, 12, 9, 15, 0)
  const rejected = mw.onRequest(bodyFor("zcode/glm-5.2"), ctxAt(d))
  assert.ok(rejected, "zcode model is rejected")
  assert.equal(rejected.status, 403)
  const text = JSON.stringify(rejected.body ?? rejected)
  assert.ok(text.includes("zcode_peak_hours"), "message names the pause code")
  assert.equal(mw.onRequest(bodyFor("deepseek/deepseek-chat"), ctxAt(d)), undefined)
  assert.equal(mw.onRequest(bodyFor("anthropic/claude"), ctxAt(d)), undefined)
  assert.equal(mw.onRequest(bodyFor(undefined), ctxAt(d)), undefined)
})

test("bare 'zcode' is treated as an explicit zcode model; other bare names are not", () => {
  const d = at(2026, 12, 9, 15, 0)
  assert.ok(mw.onRequest(bodyFor("zcode"), ctxAt(d)), "bare zcode rejected")
  assert.equal(mw.onRequest(bodyFor("glm-5.2"), ctxAt(d)), undefined, "bare non-provider name passes")
})

test("outside the window, an on switch does nothing", () => {
  const d = at(2026, 12, 9, 13, 0) // Wed 13:00 UTC+8
  assert.equal(mw.onAccount({ provider: "zcode" }, ctxAt(d)), undefined)
  assert.equal(mw.onRequest(bodyFor("zcode/glm-5.2"), ctxAt(d)), undefined)
  const weekend = at(2026, 12, 12, 15, 0) // Sat 15:00 UTC+8
  assert.equal(mw.onAccount({ provider: "zcode" }, ctxAt(weekend)), undefined)
  assert.equal(mw.onRequest(bodyFor("zcode/glm-5.2"), ctxAt(weekend)), undefined)
})

test("isPeak tolerates bad input", () => {
  mw.setClock(() => new Date("nope"))
  assert.equal(mw.isPeak(), false)
  mw.setClock(() => new Date())
  assert.equal(mw.isPeak("not a date"), false)
  assert.equal(mw.isPeak(Number.NaN), false)
})

test("the module is valid middleware for novadesk: named hooks, no imports, no timers", async () => {
  const { readFileSync } = await import("node:fs")
  const src = readFileSync(new URL("../mw.middleware.js", import.meta.url), "utf8")
  assert.equal(typeof mw.onRequest, "function")
  assert.equal(typeof mw.onAccount, "function")
  assert.equal(typeof mw.isPeak, "function")
  assert.equal(typeof mw.PAUSE_CODE, "string")
  assert.ok(!/^\s*import[\s{"']|^\s*export\s+[^;]*\bfrom\b|require\(/m.test(src), "the middleware file must not import anything")
  assert.ok(!/\bsetInterval\b|\bsetTimeout\b|\bfetch\s*\(/.test(src), "moejs allows none of these")
  assert.deepEqual(_internal.providerOf("ZCode/Glm"), "zcode")
  assert.equal(_internal.accountProvider({ provider: " zcode " }), "zcode")
})
