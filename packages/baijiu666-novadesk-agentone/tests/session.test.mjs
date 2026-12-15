import test from "node:test"
import assert from "node:assert/strict"

import { accountOf, looksLikeToken, normalizeSecret, successOf, tokenOf } from "../src/session.mjs"

const TOKEN = "TESTONLYaaaaaaaaaaaaaaaaaaaaaaaa"

test("normalizeSecret: 裸 token", () => {
  assert.equal(normalizeSecret(TOKEN), TOKEN)
  assert.equal(normalizeSecret(`  ${TOKEN}\n`), TOKEN)
})

test("normalizeSecret: 桌面端写进钥匙串的 JSON 字符串", () => {
  assert.equal(normalizeSecret(JSON.stringify(TOKEN)), TOKEN)
  assert.equal(normalizeSecret(`"${TOKEN}"`), TOKEN)
})

test("normalizeSecret: 对象形状", () => {
  assert.equal(normalizeSecret({ access_token: TOKEN }), TOKEN)
  assert.equal(normalizeSecret(JSON.stringify({ token: TOKEN })), TOKEN)
  assert.equal(normalizeSecret({ nothing: 1 }), "")
  assert.equal(normalizeSecret(null), "")
})

test("looksLikeToken: 长度与字符集", () => {
  assert.equal(looksLikeToken(TOKEN), true)
  assert.equal(looksLikeToken("short"), false)
  assert.equal(looksLikeToken("Access is denied: please sign in again"), false)
  assert.equal(looksLikeToken(`${"a".repeat(600)}`), false)
})

test("tokenOf: oauth 与 api 两种账号", () => {
  assert.equal(tokenOf({ access: TOKEN }), TOKEN)
  assert.equal(tokenOf({ key: TOKEN }), TOKEN)
  assert.equal(tokenOf({}), "")
  assert.equal(tokenOf(null), "")
})

test("accountOf: accountId 用邮箱，uid 用厂商 id", () => {
  const who = accountOf({
    user: { id: "user_test_0000000000000000000001", email: "someone@example.com", name: "白九" },
    session: { expiresAt: "2026-12-06T06:20:08.668Z" },
  })
  assert.equal(who.accountId, "someone@example.com")
  assert.equal(who.uid, "user_test_0000000000000000000001")
  assert.equal(who.expires, Date.parse("2026-12-06T06:20:08.668Z"))
})

test("accountOf: 没有邮箱时退回昵称，真没有就不给 accountId", () => {
  assert.equal(accountOf({ user: { name: "白九" }, session: {} }).accountId, "白九")
  const who = accountOf({ user: { id: "x" }, session: {} })
  assert.equal(who.accountId, "")
  assert.equal("expires" in who, false)
})

test("successOf: 登录成功的形状", () => {
  const out = successOf(TOKEN, { expiresAt: "2026-12-06T06:20:08.668Z" }, { id: "u1", email: "a@b.c" })
  assert.equal(out.type, "success")
  assert.equal(out.access, TOKEN)
  assert.equal(out.refresh, "")
  assert.equal(out.accountId, "a@b.c")
  assert.equal(out.uid, "u1")
  assert.ok(out.expires > Date.now())
})
