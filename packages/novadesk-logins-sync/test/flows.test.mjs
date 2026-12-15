import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"

import { push, pull, analyse } from "../src/flows.mjs"
import { readLastPush, readStatus } from "../src/store.mjs"
import { syncCredential, syncConfig } from "../src/auth.mjs"

const SECRET = "test-sync-secret-123"

// ---- a fake GitHub -----------------------------------------------------------

// fakeGitHub answers the four Contents API calls the plugin makes, and keeps
// files in memory so a push can be read back by a pull.
//
// `raceAfterGet` simulates the real race: the object changes between the read
// and the conditional write, so the sha the client holds is stale.
function fakeGitHub({ failWrite = 0, conflictOn = null, raceAfterGet = null, repoMissing = false } = {}) {
  const files = new Map() // path -> { text, sha }
  let sha = 0
  let racing = raceAfterGet
  const calls = []

  async function fetcher(url, init = {}) {
    const u = new URL(url)
    const p = decodeURIComponent(u.pathname)
    calls.push({ method: init.method ?? "GET", path: p })

    if (u.hostname !== "api.github.com") throw new Error("unexpected host " + u.hostname)

    // checkRepo: /repos/o/r and /repos/o/r/branches/<b>
    const br = p.match(/^\/repos\/([^/]+\/[^/]+)\/branches\/(.+)$/)
    if (br) {
      if (repoMissing) return json({ message: "Not Found" }, 404)
      if (br[2] !== "main") return json({ message: "Branch not found" }, 404)
      return json({ name: br[2] }, 200)
    }
    const repo = p.match(/^\/repos\/([^/]+)$/)
    if (repo) {
      if (repoMissing) return json({ message: "Not Found" }, 404)
      return json({ full_name: repo[1] }, 200)
    }

    if (init.method === "GET") {
      const m = p.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/)
      if (!m) return json({ message: "Not Found" }, 404)
      const path = m[1]
      const f = files.get(path)
      if (!f) return json({ message: "Not Found" }, 404)
      const out = json({ content: Buffer.from(f.text).toString("base64"), encoding: "base64", sha: f.sha })
      if (racing && racing === path) {
        // someone else writes right after we answer
        racing = null
        files.set(path, { text: f.text, sha: "sha-raced-" + ++sha })
      }
      return out
    }

    if (init.method === "PUT") {
      if (failWrite > 0) {
        failWrite--
        return json({ message: "boom" }, 500)
      }
      const m = p.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/)
      if (!m) return json({ message: "Not Found" }, 404)
      const path = m[1]
      const body = JSON.parse(init.body)
      const cur = files.get(path)
      if (conflictOn === path) return json({ message: "sha mismatch" }, 409)
      if (cur && body.sha && body.sha !== cur.sha) return json({ message: "sha mismatch" }, 409)
      const text = Buffer.from(body.content, "base64").toString("utf8")
      const next = "sha-" + ++sha
      files.set(path, { text, sha: next })
      return json({ content: { sha: next } }, 200)
    }
    return json({ message: "method" }, 405)
  }

  return { fetcher, files, calls }
}

function json(body, status) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

// ---- a sandbox config folder -------------------------------------------------

function sandbox(auth = {}) {
  const dir = mkdtempSync(join(tmpdir(), "logins-sync-"))
  writeFileSync(join(dir, "plugin-auth.json"), JSON.stringify(auth, null, 2))
  return dir
}

function cfgFor(repo = "me/backup") {
  return { token: "ghp_test", repo, branch: "main", path: "novadesk/logins", secret: SECRET }
}

function oauth(who, n = 1) {
  return { type: "oauth", access: `a-${who}-${n}`, refresh: `r-${who}-${n}`, expires: 1000 + n, accountId: who }
}

// The client novadesk would give the plugin: auth.set writes back to plugin-auth.json
// in the same shape, so a pull can be observed.
function fakeClient(dir) {
  return {
    auth: {
      async set({ path, body }) {
        const file = join(dir, "plugin-auth.json")
        const all = JSON.parse(readFileSync(file, "utf8"))
        all[path.id] = body
        writeFileSync(file, JSON.stringify(all, null, 2))
        return { data: true }
      },
      async remove({ path }) {
        const file = join(dir, "plugin-auth.json")
        const all = JSON.parse(readFileSync(file, "utf8"))
        delete all[path.id]
        writeFileSync(file, JSON.stringify(all, null, 2))
        return { data: true }
      },
    },
  }
}

// ---- tests -------------------------------------------------------------------

test("first push uploads a manifest and a sealed bundle", async () => {
  const dir = sandbox({ zcode: oauth("a@x"), "zcode#b": oauth("b@x") })
  const gh = fakeGitHub()
  const r = await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  assert.equal(r.ok, true, r.message)
  assert.ok(gh.files.has("novadesk/logins/manifest.json"))
  assert.ok(gh.files.has("novadesk/logins/logins.enc"))
  const bundle = gh.files.get("novadesk/logins/logins.enc").text
  assert.ok(!bundle.includes("r-a@x-1"), "the bundle is sealed on the wire")
  const manifest = JSON.parse(gh.files.get("novadesk/logins/manifest.json").text)
  assert.equal(manifest.total, 2)
  assert.equal(manifest.accounts.zcode, 2)
  assert.equal(readLastPush(dir).total, 2)
})

test("a second push with no change refuses and writes nothing", async () => {
  const dir = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  const before = gh.files.get("novadesk/logins/logins.enc").sha
  const r = await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  assert.equal(r.ok, false)
  assert.equal(r.verdict, "up-to-date")
  assert.equal(gh.files.get("novadesk/logins/logins.enc").sha, before)
})

test("a second push at a later time is still up-to-date (the hash ignores the clock)", async () => {
  const dir = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  const t1 = () => new Date("2026-01-01T00:00:00Z").toISOString()
  const t2 = () => new Date("2026-06-01T00:00:00Z").toISOString()
  await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher, now: t1 })
  const r = await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher, now: t2 })
  assert.equal(r.verdict, "up-to-date", "a clock change alone is not content")
})

test("push refuses when the remote has an account this machine lacks", async () => {
  const dirA = sandbox({ zcode: oauth("a@x"), workbuddy: { type: "api", key: "sk-1", accountId: "c@x" } })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({ zcode: oauth("a@x") }) // missing workbuddy
  const r = await push({ cfgDir: dirB, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  assert.equal(r.ok, false)
  assert.equal(r.verdict, "would-lose")
  assert.match(r.message, /少 1 个账号/)
})

test("pull restores an account on a fresh machine and leaves local ones alone", async () => {
  const dirA = sandbox({ zcode: oauth("a@x"), workbuddy: { type: "api", key: "sk-1", accountId: "c@x" } })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({ minimax: { type: "api", key: "mm-1", accountId: "m@x" } })
  const client = fakeClient(dirB)
  const r = await pull({ cfgDir: dirB, cfg: cfgFor(), client, onConflict: "add-only", fetcher: gh.fetcher })
  assert.equal(r.ok, true, r.message)
  const all = JSON.parse(readFileSync(join(dirB, "plugin-auth.json"), "utf8"))
  assert.ok(all.zcode && all.workbuddy, "both remote accounts are imported")
  assert.ok(all.minimax, "the local account is untouched")
})

test("pull add-only does not overwrite a local token the remote has older", async () => {
  const dirA = sandbox({ zcode: oauth("a@x", 1) })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({ zcode: oauth("a@x", 9) }) // locally renewed
  const before = JSON.parse(readFileSync(join(dirB, "plugin-auth.json"), "utf8")).zcode
  const r = await pull({ cfgDir: dirB, cfg: cfgFor(), client: fakeClient(dirB), onConflict: "add-only", fetcher: gh.fetcher })
  assert.equal(r.ok, false, "nothing to do")
  const after = JSON.parse(readFileSync(join(dirB, "plugin-auth.json"), "utf8")).zcode
  assert.deepEqual(after, before)
})

test("pull newer-wins takes the remote's renewed token", async () => {
  const dirA = sandbox({ zcode: oauth("a@x", 9) }) // remote renewed
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({ zcode: oauth("a@x", 1) })
  const r = await pull({ cfgDir: dirB, cfg: cfgFor(), client: fakeClient(dirB), onConflict: "newer-wins", fetcher: gh.fetcher })
  assert.equal(r.ok, true, r.message)
  const after = JSON.parse(readFileSync(join(dirB, "plugin-auth.json"), "utf8")).zcode
  assert.equal(after.refresh, "r-a@x-9")
})

test("pull preview writes nothing", async () => {
  const dirA = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({})
  const before = readFileSync(join(dirB, "plugin-auth.json"), "utf8")
  const r = await pull({ cfgDir: dirB, cfg: cfgFor(), client: fakeClient(dirB), onConflict: "add-only", dryRun: true, fetcher: gh.fetcher })
  assert.equal(r.plan.writes.length, 1)
  assert.equal(readFileSync(join(dirB, "plugin-auth.json"), "utf8"), before)
})

test("analyse reports both sides and changes nothing", async () => {
  const dirA = sandbox({ zcode: oauth("a@x"), workbuddy: { type: "api", key: "sk-1", accountId: "c@x" } })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({ minimax: { type: "api", key: "mm-1", accountId: "m@x" } })
  const before = readFileSync(join(dirB, "plugin-auth.json"), "utf8")
  const a = await analyse({ cfgDir: dirB, cfg: cfgFor(), fetcher: gh.fetcher })
  assert.equal(a.ok, true)
  assert.equal(a.localTotal, 1)
  assert.equal(a.remoteTotal, 2)
  assert.deepEqual(a.remoteCounts, { zcode: 1, workbuddy: 1 })
  assert.equal(a.push.verdict, "would-lose")
  assert.equal(a.pull.verdict, "add-only")
  assert.equal(readFileSync(join(dirB, "plugin-auth.json"), "utf8"), before)
})

test("a wrong secret cannot open the bundle and says so", async () => {
  const dirA = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  const dirB = sandbox({})
  const a = await analyse({ cfgDir: dirB, cfg: { ...cfgFor(), secret: "a-different-secret-1" }, fetcher: gh.fetcher })
  assert.equal(a.ok, false)
  assert.match(a.error, /wrong sync secret|corrupt/)
})

test("a concurrent write is reported as a conflict, not silently lost", async () => {
  const dirA = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  await push({ cfgDir: dirA, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  // The next read of the bundle answers, then someone else writes it before
  // our conditional PUT arrives: our sha is stale and the write must fail.
  const raced = fakeGitHub({ raceAfterGet: "novadesk/logins/logins.enc" })
  raced.files.set("novadesk/logins/manifest.json", gh.files.get("novadesk/logins/manifest.json"))
  raced.files.set("novadesk/logins/logins.enc", gh.files.get("novadesk/logins/logins.enc"))

  const dirB = sandbox({ zcode: oauth("a@x", 2) })
  const r = await push({ cfgDir: dirB, cfg: cfgFor(), confirm: true, fetcher: raced.fetcher })
  assert.equal(r.ok, false, "a lost race must not claim success")
  assert.equal(r.verdict, "conflict")
  assert.match(r.message, /被改过/)
})

test("push is blocked when the remote moved since our last push", async () => {
  const dir = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  // another machine pushes later, adding a provider this one does not have
  const other = sandbox({ zcode: oauth("a@x"), other: { type: "api", key: "o-1", accountId: "o@x" } })
  await push({ cfgDir: other, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  // and a third push would move the clock again, so make the remote clearly newer
  const r = await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  assert.equal(r.ok, false)
  // would-lose is the strongest and most useful answer here
  assert.equal(r.verdict, "would-lose")
  assert.match(r.message, /少 1 个账号/)
})

test("a machine whose own content did not change still notices the remote moved", async () => {
  const dir = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub()
  await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })

  // the remote's own account set is unchanged, but its timestamp is not ours:
  // another machine pushed the same accounts at another time
  const m = JSON.parse(gh.files.get("novadesk/logins/manifest.json").text)
  m.updatedAt = "2030-01-01T00:00:00Z"
  gh.files.set("novadesk/logins/manifest.json", { text: JSON.stringify(m), sha: "moved" })

  const r = await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  assert.equal(r.ok, false)
  assert.notEqual(r.verdict, "up-to-date")
})

test("our own pseudo provider is never pushed", async () => {
  const dir = sandbox({
    "logins-sync": syncCredential({ secret: SECRET, token: "ghp_x", repo: "me/b", branch: "main", path: "p" }),
    zcode: oauth("a@x"),
  })
  const gh = fakeGitHub()
  const r = await push({ cfgDir: dir, cfg: cfgFor(), confirm: true, fetcher: gh.fetcher })
  assert.equal(r.ok, true)
  const manifest = JSON.parse(gh.files.get("novadesk/logins/manifest.json").text)
  assert.deepEqual(manifest.accounts, { zcode: 1 })
})

test("syncConfig round-trips what syncCredential saves", () => {
  const c = syncCredential({ secret: SECRET, token: "ghp_x", repo: "me/b", branch: "dev", path: "x/y" })
  const back = syncConfig(c)
  assert.deepEqual(
    { secret: back.secret, token: back.token, repo: back.repo, branch: back.branch, path: back.path },
    { secret: SECRET, token: "ghp_x", repo: "me/b", branch: "dev", path: "x/y" },
  )
})

test("an unreachable repository is an error, not an empty remote", async () => {
  const dir = sandbox({ zcode: oauth("a@x") })
  const gh = fakeGitHub({ repoMissing: true })
  await assert.rejects(
    () => analyse({ cfgDir: dir, cfg: cfgFor(), fetcher: gh.fetcher }),
    (e) => e.code === "not-found",
  )
})
