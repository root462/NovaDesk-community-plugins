import test from "node:test"
import assert from "node:assert/strict"
import { apiFetch, errorText } from "../src/http.mjs"
import { json, withStubFetch } from "./helpers.mjs"

test("errorText 统一脱敏 sk- / Bearer / JWT / 深链", () => {
  const text = errorText(
    new Error("bad sk-abc123 Bearer tok_1 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig aoe://x?code=c"),
  )
  assert.equal(/sk-abc123|tok_1|eyJhbGci|aoe:\/\/x/.test(text), false)
})

test("业务错误里的登录问题映射 401", async () => {
  await withStubFetch(
    () => json({ code: -1, message: "no auth" }),
    async () => {
      await assert.rejects(
        () => apiFetch("https://example.invalid/api"),
        (e) => e.status === 401 && /no auth/.test(e.message),
      )
    },
  )
})

test("其它业务错误映射 502，不误报登录过期", async () => {
  await withStubFetch(
    () => json({ code: -1, message: "insufficient credits" }),
    async () => {
      await assert.rejects(
        () => apiFetch("https://example.invalid/api"),
        (e) => e.status === 502 && /insufficient credits/.test(e.message),
      )
    },
  )
})

test("HTTP 400 不重试、不映射成 401", async () => {
  let hits = 0
  await withStubFetch(
    () => {
      hits++
      return json({ error: { message: "bad request" } }, 400)
    },
    async () => {
      await assert.rejects(
        () => apiFetch("https://example.invalid/api"),
        (e) => e.status === 400,
      )
      assert.equal(hits, 1)
    },
  )
})

test("调用方取消保持 AbortError，不包装成网络错误", async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => apiFetch("https://example.invalid/api", { signal: controller.signal }),
    (e) => e?.name === "AbortError" && e?.code !== "network_error",
  )
})
