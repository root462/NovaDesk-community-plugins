import test from "node:test"
import assert from "node:assert/strict"
import { FloatboatPlugin } from "../index.mjs"
import { completeLogin, expiresAt, jwtExpiresIn, uidOf } from "../src/auth.mjs"
import { exchangeCode } from "../src/desktop-api.mjs"
import { json, withStubFetch } from "./helpers.mjs"

test("refresh：上游拒绝 refresh_token 时抛 signIn=expired", async () => {
  const plugin = await FloatboatPlugin({}, {})
  await withStubFetch(
    () => json({ error: { message: "invalid refresh_token" } }, 400),
    async () => {
      await assert.rejects(
        () => plugin.auth.refresh({ refresh: "bad" }, "floatboat"),
        (e) => e.signIn === "expired",
      )
    },
  )
})

test("refresh：没有 refresh token 时直接返回 undefined，不联网", async () => {
  const plugin = await FloatboatPlugin({}, {})
  let hits = 0
  await withStubFetch(
    () => {
      hits++
      return json({})
    },
    async () => {
      assert.equal(await plugin.auth.refresh({ access: "a" }, "floatboat"), undefined)
      assert.equal(hits, 0)
    },
  )
})

test("uid / expires / JWT 剩余时间兜底", () => {
  assert.equal(uidOf({ uid: "u1" }), "u1")
  assert.equal(uidOf({ access: "abcdefgh1234" }), "tok_efgh1234")
  assert.equal(uidOf({}), "default")
  assert.equal(expiresAt(0), 0)
  assert.ok(expiresAt(900) > Date.now())

  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 120 })).toString("base64url")
  const left = jwtExpiresIn(`x.${payload}.sig`)
  assert.ok(left >= 118 && left <= 120)
  assert.equal(jwtExpiresIn("opaque-token"), 15 * 60)
})

test("completeLogin 把 email 写进 metadata（FBK1 取公钥要用）", async () => {
  await withStubFetch(
    (url) => {
      if (url.includes("/api/desktop/user/me")) {
        return json({ code: 0, data: { user: { id: "u1", email: "user@example.com" } } })
      }
      if (url.includes("/api/desktop/newapi/key")) return json({ api_key: "sk-x" })
      if (url.includes("signup-credits")) return json({ code: 0, data: { claimable: false } })
      return json({})
    },
    async () => {
      const result = await completeLogin({ accessToken: "tok", refreshToken: "r", expiresIn: 900 })
      assert.equal(result.metadata.email, "user@example.com")
      assert.equal(result.metadata.newapiKey, "sk-x")
      await new Promise((resolve) => setTimeout(resolve, 10))
    },
  )
})

test("资料和 key 都无效时明确失败，不把坏账号入账", async () => {
  let creditChecks = 0
  await withStubFetch(
    (url) => {
      if (url.includes("signup-credits")) creditChecks++
      return json({ error: { message: "invalid token" } }, 401)
    },
    async () => {
      await assert.rejects(() => completeLogin({ accessToken: "bad", refreshToken: "bad" }))
      assert.equal(creditChecks, 0)
    },
  )
})

test("取消登录不能吞掉 AbortError 后成功入账", async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => completeLogin({ accessToken: "tok", refreshToken: "r", expiresIn: 900 }, { signal: controller.signal }),
    (e) => e?.name === "AbortError",
  )
})

test("授权码 exchange 的 5xx 不重试（code 是一次性的）", async () => {
  let hits = 0
  await withStubFetch(
    () => {
      hits++
      return json({ error: { message: "upstream down" } }, 500)
    },
    async () => {
      await assert.rejects(() => exchangeCode({ code: "one-shot", state: "s" }))
      assert.equal(hits, 1)
    },
  )
})
