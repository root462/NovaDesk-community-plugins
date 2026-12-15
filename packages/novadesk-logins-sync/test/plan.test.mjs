import { test } from "node:test"
import assert from "node:assert/strict"

import { seal, open, isBundle, BundleError, MIN_SECRET_LENGTH } from "../src/bundle.mjs"
import { buildManifest, parseManifest, countsByProvider } from "../src/manifest.mjs"
import {
  localEntries,
  planPush,
  planPull,
  PUSH,
  PULL,
  renewedAfter,
} from "../src/plan.mjs"
import { isSameAccount, secretOf } from "../src/keys.mjs"

const SECRET = "correct horse battery staple"

// oauth credential with a given renewal marker
function cred(who, n = 1, extra = {}) {
  return {
    type: "oauth",
    access: `a-${who}-${n}`,
    refresh: `r-${who}-${n}`,
    expires: 1_000_000 + n * 1000,
    accountId: who,
    ...extra,
  }
}

function entries() {
  return [
    { provider: "zcode", key: "zcode", credential: cred("a@x") },
    { provider: "zcode", key: "zcode#abc123", credential: cred("b@x") },
    { provider: "workbuddy", key: "workbuddy", credential: { type: "api", key: "sk-1", accountId: "c@x" } },
  ]
}

// ---- bundle -----------------------------------------------------------------

test("seal/open round-trips and hides the plaintext", () => {
  const text = seal(entries(), { source: { machine: "m1" } }, SECRET)
  assert.ok(isBundle(text))
  assert.ok(!text.includes("r-a@x-1"), "no refresh token in the clear")
  assert.ok(!text.includes("sk-1"), "no api key in the clear")
  const out = open(text, SECRET)
  assert.equal(out.entries.length, 3)
  assert.equal(out.source.machine, "m1")
  assert.ok(out.writtenAt)
})

test("a wrong secret is refused, not guessed", () => {
  const text = seal(entries(), {}, SECRET)
  assert.throws(() => open(text, "wrong secret wrong secret"), (e) => e instanceof BundleError && e.code === "BAD_SECRET")
})

test("a short secret is refused at seal time", () => {
  assert.throws(() => seal([], {}, "short"), (e) => e.code === "BAD_SECRET")
  assert.equal(MIN_SECRET_LENGTH, 12)
})

test("tampering is caught", () => {
  const text = seal(entries(), {}, SECRET)
  const env = JSON.parse(text)
  env.ciphertext = Buffer.from("not the ciphertext").toString("base64")
  assert.throws(() => open(JSON.stringify(env), SECRET), (e) => e.code === "BAD_SECRET")
})

test("a foreign bundle is named as such before a secret is needed", () => {
  assert.equal(isBundle('{"format":"novadesk-logins-portable"}'), false)
  assert.throws(() => open('{"format":"something-else"}', SECRET), (e) => e.code === "BAD_FORMAT")
})

test("opening needs a secret even when the envelope is valid", () => {
  const text = seal(entries(), {}, SECRET)
  assert.throws(() => open(text, ""), (e) => e.code === "BAD_SECRET")
})

// ---- manifest ----------------------------------------------------------------

test("manifest counts providers and stays free of secrets", () => {
  const m = buildManifest({ entries: entries(), source: { machine: "m1" }, writtenAt: "2026-01-01T00:00:00Z", bundleSha256: "abc", bundleBytes: 10 })
  assert.deepEqual(m.accounts, { zcode: 2, workbuddy: 1 })
  assert.equal(m.total, 3)
  assert.deepEqual(m.providers, ["workbuddy", "zcode"])
  const text = JSON.stringify(m)
  assert.ok(!text.includes("r-a@x-1") && !text.includes("sk-1"))
  const back = parseManifest(text)
  assert.equal(back.total, 3)
  assert.equal(back.updatedAt, "2026-01-01T00:00:00Z")
})

test("a broken or foreign manifest is null, never a throw", () => {
  for (const t of ["", "not json", "{}", '{"format":"x"}', "[]", "null"]) {
    assert.equal(parseManifest(t), null)
  }
})

test("countsByProvider ignores entries with no provider", () => {
  assert.deepEqual(countsByProvider([{ provider: "a" }, { key: "b" }, null]), { a: 1 })
})

// ---- entries -----------------------------------------------------------------

test("localEntries skips our own pseudo provider", () => {
  const all = {
    "logins-sync": { type: "api", key: SECRET },
    zcode: cred("a@x"),
    "zcode#q": cred("b@x"),
  }
  const out = localEntries(all, "logins-sync")
  assert.deepEqual(out.map((e) => e.key), ["zcode", "zcode#q"])
})

// ---- push plan ---------------------------------------------------------------

test("push to an empty remote is a first push and may proceed", () => {
  const plan = planPush({ local: entries(), remote: null, bundleSha: "sha-1" })
  assert.equal(plan.verdict, PUSH.FIRST)
  assert.equal(plan.ok, true)
  assert.equal(plan.added, 3)
})

test("push of an identical bundle says up to date and refuses", () => {
  const plan = planPush({ local: entries(), remote: entries(), lastPushed: { sha256: "same" }, bundleSha: "same" })
  assert.equal(plan.verdict, PUSH.UP_TO_DATE)
  assert.equal(plan.ok, false)
})

test("push refuses to drop accounts the remote has and we do not", () => {
  const local = entries().slice(0, 2) // miss workbuddy
  const plan = planPush({ local, remote: entries(), lastPushed: { sha256: "old" }, bundleSha: "new" })
  assert.equal(plan.verdict, PUSH.WOULD_LOSE)
  assert.equal(plan.ok, false)
  assert.match(plan.reason, /少 1 个账号/)
  assert.ok(plan.rows.some((r) => r.change === "missing-here" && r.provider === "workbuddy"))
})

test("push that would overwrite a renewed token needs confirmation", () => {
  const remote = entries()
  const local = entries().map((e) =>
    e.credential.type === "oauth" ? { ...e, credential: cred(e.credential.accountId, 2) } : e,
  )
  const plan = planPush({ local, remote, lastPushed: { sha256: "old" }, bundleSha: "new" })
  assert.equal(plan.ok, true)
  assert.equal(plan.needConfirm, true)
  assert.ok(plan.rows.some((r) => r.change === "update"))
})

test("push is blocked when the remote moved since our last push", () => {
  const plan = planPush({
    local: entries(),
    remote: entries(),
    remoteUpdatedAt: "2026-02-02T00:00:00Z",
    lastPushed: { sha256: "old", updatedAt: "2026-01-01T00:00:00Z" },
    bundleSha: "new",
  })
  assert.ok([PUSH.REMOTE_AHEAD, PUSH.DIVERGED].includes(plan.verdict))
  assert.equal(plan.ok, false)
})

test("a remote that did not move since our last push is a fast-forward", () => {
  const plan = planPush({
    local: entries().concat([{ provider: "zcode", key: "zcode#new1", credential: cred("d@x") }]),
    remote: entries(),
    remoteUpdatedAt: "2026-01-01T00:00:00Z",
    lastPushed: { sha256: "old", updatedAt: "2026-01-01T00:00:00Z" },
    bundleSha: "new",
  })
  assert.equal(plan.verdict, PUSH.FAST_FORWARD)
  assert.equal(plan.ok, true)
  assert.equal(plan.added, 1)
})

// ---- pull plan ---------------------------------------------------------------

test("pull into an empty machine adds everything", () => {
  const plan = planPull({ local: [], remote: entries(), onConflict: "add-only" })
  assert.equal(plan.verdict, PULL.ADD_ONLY)
  assert.equal(plan.added, 3)
  assert.equal(plan.writes.length, 3)
})

test("pull add-only leaves an older local token alone", () => {
  const local = entries().map((e) =>
    e.credential.type === "oauth" ? { ...e, credential: cred(e.credential.accountId, 5) } : e,
  )
  const plan = planPull({ local, remote: entries(), onConflict: "add-only" })
  assert.equal(plan.writes.length, 0)
  assert.equal(plan.verdict, PULL.UP_TO_DATE)
})

test("pull newer-wins takes a token the remote renewed", () => {
  const local = entries().map((e) =>
    e.credential.type === "oauth" ? { ...e, credential: cred(e.credential.accountId, 1) } : e,
  )
  const remote = entries().map((e) =>
    e.credential.type === "oauth" ? { ...e, credential: cred(e.credential.accountId, 9) } : e,
  )
  const plan = planPull({ local, remote, onConflict: "newer-wins" })
  assert.equal(plan.writes.length, 2, "the api-key account is identical and is skipped")
  assert.ok(plan.writes.every((w) => w.change === "update"))
})

test("pull remote-wins replaces even a newer local token, and it is flagged", () => {
  const local = entries().map((e) =>
    e.credential.type === "oauth" ? { ...e, credential: cred(e.credential.accountId, 9) } : e,
  )
  const remote = entries().map((e) =>
    e.credential.type === "oauth" ? { ...e, credential: cred(e.credential.accountId, 1) } : e,
  )
  const plan = planPull({ local, remote, onConflict: "remote-wins" })
  assert.equal(plan.writes.length, 2)
  assert.ok(plan.conflicts > 0)
})

test("pull never overwrites a different account that happens to share a key", () => {
  const local = [{ provider: "zcode", key: "zcode", credential: cred("local@x") }]
  const remote = [{ provider: "zcode", key: "zcode", credential: cred("remote@x") }]
  const plan = planPull({ local, remote, onConflict: "remote-wins" })
  assert.equal(plan.writes.length, 1)
  assert.equal(plan.writes[0].change, "add", "a different identity is appended, never replaces")
})

test("pull of an empty remote says so and writes nothing", () => {
  const plan = planPull({ local: entries(), remote: [], onConflict: "add-only" })
  assert.equal(plan.verdict, PULL.EMPTY)
  assert.equal(plan.writes.length, 0)
})

// ---- identity ----------------------------------------------------------------

test("identity compares who and uid", () => {
  assert.equal(isSameAccount({ accountId: "a" }, { accountId: "a" }), true)
  assert.equal(isSameAccount({ accountId: "a" }, { accountId: "b" }), false)
  assert.equal(isSameAccount({ accountId: "a", uid: "1" }, { accountId: "a", uid: "2" }), false)
  assert.equal(isSameAccount({}, { accountId: "a" }), false)
  assert.equal(secretOf({ type: "oauth", access: "a", refresh: "r" }), "r")
  assert.equal(secretOf({ type: "api", key: "k" }), "k")
})

test("renewedAfter prefers a later expiry, then a changed secret", () => {
  assert.equal(renewedAfter({ expires: 2000 }, { expires: 1000 }), true)
  assert.equal(renewedAfter({ expires: 1000 }, { expires: 2000 }), false)
  assert.equal(renewedAfter({ type: "api", key: "b" }, { type: "api", key: "a" }), true)
  assert.equal(renewedAfter({ type: "api", key: "a" }, { type: "api", key: "a" }), false)
})

test("effectiveConfig: the saved credential wins over a page draft", async () => {
  const mod = await import("../index.mjs")
  const { effectiveConfig } = mod._internal
  const saved = { token: "ghp_x", repo: "me/real", branch: "main", path: "a/b", secret: "0123456789ab" }
  const pageDraft = { repo: "me/draft", branch: "dev", path: "x/y" }
  const got = effectiveConfig(saved, pageDraft)
  assert.equal(got.repo, "me/real", "a stale page draft must not redirect a push")
  assert.equal(got.branch, "main")
  assert.equal(got.path, "a/b")

  // with nothing saved, the page's draft is what the user is about to save
  const empty = { token: "", repo: "", branch: "", path: "", secret: "" }
  const draft = effectiveConfig(empty, pageDraft)
  assert.equal(draft.repo, "me/draft")
  assert.equal(draft.branch, "dev")
})
