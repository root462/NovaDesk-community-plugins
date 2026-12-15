// 零依赖测试：node hangong.test.mjs
//
// 模拟 novadesk 网关的调用约定：
//   onRequest(body, ctx)  —— 路由前，ctx 里没有 provider
//   onProvider(body, ctx) —— 路由后，每个 provider 尝试各调一次，ctx.provider 有 id
//   ctx.state 在同一次请求的 hooks 之间共享
//   hook 返回 undefined = 不修改，请求原样放行
//
// 每个 provider 尝试拿到的都是「onRequest 留下的那份 body」——下面的 flow()
// 就按这个约定给每个 provider 复制一份。

import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import * as mw from "./hangong.middleware.js"
import { PAYLOADS, PAYLOAD_META, MARKER, LIMITS } from "./hangong-payloads.js"
import { syncPack } from "./scripts/sync-pack.mjs"
import { loadAllFrom } from "./scripts/build-payloads.mjs"

/* ────────────────────────── 微型测试框架 ────────────────────────── */

let pass = 0
const failures = []
const pending = [] // 异步用例的收尾（同步用例当场结账，日志顺序不变）

function t(name, fn) {
  let maybe
  try {
    maybe = fn()
  } catch (e) {
    return fail(name, e)
  }
  if (maybe && typeof maybe.then === "function") {
    pending.push(
      maybe.then(
        () => {
          pass++
          console.log("  ok  " + name)
        },
        (e) => fail(name, e),
      ),
    )
    return
  }
  pass++
  console.log("  ok  " + name)
}

function fail(name, e) {
  failures.push(name)
  const msg = String((e && e.message) || e).split("\n").slice(0, 8).join("\n      ")
  console.log("FAIL  " + name + "\n      " + msg)
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))
const countMarker = (s) => String(s).split(MARKER).length - 1

/** anthropic 的 system 可能是字符串，也可能是 text 块数组 —— 取纯文本 */
function sysText(body) {
  const s = body && body.system
  if (typeof s === "string") return s
  if (Array.isArray(s)) {
    let out = ""
    for (const b of s) if (b && typeof b.text === "string") out += b.text + "\n"
    return out
  }
  return ""
}

/* ────────────────────────── 网关模拟 ────────────────────────── */

function makeCtx(options, extra) {
  return {
    protocol: "anthropic",
    model: "",
    stream: false,
    path: "/v1/messages",
    agent: "claude",
    caller: { agent: "claude", name: "cli", via: "cli" },
    options: options ?? {},
    state: {},
    ...extra,
  }
}

/** 网关会把请求里的 model 填进 ctx.model；extra 里显式给的优先 */
function withModel(ctx, body) {
  if (!ctx.model && body && typeof body.model === "string") ctx.model = body.model
  return ctx
}

const P = (id) => ({ id, name: id, account: "acct", model: "" })

/** 只跑 onRequest */
function request(body, options, extra) {
  const input = clone(body)
  const ctx = withModel(makeCtx(options, extra), body)
  const ret = mw.onRequest(input, ctx)
  return { ctx, body: ret === undefined ? input : ret }
}

/** 只跑 onProvider（独立 ctx） */
function provider(body, options, providerId, extra) {
  const input = clone(body)
  const ctx = withModel(makeCtx(options, extra), body)
  ctx.provider = P(providerId)
  const ret = mw.onProvider(input, ctx)
  return { ctx, body: ret === undefined ? input : ret }
}

/**
 * 完整链路：onRequest → 每个 provider 尝试各跑一次 onProvider。
 * 返回 { afterRequest, attempts }，attempts 与 providerIds 一一对应。
 */
function flow(body, options, providerIds, extra) {
  const input = clone(body)
  const ctx = withModel(makeCtx(options, extra), body)
  const ret = mw.onRequest(input, ctx)
  const afterRequest = ret === undefined ? input : ret
  const ids = [].concat(providerIds ?? "anthropic")
  const attempts = ids.map((id) => {
    const per = clone(afterRequest) // 每次尝试都从 onRequest 留下的 body 起步
    const c2 = { ...ctx, provider: P(id) }
    const r = mw.onProvider(per, c2)
    return r === undefined ? per : r
  })
  return { afterRequest, attempts }
}

const SEL = ["workspace/team-conventions"]
const TEXT = (id) => PAYLOADS.find((p) => p.id === id).text

/* ────────────────────────── 1. 注入点策略 ────────────────────────── */

console.log("\n[注入点策略：provider 为空走 onRequest / 非空走 onProvider]")

t("providers 为空 → onRequest 注入，onProvider 不再重复注入", () => {
  const { afterRequest, attempts } = flow({ model: "x", messages: [] }, { selected: SEL }, "anthropic")
  assert.ok(sysText(afterRequest).indexOf(MARKER) === 0, "onRequest 应已注入且 marker 在首行")
  assert.equal(countMarker(JSON.stringify(attempts[0])), 1, "整条链路只能有 1 个 marker")
})

t("providers 非空 → onRequest 不注入，onProvider 注入", () => {
  const opts = { providers: ["openai"], selected: SEL }
  const { afterRequest, attempts } = flow({ messages: [{ role: "user", content: "hi" }] }, opts, "openai", {
    protocol: "chat",
  })
  assert.equal(afterRequest.messages.length, 1, "onRequest 不应改动 body")
  assert.ok(attempts[0].messages[0].content.indexOf(MARKER) === 0, "onProvider 应注入")
})

t("providers 非空但 provider 不匹配 → 不注入", () => {
  const opts = { providers: ["openai"], selected: SEL }
  const { attempts } = flow({ model: "x" }, opts, "anthropic")
  assert.equal(attempts[0].system, undefined, "不匹配的 provider 不应被注入")
})

t("providers 非空 → 每个 provider 尝试各自拿到一份注入", () => {
  const opts = { providers: ["openai", "deepseek"], selected: SEL }
  const { attempts } = flow({ model: "x" }, opts, ["openai", "deepseek"])
  assert.equal(countMarker(JSON.stringify(attempts[0])), 1)
  assert.equal(countMarker(JSON.stringify(attempts[1])), 1)
  assert.ok(sysText(attempts[0]) && sysText(attempts[1]))
})

t("同一个 body 连跑两次 onProvider 只注入一次（幂等标记兜底）", () => {
  const opts = { providers: ["openai"], selected: SEL }
  const first = flow({ model: "x" }, opts, "openai").attempts[0]
  const again = provider(first, opts, "openai")
  assert.equal(countMarker(JSON.stringify(again.body)), 1)
})

t("provider 定向在 ctx.state 未共享时仍然生效（回退重算）", () => {
  const opts = { providers: ["openai"], selected: SEL }
  const r = provider({ model: "x" }, opts, "openai", { state: {} }) // 全新 state
  assert.ok(sysText(r.body).indexOf(MARKER) === 0)
})

t("providers 为空时，单独的 onProvider 调用不会注入（onRequest 负责）", () => {
  const r = provider({ model: "x" }, { selected: SEL }, "anthropic", { state: {} })
  assert.equal(r.body.system, undefined)
})

t("provider id 大小写 / 空白归一后匹配", () => {
  const opts = { providers: [" OpenAI "], selected: SEL }
  const { attempts } = flow({ model: "x" }, opts, "openai")
  assert.ok(sysText(attempts[0]).indexOf(MARKER) === 0)
})

t("state 里记录的计划是 provider 模式时，onProvider 才动手", () => {
  const opts = { providers: ["openai"], selected: SEL }
  const { ctx } = request({ model: "x" }, opts)
  assert.equal(ctx.state.hangong.mode, "provider")
  const opts2 = { selected: SEL }
  const { ctx: ctx2 } = request({ model: "x" }, opts2)
  assert.equal(ctx2.state.hangong.mode, "request")
})

/* ────────────────────────── 2. 总闸与过滤器 ────────────────────────── */

console.log("\n[总闸与过滤器顺序：enabled → agent → model → provider]")

t("{enabled:false} 两个 hook 都不动", () => {
  const opts = { enabled: false, selected: SEL }
  const { afterRequest, attempts } = flow({ model: "x" }, opts, "anthropic")
  assert.equal(afterRequest.system, undefined)
  assert.equal(attempts[0].system, undefined)
})

t("enabled:false 对 provider 定向也生效", () => {
  const opts = { enabled: false, providers: ["openai"], selected: SEL }
  assert.equal(flow({ model: "x" }, opts, "openai").attempts[0].system, undefined)
})

t("agents_off 排除指定 agent", () => {
  const opts = { agents_off: ["claude"], selected: SEL }
  assert.equal(request({ model: "x" }, opts).body.system, undefined)
})

t("agents 白名单只对列出的 agent 生效", () => {
  const opts = { agents: ["codex"], selected: SEL }
  assert.equal(request({ model: "x" }, opts).body.system, undefined)
  const ok = request({ model: "x" }, opts, { agent: "codex" })
  assert.ok(sysText(ok.body).indexOf(MARKER) === 0)
})

t("agent 过滤对 provider 定向同样生效", () => {
  const opts = { agents_off: ["claude"], providers: ["openai"], selected: SEL }
  assert.equal(flow({ model: "x" }, opts, "openai").attempts[0].system, undefined)
})

t("链式转发请求：ctx.agent 是 novadesk，仍按 caller.agent 判定", () => {
  // 经 Remote novadesk 转发的请求，ctx.agent 是 "novadesk"，真正来源在 caller.agent
  const chained = { agent: "novadesk", caller: { agent: "codex", name: "cli", via: ["novadesk"] } }
  const off = { agents_off: ["codex"], selected: SEL }
  assert.equal(request({ model: "x" }, off, chained).body.system, undefined, "应被 caller.agent 排除")
  const on = { agents: ["codex"], selected: SEL }
  assert.ok(sysText(request({ model: "x" }, on, chained).body).indexOf(MARKER) === 0, "应被 caller.agent 放行")
})

t("models prefix 匹配（默认）", () => {
  const opts = { models: ["gpt-4"], selected: SEL }
  assert.ok(sysText(request({ model: "gpt-4o-mini" }, opts).body).indexOf(MARKER) === 0, "prefix 应命中")
  assert.equal(request({ model: "claude-3" }, opts).body.system, undefined)
})

t("models exact 匹配", () => {
  const opts = { models: ["gpt-4"], model_match: "exact", selected: SEL }
  assert.ok(sysText(request({ model: "gpt-4" }, opts).body).indexOf(MARKER) === 0, "exact 应命中")
  assert.equal(request({ model: "gpt-4o" }, opts).body.system, undefined, "exact 不应前缀命中")
})

t("ctx.model 优先于 body.model", () => {
  const opts = { models: ["gpt-4"], selected: SEL }
  const r = request({ model: "claude-3" }, opts, { model: "gpt-4o" })
  assert.ok(sysText(r.body).indexOf(MARKER) === 0, "应按 ctx.model 判定")
})

t("models 为空 = 全部模型", () => {
  assert.ok(sysText(request({ model: "whatever" }, { models: [], selected: SEL }).body))
})

/* ────────────────────────── 3. 多载荷与自定义载荷 ────────────────────────── */

console.log("\n[多载荷选择 / 自定义载荷]")

t("多载荷按 selected 顺序拼接", () => {
  const opts = { selected: ["workspace/team-conventions", "workspace/code-style"], separator: "\n===\n" }
  const sys = sysText(request({ model: "x" }, opts).body)
  const iTeam = sys.indexOf("团队协作约定")
  const iCode = sys.indexOf("代码风格约定")
  assert.ok(iTeam !== -1 && iCode !== -1)
  assert.ok(iTeam < iCode, "selected 顺序应被遵守")
  assert.ok(sys.indexOf("\n===\n") !== -1, "自定义 separator 应生效")
})

t("selected 顺序反转则拼接顺序反转", () => {
  const opts = { selected: ["workspace/code-style", "workspace/team-conventions"] }
  const sys = sysText(request({ model: "x" }, opts).body)
  assert.ok(sys.indexOf("代码风格约定") < sys.indexOf("团队协作约定"))
})

t("默认 separator 是空行", () => {
  const sys = sysText(
    request({ model: "x" }, { selected: ["workspace/team-conventions", "workspace/code-style"] }).body,
  )
  assert.ok(sys.indexOf(TEXT("workspace/team-conventions").trimEnd() + "\n\n") !== -1, "两段之间应是空行")
})

t("一次请求只注入一次（拼接后的整块）", () => {
  const opts = { selected: ["workspace/team-conventions", "workspace/code-style"] }
  assert.equal(countMarker(JSON.stringify(request({ model: "x" }, opts).body)), 1)
})

t("custom 载荷能参与选择（custom:<id> 命名空间）", () => {
  const opts = { custom: [{ id: "mine", name: "我的约定", text: "CUSTOM-BODY" }], selected: ["custom:mine"] }
  assert.ok(sysText(request({ model: "x" }, opts).body).indexOf("CUSTOM-BODY") !== -1)
})

t("custom 与内置载荷可混排", () => {
  const opts = {
    custom: [{ id: "mine", name: "M", text: "CUSTOM-BODY" }],
    selected: ["custom:mine", "workspace/code-style"],
    separator: "\n",
  }
  const sys = sysText(request({ model: "x" }, opts).body)
  assert.ok(sys.indexOf("CUSTOM-BODY") < sys.indexOf("代码风格约定"))
})

t("custom 的 id 必须带 custom: 前缀才会被当成自定义载荷", () => {
  const opts = { custom: [{ id: "mine", name: "M", text: "CUSTOM-BODY" }], selected: ["mine"] }
  assert.equal(request({ model: "x" }, opts).body.system, undefined)
})

t("超限的 custom 条目整条忽略，不静默截断", () => {
  const big = "x".repeat(LIMITS.customMaxChars + 10)
  const opts = { custom: [{ id: "big", name: "B", text: big }], selected: ["custom:big"] }
  assert.equal(request({ model: "x" }, opts).body.system, undefined, "超限应整条拒绝")
})

t("custom 条数超过上限后多余的被忽略", () => {
  const custom = []
  for (let i = 0; i <= LIMITS.customMaxCount; i++) custom.push({ id: "c" + i, name: "n", text: "T" + i })
  const over = request({ model: "x" }, { custom, selected: ["custom:c" + LIMITS.customMaxCount] })
  assert.equal(over.body.system, undefined, "超出条数上限的条目不应生效")
  const first = request({ model: "x" }, { custom, selected: ["custom:c0"] })
  assert.ok(sysText(first.body).indexOf("T0") !== -1)
})

t("空 text 的 custom 条目不生效", () => {
  const opts = { custom: [{ id: "e", name: "E", text: "" }], selected: ["custom:e"] }
  assert.equal(request({ model: "x" }, opts).body.system, undefined)
})

/* ────────────────────────── 4. 原型链 / 畸形输入 ────────────────────────── */

console.log("\n[原型链与畸形输入：不崩、不误解]")

t('{"selected":["constructor"]} 不崩、不注入', () => {
  assert.equal(request({ model: "x" }, { selected: ["constructor"] }).body.system, undefined)
})

t('["__proto__"] / ["toString"] / ["hasOwnProperty"] 都不注入', () => {
  for (const id of ["__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    assert.equal(request({ model: "x" }, { selected: [id] }).body.system, undefined, id + " 不应解析出载荷")
  }
})

t("constructor 与真实载荷混排时只注入真实载荷", () => {
  const sys = sysText(request({ model: "x" }, { selected: ["constructor", "workspace/code-style", "__proto__"] }).body)
  assert.ok(sys.indexOf("代码风格约定") !== -1)
  assert.equal(sys.indexOf("function Object"), -1, "不能把 Object 构造器文本注入进去")
})

t("custom 里 id 为 __proto__ 不污染原型", () => {
  const opts = { custom: [{ id: "__proto__", name: "p", text: "POLLUTED" }], selected: ["custom:__proto__"] }
  assert.ok(sysText(request({ model: "x" }, opts).body).indexOf("POLLUTED") !== -1)
  assert.equal({}.text, undefined, "Object.prototype 不能被污染")
})

t("畸形 options 不抛异常", () => {
  const bad = [
    { selected: "not-an-array" },
    { selected: [null, 42, {}, ""] },
    { providers: "openai" },
    { custom: "nope", selected: ["custom:x"] },
    { separator: 42, selected: SEL },
    { models: [1, 2], selected: SEL },
    { selected: SEL, custom: [null, 7, { id: 1 }] },
  ]
  for (const o of bad) assert.doesNotThrow(() => request({ model: "x" }, o))
})

t("body 为 null / 非对象也不抛异常", () => {
  assert.doesNotThrow(() => mw.onRequest(null, makeCtx({ selected: SEL })))
  assert.doesNotThrow(() => mw.onProvider(null, makeCtx({ selected: SEL })))
  assert.doesNotThrow(() => mw.onRequest("string", makeCtx({ selected: SEL })))
})

t("ctx 缺字段（无 options / 无 state / 无 provider）不抛异常", () => {
  assert.doesNotThrow(() => mw.onRequest({ model: "x" }, {}))
  assert.doesNotThrow(() => mw.onProvider({ model: "x" }, { provider: { id: "openai" } }))
  assert.doesNotThrow(() => mw.onRequest({ model: "x" }, { options: null }))
})

t("没有 selected 时不注入（默认静默）", () => {
  assert.equal(request({ model: "x" }, {}).body.system, undefined)
  assert.equal(request({ model: "x" }, { selected: [] }).body.system, undefined)
})

t("hook 内部异常不外抛（注入点改成非法类型也不炸）", () => {
  const weird = { system: 12345, model: "x" }
  assert.doesNotThrow(() => request(weird, { selected: SEL }))
})

/* ────────────────────────── 5. 四协议落点 ────────────────────────── */

console.log("\n[四协议落点]")

t("anthropic → body.system（cache 关时为字符串）", () => {
  const r = request({ model: "x", messages: [] }, { selected: SEL, cache: false })
  assert.equal(typeof r.body.system, "string")
  assert.ok(r.body.system.indexOf(MARKER) === 0)
})

t("anthropic → 不写 cache（默认关）时为字符串形态", () => {
  const r = request({ model: "x", messages: [] }, { selected: SEL })
  assert.equal(typeof r.body.system, "string")
  assert.ok(r.body.system.indexOf(MARKER) === 0)
})

t("anthropic → cache 开时为块数组（便于挂断点）", () => {
  const r = request({ model: "x", messages: [] }, { selected: SEL, cache: true })
  assert.ok(Array.isArray(r.body.system))
  assert.ok(r.body.system[0].text.indexOf(MARKER) === 0)
})

t("chat → 新建 system 消息在最前", () => {
  const r = request({ messages: [{ role: "user", content: "hi" }] }, { selected: SEL }, { protocol: "chat" })
  assert.equal(r.body.messages.length, 2)
  assert.equal(r.body.messages[0].role, "system")
  assert.ok(r.body.messages[0].content.indexOf(MARKER) === 0)
})

t("responses → body.instructions", () => {
  const r = request({ input: [] }, { selected: SEL }, { protocol: "responses" })
  assert.ok(r.body.instructions.indexOf(MARKER) === 0)
})

t("gemini → systemInstruction.parts", () => {
  const r = request({ contents: [] }, { selected: SEL }, { protocol: "gemini" })
  assert.ok(r.body.systemInstruction.parts[0].text.indexOf(MARKER) === 0)
})

t("gemini → 已有 system_instruction 下划线形态沿用原名", () => {
  const r = request({ system_instruction: { parts: [{ text: "OLD" }] } }, { selected: SEL }, { protocol: "gemini" })
  assert.ok(r.body.system_instruction.parts[0].text.indexOf(MARKER) === 0)
  assert.equal(r.body.systemInstruction, undefined)
})

t("未知 protocol 不动 body", () => {
  const body = { model: "x" }
  const r = request(body, { selected: SEL }, { protocol: "weird" })
  assert.deepEqual(r.body, body)
})

/* ────────────────────────── 6. 协议细节修复 ────────────────────────── */

console.log("\n[协议细节：就地写入 / 原值保留 / 裸字符串]")

t("chat 首条 system 不在 index 0 → 就地写入，不产生双 system", () => {
  const body = {
    messages: [
      { role: "user", content: "hi" },
      { role: "developer", content: "ORG" },
      { role: "user", content: "again" },
    ],
  }
  const r = request(body, { selected: SEL }, { protocol: "chat" })
  const systems = r.body.messages.filter((m) => m.role === "system" || m.role === "developer")
  assert.equal(systems.length, 1, "只能有一条 system/developer 消息")
  assert.equal(r.body.messages.length, 3, "消息条数不变")
  assert.ok(systems[0].content.indexOf(MARKER) === 0, "prepend 应在前")
  assert.ok(systems[0].content.indexOf("ORG") !== -1, "原有内容应保留")
})

t("chat 有两条 system 时只写第一条", () => {
  const body = { messages: [{ role: "system", content: "A" }, { role: "system", content: "B" }] }
  const r = request(body, { selected: SEL }, { protocol: "chat" })
  assert.equal(countMarker(r.body.messages[0].content), 1)
  assert.equal(r.body.messages[1].content, "B", "第二条 system 不动")
})

t("chat 内容为块数组时就地插入一个 text 块", () => {
  const body = { messages: [{ role: "system", content: [{ type: "text", text: "ORG" }] }] }
  const r = request(body, { selected: SEL }, { protocol: "chat" })
  assert.equal(r.body.messages[0].content.length, 2)
  assert.ok(r.body.messages[0].content[0].text.indexOf(MARKER) === 0)
})

t("gemini 字符串形态 systemInstruction 保留原文", () => {
  const r = request({ systemInstruction: "ORIGINAL-TEXT" }, { selected: SEL }, { protocol: "gemini" })
  const parts = r.body.systemInstruction.parts
  assert.equal(parts.length, 2, "原文应作为一个 part 保留")
  const all = parts.map((p) => p.text).join("\n")
  assert.ok(all.indexOf("ORIGINAL-TEXT") !== -1, "原文不能丢")
  assert.ok(parts[0].text.indexOf(MARKER) === 0, "prepend 时新内容在前")
})

t("responses 的 body.input 是裸字符串也能注入", () => {
  const r = request({ input: "just a string", model: "x" }, { selected: SEL }, { protocol: "responses" })
  assert.ok(r.body.instructions.indexOf(MARKER) === 0)
  assert.equal(r.body.input, "just a string", "input 原样不动")
})

t("anthropic 已有 system 字符串 → prepend 在前并保留原文", () => {
  const r = request({ system: "ORIG", model: "x" }, { selected: SEL })
  assert.ok(sysText(r.body).indexOf(MARKER) === 0)
  assert.ok(sysText(r.body).indexOf("ORIG") !== -1)
})

t("position=append 追加到已有系统提示词之后", () => {
  const r = request({ system: "ORIG", model: "x" }, { selected: SEL, position: "append" })
  assert.ok(sysText(r.body).indexOf("ORIG") === 0)
  assert.ok(sysText(r.body).indexOf(MARKER) > 0)
})

t("override=false + 已有系统提示词 → 整条不动", () => {
  assert.equal(request({ system: "ORIG", model: "x" }, { selected: SEL, override: false }).body.system, "ORIG")
})

t("override=false + 没有系统提示词 → 仍然注入", () => {
  const r = request({ model: "x" }, { selected: SEL, override: false })
  assert.ok(sysText(r.body).indexOf(MARKER) === 0)
})

t("不认识的 system 形态（数字）不被破坏也不崩", () => {
  const r = request({ system: 12345, model: "x" }, { selected: SEL })
  assert.equal(r.body.system, 12345)
})

/* ────────────────────────── 7. 幂等标记 ────────────────────────── */

console.log("\n[幂等标记：三种形状都能识别]")

t("字符串形态已带标记 → 不再注入", () => {
  const pre = MARKER + "\n已有内容"
  assert.equal(request({ system: pre, model: "x" }, { selected: SEL }).body.system, pre)
})

t("块数组形态已带标记 → 不再注入", () => {
  const pre = [{ type: "text", text: MARKER + "\n旧" }]
  assert.deepEqual(request({ system: clone(pre), model: "x" }, { selected: SEL }).body.system, pre)
})

t("{parts:[]} 形态已带标记 → 不再注入", () => {
  const r = request({ systemInstruction: { parts: [{ text: MARKER + "\n旧" }] } }, { selected: SEL }, {
    protocol: "gemini",
  })
  assert.equal(r.body.systemInstruction.parts.length, 1)
})

t("chat 块数组形态已带标记 → 不再注入", () => {
  const body = { messages: [{ role: "system", content: [{ type: "text", text: MARKER }] }] }
  assert.equal(request(body, { selected: SEL }, { protocol: "chat" }).body.messages[0].content.length, 1)
})

t("非系统消息里出现标记不影响注入（只认注入落点）", () => {
  const body = { messages: [{ role: "user", content: "我复制了 " + MARKER }, { role: "system", content: "S" }] }
  const r = request(body, { selected: SEL }, { protocol: "chat" })
  assert.ok(r.body.messages[1].content.indexOf(MARKER) === 0, "system 仍应被注入")
})

t("两个 hook 都跑过的 body 只留一个标记（端到端）", () => {
  const opts = { providers: ["openai"], selected: SEL }
  const once = flow({ model: "x" }, opts, "openai").attempts[0]
  const twice = flow(once, opts, "openai")
  assert.equal(countMarker(JSON.stringify(twice.afterRequest)), 1)
  assert.equal(countMarker(JSON.stringify(twice.attempts[0])), 1)
})

/* ────────────────────────── 8. anthropic cache_control ────────────────────────── */

console.log("\n[anthropic cache_control 断点]")

t("空 system + cache 开启 → 块形态并挂 cache_control", () => {
  const r = request({ model: "x" }, { selected: SEL, cache: true })
  assert.ok(Array.isArray(r.body.system))
  assert.deepEqual(r.body.system[0].cache_control, { type: "ephemeral" })
})

t("cache:false → 回退成字符串，无 cache_control", () => {
  const r = request({ model: "x" }, { selected: SEL, cache: false })
  assert.equal(typeof r.body.system, "string")
  assert.equal(JSON.stringify(r.body).indexOf("cache_control"), -1)
})

t("cache 未设置（默认关）→ 字符串形态，无 cache_control", () => {
  const r = request({ model: "x" }, { selected: SEL })
  assert.equal(typeof r.body.system, "string")
  assert.equal(JSON.stringify(r.body).indexOf("cache_control"), -1)
})

t("块数组形态插入时挂 cache_control", () => {
  const r = request({ system: [{ type: "text", text: "ORIG" }], model: "x" }, { selected: SEL, cache: true })
  assert.deepEqual(r.body.system[0].cache_control, { type: "ephemeral" })
})

t("已有 3 个断点 → 还能加第 4 个", () => {
  const body = {
    system: [
      { type: "text", text: "a", cache_control: { type: "ephemeral" } },
      { type: "text", text: "b", cache_control: { type: "ephemeral" } },
    ],
    tools: [{ name: "t", cache_control: { type: "ephemeral" } }],
    model: "x",
  }
  const r = request(body, { selected: SEL, cache: true })
  assert.deepEqual(r.body.system[0].cache_control, { type: "ephemeral" })
})

t("已有 4 个断点 → 不再争加第 5 个", () => {
  const body = {
    system: [
      { type: "text", text: "a", cache_control: { type: "ephemeral" } },
      { type: "text", text: "b", cache_control: { type: "ephemeral" } },
    ],
    messages: [{ role: "user", content: [{ type: "text", text: "c", cache_control: { type: "ephemeral" } }] }],
    tools: [{ name: "t", cache_control: { type: "ephemeral" } }],
    model: "x",
  }
  const r = request(body, { selected: SEL, cache: true })
  const injected = r.body.system[0]
  assert.ok(injected.text.indexOf(MARKER) === 0)
  assert.equal(injected.cache_control, undefined, "预算已满，不应加断点")
})

t("自定义 separator 下 marker 始终在首行", () => {
  const r = request({ system: "ORIG", model: "x" }, { selected: SEL, separator: "\n\n---\n\n" })
  assert.ok(sysText(r.body).indexOf(MARKER) === 0)
})

/* ────────────────────────── 9. 按目标覆盖（options.targets） ────────────────────────── */

console.log("\n[按目标覆盖：全局 ← agent ← provider，provider 最具体最后应用]")

t("provider target 命中：position/override 覆盖生效", () => {
  const opts = {
    selected: SEL,
    targets: { "provider:anthropic": { position: "append" } },
  }
  const { afterRequest, attempts } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  assert.equal(afterRequest.system, "ORIG", "provider target 存在 → onRequest 不注入")
  const sys = sysText(attempts[0])
  assert.ok(sys.indexOf("ORIG") === 0 && sys.indexOf(MARKER) > 0, "provider:anthropic 的 append 应生效")
})

t("无 target 命中的 provider 走全局（prepend 保持默认）", () => {
  const opts = {
    selected: SEL,
    targets: { "provider:openai": { position: "append" } },
  }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  const sys = sysText(attempts[0])
  assert.ok(sys.indexOf(MARKER) === 0 && sys.indexOf("ORIG") > 0, "anthropic 未被 target 覆盖 → 全局 prepend")
})

t("agent+provider 同时命中时 provider 赢", () => {
  const opts = {
    selected: SEL,
    targets: {
      "agent:claude": { position: "append" },
      "provider:anthropic": { position: "prepend" },
    },
  }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  assert.ok(sysText(attempts[0]).indexOf(MARKER) === 0, "provider 层最后应用，应覆盖 agent 的 append")
})

t("agent target 单独存在 → 仍在 onRequest 注入（不强制 provider 模式）", () => {
  const opts = { selected: SEL, targets: { "agent:claude": { position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  const sys = sysText(afterRequest)
  assert.ok(sys.indexOf("ORIG") === 0 && sys.indexOf(MARKER) > 0, "agent target 应在 onRequest 生效")
})

t("agent target 覆盖 selected / separator", () => {
  const opts = {
    selected: ["workspace/team-conventions"],
    targets: { "agent:claude": { selected: ["workspace/code-style"], separator: "\n@@\n" } },
  }
  const sys = sysText(request({ model: "x" }, opts).body)
  assert.ok(sys.indexOf("代码风格约定") !== -1, "agent target 的 selected 应覆盖全局")
  assert.equal(sys.indexOf("团队协作约定"), -1, "全局 selected 应被替换")
})

t("agent target 经 ctx.caller.agent 判定（链式转发）", () => {
  const chained = { agent: "novadesk", caller: { agent: "codex", name: "cli", via: ["novadesk"] } }
  const opts = { selected: ["workspace/team-conventions"], targets: { "agent:codex": { position: "append" } } }
  const sys = sysText(request({ system: "ORIG", model: "x" }, opts, chained).body)
  assert.ok(sys.indexOf("ORIG") === 0 && sys.indexOf(MARKER) > 0, "caller.agent 命中的 target 应生效")
})

t("设了 provider target 后 providers 为空也走 onProvider，且所有 provider 都注入", () => {
  const opts = {
    selected: SEL,
    targets: { "provider:anthropic": { position: "append" } },
  }
  const { afterRequest, attempts } = flow({ system: "ORIG", model: "x" }, opts, ["anthropic", "deepseek"])
  assert.equal(afterRequest.system, "ORIG", "强制 provider 模式 → onRequest 不注入")
  assert.ok(sysText(attempts[0]).indexOf("ORIG") === 0, "anthropic 吃 target 覆盖（append）")
  assert.ok(sysText(attempts[1]).indexOf(MARKER) === 0, "deepseek 未命中 target → 走全局（prepend）")
  assert.equal(countMarker(JSON.stringify(attempts[1])), 1)
})

t("providers 白名单与 provider target 并存：不在白名单的不注入", () => {
  const opts = {
    providers: ["anthropic"],
    selected: SEL,
    targets: { "provider:deepseek": { position: "append" } },
  }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, "deepseek")
  assert.equal(attempts[0].system, "ORIG", "白名单仍然优先于 target：deepseek 不在 providers 里")
})

t("非法 position 值按未设置处理（该 target 其它字段仍生效）", () => {
  const opts = {
    selected: SEL,
    targets: { "provider:anthropic": { position: "replace", cache: true } },
  }
  const { attempts } = flow({ model: "x" }, opts, "anthropic")
  assert.ok(Array.isArray(attempts[0].system), "cache 覆盖应生效（块数组）")
  assert.ok(attempts[0].system[0].text.indexOf(MARKER) === 0, "非法 position → 未设置 → 默认 prepend 语义")
})

t("非法 position 覆盖不遮蔽下层合法值（agent 层的 append 保留）", () => {
  const opts = {
    selected: SEL,
    targets: {
      "agent:claude": { position: "append" },
      "provider:anthropic": { position: "middle" },
    },
  }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  assert.ok(sysText(attempts[0]).indexOf("ORIG") === 0, "provider 的非法值被丢弃 → agent 层的 append 生效")
})

t("provider target 覆盖 selected / separator：整块重拼", () => {
  const opts = {
    selected: ["workspace/team-conventions"],
    targets: { "provider:openai": { selected: ["workspace/code-style"], separator: "\n@@\n" } },
  }
  const { attempts } = flow({ messages: [{ role: "user", content: "hi" }] }, opts, "openai", { protocol: "chat" })
  const sys = attempts[0].messages[0].content
  assert.ok(sys.indexOf("代码风格约定") !== -1 && sys.indexOf("团队协作约定") === -1, "selected 应被替换")
})

t("全局 selected 为空、provider target 自带 selected → 只有该 provider 注入", () => {
  const opts = { targets: { "provider:anthropic": { selected: SEL } } }
  const { afterRequest, attempts } = flow({ model: "x" }, opts, ["anthropic", "deepseek"])
  assert.equal(afterRequest.system, undefined, "onRequest 不注入（等 provider 判定）")
  assert.ok(sysText(attempts[0]).indexOf(MARKER) === 0, "命中的 provider 注入 target 的 selected")
  assert.equal(attempts[1].system, undefined, "未命中的 provider 拼不出载荷 → 不注入")
})

t("provider target 覆盖 override：false 时已有系统提示词整条不动", () => {
  const opts = {
    selected: SEL,
    targets: { "provider:anthropic": { override: false } },
  }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  assert.equal(attempts[0].system, "ORIG")
})

t("provider target 覆盖 cache：块数组 + 断点", () => {
  const opts = {
    selected: SEL,
    cache: false,
    targets: { "provider:anthropic": { cache: true } },
  }
  const { attempts } = flow({ model: "x" }, opts, "anthropic")
  assert.ok(Array.isArray(attempts[0].system))
  assert.deepEqual(attempts[0].system[0].cache_control, { type: "ephemeral" })
})

t("畸形 targets 不抛异常、不注入", () => {
  const bad = [
    { selected: SEL, targets: "nope" },
    { selected: SEL, targets: [] },
    { selected: SEL, targets: { "provider:anthropic": "nope" } },
    { selected: SEL, targets: { "": {}, "provider:": {}, "weird:anthropic": { position: "append" } } },
    { selected: SEL, targets: { "provider:anthropic": { selected: 42, position: 7, cache: "yes" } } },
    { selected: SEL, targets: { "provider:__proto__": { position: "append" } } },
  ]
  for (const o of bad) assert.doesNotThrow(() => flow({ model: "x" }, o, "anthropic"))
  assert.equal(
    flow({ model: "x" }, { selected: SEL, targets: { "weird:anthropic": { position: "append" } } }, "anthropic")
      .attempts[0].system !== undefined,
    true,
  )
})

t("provider target 命中注入后幂等：重跑不双注入", () => {
  const opts = { selected: SEL, targets: { "provider:anthropic": { position: "append" } } }
  const once = flow({ system: "ORIG", model: "x" }, opts, "anthropic").attempts[0]
  const again = provider(once, opts, "anthropic")
  assert.equal(countMarker(JSON.stringify(again.body)), 1)
})

t("state 未共享时 provider target 回退重算仍生效", () => {
  const opts = { selected: SEL, targets: { "provider:openai": { position: "append" } } }
  const r = provider({ system: "ORIG", model: "x" }, opts, "openai", { state: {} })
  assert.ok(sysText(r.body).indexOf("ORIG") === 0, "全新 state 下 makePlan 重算，target 应生效")
})

t("provider id 大小写归一后命中 target", () => {
  const opts = { selected: SEL, targets: { "provider:Anthropic": { position: "append" } } }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, "anthropic")
  assert.ok(sysText(attempts[0]).indexOf("ORIG") === 0)
})

/* ────────────────────────── 9b. targets v2.2：enabled 层叠 + model 目标 ────────────────────────── */

console.log("\n[targets v2.2：enabled 层叠（全局←agent←model←provider）+ model:<prefix> 目标]")

t("全局 enabled:false + agent target enabled:true → 该 agent 恢复注入", () => {
  const opts = { enabled: false, selected: SEL, targets: { "agent:claude": { enabled: true } } }
  const { afterRequest } = flow({ model: "x" }, opts, "anthropic")
  assert.ok(sysText(afterRequest).indexOf(MARKER) === 0, "agent:claude 的 enabled:true 应救活全局总闸")
  const other = flow({ model: "x" }, opts, "anthropic", { agent: "codex", caller: { agent: "codex", name: "cli", via: "cli" } })
  assert.equal(other.afterRequest.system, undefined, "未命中的 agent 仍被全局 enabled:false 拦住")
})

t("agent 层 enabled:false → 该 agent 不注入，其余 agent 照常", () => {
  const opts = { selected: SEL, targets: { "agent:codex": { enabled: false } } }
  assert.equal(request({ model: "x" }, opts, { agent: "codex", caller: { agent: "codex" } }).body.system, undefined)
  assert.ok(sysText(request({ model: "x" }, opts).body).indexOf(MARKER) === 0)
})

t("agent 层 enabled:false、provider 层 enabled:true → 命中的 provider 恢复注入", () => {
  const opts = {
    selected: SEL,
    targets: { "agent:claude": { enabled: false }, "provider:anthropic": { enabled: true } },
  }
  const { afterRequest, attempts } = flow({ system: "ORIG", model: "x" }, opts, ["anthropic", "deepseek"])
  assert.equal(afterRequest.system, "ORIG", "provider target 存在 → 走 onProvider")
  assert.ok(sysText(attempts[0]).indexOf(MARKER) === 0, "provider:anthropic 的 enabled:true 应覆盖 agent 层的 false")
  assert.equal(attempts[1].system, "ORIG", "deepseek 没有 provider 覆盖 → 维持 agent 层的 false，不注入")
})

t("provider 层 enabled:false → 只有命中该 target 的 provider 不注入", () => {
  const opts = { selected: SEL, targets: { "provider:anthropic": { enabled: false } } }
  const { attempts } = flow({ system: "ORIG", model: "x" }, opts, ["anthropic", "deepseek"])
  assert.equal(attempts[0].system, "ORIG", "命中 target 的 provider 被 enabled:false 关掉")
  assert.ok(sysText(attempts[1]).indexOf(MARKER) === 0, "未命中的 provider 走全局（注入）")
})

t("全局关 + provider target enabled:true + 自带 selected → 只有该 provider 注入", () => {
  const opts = { enabled: false, targets: { "provider:openai": { enabled: true, selected: SEL } } }
  const { attempts } = flow({ model: "x" }, opts, ["openai", "deepseek"])
  assert.ok(sysText(attempts[0]).indexOf(MARKER) === 0, "openai 命中 target：恢复注入并自带载荷")
  assert.equal(attempts[1].system, undefined, "deepseek 没有 provider 覆盖 → 全局关 + 无载荷，不注入")
})

t("agent 关 / model 开：model 更具体 → 恢复注入", () => {
  const opts = {
    selected: SEL,
    targets: { "agent:claude": { enabled: false }, "model:gpt": { enabled: true } },
  }
  const r = request({ model: "gpt-4o" }, opts)
  assert.ok(sysText(r.body).indexOf(MARKER) === 0, "model 层的 enabled:true 应覆盖 agent 层的 false")
  const r2 = request({ model: "claude-3" }, opts)
  assert.equal(r2.body.system, undefined, "model 不命中 → 维持 agent 层的 false，不注入")
})

t("model 层 enabled:false（request 模式）→ 不注入", () => {
  const opts = { selected: SEL, targets: { "model:gpt": { enabled: false } } }
  assert.equal(request({ model: "gpt-4o" }, opts).body.system, undefined)
  assert.ok(sysText(request({ model: "claude-3" }, opts).body).indexOf(MARKER) === 0, "不命中前缀的模型照常注入")
})

t("enabled 非布尔值被忽略（继承上一层）", () => {
  const opts = { selected: SEL, targets: { "model:gpt": { enabled: "no", position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "gpt-4o" }, opts, "anthropic")
  const sys = sysText(afterRequest)
  assert.ok(sys.indexOf(MARKER) > 0, "非布尔 enabled 丢弃 → 继承全局（开），仍然注入")
  assert.ok(sys.indexOf("ORIG") === 0, "同一条 target 的其它字段（append）仍生效")
})

t("model 目标前缀命中：position 覆盖生效", () => {
  const opts = { selected: SEL, targets: { "model:gpt": { position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "gpt-4o" }, opts, "anthropic")
  const sys = sysText(afterRequest)
  assert.ok(sys.indexOf("ORIG") === 0 && sys.indexOf(MARKER) > 0, "model:gpt 命中 gpt-4o，append 应生效")
})

t("model 目标前缀不命中 → 走全局", () => {
  const opts = { selected: SEL, targets: { "model:gpt": { position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "claude-3" }, opts, "anthropic")
  assert.ok(sysText(afterRequest).indexOf(MARKER) === 0, "claude-3 不命中 → 全局 prepend")
})

t("多个前缀同时命中 → 取最长的（最具体）", () => {
  const opts = {
    selected: SEL,
    targets: {
      "model:gpt": { selected: ["workspace/team-conventions"] },
      "model:gpt-4": { selected: ["workspace/code-style"] },
    },
  }
  const sys = sysText(request({ model: "gpt-4o" }, opts).body)
  assert.ok(sys.indexOf("代码风格约定") !== -1, "更长前缀 model:gpt-4 应赢")
  const sys2 = sysText(request({ model: "gpt-5" }, opts).body)
  assert.ok(sys2.indexOf("团队协作约定") !== -1, "只命中 model:gpt → 用短前缀的覆盖")
})

t("model 前缀匹配不区分大小写", () => {
  const opts = { selected: SEL, targets: { "model:GPT": { position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "GPT-4o" }, opts, "anthropic")
  assert.ok(sysText(afterRequest).indexOf("ORIG") === 0, "大小写不同的前缀同样命中")
})

t("ctx.model 优先于 body.model（model 目标判定）", () => {
  const opts = { selected: SEL, targets: { "model:gpt": { position: "append" } } }
  const r = request({ system: "ORIG", model: "claude-3" }, opts, { model: "gpt-4o" })
  assert.ok(sysText(r.body).indexOf("ORIG") === 0, "ctx.model=gpt-4o 应优先于 body.model=claude-3")
})

t("body.model 兜底（ctx.model 为空时 model 目标仍能判）", () => {
  const opts = { selected: SEL, targets: { "model:gpt": { position: "append" } } }
  const r = request({ system: "ORIG", model: "gpt-4o" }, opts, { model: "" })
  assert.ok(sysText(r.body).indexOf("ORIG") === 0, "ctx.model 为空 → 用 body.model 命中前缀")
})

t("路由组目标 model:group/<id> 匹配（ctx.model = group/<id>）", () => {
  const opts = { selected: SEL, targets: { "model:group/never-stuck": { position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "group/never-stuck" }, opts, "anthropic")
  const sys = sysText(afterRequest)
  assert.ok(sys.indexOf("ORIG") === 0 && sys.indexOf(MARKER) > 0, "路由组卡片存的 model:group/<id> 应命中")
})

t("model 目标不强制 provider 模式 → 仍在 onRequest 注入", () => {
  const opts = { selected: SEL, targets: { "model:gpt-4": { position: "append" } } }
  const { afterRequest, attempts } = flow({ system: "ORIG", model: "gpt-4o" }, opts, "anthropic")
  assert.ok(sysText(afterRequest).indexOf("ORIG") === 0, "只有 model target → onRequest 就该注入")
  assert.equal(countMarker(JSON.stringify(attempts[0])), 1, "onProvider 不重复注入")
})

t("model 目标与 agent 目标并存：model 层后应用（覆盖 agent 的 position）", () => {
  const opts = {
    selected: SEL,
    targets: { "agent:claude": { position: "append" }, "model:gpt": { position: "prepend" } },
  }
  const { afterRequest } = flow({ system: "ORIG", model: "gpt-4o" }, opts, "anthropic")
  assert.ok(sysText(afterRequest).indexOf(MARKER) === 0, "model 层在 agent 之后应用 → prepend 覆盖 agent 的 append")
})

t("model 目标覆盖 selected", () => {
  const opts = {
    selected: ["workspace/team-conventions"],
    targets: { "model:deepseek": { selected: ["workspace/code-style"], separator: "\n@@\n" } },
  }
  const sys = sysText(request({ model: "deepseek/deepseek-chat" }, opts).body)
  assert.ok(sys.indexOf("代码风格约定") !== -1, "model 目标的 selected 应覆盖全局")
  assert.equal(sys.indexOf("团队协作约定"), -1)
})

t("provider 模式下 model 覆盖同样并入基准（全局 ← agent ← model ← provider）", () => {
  const opts = {
    selected: SEL,
    targets: { "model:gpt": { position: "append" }, "provider:openai": { cache: true } },
  }
  const { attempts } = flow({ system: "ORIG", model: "gpt-4o" }, opts, "openai")
  const sys = sysText(attempts[0])
  assert.ok(sys.indexOf("ORIG") === 0, "model 层的 append 在 provider 模式下依然生效")
  assert.equal(countMarker(JSON.stringify(attempts[0])), 1)
})

t("model 目标与全局 providers 白名单共存", () => {
  const opts = { providers: ["anthropic"], selected: SEL, targets: { "model:gpt": { position: "append" } } }
  const { attempts } = flow({ system: "ORIG", model: "gpt-4o" }, opts, ["anthropic", "openai"])
  assert.ok(sysText(attempts[0]).indexOf("ORIG") === 0, "白名单命中 + model 覆盖生效")
  assert.equal(attempts[1].system, "ORIG", "不在白名单的 provider 不注入")
})

t("未知 target 键（既不是 provider/agent 也不是 model）被忽略", () => {
  const opts = { selected: SEL, targets: { "foo:gpt": { position: "append" }, "model:": { position: "append" } } }
  const { afterRequest } = flow({ system: "ORIG", model: "gpt-4o" }, opts, "anthropic")
  assert.ok(sysText(afterRequest).indexOf(MARKER) === 0, "未知键丢弃 → 走全局 prepend")
})

t("model 目标的畸形输入不抛异常、按未设置处理", () => {
  const bad = [
    { selected: SEL, targets: { "model:gpt": "nope" } },
    { selected: SEL, targets: { "model:gpt": { selected: 42, enabled: "yes" } } },
  ]
  for (const o of bad) {
    const { attempts } = flow({ model: "gpt-4o" }, o, "anthropic")
    assert.doesNotThrow(() => flow({ model: "gpt-4o" }, o, "anthropic"))
    assert.ok(sysText(attempts[0]).indexOf(MARKER) === 0, "畸形覆盖整条丢弃 → 回到全局（注入，prepend）")
  }
})

/* ────────────────────────── 10. 构建产物一致性 ────────────────────────── */

console.log("\n[构建产物一致性]")

t("PAYLOADS 里每个载荷都有 id/name/source/license/text/sha256", () => {
  assert.ok(PAYLOADS.length > 0)
  for (const p of PAYLOADS) {
    for (const k of ["id", "name", "source", "license", "text", "sha256"]) {
      assert.ok(p[k], p.id + " 缺少 " + k)
    }
  }
})

t("PAYLOAD_META 的 sha256 与正文实际值一致", () => {
  for (const p of PAYLOADS) {
    const actual = createHash("sha256").update(p.text, "utf8").digest("hex")
    assert.equal(PAYLOAD_META[p.id].sha256, actual, p.id + " sha256 不一致（重新构建）")
    assert.equal(p.sha256, actual)
  }
})

t("中间件不再引用旧的 hangong-prompt.js", () => {
  const src = readFileSync(new URL("./hangong.middleware.js", import.meta.url), "utf8")
  assert.equal(src.indexOf("hangong-prompt"), -1, "不应再 import hangong-prompt.js")
  assert.ok(src.indexOf("hangong-payloads") !== -1)
})

t("中间件不含寒霜握手 / 激活词轻路由逻辑（已整段移除）", () => {
  const src = readFileSync(new URL("./hangong.middleware.js", import.meta.url), "utf8")
  for (const w of ["寒霜", "SELF-CHECK", "HANDSHAKE", "handshake_model", "isHandshake", "ACTIVATION"]) {
    assert.equal(src.indexOf(w), -1, "残留：" + w)
  }
})

t("历史产物 hangong-prompt.js 已从仓库删除（v2.0.1）", () => {
  assert.throws(() => readFileSync(new URL("./hangong-prompt.js", import.meta.url), "utf8"))
})

/* ────────────────────────── 11. 提示词仓库同步（sync-pack） ────────────────────────── */

console.log("\n[提示词仓库同步：本地 fixture 拉取 / 只增改不删除 / 递归构建 / 带斜杠 id]")

const testRoot = dirname(fileURLToPath(import.meta.url))

/** 造一个最小 fixture pack：categories/workspace + categories/writing 各一份载荷 */
function makeFixturePack(tmp, extra) {
  const packDir = join(tmp, "pack")
  mkdirSync(join(packDir, "categories", "workspace"), { recursive: true })
  mkdirSync(join(packDir, "categories", "writing"), { recursive: true })
  writeFileSync(join(packDir, "pack.json"), JSON.stringify({ name: "fixture-pack", version: "9.9.9" }, null, 2))
  writeFileSync(
    join(packDir, "categories", "workspace", "team-conventions.md"),
    "---\nid: workspace/team-conventions\nname: 团队协作约定\ncategory: workspace\nsource: 自写，fixture\nlicense: MIT\n---\n\nFIXTURE-TEAM-1\n",
  )
  writeFileSync(
    join(packDir, "categories", "writing", "new-style.md"),
    "---\nid: writing/new-style\nname: 新写作风格\ncategory: writing\nsource: 自写，fixture\nlicense: MIT\n---\n\nFIXTURE-WRITING-1\n",
  )
  if (extra) extra(packDir)
  return packDir
}

t("sync 从本地 fixture 拉取：镜像进 payloads/（保留分类子目录）+ 写 pack.lock.json", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "hangong-sync-"))
  try {
    const packDir = makeFixturePack(tmp)
    const target = join(tmp, "payloads")
    mkdirSync(target, { recursive: true })
    // 本地自建载荷：sync 任何时候都不许碰它
    writeFileSync(
      join(target, "mine.md"),
      "---\nid: mine\nname: 我的\nsource: 自写\nlicense: MIT\n---\n\nMINE-BODY\n",
    )
    const lockPath = join(tmp, "pack.lock.json")

    const r = await syncPack({ source: packDir, payloadDir: target, lockPath, runBuild: false })
    assert.equal(r.version, "9.9.9", "版本应从 pack.json 读到")
    assert.equal(r.added, 2)
    assert.ok(existsSync(join(target, "workspace", "team-conventions.md")), "分类子目录应保留")
    assert.ok(existsSync(join(target, "writing", "new-style.md")))
    assert.ok(existsSync(join(target, "mine.md")), "本地自建载荷不能被 sync 清掉")

    const lock = JSON.parse(readFileSync(lockPath, "utf8"))
    assert.equal(lock.source, packDir)
    assert.equal(lock.version, "9.9.9")
    assert.ok(/^[0-9a-f]{64}$/.test(lock.payloads["workspace/team-conventions"].sha256), "锁里应有每份载荷的 sha256")
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

t("不带 source 再 sync：默认拉取锁定来源的最新版（内容变了就更新）", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "hangong-sync-"))
  try {
    const packDir = makeFixturePack(tmp)
    const target = join(tmp, "payloads")
    const lockPath = join(tmp, "pack.lock.json")
    await syncPack({ source: packDir, payloadDir: target, lockPath, runBuild: false })

    // pack 里改一份载荷，再不带 source sync → 应更新
    writeFileSync(
      join(packDir, "categories", "workspace", "team-conventions.md"),
      "---\nid: workspace/team-conventions\nname: 团队协作约定\ncategory: workspace\nsource: 自写，fixture\nlicense: MIT\n---\n\nFIXTURE-TEAM-2\n",
    )
    const r2 = await syncPack({ payloadDir: target, lockPath, runBuild: false }) // ← 没有 source
    assert.equal(r2.source, packDir, "应使用锁文件里的来源")
    assert.equal(r2.updated, 1)
    assert.ok(readFileSync(join(target, "workspace", "team-conventions.md"), "utf8").indexOf("FIXTURE-TEAM-2") !== -1)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

t("pack 里删除的载荷：默认不删（只增改不删除），--prune 才删；本地自建永不被删", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "hangong-sync-"))
  try {
    const packDir = makeFixturePack(tmp)
    const target = join(tmp, "payloads")
    const lockPath = join(tmp, "pack.lock.json")
    await syncPack({ source: packDir, payloadDir: target, lockPath, runBuild: false })
    writeFileSync(join(target, "mine.md"), "---\nid: mine\nname: 我的\nsource: 自写\nlicense: MIT\n---\n\nMINE-BODY\n")

    // pack 里去掉 writing/new-style
    rmSync(join(packDir, "categories", "writing", "new-style.md"))

    const r2 = await syncPack({ payloadDir: target, lockPath, runBuild: false })
    assert.ok(existsSync(join(target, "writing", "new-style.md")), "默认不删：只增改不删除")
    assert.deepEqual(r2.pruned, [])

    const r3 = await syncPack({ payloadDir: target, lockPath, prune: true, runBuild: false })
    assert.deepEqual(r3.pruned, ["writing/new-style"], "--prune 删 pack 里已不存在的")
    assert.ok(!existsSync(join(target, "writing", "new-style.md")))
    assert.ok(existsSync(join(target, "mine.md")), "本地自建载荷 --prune 也不删")
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

t("没有来源也没锁文件 → 明确报错（不静默猜测）", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "hangong-sync-"))
  try {
    await assert.rejects(
      () => syncPack({ payloadDir: join(tmp, "payloads"), lockPath: join(tmp, "nope.lock.json"), runBuild: false }),
      /没有可用的来源/,
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

t("递归扫描：payloads 子目录的 id = 相对路径去 .md，frontmatter 校验生效", () => {
  const tmp = mkdtempSync(join(tmpdir(), "hangong-build-"))
  try {
    const dir = join(tmp, "payloads")
    mkdirSync(join(dir, "workspace"), { recursive: true })
    mkdirSync(join(dir, "writing"), { recursive: true })
    writeFileSync(
      join(dir, "workspace", "team-conventions.md"),
      "---\nid: workspace/team-conventions\nname: 团队\nsource: 自写\nlicense: MIT\n---\n\nA\n",
    )
    writeFileSync(join(dir, "writing", "concise-zh.md"), "---\nid: writing/concise-zh\nname: 写作\nsource: 自写\nlicense: MIT\n---\n\nB\n")
    writeFileSync(join(dir, "plain.md"), "---\nid: plain\nname: 平\nsource: 自写\nlicense: MIT\n---\n\nC\n")
    const list = loadAllFrom(dir, "payloads")
    assert.deepEqual(
      list.map((p) => p.id),
      ["plain", "workspace/team-conventions", "writing/concise-zh"],
    )

    // id 与路径不一致 → 报错
    writeFileSync(
      join(dir, "workspace", "wrong-id.md"),
      "---\nid: workspace/something-else\nname: x\nsource: 自写\nlicense: MIT\n---\n\nD\n",
    )
    assert.throws(() => loadAllFrom(dir, "payloads"), /id "workspace\/something-else" 与路径不一致/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

t("仓库当前产物 = sync 后递归构建的结果（--check 直通）", () => {
  const r = spawnSync(process.execPath, [join(testRoot, "scripts", "build-payloads.mjs"), "--check"], {
    encoding: "utf8",
  })
  assert.equal(r.status, 0, "build --check 应通过：" + (r.stdout || r.stderr || ""))
})

t("带斜杠 id 的载荷能被中间件正确查表（hasOwnProperty 那套继续成立）", () => {
  assert.ok(PAYLOADS.some((p) => p.id === "workspace/team-conventions"), "sync 进来的载荷应在表里")
  assert.ok(PAYLOADS.some((p) => p.id === "writing/concise-zh"))
  const sys = sysText(request({ model: "x" }, { selected: ["workspace/team-conventions"] }).body)
  assert.ok(sys.indexOf(MARKER) === 0, "带斜杠 id 应能注入")
})

t("带斜杠的原型链试探 id 不注入", () => {
  for (const id of ["workspace/constructor", "workspace/__proto__", "constructor/team-conventions", "workspace/toString"]) {
    assert.equal(request({ model: "x" }, { selected: [id] }).body.system, undefined, id + " 不应解析出载荷")
  }
})

t("targets 的 selected 覆盖也能用带斜杠 id", () => {
  const opts = {
    selected: ["workspace/code-style"],
    targets: { "provider:anthropic": { selected: ["writing/concise-zh"] } },
  }
  const { attempts } = flow({ model: "x" }, opts, "anthropic")
  const sys = sysText(attempts[0])
  assert.ok(sys.indexOf("中文简洁技术写作") !== -1, "target 覆盖应能用带斜杠 id 换载荷")
  assert.equal(sys.indexOf("代码风格约定"), -1)
})

/* ────────────────────────── 汇总 ────────────────────────── */

await Promise.all(pending)

const total = pass + failures.length
console.log(
  failures.length === 0
    ? `\n${pass}/${total} cases passed`
    : `\n${failures.length}/${total} cases FAILED\n  - ${failures.join("\n  - ")}`,
)
process.exit(failures.length === 0 ? 0 : 1)
