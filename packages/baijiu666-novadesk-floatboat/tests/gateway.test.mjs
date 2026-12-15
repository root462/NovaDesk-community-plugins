import test from "node:test"
import assert from "node:assert/strict"
import { ensureNewApiKey, invalidateKey, keyFromAuth } from "../src/gateway.mjs"
import { json, withStubFetch } from "./helpers.mjs"

test("优先用 auth.metadata 里登录时抓到的 key", async () => {
  const key = await ensureNewApiKey({ uid: "u-meta", access: "tok", metadata: { newapiKey: "sk-from-login" } })
  assert.equal(key, "sk-from-login")
  assert.equal(keyFromAuth({ metadata: { newapiKey: "sk-x" } }), "sk-x")
  assert.equal(keyFromAuth({}), "")
})

test("没有 token 时给出 401 而不是静默失败", async () => {
  invalidateKey("u-none")
  await assert.rejects(() => ensureNewApiKey({ uid: "u-none", metadata: {} }), (e) => e.status === 401)
})

test("同账号并发强制换 key 合并成一次请求", async () => {
  invalidateKey("u-shared")
  let release
  const pending = new Promise((resolve) => (release = resolve))
  await withStubFetch(
    async () => {
      await pending
      return json({ api_key: "sk-shared" })
    },
    async (calls) => {
      const auth = { uid: "u-shared", access: "tok", metadata: {} }
      const first = ensureNewApiKey(auth, { force: true })
      const second = ensureNewApiKey(auth, { force: true })
      release()
      assert.deepEqual(await Promise.all([first, second]), ["sk-shared", "sk-shared"])
      assert.equal(calls.length, 1)
      invalidateKey("u-shared")
    },
  )
})
