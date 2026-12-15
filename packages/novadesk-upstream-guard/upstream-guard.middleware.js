// upstream-guard.middleware.js
// novadesk 网关中间件：chat 协议的流式回复中途出现上游错误事件、
// 且已有内容流出时，把它替换成一个"被截断"的收尾块（finish_reason=length），
// 并把中断原因写进回复正文。
//
// 为什么是 length 而不是 stop：OpenAI chat 协议里只有 length 表示
// "这轮没说完、还有后续"，主流 agent（OpenCode、Cline/Roo 家族等）据此
// 自动续问；stop 会让它们当成自然结束。注意这是借用的语义：中断来自
// 上游错误，而非 max_tokens。可用 options.finish_reason 改回 stop。
//
// 注意：chat 协议的事件没有名字，故不声明 export const events。

function finishReasonOf(ctx) {
  const asked = ctx?.options?.finish_reason
  return asked === "stop" ? "stop" : "length"
}

export function onEvent(ev, ctx) {
  if (ctx.protocol !== "chat" || !ctx.stream) return ev
  if (!ev || typeof ev !== "object") return ev

  const ch = ev.choices && ev.choices[0]
  if (ch) {
    const d = ch.delta || {}
    for (const k in d) {
      if (k !== "role" && d[k] !== null && d[k] !== "") {
        ctx.state.saw = true
        break
      }
    }
    if (ch.finish_reason) ctx.state.saw = true
    return ev
  }

  // 流还 held 着（尚无内容流出）时，网关自己会 failover 或在其
  // 全部成员失败后发错误，这里不动它；只处理"内容已流出后"的错误
  if (!ev.error || !ctx.state.saw) return ev

  const e = ev.error
  const msg = typeof e === "string" ? e
    : typeof e.message === "string" && e.message ? e.message
    : JSON.stringify(e)
  const reason = finishReasonOf(ctx)
  const note = (ctx.options && ctx.options.notice) ||
    "[上游输出中断] 上游在回复中途断开，已保留已产出的内容。上游报错："
  console.log(`upstream-guard: mid-stream error after content, ending as ${reason}: ${msg.slice(0, 300)}`)
  return {
    id: ev.id || "chatcmpl-upstream-interrupted",
    object: "chat.completion.chunk",
    model: ev.model || ctx.model || "",
    choices: [{
      index: 0,
      delta: { content: `\n\n${note}${msg}` },
      finish_reason: reason,
    }],
  }
}