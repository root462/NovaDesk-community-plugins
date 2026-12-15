import test, { afterEach } from "node:test"
import assert from "node:assert/strict"

import { businessFailureOf, errorResponse, failureForResponse, failureFromText, sanitizeText, ticketOf } from "../src/http.mjs"

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl"
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function statusOf(payload) {
  return businessFailureOf({ status: 200 }, payload)
}

test("ticketOf 认裸 JWT、ticket= Cookie 串与 JSON 三种形态", () => {
  assert.equal(ticketOf({ access: JWT }), JWT)
  assert.equal(ticketOf({ cookie: `ticket=${JWT}` }), JWT)
  assert.equal(ticketOf({ cookie: `theme=dark; ticket=${JWT}; lang=zh` }), JWT)
  assert.equal(ticketOf({ cookie: `Cookie: ticket=${JWT}` }), JWT)
  assert.equal(ticketOf({ key: JSON.stringify({ ticket: JWT }) }), JWT)
  assert.equal(ticketOf({ key: JSON.stringify({ access: JWT }) }), JWT)
})

test("ticketOf 对空值与不合格文本返回空串", () => {
  assert.equal(ticketOf(null), "")
  assert.equal(ticketOf({}), "")
  assert.equal(ticketOf({ access: "" }), "")
  assert.equal(ticketOf({ access: "not-a-jwt" }), "")
  assert.equal(ticketOf({ cookie: "theme=dark; lang=zh" }), "")
  assert.equal(ticketOf({ key: "{broken" }), "")
})

test("businessFailureOf 把 4010/4011 映射为 401 expired", () => {
  for (const code of ["4010", "4011"]) {
    const failure = statusOf({ code, message: "Not signed in or session expired." })
    assert.equal(failure.status, 401, `code ${code}`)
    assert.equal(failure.signIn, "expired", `code ${code}`)
    assert.equal(failure.code, code)
  }
})

test("businessFailureOf 把 4020 映射为 402 kept", () => {
  const failure = statusOf({ code: "4020", message: "积分不足" })
  assert.equal(failure.status, 402)
  assert.equal(failure.signIn, "kept")
  assert.equal(failure.body, "积分不足")
})

test("额度类文案映射为 402 并保留上游原文", () => {
  for (const text of [
    "模型执行异常，请重试。通常原因可能是您使用的模型服务已欠费或周期性用量耗尽。",
    "周期用量耗尽，请稍后重试",
    "您的积分已用完，请先增购积分",
    "当前额度耗尽",
    "请先增购积分",
    "余额不足",
    "额度已用尽",
  ]) {
    const failure = failureFromText(text)
    assert.equal(failure.status, 402, text)
    assert.equal(failure.signIn, "kept", text)
    assert.equal(failure.body, sanitizeText(text), text)
    const response = errorResponse(failure)
    assert.equal(response.status, 402, text)
    assert.equal(response.headers.get("x-novadesk-sign-in"), "kept", text)
    assert.ok(failure.message.includes(text.slice(0, 12)), `${text} 文案没保留上游原文`)
  }
})

test("402 也走 HTTP 状态码路径，文案保留上游原文", async () => {
  const failure = failureForResponse({ ok: false, status: 402 }, { message: "您的积分已用完，请先增购积分" })
  assert.equal(failure.status, 402)
  assert.equal(failure.signIn, "kept")
  const body = await errorResponse(failure).json()
  assert.equal(body.error.type, "insufficient_quota")
  assert.match(body.error.message, /请先增购/)
})

test("businessFailureOf 把 4290 映射为 429", () => {
  const failure = statusOf({ code: "4290", message: "请求过于频繁" })
  assert.equal(failure.status, 429)
  assert.equal(failure.message, "请求过于频繁")
})

test("businessFailureOf 把其它 4xxx 映射为 400、5xxx 映射为 502", () => {
  assert.equal(statusOf({ code: "4000", message: "JSON parse error" }).status, 400)
  assert.equal(statusOf({ code: "4040", message: "not found" }).status, 400)
  assert.equal(statusOf({ code: "5000", message: "server error" }).status, 502)
  assert.equal(statusOf({ code: "5030", message: "" }).status, 502)
})

test("businessFailureOf 把 0000 与 0 视为成功", () => {
  assert.equal(statusOf({ code: "0000", data: {} }), null)
  assert.equal(statusOf({ code: "0", data: {} }), null)
  assert.equal(statusOf({ code: "0000", message: "成功" }), null)
})

test("businessFailureOf 对无 code 的响应按 error.message 判定", () => {
  assert.equal(statusOf({ data: {} }), null)
  assert.equal(statusOf({ error: { message: "对象不可用" } }).status, 502)
  assert.equal(statusOf({ error: { message: "登录已失效，请重新登录" } }).status, 401)
})

test("failureForResponse 处理 HTTP 状态码", () => {
  assert.equal(failureForResponse({ ok: true, status: 200 }, { code: "0000" }), null)
  assert.equal(failureForResponse({ ok: false, status: 401 }, null).signIn, "expired")
  assert.equal(failureForResponse({ ok: false, status: 402 }, null).signIn, "kept")
  assert.equal(failureForResponse({ ok: false, status: 500 }, null).status, 500)
})

test("errorResponse 输出状态码、类型与 X-NovaDesk-Sign-In", async () => {
  const unauthorized = errorResponse({ status: 401, message: "登录失效", code: "4010" })
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.headers.get("x-novadesk-sign-in"), "expired")
  assert.equal(unauthorized.headers.get("content-type"), "application/json; charset=utf-8")
  const unauthorizedBody = await unauthorized.json()
  assert.equal(unauthorizedBody.error.type, "authentication_error")
  assert.equal(unauthorizedBody.error.code, "4010")

  const quota = errorResponse({ status: 402, message: "积分不足" })
  assert.equal(quota.status, 402)
  assert.equal(quota.headers.get("x-novadesk-sign-in"), "kept")
  assert.equal((await quota.json()).error.type, "insufficient_quota")

  const limited = errorResponse({ status: 429, message: "请求过于频繁" })
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get("x-novadesk-sign-in"), null)
  assert.equal((await limited.json()).error.type, "rate_limit_error")

  const upstream = errorResponse({ status: 502, message: "上游错误" })
  assert.equal(upstream.status, 502)
  assert.equal(upstream.headers.get("x-novadesk-sign-in"), null)

  const invalid = errorResponse({ status: 400, message: "参数错误" })
  assert.equal(invalid.headers.get("x-novadesk-sign-in"), null)
  assert.equal((await invalid.json()).error.type, "invalid_request_error")
})

test("errorResponse 对非法状态码回落到 502", () => {
  for (const status of [undefined, null, 200, 399, 600, "abc", 3.5]) {
    assert.equal(errorResponse({ status, message: "x" }).status, 502, `status ${status}`)
  }
  assert.equal(errorResponse(null).status, 502)
  assert.equal(errorResponse(undefined).status, 502)
})

test("errorResponse 对 402 强制 kept，对 401 强制 expired", () => {
  assert.equal(errorResponse({ status: 402, signIn: "" }).headers.get("x-novadesk-sign-in"), "kept")
  assert.equal(errorResponse({ status: 401, signIn: "kept" }).headers.get("x-novadesk-sign-in"), "expired")
})

test("sanitizeText 抹掉 JWT 与压缩空白", () => {
  assert.equal(sanitizeText(`Bearer ${JWT} 失败`), "Bearer [token] 失败")
  assert.equal(sanitizeText("多   个\n空白\t字符"), "多 个 空白 字符")
  assert.equal(sanitizeText(null), "")
  assert.equal(sanitizeText(undefined), "")
})

test("sanitizeText 按上限截断并加省略号", () => {
  const long = "x".repeat(500)
  const cleaned = sanitizeText(long, 10)
  assert.equal(cleaned, `${"x".repeat(10)}…`)
  assert.equal(sanitizeText("short", 10), "short")
})
