import test from "node:test"
import assert from "node:assert/strict"
import { buildAccountRecord, runBatchLogin } from "../src/batch-login.mjs"

test("buildAccountRecord：从 novadesk 结果里取 access/refresh/key/label", () => {
  const record = buildAccountRecord({
    access: "a",
    refresh: "r",
    accountId: "me@example.com",
    metadata: { newapiKey: "sk-x" },
  })
  assert.deepEqual(record, { access: "a", refresh: "r", apiKey: "sk-x", label: "me@example.com" })
})

test("buildAccountRecord：缺字段时给空串，不塞 undefined", () => {
  assert.deepEqual(buildAccountRecord({}), { access: "", refresh: "", apiKey: "", label: "" })
})

test("runBatchLogin：按顺序登录 N 个并回调", async () => {
  const seen = []
  const { results, errors } = await runBatchLogin({
    total: 3,
    openLogin: async (i) => ({ code: `c${i}`, state: `s${i}` }),
    exchange: async ({ code }) => ({ access: `a-${code}`, refresh: `r-${code}`, accountId: code }),
    onResult: (record, i) => seen.push(`${i}:${record.access}`),
  })
  assert.equal(results.length, 3)
  assert.equal(errors.length, 0)
  assert.deepEqual(seen, ["0:a-c0", "1:a-c1", "2:a-c2"])
})

test("runBatchLogin：shouldContinue=false 时提前停止", async () => {
  let n = 0
  const { results } = await runBatchLogin({
    openLogin: async () => ({ code: "c", state: "s" }),
    exchange: async () => ({ access: "a" }),
    onResult: () => n++,
    shouldContinue: () => false,
  })
  assert.equal(n, 1)
  assert.equal(results.length, 1)
})

test("runBatchLogin：单个失败不清空已有结果，继续下一个", async () => {
  let call = 0
  const { results, errors } = await runBatchLogin({
    total: 2,
    openLogin: async () => ({ code: "c", state: "s" }),
    exchange: async () => {
      call++
      if (call === 1) throw new Error("登录超时")
      return { access: "ok" }
    },
  })
  assert.equal(results.length, 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0].error, /超时/)
})

test("runBatchLogin：已 abort 时一个都不开", async () => {
  const controller = new AbortController()
  controller.abort()
  let opened = 0
  const { results } = await runBatchLogin({
    signal: controller.signal,
    openLogin: async () => {
      opened++
      return { code: "c", state: "s" }
    },
    exchange: async () => ({ access: "a" }),
  })
  assert.equal(opened, 0)
  assert.equal(results.length, 0)
})

test("runBatchLogin：缺 openLogin/exchange 直接报错", async () => {
  await assert.rejects(() => runBatchLogin({ total: 1 }), /需要 openLogin/)
})
