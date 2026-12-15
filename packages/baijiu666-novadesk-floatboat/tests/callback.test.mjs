import test from "node:test"
import assert from "node:assert/strict"
import { parseCallback } from "../src/browser-login.mjs"

test("识别 aoe:// 回调", () => {
  const parsedCallback = parseCallback("aoe://auth/callback?code=abc&state=st1")
  assert.deepEqual({ code: parsedCallback.code, state: parsedCallback.state }, { code: "abc", state: "st1" })
})

test("识别 https 回调（网页先跳自己域名的情况）", () => {
  const parsedCallback = parseCallback("https://floatboat.ai/desktop-sign-in/done?code=C%2B1&state=s")
  assert.equal(parsedCallback.code, "C+1")
  assert.equal(parsedCallback.state, "s")
})

test("外域 ?code= 不认（避免把第三方统计链接当回调）", () => {
  assert.equal(parseCallback("https://analytics.example/p?code=abc&state=s"), null)
  assert.equal(parseCallback("https://evilfloatboat.ai/p?code=abc"), null)
})

test("裸 code 不再被猜成授权码（粘贴入口已删）", () => {
  assert.equal(parseCallback("  raw-code-123  "), null)
})

test("没有 code 的内容返回 null，不瞎猜", () => {
  assert.equal(parseCallback("https://floatboat.ai/desktop-sign-in?state=x"), null)
  assert.equal(parseCallback(""), null)
  assert.equal(parseCallback(null), null)
})

test("回归：about:blank / chrome:// / 普通 https 链接不产生 code", () => {
  assert.equal(parseCallback("about:blank"), null)
  assert.equal(parseCallback("chrome://newtab"), null)
  assert.equal(parseCallback("https://floatboat.ai/desktop-sign-in?state=x"), null)
  assert.equal(parseCallback("https://floatboat.ai/"), null)
  assert.equal(parseCallback("rawcode123"), null)
})
