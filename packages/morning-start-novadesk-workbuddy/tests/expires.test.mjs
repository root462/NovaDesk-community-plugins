// When a refresh token ends, and the units a sign-in file may write it in.
//
// A stored end of 5183999000 is 60 days × 1000: read as a ms epoch it is
// 1970-03-01, so refreshable() said the token had ended, fresh() stopped
// renewing it, and the 401 retry path said "its refresh token has ended" as
// well — the account was dead until the file was repaired by hand. The same
// read hits a file that writes seconds where ms belong. The token's own JWT
// says when it ends; that is what decides now.
import { expect, test } from "bun:test"
import { _internal } from "../src/index.mjs"

const DAY = 86400_000
const now = Date.now()
// WorkBuddy's tokens are RS256 JWTs and claimsOf reads the middle part; only
// the claims matter here, so the signature is a placeholder.
const jwt = (claims) => "h." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".s"
const endsAt = (ms) => jwt({ iat: Math.floor((ms - 60 * DAY) / 1000), exp: Math.floor(ms / 1000) })

test("an absolute in seconds is read as seconds, a ms epoch as it is", () => {
  const seconds = Math.floor((now + 30 * DAY) / 1000)
  expect(_internal.epochMs(seconds, now)).toBe(seconds * 1000)
  expect(_internal.epochMs(now + 30 * DAY, now)).toBe(now + 30 * DAY)
})

test("a duration × 1000 is no epoch at all", () => {
  // 5183999 seconds (60 days) × 1000, the value an older importer wrote
  expect(_internal.epochMs(5183999000, now)).toBe(0)
  expect(_internal.epochMs(0, now)).toBe(0)
  expect(_internal.epochMs("", now)).toBe(0)
  expect(_internal.epochMs("nonsense", now)).toBe(0)
})

test("an imported sign-in in seconds keeps its end, in ms", () => {
  const seconds = Math.floor((now + 30 * DAY) / 1000)
  const [row] = _internal.signInsIn(JSON.stringify({ access: "a", refresh: "r", refreshExpiresAt: seconds }))
  expect(row.a.refreshExpiresAt).toBe(seconds * 1000)
})

test("an imported sign-in whose end is a duration takes its token's claim", () => {
  const end = now + 30 * DAY
  const [row] = _internal.signInsIn(JSON.stringify({ access: "a", refresh: endsAt(end), refreshExpiresAt: 5183999000 }))
  expect(row.a.refreshExpiresAt).toBe(Math.floor(end / 1000) * 1000)
})

test("a stored 1970 does not end a token that is still alive", () => {
  const a = { access: "a", refresh: endsAt(now + 20 * DAY), refreshExpiresAt: 5183999000 }
  expect(_internal.refreshEndOf(a, now)).toBeGreaterThan(now)
  expect(_internal.refreshable(a)).toBe(true)
})

test("an end beyond any refresh window is the token's, not the store's", () => {
  const end = now + 30 * DAY
  const a = { access: "a", refresh: endsAt(end), refreshExpiresAt: now + 114 * 365 * DAY }
  expect(_internal.refreshEndOf(a, now)).toBe(Math.floor(end / 1000) * 1000)
})

test("a token whose own claim ended is ended, whatever the store says", () => {
  const a = { access: "a", refresh: endsAt(now - DAY), refreshExpiresAt: now + 20 * DAY }
  expect(_internal.refreshable(a)).toBe(false)
})

test("with no claim the stored end decides, and with neither it can be renewed", () => {
  expect(_internal.refreshEndOf({ refresh: "r", refreshExpiresAt: now + DAY }, now)).toBe(now + DAY)
  expect(_internal.refreshable({ refresh: "r", refreshExpiresAt: now - DAY })).toBe(false)
  expect(_internal.refreshable({ refresh: "r" })).toBe(true)
  expect(_internal.refreshable({ refresh: "r", refreshExpiresAt: 0 })).toBe(true)
  expect(_internal.refreshable({ refresh: "" })).toBe(false)
})

test("a value too small to be a ms epoch is unknown, not an end", () => {
  // an opaque refresh token has no claims to ask, so nothing can call this
  // sign-in over: the value is refused and WorkBuddy gets the next say
  const opaque = { refresh: "opaque", refreshExpiresAt: 5183999000 }
  expect(_internal.refreshEndOf(opaque, now)).toBe(0)
  expect(_internal.refreshable(opaque)).toBe(true)
})

test("a refresh answer's absolute end is read with the same units", () => {
  const seconds = Math.floor((now + 30 * DAY) / 1000)
  const stored = { access: "old", refresh: "old-r" }
  expect(_internal.merge(stored, { accessToken: "new", refreshExpiresAt: seconds }).refreshExpiresAt).toBe(seconds * 1000)
  // a duration in that field is ignored, and the relative lifetime it came with is used
  const mixed = _internal.merge(stored, { accessToken: "new", refreshExpiresAt: 5183999000, refreshExpiresIn: 7200 })
  expect(mixed.refreshExpiresAt).toBeGreaterThan(now + 7100 * 1000)
  expect(mixed.refreshExpiresAt).toBeLessThan(now + 7300 * 1000)
})

test("a renewal whose new token ends when its claims say keeps that end", () => {
  const end = now + 30 * DAY
  const next = _internal.merge({ access: "old", refresh: "old-r" }, { accessToken: "new", refreshToken: endsAt(end) })
  expect(next.refreshExpiresAt).toBe(Math.floor(end / 1000) * 1000)
})