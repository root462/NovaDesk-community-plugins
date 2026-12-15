import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { aliasWordOK, checkAliases, standInOK } from "../src/aliases.mjs"
import { applyState, createService, stateView } from "../src/service.mjs"

const WORDS = ["AlphaWordOne", "BetaWordTwo", "GammaThree"]

describe("checkAliases", () => {
  test("a plain table passes and is trimmed", () => {
    expect(checkAliases(WORDS, false, { " AlphaWordOne ": " token-one ", BetaWordTwo: "token2" })).toEqual({
      AlphaWordOne: "token-one",
      BetaWordTwo: "token2",
    })
  })

  test("an empty table is null, and a both-empty row is dropped", () => {
    expect(checkAliases(WORDS, false, {})).toBeNull()
    expect(checkAliases(WORDS, false, { "": "" })).toBeNull()
    expect(checkAliases(WORDS, false, { DeltaWordFour: "ab" })).toEqual({ DeltaWordFour: "ab" })
  })

  test("a dormant row (word not in the list) is kept unchecked", () => {
    // even a stand-in the active rows may not have is fine while dormant
    expect(checkAliases(WORDS, false, { AlphaWordOne: "ok-token", DeltaWordFour: "has space" })).toEqual({
      AlphaWordOne: "ok-token",
      DeltaWordFour: "has space",
    })
  })

  test("a dormant row matches any-case only when the setting asks", () => {
    expect(checkAliases(WORDS, false, { alphaone: "has space" })).toEqual({ alphaone: "has space" }) // dormant: kept
    expect(checkAliases(WORDS, true, { ALPHAWORDONE: "x" })).toEqual({ ALPHAWORDONE: "x" }) // a word by fold: checked, and fine
    expect(() => checkAliases(WORDS, true, { ALPHAWORDONE: "has space" })).toThrow()
  })

  test("refusals mirror the gateway's, in its order", () => {
    const refuses = (table, words = WORDS, anyCase = false) =>
      expect(() => checkAliases(words, anyCase, table)).toThrow()
    refuses({ AlphaWordOne: "" }) // names a word, no stand-in
    refuses({ AlphaWordOne: "has space" })
    refuses({ AlphaWordOne: 'has"quote' })
    refuses({ AlphaWordOne: "TERM_abcd2345" }) // placeholder-shaped
    refuses({ AlphaWordOne: "{{TERM_abcd2345}}" })
    refuses({ AlphaWordOne: "alphawordone" }) // the word itself, folded
    refuses({ AlphaWordOne: "BetaWordTwo" }) // the stand-in is itself a masked word
    refuses({ AlphaWordOne: "twin", BetaWordTwo: "TWIN" }) // two words, one stand-in
  })

  test("case-only-differing words refuse only under any-case matching", () => {
    // With any-case off the two keys name different texts; each is checked
    // on its own. (The gateway's sources map rejects them regardless —
    // this pins our mirror to the same map.)
    expect(() => checkAliases(["AlphaWordOne", "alphaWordOne"], false, { AlphaWordOne: "one", alphaWordOne: "two" })).toThrow()
  })

  test("more than 128 rows refuse before any row is judged", () => {
    const many = {}
    for (let i = 0; i < 129; i++) many[`Word${i}`] = `tok${i}`
    expect(() => checkAliases(WORDS, false, many)).toThrow(/128/)
  })

  test("a short stand-in is allowed (no minimum length)", () => {
    expect(checkAliases(WORDS, false, { AlphaWordOne: "ab" })).toEqual({ AlphaWordOne: "ab" })
    expect(checkAliases(WORDS, false, { AlphaWordOne: "x" })).toEqual({ AlphaWordOne: "x" })
  })

  test("standInOK and aliasWordOK spell the gateway's runtime shapes", () => {
    expect(standInOK("plain-token_1")).toBe(true)
    expect(standInOK("two words")).toBe(false)
    expect(standInOK("back\\slash")).toBe(false)
    expect(standInOK("TERM_abcd2345")).toBe(false)
    expect(standInOK("x{{y")).toBe(false)
    expect(aliasWordOK("plain word")).toBe(true)
    expect(aliasWordOK('has"quote')).toBe(false)
    expect(aliasWordOK("back\\slash")).toBe(false)
  })
})

function fixture(obj) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "redact-aliases-"))
  const file = path.join(dir, "settings.json")
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 })
  return { dir, file }
}

describe("applyState", () => {
  test("saves both keys, keeps every other key, and keeps the file mode", () => {
    const { file } = fixture({
      redact: true,
      redactWords: ["AlphaWordOne"],
      redactWordsAnyCase: true,
      someSecretKept: "must-not-move",
    })
    const state = applyState(file, {
      aliases: { AlphaWordOne: "tok", NewWordHere: "tok-new" },
      addWords: ["NewWordHere"],
      removeWords: [],
    })
    const saved = JSON.parse(fs.readFileSync(file, "utf8"))
    expect(saved.someSecretKept).toBe("must-not-move")
    expect(saved.redactWords).toEqual(["AlphaWordOne", "NewWordHere"])
    expect(saved.redactAliases).toEqual({ AlphaWordOne: "tok", NewWordHere: "tok-new" })
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(state.words).toEqual(["AlphaWordOne", "NewWordHere"])
  })

  test("removing a word leaves its stand-in dormant, not deleted", () => {
    const { file } = fixture({ redactWords: ["AlphaWordOne"], redactAliases: { AlphaWordOne: "tok" } })
    applyState(file, { aliases: { AlphaWordOne: "tok" }, addWords: [], removeWords: ["AlphaWordOne"] })
    const saved = JSON.parse(fs.readFileSync(file, "utf8"))
    expect(saved.redactWords).toBeUndefined()
    expect(saved.redactAliases).toEqual({ AlphaWordOne: "tok" })
  })

  test("an empty table removes the key", () => {
    const { file } = fixture({ redactWords: ["AlphaWordOne"], redactAliases: { AlphaWordOne: "tok" } })
    applyState(file, { aliases: {}, addWords: [], removeWords: [] })
    const saved = JSON.parse(fs.readFileSync(file, "utf8"))
    expect(saved.redactAliases).toBeUndefined()
    expect(saved.redactWords).toEqual(["AlphaWordOne"])
  })

  test("a refused table writes nothing", () => {
    const { file } = fixture({ redactWords: ["AlphaWordOne", "BetaWordTwo"] })
    const before = fs.readFileSync(file, "utf8")
    expect(() => applyState(file, { aliases: { AlphaWordOne: "twin", BetaWordTwo: "twin" }, addWords: [], removeWords: [] })).toThrow()
    expect(fs.readFileSync(file, "utf8")).toBe(before)
  })

  test("a missing settings file reads as an empty state", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "redact-aliases-"))
    expect(stateView({})).toEqual({ words: [], wordsAnyCase: false, wordsWhole: false, aliases: {} })
    const file = path.join(dir, "settings.json")
    const state = applyState(file, { aliases: { NewWord: "tok" }, addWords: ["NewWord"], removeWords: [] })
    expect(state.aliases).toEqual({ NewWord: "tok" })
  })
})

// call is a raw http request: fetch would follow this machine's proxy
// environment onto 127.0.0.1 and answer 502 instead of the service.
function call(base, pathname, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(base + pathname), { method, headers }, (res) => {
      const chunks = []
      res.on("data", (c) => chunks.push(c))
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8")
        let json = null
        try { json = JSON.parse(text) } catch { /* plain text */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json })
      })
    })
    req.on("error", reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

describe("the service", () => {
  async function serve(obj) {
    const { file, dir } = fixture(obj)
    const server = createService(file)
    await new Promise((r) => server.listen(0, "127.0.0.1", r))
    const port = server.address().port
    return {
      file,
      dir,
      base: `http://127.0.0.1:${port}`,
      stop: () => new Promise((r) => server.close(r)),
    }
  }

  test("GET state answers the two keys and nothing else", async () => {
    const s = await serve({ redactWords: ["AlphaWordOne"], redactWordsAnyCase: true, redactAliases: { AlphaWordOne: "tok" }, apiKeyLike: "hidden" })
    try {
      const res = await call(s.base, "/api/state")
      expect(res.status).toBe(200)
      const body = res.json
      expect(body).toEqual({ words: ["AlphaWordOne"], wordsAnyCase: true, wordsWhole: false, aliases: { AlphaWordOne: "tok" } })
      expect(JSON.stringify(body)).not.toContain("hidden")
    } finally { await s.stop() }
  })

  test("POST saves; a refusal is 400 and writes nothing", async () => {
    const s = await serve({ redactWords: ["AlphaWordOne", "BetaWordTwo"] })
    try {
      const before = fs.readFileSync(s.file, "utf8")
      const bad = await call(s.base, "/api/state", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ aliases: { AlphaWordOne: "has space" } }),
      })
      expect(bad.status).toBe(400)
      expect(fs.readFileSync(s.file, "utf8")).toBe(before)

      const good = await call(s.base, "/api/state", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ aliases: { AlphaWordOne: "tok" } }),
      })
      expect(good.status).toBe(200)
      expect(JSON.parse(fs.readFileSync(s.file, "utf8")).redactAliases).toEqual({ AlphaWordOne: "tok" })
    } finally { await s.stop() }
  })

  test("another site's Origin is refused; a sandboxed frame's null is not", async () => {
    const s = await serve({ redactWords: [] })
    try {
      const evil = await call(s.base, "/api/state", { headers: { Origin: "https://evil.example" } })
      expect(evil.status).toBe(403)
      // even a refusal carries the wildcard, so the page's fetch resolves
      // and can show the status instead of a bare "Failed to fetch"
      expect(evil.headers["access-control-allow-origin"]).toBe("*")
      const framed = await call(s.base, "/api/state", { headers: { Origin: "null" } })
      expect(framed.status).toBe(200)
      const badHost = await call(s.base, "/api/state", { headers: { Host: "evil.example" } })
      expect(badHost.status).toBe(403)
    } finally { await s.stop() }
  })

  test("the root serves the editor page under its own policy", async () => {
    const s = await serve({})
    try {
      const res = await call(s.base, "/")
      expect(res.status).toBe(200)
      expect(res.text).toContain("脱敏替身词")
      expect(res.text).toContain('src="app.js"')
      expect(res.headers["content-security-policy"]).toContain("frame-ancestors * wails:")
      expect(res.headers["content-security-policy"]).toContain("connect-src 'self'")
      const js = await call(s.base, "/app.js")
      expect(js.status).toBe(200)
      expect(js.text).toContain("api/state")
      const css = await call(s.base, "/style.css")
      expect(css.status).toBe(200)
      const health = await call(s.base, "/health")
      expect(health.status).toBe(200)
      expect(health.text).toBe("ok")
    } finally { await s.stop() }
  })

  test("the editor fetches relative paths only", async () => {
    // The editor is served under novadesk's service proxy root; an absolute
    // /api/state would leave that root, hit the GUI's own /api instead,
    // and fail as a bare "Failed to fetch" in the browser.
    const js = fs.readFileSync(new URL("../page/app.js", import.meta.url), "utf8")
    expect(js).not.toContain('"/api/')
    expect(js).not.toContain("fetch(\"/")
    expect(js).toContain('api("api/state")')
    // Deleting a row takes the word and its stand-in out together; the
    // old label (word out, stand-in kept dormant) is gone.
    expect(js).not.toContain("从词表移除")
    expect(js).toContain("将删除（词与替身）")
    // The word itself is editable on existing rows (rename = old word out,
    // new word in, stand-in following).
    expect(js).not.toContain("wordInp.disabled = !row.isNew")
    expect(js).toContain("将改名为")
  })

  test("the trampoline page loads its redirect as a file, never inline", async () => {
    // The page's policy allows scripts only from its own folder (hashed
    // when novadesk inlines it for a browser); an inline script would be
    // refused and the page would sit at its opening line forever.
    const html = fs.readFileSync(new URL("../page/index.html", import.meta.url), "utf8")
    expect(html).toContain('src="redirect.js"')
    expect(html).not.toMatch(/<script>\s/)
  })

  test("a doubled slash still lands on the state", async () => {
    const s = await serve({ redactWords: ["AlphaWordOne"] })
    try {
      const res = await call(s.base, "//api/state")
      expect(res.status).toBe(200)
      expect(res.json.words).toEqual(["AlphaWordOne"])
    } finally { await s.stop() }
  })
})
