import test from "node:test"
import assert from "node:assert/strict"
import { FloatboatPlugin } from "../index.mjs"
import { parseCredentialBlob, mapLimit, parseCredentialLine } from "../src/bulk-import.mjs"
import { json, withStubFetch } from "./helpers.mjs"

test("JSON 数组 / accounts 对象 / JSONL", () => {
  const array = parseCredentialBlob(
    JSON.stringify([
      { access: "a1", refresh: "r1" },
      { accessToken: "a2", refresh_token: "r2" },
      { apiKey: "sk-abc" },
    ]),
  )
  assert.equal(array.errors.length, 0)
  assert.deepEqual(array.entries.map((e) => e.access || e.apiKey), ["a1", "a2", "sk-abc"])

  const object = parseCredentialBlob(JSON.stringify({ accounts: [{ access: "a" }, { access: "b" }] }))
  assert.deepEqual(object.entries.map((e) => e.access), ["a", "b"])

  const jsonl = parseCredentialBlob(['{"access":"a1"}', '{"access":"a2"}'].join("\n"))
  assert.deepEqual(jsonl.entries.map((e) => e.access), ["a1", "a2"])
})

test("回调链接 / sk- / access|refresh", () => {
  assert.deepEqual(parseCredentialLine("aoe://auth/callback?code=c1&state=s1"), {
    access: "",
    refresh: "",
    apiKey: "",
    code: "c1",
    state: "s1",
  })
  assert.equal(parseCredentialLine("sk-test.key_1").apiKey, "sk-test.key_1")
  assert.deepEqual(parseCredentialLine("access-token|refresh-token"), {
    access: "access-token",
    refresh: "refresh-token",
    apiKey: "",
    code: "",
    state: "",
  })
  assert.equal(parseCredentialLine("not a credential"), null)
})

test("去重、注释和空行", () => {
  const { entries, errors } = parseCredentialBlob(["# comment", "sk-a", "", "sk-a", "access|refresh"].join("\n"))
  assert.equal(entries.length, 2)
  assert.deepEqual(errors, [])
})

test("空行不计错误，坏行仍报告真实行号", () => {
  const { entries, errors } = parseCredentialBlob("# comment\nsk-good\n\nbad\nsk-next")
  assert.equal(entries.length, 2)
  assert.deepEqual(errors, [{ line: 4, reason: "无法识别的行" }])
})

test("JSON 值里有 | 不会被当成 access|refresh；refresh-only 不互相去重", () => {
  const json = parseCredentialBlob('{"access":"a|b","refresh":"r"}')
  assert.equal(json.entries[0].access, "a|b")

  const rows = parseCredentialBlob(JSON.stringify([{ refresh: "r1" }, { refresh: "r2" }]))
  assert.deepEqual(rows.entries.map((e) => e.refresh), ["r1", "r2"])
})

test("同一个账号分行写时合并缺字段，而不是后一条丢掉", () => {
  const { entries } = parseCredentialBlob(
    ['{"access":"a","refresh":"r"}', '{"access":"a","apiKey":"sk-a"}', '{"refresh":"r","apiKey":"sk-b"}'].join("\n"),
  )
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0], { access: "a", refresh: "r", apiKey: "sk-a", code: "", state: "" })
})

test("mapLimit 保持顺序且不超并发", async () => {
  let active = 0
  let peak = 0
  const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
    active++
    peak = Math.max(peak, active)
    await new Promise((resolve) => setTimeout(resolve, 5))
    active--
    return n * 2
  })
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12])
  assert.ok(peak <= 2)
})

test("mapLimit 非整数并发不崩", async () => {
  assert.deepEqual(await mapLimit([1, 2, 3], 2.5, async (n) => n), [1, 2, 3])
})

test("坏行只报行号，不把原文（可能是 secret）带进错误", async () => {
  const plugin = await FloatboatPlugin({}, {})
  const results = await plugin.auth.import(["bad-line-secret\nsk-good"], {})
  assert.equal(results.length, 2)
  const failed = results.find((r) => r.type === "failed")
  assert.match(failed.error, /第 1 行/)
  assert.equal(/bad-line-secret/.test(failed.error), false)
  const ok = results.find((r) => r.type === "success")
  assert.equal(ok.metadata.newapiKey, "sk-good")
  assert.match(ok.uid, /^key_[0-9a-f]{8}$/)
  assert.match(ok.accountId, /^Floatboat key [0-9a-f]{8}$/)
})

test("只有 sk- key 的账号直接入账，不需要网络", async () => {
  const plugin = await FloatboatPlugin({}, {})
  let hits = 0
  await withStubFetch(
    () => {
      hits++
      return json({})
    },
    async () => {
      const results = await plugin.auth.import(["sk-one\nsk-two"], {})
      assert.equal(results.length, 2)
      assert.deepEqual(results.map((r) => r.type), ["success", "success"])
      assert.equal(hits, 0)
    },
  )
})