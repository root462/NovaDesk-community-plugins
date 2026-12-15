// features.mjs — 与社区官方 catpaw 插件同步的能力层（与协议无关）。
//
// 来源：@novadesk-community/opencode-catpaw-auth 0.2.2
//       https://github.com/novadesk-community/plugins/tree/main/packages/catpaw
// 许可：MIT。移植与改写：R227BOUT/novadesk-catpaw（保持 MIT）。
//
// 本插件继续用自研那套 create → agent-stream → stream/connect 三段式会话
// （2026-11-14 真机实测仍可正常出内容），所以这里只搬与协议无关的纯函数：
// 工具调用的 JSON 协议适配、图片显式拒绝、积分窗口、余额不足的 402，以及
// 网页登录的 poll-token 通道。官方的 round/event/turn 链路不搬。

import { randomUUID } from "node:crypto"

export const PASSPORT_BASE = process.env.MEITUAN_PASSPORT_BASE || "https://catx.nocode.cn"
export const QUOTA_GATE = "当前余额不足以完成本次操作"
export const PLAN_URL = "https://credit.catpaw.meituan.com/#/plan"

// ── 小工具 ───────────────────────────────────────────────────────────────

const jsonResponse = (status, message, fields = {}, headers = {}) =>
  new Response(JSON.stringify({ error: { message, ...fields } }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })

// 图片：三段式会话只收一段扁平文本 prompt，create 的 images 字段在本插件里
// 从来没被填过。与其让声明支持图片的模型把图片静默丢掉，不如明确 400。
export function hasImageParts(messages) {
  if (!Array.isArray(messages)) return false
  return messages.some((m) => {
    const c = m?.content
    if (typeof c === "string") return /^data:image\//i.test(c.trim())
    if (!Array.isArray(c)) return false
    return c.some((p) => p && typeof p === "object" && (
      p.type === "image" || p.type === "image_url" || p.type === "input_image"
      || (typeof p.text === "string" && p.text.startsWith("data:image/"))
    ))
  })
}

export function imageRefusalResponse() {
  return jsonResponse(
    400,
    "妙手的会话协议只接收一段文本 prompt，图片无法送达（这里明确拒绝，而不是静默丢弃）。请换用支持图片输入的模型或渠道。",
    { type: "invalid_request_error", code: "image_not_supported" },
  )
}

// 余额不足：novadesk 见到 402 会把账号按「积分」休息，而不是判成渠道坏了。
// 上游那句提示常带 markdown 链接，多数 agent 按纯文本打印，这里把链接摊开。
export function outOfCreditResponse(said) {
  const upstream = String(said ?? "").trim()
  const message = upstream.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)") || "妙手余额不足"
  const help = upstream.match(/https?:\/\/[^)\s]+/)?.[0] ?? PLAN_URL
  return jsonResponse(402, message, {
    type: "insufficient_quota",
    code: "insufficient_credits",
    help_url: help,
    upstream_message: upstream,
  })
}

// 上游把「余额不足」塞进 HTTP 200 的助手文本里，或直接给 402/带这句话的错。
export const quotaGateIn = (text) => String(text ?? "").includes(QUOTA_GATE)

// ── 积分窗口（对齐官方 creditWindow / refreshAt）───────────────────────────

// nextRefreshTime 是毫秒时间戳（字符串或数字）。缺失、秒级、不是纯数字都
// 算「不知道」：窗口标 aside，不参与 Smart 路由排序，绝不拿当前时间凑数。
export function refreshAt(v) {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""
  if (!/^\d{13,}$/.test(s)) return null
  const t = new Date(Number(s))
  return Number.isNaN(t.getTime()) ? null : t
}

export function creditWindow(credit, nextRefreshTime) {
  const w = { name: "可用积分", used: 0, display: `${credit} 分剩余`, unit: "credits", limit: null, amount: Number(credit) || 0 }
  const at = refreshAt(nextRefreshTime)
  return at ? { ...w, resetsAt: at.toISOString() } : { ...w, aside: true }
}

// ── 工具调用：JSON 协议适配（官方 index.mjs 的纯函数逐字移植）──────────────
//
// 会话协议只收文本、只回文本，所以工具定义以系统指令随 prompt 一起送，
// 模型按严格 JSON 回复，再由这里解析回 OpenAI 的 tool_calls。

export function normalizeToolChoice(toolChoice) {
  if (toolChoice === undefined || toolChoice === null) return { mode: "auto" }
  if (typeof toolChoice === "string") {
    if (toolChoice === "none") return { mode: "none" }
    if (toolChoice === "required" || toolChoice === "any") return { mode: "required" }
    if (toolChoice === "auto") return { mode: "auto" }
    return { mode: "named", name: toolChoice }
  }
  if (typeof toolChoice === "object") {
    const type = toolChoice.type || "auto"
    if (type === "none") return { mode: "none" }
    if (type === "required" || type === "any") return { mode: "required" }
    if (type === "tool" || type === "function") {
      const name = toolChoice.name || toolChoice.function?.name || ""
      return name ? { mode: "named", name } : { mode: "required" }
    }
    return { mode: "auto" }
  }
  return { mode: "auto" }
}

export const isToolChoiceRequired = (toolChoice) => ["required", "named"].includes(normalizeToolChoice(toolChoice).mode)

const toolNameOf = (tool) => tool?.function?.name || tool?.name || ""
const toolParamsOf = (tool) => tool?.function?.parameters || tool?.input_schema || tool?.parameters || {}

function summarizeTool(tool) {
  const schema = toolParamsOf(tool)
  const props = schema?.properties && typeof schema.properties === "object" ? schema.properties : {}
  const required = new Set(Array.isArray(schema?.required) ? schema.required : [])
  const names = Object.keys(props).slice(0, 12)
  const params = names.length
    ? `args: ${names.map((n) => `${n}: ${props[n]?.type ?? "?"}${required.has(n) ? "*" : ""}`).join(", ")}`
    : "args: object"
  const desc = String(tool?.function?.description || tool?.description || "").replace(/\s+/g, " ").trim()
  return `- ${toolNameOf(tool) || "tool"}: ${desc ? desc.slice(0, 120) : "No description"} (${params})`
}

export function buildToolInstruction(tools, toolChoice) {
  const choice = normalizeToolChoice(toolChoice)
  const lines = [
    "You can call tools, but this API only accepts a strict JSON tool-call response.",
    "When a tool is needed, respond with JSON only and no prose.",
    "For any file, code, shell, workspace, search, read, edit, write, or project task, you MUST call tools instead of describing the change.",
    "Never claim that you changed, read, searched, or executed anything unless you returned a tool call for it.",
    "Use exactly this shape:",
    '{"tool_calls":[{"name":"ToolName","arguments":{"arg":"value"}}]}',
    "Required argument names are marked with *.",
  ]
  if (choice.mode === "required") lines.push("tool_choice=required: you MUST return a JSON tool_calls payload now. Plain text answers are forbidden.")
  else if (choice.mode === "named") lines.push(`tool_choice forces tool "${choice.name}": return JSON tool_calls that call ONLY this tool. Plain text answers are forbidden.`)
  else lines.push("Only answer normally for pure explanation or conversation tasks that do not need workspace access.")
  lines.push("Available tools:", ...tools.map(summarizeTool))
  return lines.join("\n")
}

export function forcedToolRetryMessage(toolChoice) {
  const choice = normalizeToolChoice(toolChoice)
  if (choice.mode === "named")
    return [
      "Your previous reply did not include a valid tool call.",
      `Return ONLY JSON tool_calls that invoke "${choice.name}". No markdown, no explanation.`,
      `{"tool_calls":[{"name":"${choice.name}","arguments":{...}}]}`,
    ].join("\n")
  return [
    "Your previous reply did not include a valid tool call.",
    "Return ONLY a JSON tool_calls payload now. No markdown, no explanation.",
    '{"tool_calls":[{"name":"ToolName","arguments":{"arg":"value"}}]}',
  ].join("\n")
}

const textOfContent = (content) => {
  if (typeof content === "string") return content
  return Array.isArray(content)
    ? content.map((c) => (typeof c === "string" ? c : c?.type === "text" ? c.text || "" : "")).join("")
    : ""
}

// 工具结果与 assistant 的历史 tool_calls 不能丢：官方协议里它们会被
// buildPrompt 跳过，这里改成扁平文本一起送。
export function flattenMessagesForPrompt(messages) {
  const out = []
  for (const msg of messages) {
    if (msg.role === "tool") {
      out.push({ role: "user", content: `Tool result${msg.tool_call_id ? ` for ${msg.tool_call_id}` : ""}:\n${textOfContent(msg.content)}` })
      continue
    }
    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : []
    if (calls.length) {
      const content = textOfContent(msg.content)
      const callText = calls.map((call) => {
        const name = call?.function?.name || call?.name || "tool"
        const args = call?.function?.arguments ?? call?.arguments ?? "{}"
        return `Tool call requested: ${name} ${typeof args === "string" ? args : JSON.stringify(args)}`
      }).join("\n")
      out.push({ role: msg.role || "assistant", content: content ? `${content}\n${callText}` : callText })
      continue
    }
    out.push({ role: msg.role || "user", content: textOfContent(msg.content) })
  }
  return out
}

export function messagesWithToolInstruction(messages, tools, toolChoice) {
  const instruction = buildToolInstruction(tools, toolChoice)
  return [
    { role: "system", content: instruction },
    ...flattenMessagesForPrompt(messages),
    { role: "system", content: instruction },
  ]
}

const parseJsonLoose = (text) => {
  try { return JSON.parse(text) } catch { return null }
}

// 整条回复必须是调用 JSON（裸对象或单个 fence 块）：散文里引用的示例不算。
// 未声明的工具名、工具名大小写漂移、缺必需参数的调用按官方口径处理。
export function toolCallsFromText(text, tools, toolChoice) {
  if (normalizeToolChoice(toolChoice).mode === "none") return []
  if (!Array.isArray(tools) || tools.length === 0) return []
  const raw = String(text ?? "").trim()
  if (!raw) return []
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = fenced ? fenced[1].trim() : raw
  const parsed = parseJsonLoose(candidate)
  if (!parsed || typeof parsed !== "object") return []
  let items = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.tool_calls) ? parsed.tool_calls
      : Array.isArray(parsed.tool_uses) ? parsed.tool_uses : []
  if (!items.length) {
    const bare = parsed.function?.name
      ? { name: parsed.function.name, arguments: parsed.function.arguments }
      : parsed
    if ((bare.name || bare.tool) && bare.arguments !== undefined) items = [bare]
  }
  const known = new Map(tools.map((t) => [toolNameOf(t).toLowerCase(), toolNameOf(t)]).filter(([k]) => k))
  const choice = normalizeToolChoice(toolChoice)
  const out = []
  for (const call of items) {
    const rawName = call?.name || call?.tool || call?.function?.name || ""
    const name = known.get(String(rawName).toLowerCase())
    if (!name) continue
    if (choice.mode === "named" && name !== choice.name) continue
    let args = call?.arguments ?? call?.input ?? call?.parameters ?? call?.function?.arguments ?? {}
    if (typeof args === "string") {
      const p = parseJsonLoose(args)
      args = p && typeof p === "object" ? p : { value: args }
    }
    if (!args || typeof args !== "object") args = {}
    const schema = toolParamsOf(tools.find((t) => toolNameOf(t) === name))
    const required = Array.isArray(schema?.required) ? schema.required : []
    if (required.some((k) => args[k] === undefined)) continue
    out.push({
      id: `call_${Date.now().toString(36)}_${out.length}`,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    })
  }
  return out
}

// ── SSE → 文本（工具模式需要整条回复才能解析 JSON）────────────────────────

export async function collectSSE(response) {
  const chunks = [], reasoning = []
  let error = null, usage = null, aborted = false
  const reader = response?.body?.getReader?.()
  if (!reader) return { text: "", reasoning: "", error: "上游事件流为空", usage: null, aborted }
  const dec = new TextDecoder()
  let buf = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n")
      let i
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i)
        buf = buf.slice(i + 2)
        for (const line of block.split("\n")) {
          const raw = line.startsWith("data:") ? line.slice(5).trim() : ""
          if (!raw || raw === "[DONE]") continue
          let j
          try { j = JSON.parse(raw) } catch { continue }
          if (j.error) { error = j.error.message ?? String(j.error); continue }
          const d = j.choices?.[0]?.delta ?? {}
          if (typeof d.content === "string") chunks.push(d.content)
          if (typeof d.reasoning_content === "string") reasoning.push(d.reasoning_content)
          if (j.usage) usage = j.usage
        }
      }
    }
  } catch (e) {
    if (e?.name === "AbortError" || e?.name === "TimeoutError" || /abort/i.test(String(e?.message ?? ""))) aborted = true
    error = error ?? String(e?.message ?? e)
  } finally {
    reader.cancel().catch(() => {})
  }
  return { text: chunks.join(""), reasoning: reasoning.join(""), error, usage, aborted }
}

// 工具模式的应答：非流式给 JSON，流式给一串合法的 chat.completion.chunk。
// 这里统一缓冲后发出——工具调用本来就要等完整 JSON，切不出有意义的增量。
export function toolCallsResponse({ id, created, model, text = "", reasoning = "", calls = [], stream = false }) {
  const message = {
    role: "assistant",
    content: calls.length ? null : text,
    ...(calls.length ? { tool_calls: calls } : {}),
    ...(reasoning ? { reasoning_content: reasoning } : {}),
  }
  if (!stream) {
    return new Response(JSON.stringify({
      id,
      object: "chat.completion",
      created,
      model,
      choices: [{ index: 0, message, finish_reason: calls.length ? "tool_calls" : "stop" }],
    }), { status: 200, headers: { "content-type": "application/json" } })
  }
  const enc = new TextEncoder()
  const chunk = (delta, finish = null) => enc.encode(
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
  )
  const parts = [chunk({ role: "assistant", content: "" })]
  if (calls.length) {
    calls.forEach((c, i) => parts.push(chunk({ tool_calls: [{ index: i, id: c.id, type: "function", function: c.function }] })))
    parts.push(chunk({}, "tool_calls"))
  } else {
    if (reasoning) parts.push(chunk({ reasoning_content: reasoning }))
    if (text) parts.push(chunk({ content: text }))
    parts.push(chunk({}, "stop"))
  }
  parts.push(enc.encode("data: [DONE]\n\n"))
  return new Response(new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(p)
      controller.close()
    },
  }), {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" },
  })
}

// ── 网页登录：官方客户端同款 poll-token 通道 ──────────────────────────────
//
// login-config 给登录页 → 浏览器完成登录占用 sid → 服务端对服务端每秒轮询
// poll-token?sid 直接拿 token，不监听本地端口、不受浏览器 PNA 影响。
// fetchImpl / sleep / now 可注入，离线测试不触网。
export async function webSignIn({
  passportBase = PASSPORT_BASE,
  fetchImpl = globalThis.fetch,
  pollIntervalMs = 1000,
  deadlineMs = 180_000,
  now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const state = randomUUID().replace(/-/g, "")
  const sid = randomUUID().replace(/-/g, "")
  let entry
  try {
    const res = await fetchImpl(`${passportBase}/api/gateway/passport/login-config`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    })
    const payload = await res.json().catch(() => null)
    entry = payload?.data?.loginEntryUrl
  } catch (e) {
    return { type: "failed", error: `无法连接妙手登录服务: ${e?.message ?? e}` }
  }
  if (!entry) return { type: "failed", error: "妙手登录服务未返回登录入口地址" }
  let url
  try { url = new URL(entry) } catch { return { type: "failed", error: "妙手登录入口地址无效" } }
  url.searchParams.set("state", state)
  url.searchParams.set("sid", sid)
  url.searchParams.set("redirect", "http://127.0.0.1:9/meituan-callback")

  return {
    url: url.href,
    instructions: "浏览器打开上面的妙手登录页并完成登录。登录成功后本插件会自动取到登录态（约几秒），无需手动输入；若长时间停在完成页，请回到 novadesk 重试一次。",
    method: "auto",
    callback: async () => {
      const deadline = now() + deadlineMs
      let token = ""
      while (now() < deadline) {
        await sleep(pollIntervalMs)
        try {
          const res = await fetchImpl(`${passportBase}/api/gateway/passport/poll-token?sid=${sid}`, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(5_000),
          })
          const payload = await res.json().catch(() => null)
          const t = typeof payload?.data === "string" ? payload.data.trim() : ""
          if (t) { token = t; break }
        } catch { /* 单次轮询失败跳过，与官方客户端一致 */ }
      }
      if (!token) return { type: "failed", error: "网页登录超时（3 分钟内未取到登录态），请重试" }
      let accountId = "妙手网页登录"
      let uid = ""
      try {
        const res = await fetchImpl(`${passportBase}/api/gateway/passport/current-user`, {
          headers: { Accept: "application/json", "X-Auth-Token": token },
          signal: AbortSignal.timeout(10_000),
        })
        const payload = await res.json().catch(() => null)
        const data = payload?.data
        if (data) {
          uid = String(data.userId ?? "") === "null" ? "" : String(data.userId ?? "")
          if (data.userName) accountId = data.userName
        }
      } catch { /* current-user 只补昵称/uid，失败不影响登录 */ }
      return {
        type: "success",
        refresh: "",
        access: token,
        expires: 0,
        accountId,
        name: accountId === "妙手网页登录" ? "" : accountId,
        ...(uid ? { uid } : {}),
        source: "web",
      }
    },
  }
}
