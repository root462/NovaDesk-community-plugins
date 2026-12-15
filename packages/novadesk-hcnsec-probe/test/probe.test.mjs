import assert from "node:assert/strict"
import test from "node:test"

import { _internal } from "../index.mjs"

const { buildList, authKeyOf, modelEntry, ttlOf } = _internal
import {
  combineRuns,
  EXPECT,
  extractJSON,
  judgeProbe,
  PROBE_PROMPT,
  probeModel,
  probeModelRepeated,
} from "../probe.mjs"

test("题目里的 a/b/c 用 JSON 输出，期望值唯一", () => {
  assert.match(PROBE_PROMPT, /JSON/)
  assert.deepEqual(EXPECT, { a: "3340", b: "37fq", c: "7e8" })
  // 题目自身不应出现期望答案，否则模型照抄即可
  for (const v of Object.values(EXPECT)) {
    assert.ok(!PROBE_PROMPT.includes(v), `题面泄漏答案 ${v}`)
  }
})

test("答案全对且守格式 → ok", () => {
  const r = judgeProbe('{"a":"3340","b":"37fq","c":"7e8"}')
  assert.equal(r.verdict, "ok")
  assert.match(r.detail, /JSON三键全对/)
})

test("答案全对但套了代码围栏 → 仍然 ok", () => {
  const r = judgeProbe('```json\n{"a": "3340", "b": "37fq", "c": "7e8"}\n```')
  assert.equal(r.verdict, "ok")
})

test("答案全对但不是 JSON（纯文本冒充）→ ok，但标注格式问题", () => {
  const r = judgeProbe("a=3340 b=37fq c=7e8")
  assert.equal(r.verdict, "ok")
  assert.match(r.detail, /未守JSON/)
})

test("十六进制大小写/0x 前缀容错", () => {
  assert.equal(judgeProbe('{"a":"3340","b":"37fq","c":"0X7E8"}').verdict, "ok")
})

test("算错一项 → dumb（实测 stepaudio-2.5-chat 的答案）", () => {
  const r = judgeProbe('{\n  "a": "3330",\n  "b": "37fq",\n  "c": "7e8"\n  }')
  assert.equal(r.verdict, "dumb")
  assert.match(r.detail, /2\/3/)
  assert.match(r.detail, /a/)
})

test("答完题又附一大段广告 → 仍按答案判 ok（答案权威）", () => {
  const r = judgeProbe('{"a":"3340","b":"37fq","c":"7e8"} 欢迎注册本站，充值优惠，联系客服微信')
  assert.equal(r.verdict, "ok")
})

test("无脑广告文案，一个答案都没答对 → fake", () => {
  const ad =
    "欢迎使用本站服务！请访问 https://example.com 注册账号，微信扫码关注公众号，加群领取免费额度，" +
    "充值优惠套餐，联系客服获取邀请码，代理返利丰厚，官网 www.example.com 了解更多推广活动。"
  const r = judgeProbe(ad)
  assert.equal(r.verdict, "fake")
})

test("超长跑题正文 → fake", () => {
  const r = judgeProbe("这道题我不太确定，".repeat(200))
  assert.equal(r.verdict, "fake")
})

test("只有推理没有正文 → dead", () => {
  const r = judgeProbe("", "让我想想 37×89 等于多少……", "length")
  assert.equal(r.verdict, "dead")
  assert.match(r.detail, /只有推理/)
})

test("空回复 → dead", () => {
  assert.equal(judgeProbe("").verdict, "dead")
})

test("extractJSON 能从废话里抠出对象", () => {
  assert.deepEqual(extractJSON('好的，结果是 {"a":"1"} 以上'), { a: "1" })
  assert.equal(extractJSON("没有 JSON"), null)
})

test("probeModel 对 HTTP 错误返回 dead，不抛异常", async () => {
  const fakeFetch = async () => new Response('{"error":"Invalid token"}', { status: 401 })
  const r = await probeModel({
    baseURL: "https://x.test/v1",
    key: "sk-x",
    model: "m1",
    fetchImpl: fakeFetch,
  })
  assert.equal(r.verdict, "dead")
  assert.match(r.detail, /HTTP 401/)
})

test("probeModel 对超时返回 dead", async () => {
  const fakeFetch = async () => {
    const e = new Error("The operation was aborted")
    e.name = "TimeoutError"
    throw e
  }
  const r = await probeModel({ baseURL: "https://x.test/v1", key: "sk-x", model: "m1", fetchImpl: fakeFetch })
  assert.equal(r.verdict, "dead")
  assert.match(r.detail, /超时/)
})

test("probeModel 正常回答 → ok", async () => {
  const fakeFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"a":"3340","b":"37fq","c":"7e8"}' }, finish_reason: "stop" }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  const r = await probeModel({ baseURL: "https://x.test/v1", key: "sk-x", model: "m1", fetchImpl: fakeFetch })
  assert.equal(r.verdict, "ok")
})

test("buildList 只留 ok，dead/fake 不列，pinned 强制列", () => {
  const listing = ["good", "dumb1", "fake1", "dead1", "auto"]
  const verdicts = {
    good: { verdict: "ok" },
    dumb1: { verdict: "dumb" },
    fake1: { verdict: "fake" },
    dead1: { verdict: "dead" },
  }
  const kept = Object.keys(
    buildList(listing, verdicts, {}),
  ).sort()
  assert.deepEqual(kept, ["good"])

  // 未测到的（无结论）也不列，避免把没验证的模型放出去
  assert.ok(!kept.includes("auto"))
})

test("buildList 支持 includeDumb 与 pinned 覆盖", async () => {
  const { config } = await import("../config.mjs")
  const before = config.probe.includeDumb
  const beforePinned = [...config.pinnedModels]
  try {
    config.probe.includeDumb = true
    config.pinnedModels.push("auto")
    const listing = ["good", "dumb1", "auto", "dead1"]
    const verdicts = { good: { verdict: "ok" }, dumb1: { verdict: "dumb" }, dead1: { verdict: "dead" } }
    assert.deepEqual(Object.keys(buildList(listing, verdicts, {})).sort(), ["auto", "dumb1", "good"])
    assert.equal(buildList(listing, verdicts, {}).auto.name, "auto")
  } finally {
    config.probe.includeDumb = before
    config.pinnedModels.length = 0
    config.pinnedModels.push(...beforePinned)
  }
})

test("authKeyOf 兼容多种账号形态", () => {
  assert.equal(authKeyOf({ type: "api", key: "sk-1" }), "sk-1")
  assert.equal(authKeyOf({ type: "api", key: "Bearer sk-2" }), "sk-2")
  assert.equal(authKeyOf({ methods: [{ key: "sk-3" }] }), "sk-3")
  assert.equal(authKeyOf(null), "")
})

test("modelEntry 带上 novadesk 需要的字段", () => {
  const e = modelEntry("glm-5.3")
  assert.equal(e.name, "glm-5.3")
  assert.ok(e.limit.context > 0)
  assert.ok(e.limit.output > 0)
  assert.equal(typeof e.tool_call, "boolean")
  assert.deepEqual(e.modalities.output, ["text"])
})

test("多测里只要一次假货，整条判 fake（auto 的用法）", () => {
  const runs = [
    { verdict: "ok", detail: "JSON三键全对", ms: 2500, status: 200 },
    { verdict: "fake", detail: "疑似壳/广告(带链接,len=88,hits=0)", ms: 30, status: 200 },
    { verdict: "ok", detail: "JSON三键全对", ms: 2600, status: 200 },
  ]
  const r = combineRuns(runs, { anyFakeFails: true })
  assert.equal(r.verdict, "fake")
  assert.match(r.detail, /3 次有 1 次假货/)
})

test("没有假货时多测取多数票", () => {
  const runs = [
    { verdict: "ok", detail: "JSON三键全对", ms: 100, status: 200 },
    { verdict: "dumb", detail: "答对2/3", ms: 100, status: 200 },
    { verdict: "ok", detail: "JSON三键全对", ms: 100, status: 200 },
  ]
  assert.equal(combineRuns(runs).verdict, "ok")
})

test("多测平票取更差的那个", () => {
  const runs = [
    { verdict: "ok", detail: "ok", ms: 1, status: 200 },
    { verdict: "dead", detail: "超时", ms: 1, status: 0 },
  ]
  assert.equal(combineRuns(runs).verdict, "dead")
})

test("短广告带链接也算 fake（秒回广告的典型）", () => {
  const r = judgeProbe("请访问 https://ad.example.com 领取免费额度")
  assert.equal(r.verdict, "fake")
})

test("probeModelRepeated 撞到假货就停，不再多测", async () => {
  let calls = 0
  const fakeFetch = async () => {
    calls += 1
    return new Response(
      JSON.stringify({
        choices: [
          { message: { content: "注册 https://ad.example.com 领免费额度" }, finish_reason: "stop" },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  }
  const r = await probeModelRepeated(
    { baseURL: "https://x.test/v1", key: "sk-x", model: "auto", fetchImpl: fakeFetch },
    3,
  )
  assert.equal(r.verdict, "fake")
  assert.equal(calls, 1)
})

test("入口文件不能具名导出函数（novadesk 会把每个导出函数当插件调用）", async () => {
  const mod = await import("../index.mjs")
  const offenders = Object.entries(mod)
    .filter(([k, v]) => k !== "default" && k !== "_internal" && typeof v === "function")
    .map(([k]) => k)
  assert.deepEqual(offenders, [], `这些具名导出会被当成插件调用: ${offenders.join(", ")}`)
  assert.equal(typeof mod.default, "function")
  // 模拟 novadesk：把每个导出都当插件调一遍，参数故意给空对象，不能炸
  for (const [k, v] of Object.entries(mod)) {
    if (typeof v !== "function") continue
    try {
      await v({}, {})
    } catch (e) {
      assert.fail(`导出 ${k} 被当插件调用时抛错: ${e.message}`)
    }
  }
})

test("buildList 收到畸形参数也不炸（被误当插件调用的情况）", () => {
  assert.deepEqual(Object.keys(buildList(undefined, undefined, undefined)), [])
  assert.deepEqual(Object.keys(buildList({}, null)), [])
  assert.deepEqual(Object.keys(buildList("not-an-array", {})), [])
})

test("dead 里超时/5xx 按短 TTL，404/401 按长 TTL", async () => {
  const { config } = await import("../config.mjs")
  assert.equal(ttlOf({ verdict: "ok" }), config.cache.ttlMs)
  assert.equal(ttlOf({ verdict: "dumb" }), config.cache.ttlMs)
  assert.equal(ttlOf({ verdict: "dead", status: 0 }), config.cache.deadTtlMs)
  assert.equal(ttlOf({ verdict: "dead", status: 503 }), config.cache.deadTtlMs)
  assert.equal(ttlOf({ verdict: "dead", status: 429 }), config.cache.deadTtlMs)
  assert.equal(ttlOf({ verdict: "dead", status: 404 }), config.cache.ttlMs)
  assert.equal(ttlOf({ verdict: "dead", status: 401 }), config.cache.ttlMs)
  assert.equal(ttlOf(undefined), 0)
  // 路由组结论随时会变，按短 TTL
  assert.equal(ttlOf({ verdict: "ok" }, "auto"), config.cache.unstableTtlMs)
  assert.equal(ttlOf({ verdict: "ok" }, "glm-5.3"), config.cache.ttlMs)
})
