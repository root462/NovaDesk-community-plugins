// 加速乐（JSL）挑战的回归 —— 2026-12-13 起签到/领奖的 POST 会回 521 + 设 cookie 的脚本
//
// 钉住四件事：
//   ① 挑战页识别：脚本认、JSON 和普通 HTML 不认；
//   ② 两段脚本都能跑出 `__jsl*` cookie（第一段纯拼接、第二段 setTimeout 延迟设置）；
//   ③ 只接受 `__jsl*`，脚本塞别的 cookie 名不进 jar；
//   ④ 请求层真的会「解 → 带 cookie 重试」，解不出来时报一句能看懂的话而不是裸的 HTML。

import { test, beforeEach } from "node:test"
import assert from "node:assert/strict"

import {
  looksLikeChallenge,
  solveChallenge,
  cookieHeaderFor,
  resetJars,
} from "../src/jsl.mjs"
import { configureFetch, doCheckin, claimDailyTask, ApiError } from "../src/api.mjs"

// 线上抓到的第一段脚本（纯字符串拼接，没有 DOM 依赖）
const STAGE1 =
  "<script>document.cookie=('_')+('_')+('j')+('s')+('l')+('_')+('c')+('l')+('e')+('a')+('r')+('a')+('n')+('c')+('e')+('_')+('s')+('=')+(-~0+'')+(3+4+'')+(-~(8)+'')+(3+4+'')+(+!+[]+'')+(1+5+'')+(3+5+'')+(0+1+0+1+'')+(2+2+'')+(3+'')+('.')+(4+'')+((2)*[2]+'')+(-~[]+'')+('|')+('-')+(+!+[]+'')+('|')+('b')+('X')+('S')+('C')+(-~false+'')+((2)*[2]+'')+('O')+('R')+('d')+('N')+('T')+('u')+('p')+(~~{}+'')+('U')+('Y')+('W')+('F')+('n')+(1+6+'')+('l')+('q')+('W')+(1+4+'')+((+[])+'')+('C')+(~~false+'')+('%')+(3+'')+('D')+(';')+(' ')+('M')+('a')+('x')+('-')+('a')+('g')+('e')+('=')+(1+2+'')+(6+'')+(~~false+'')+(~~''+'')+(';')+(' ')+('P')+('a')+('t')+('h')+('=')+('/')+(';')+(' ')+('S')+('a')+('m')+('e')+('S')+('i')+('t')+('e')+('=')+('N')+('o')+('n')+('e')+(';')+(' ')+('S')+('e')+('c')+('u')+('r')+('e');location.href=location.pathname+location.search</script>"

// 第二段的形状：setTimeout 里才设 cookie，最后一句跳转
const STAGE2 =
  "<script>setTimeout(function(){document.cookie=\"__jsl_clearance_s=1797168273.523|0|B7p%3D;Max-age=3600; path = /; SameSite=None; Secure\";location.href=location.pathname+location.search},1500)</script>"

beforeEach(() => resetJars())

test("挑战页识别：脚本认，JSON 与普通 HTML 不认", () => {
  assert.equal(looksLikeChallenge(STAGE1), true)
  assert.equal(looksLikeChallenge(STAGE2), true)
  assert.equal(looksLikeChallenge('{"success":true}'), false)
  assert.equal(looksLikeChallenge("<!DOCTYPE html><html><body>hi</body></html>"), false)
  assert.equal(looksLikeChallenge(""), false)
})

test("第一段脚本：纯拼接也能算出 __jsl_clearance_s", () => {
  const out = solveChallenge(STAGE1, { userAgent: "aipy-pro/2.1.1", url: "https://www.trustoken.cn/api/user/checkin" })
  assert.equal(out.length, 1)
  assert.equal(out[0].name, "__jsl_clearance_s")
  assert.equal(out[0].value, "1797168243.441|-1|bXSC14ORdNTup0UYWFn7lqW50C0%3D")
})

test("第二段脚本：setTimeout 里设置的 cookie 也要拿到", () => {
  const out = solveChallenge(STAGE2, { userAgent: "aipy-pro/2.1.1", url: "https://www.trustoken.cn/api/user/daily_tasks/claim" })
  assert.deepEqual(out, [{ name: "__jsl_clearance_s", value: "1797168273.523|0|B7p%3D" }])
})

test("非 __jsl 名字不进 jar；脚本抛错但已设 cookie 仍算解出", () => {
  const html =
    '<script>document.cookie="evil=1";document.cookie="__jsluid_s=abc";throw new Error("boom")</script>'
  const out = solveChallenge(html, { userAgent: "ua", url: "https://www.trustoken.cn/api/user/checkin" })
  assert.deepEqual(out, [{ name: "__jsluid_s", value: "abc" }])
})

test("请求层：521 两轮后带 cookie 重试拿到业务 JSON", async () => {
  const calls = []
  const answers = [
    new Response(STAGE1, {
      status: 521,
      headers: { "set-cookie": "__jsluid_s=uid1; path=/; HttpOnly", "x-via-jsl": "a,-" },
    }),
    new Response(STAGE2, { status: 521, headers: { "x-via-jsl": "b,-" } }),
    new Response('{"success":true,"data":{"quota":5000}}', { status: 200 }),
  ]
  configureFetch(async (url, init) => {
    calls.push({ url, cookie: init?.headers?.cookie ?? "" })
    return answers[Math.min(calls.length - 1, answers.length - 1)]
  })
  const body = await doCheckin("token-x", 7)
  assert.deepEqual(body, { success: true, data: { quota: 5000 } })
  assert.equal(calls.length, 3)
  assert.match(calls[2].cookie, /__jsluid_s=uid1/)
  assert.match(calls[2].cookie, /__jsl_clearance_s=1797168273\.523/)
})

test("解不出来：给风控提示，不把整段脚本当错误抛给用户", async () => {
  configureFetch(async () => new Response("<script>document.cookie=missing</script>", { status: 521 }))
  await assert.rejects(
    () => claimDailyTask("token-x", 7, "daily_ai_1"),
    (e) => e instanceof ApiError && e.status === 521 && /加速乐/.test(e.message),
  )
})

test("cookie 按 host 隔离，不会串到网关域名", async () => {
  configureFetch(
    async () =>
      new Response(STAGE1, {
        status: 521,
        headers: { "set-cookie": "__jsluid_s=uid1; path=/" },
      }),
  )
  await assert.rejects(() => doCheckin("token-x", 7))
  assert.match(cookieHeaderFor("https://www.trustoken.cn/api/user/checkin"), /__jsluid_s=uid1/)
  assert.equal(cookieHeaderFor("https://api.trustoken.cn/v1/models"), "")
})
