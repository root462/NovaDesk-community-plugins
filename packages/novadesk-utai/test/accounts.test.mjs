import assert from "node:assert/strict"
import test from "node:test"

import { masked, parseAccounts } from "../src/accounts.mjs"

const KEY = "sk-utai-test-key-0001"

test("a line of account,key is one account", () => {
  const { entries, problems } = parseAccounts([`UT000001,${KEY}`])
  assert.equal(problems.length, 0)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].account, "UT000001")
  assert.equal(entries[0].accountId, "UT000001")
  assert.equal(entries[0].baseURL, "https://ai.uniontech.com/UT000001/v1")
  assert.equal(entries[0].key, KEY)
})

test("the key may come first", () => {
  const { entries } = parseAccounts([`${KEY} UT000001`])
  assert.equal(entries.length, 1)
  assert.equal(entries[0].accountId, "UT000001")
})

test("tabs, pipes, semicolons, equals and spaces all separate", () => {
  const lines = [
    `UT000001\t${KEY}`,
    `UT000002|${KEY}`,
    `UT000003;${KEY}`,
    `UT000004 = ${KEY}`,
    `UT000005 ${KEY}`,
  ]
  const { entries, problems } = parseAccounts(lines)
  assert.equal(problems.length, 0)
  assert.deepEqual(entries.map((e) => e.account), ["UT000001", "UT000002", "UT000003", "UT000004", "UT000005"])
})

test("a third column names the base", () => {
  const { entries } = parseAccounts([`UT000001,${KEY},http://127.0.0.1:8099/UT000001/v1`])
  assert.equal(entries[0].baseURL, "http://127.0.0.1:8099/UT000001/v1")
  assert.equal(entries[0].accountId, "UT000001@127.0.0.1:8099")
})

test("a whole URL may stand for the account", () => {
  const { entries } = parseAccounts([`https://ai.uniontech.com/UT000007/v1,${KEY}`])
  assert.equal(entries[0].accountId, "UT000007")
  assert.equal(entries[0].baseURL, "https://ai.uniontech.com/UT000007/v1")
})

test("comments, bullets and blank lines are skipped", () => {
  const { entries, problems } = parseAccounts(["# 我的账号", "", "   ", `- UT000001,${KEY}`, `  UT000002,${KEY}  # 备用`])
  assert.equal(problems.length, 0)
  assert.deepEqual(entries.map((e) => e.account), ["UT000001", "UT000002"])
})

test("JSON arrays are read by their field names", () => {
  const text = JSON.stringify([
    { account: "UT000001", key: KEY },
    { url: "https://ai.uniontech.com/UT000002/v1", apiKey: KEY },
  ])
  const { entries, problems } = parseAccounts([text])
  assert.equal(problems.length, 0)
  assert.deepEqual(entries.map((e) => e.accountId), ["UT000001", "UT000002"])
  assert.equal(entries[1].baseURL, "https://ai.uniontech.com/UT000002/v1")
})

test("a JSON map of account to key is read", () => {
  const { entries } = parseAccounts([JSON.stringify({ UT000001: KEY, UT000002: KEY })])
  assert.deepEqual(entries.map((e) => e.account), ["UT000001", "UT000002"])
})

test("several files are read as one list", () => {
  const { entries } = parseAccounts([`UT000001,${KEY}`, `UT000002,${KEY}`])
  assert.equal(entries.length, 2)
})

test("what can't be checked is reported, and never with its key", () => {
  const cases = [
    [`UT000001`],
    [`hello world`],
    [`UT000001,${KEY},https://x/UT2/v1,extra`],
    [`UT000001,short`],
    [`UT000001,${KEY} trailing`],
  ]
  for (const lines of cases) {
    const { entries, problems } = parseAccounts(lines)
    assert.equal(entries.length, 0, lines[0])
    assert.equal(problems.length, 1, lines[0])
    assert.ok(problems[0].error, lines[0])
    assert.ok(!problems[0].text.includes(KEY), `key echoed for ${lines[0]}: ${problems[0].text}`)
  }
})

test("a broken JSON file says so instead of throwing", () => {
  const { entries, problems } = parseAccounts([`[{"account":"UT000001","key":"${KEY}"`])
  assert.equal(entries.length, 0)
  assert.equal(problems.length, 1)
  assert.match(problems[0].error, /JSON 读取失败/)
})

test("an empty file counts as no accounts", () => {
  assert.deepEqual(parseAccounts([""]), { entries: [], problems: [] })
})

test("what is said back about an account hides its key", () => {
  const { entries } = parseAccounts([`UT000001,${KEY}`])
  const line = masked(entries[0])
  assert.ok(line.includes("UT000001"))
  assert.ok(!line.includes(KEY))
  assert.match(line, /…/)
})
