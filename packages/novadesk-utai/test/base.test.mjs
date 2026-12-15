import assert from "node:assert/strict"
import test from "node:test"

import { HOST, baseOfAuth, baseURLFor, metadataOf, normalizeAccount, normalizeBase } from "../src/base.mjs"

test("an account names its own base", () => {
  const base = normalizeBase("UT000001")
  assert.equal(base.account, "UT000001")
  assert.equal(base.accountId, "UT000001")
  assert.equal(base.baseURL, "https://ai.uniontech.com/UT000001/v1")
  assert.equal(base.host, HOST)
  assert.equal(base.custom, false)
})

test("a bare account is read in either case, with slashes, and with its /v1", () => {
  for (const written of ["ut000001", "/UT000001", "UT000001/", "/UT000001/v1", "UT000001/v1/"]) {
    assert.equal(normalizeAccount(written), "UT000001", written)
    assert.equal(normalizeBase(written).baseURL, baseURLFor("UT000001"), written)
  }
})

test("a URL is taken as the base, with /v1 kept or added", () => {
  for (const written of ["https://ai.uniontech.com/UT000001", "https://ai.uniontech.com/UT000001/", "https://ai.uniontech.com/UT000001/v1", "https://ai.uniontech.com/UT000001/v1/"]) {
    const base = normalizeBase(written)
    assert.equal(base.baseURL, "https://ai.uniontech.com/UT000001/v1", written)
    assert.equal(base.accountId, "UT000001", written)
    assert.equal(base.custom, false, written)
  }
})

test("another host keeps the account told apart by its host", () => {
  const base = normalizeBase("http://127.0.0.1:8099/UT123/v1")
  assert.equal(base.baseURL, "http://127.0.0.1:8099/UT123/v1")
  assert.equal(base.account, "UT123")
  assert.equal(base.accountId, "UT123@127.0.0.1:8099")
  assert.equal(base.custom, true)
})

test("a deployment under a path keeps its prefix", () => {
  const base = normalizeBase("https://gw.example.com/ai/UT123/v1")
  assert.equal(base.baseURL, "https://gw.example.com/ai/UT123/v1")
  assert.equal(base.account, "UT123")
})

test("a base with no account path is named by its host", () => {
  const base = normalizeBase("https://ai.uniontech.com/v1")
  assert.equal(base.account, HOST)
  assert.equal(base.baseURL, "https://ai.uniontech.com/v1")
})

test("what isn't an account or a URL is refused, and says why", () => {
  assert.throws(() => normalizeBase(""), /请填写 UT 账号/)
  assert.throws(() => normalizeBase("hello"), /不是 UT 账号/)
  assert.throws(() => normalizeBase("ftp://x/UT1"), /地址要以 https:\/\/ 或 http:\/\//)
  assert.throws(() => normalizeBase("https://ai.uniontech.com/UT1/v1?x=1"), /查询参数/)
  assert.throws(() => normalizeBase("https://user:pw@ai.uniontech.com/UT1/v1"), /用户名或密码/)
  assert.throws(() => normalizeAccount("UT"), /不是 UT 账号/)
})

test("metadata is flat strings that name the account and its base", () => {
  const base = normalizeBase("UT000001")
  const md = metadataOf(base, { at: 1700000000000, models: [{ id: "a" }, { id: "b" }], endpoints: { models: "yes", chat: "yes", rerank: "no" } })
  assert.deepEqual(Object.keys(md).sort(), ["account", "accountId", "baseURL", "email", "endpoints", "host", "models", "scannedAt"])
  for (const value of Object.values(md)) assert.equal(typeof value, "string")
  assert.equal(md.email, "UT000001")
  assert.equal(md.models, "2")
  assert.equal(md.endpoints, "models,chat")
  assert.equal(md.scannedAt, new Date(1700000000000).toISOString())
})

test("an account's base is read back from what its sign-in kept", () => {
  assert.equal(baseOfAuth({ metadata: { baseURL: "https://x/UT1/v1" } }), "https://x/UT1/v1")
  assert.equal(baseOfAuth({ metadata: { account: "UT1" } }), baseURLFor("UT1"))
  assert.equal(baseOfAuth({ metadata: { account: "not an account" } }), "")
  assert.equal(baseOfAuth({}), "")
})
