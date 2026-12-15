// 与 NovaDesk 上下文窗口区分用户输入和客户端注入文本的常见标记一致。
const CONTEXT_START = /^(?:<(?:environment_context|user_instructions|turn_aborted|user_shell_command|system-reminder)(?:>|\s)|# \S+\.md instructions for )/

export function onRequest(body, ctx) {
  if (!body || typeof body !== "object") return

  const configured = ctx && ctx.options && ctx.options.append
  if (typeof configured !== "string") return
  let append = configured.trim()
  if (append.length > 4 && append.startsWith("**") && append.endsWith("**")) {
    append = append.slice(2, -2).trim()
  }
  if (!append) return

  // Responses 的纯字符串 input 保留原有请求结构。
  if (typeof body.input === "string") {
    return isUserText(body.input) && appendTo(body, "input", append) ? body : undefined
  }

  const messages = Array.isArray(body.messages) ? body.messages : body.input
  if (!Array.isArray(messages)) return

  for (const message of messages) {
    if (!message || message.role !== "user") continue

    if (isUserText(message.content)) {
      return appendTo(message, "content", append) ? body : undefined
    } else if (Array.isArray(message.content)) {
      // 同一条消息中选最后一个用户文本块，保留上下文、图片等其他块。
      for (let i = message.content.length - 1; i >= 0; i--) {
        const part = message.content[i]
        if (part && (part.type === "text" || part.type === "input_text") && isUserText(part.text)) {
          return appendTo(part, "text", append) ? body : undefined
        }
      }
    }
  }
}

function isUserText(text) {
  if (typeof text !== "string") return false
  const start = text.trimStart()
  return start.length > 0 && !CONTEXT_START.test(start)
}

function appendTo(target, key, append) {
  const original = target[key]
  const bold = "**" + append + "**"

  // 1. 已有完整的加粗配置，立即返回。
  if (original.includes(bold)) return false

  // 2. 优先定位完整的未加粗配置。
  let start = original.indexOf(append)
  if (start < 0) {
    // 3. 完整内容未命中，才提取首句或首行，定位旧配置。
    const prefixEnd = append.search(/[。！？!?\r\n]|\.(?=\s|$)/)
    const prefix = prefixEnd < 0 ? append : append.slice(0, prefixEnd + 1).trimEnd()
    if (prefix !== append) start = original.indexOf(prefix)
  }

  if (start >= 2 && original[start - 2] === "*" && original[start - 1] === "*") {
    start -= 2
  }

  // 从当前步骤命中的位置替换到末尾；未命中则追加。
  const text = (start < 0 ? original : original.slice(0, start)).trimEnd()
  target[key] = text + " " + bold
  return true
}
