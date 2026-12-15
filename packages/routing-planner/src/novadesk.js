// novadesk 的三个通道，全部可注入以便单测：跑命令、读网关地址、请求网关接口。
// 插件最终跑在 novadesk 自带的 Bun 上，纯 ESM、零运行时依赖。
import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

// 跑 PATH 上的 novadesk 命令，收集 stdout；非零退出抛错并带 stderr。
// 传 input 时写入 stdin（group import - 的 JSON 从这进）；novadesk 提前退出导致的 EPIPE 不炸进程。
export const runNovaDesk = (args, { timeoutMs = 15000, input } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn("novadesk", args, { windowsHide: true })
    let out = ""
    let err = ""
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`novadesk ${args.join(" ")} 超时（${timeoutMs}ms）`))
    }, timeoutMs)
    child.stdout.on("data", (d) => (out += d))
    child.stderr.on("data", (d) => (err += d))
    child.stdin.on("error", () => {})
    if (typeof input === "string") child.stdin.write(input)
    child.stdin.end()
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(new Error(`找不到或跑不了 novadesk 命令：${e.message}`))
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`novadesk ${args.join(" ")} 退出码 ${code}：${err.trim() || out.trim()}`))
    })
  })

// 读 <配置目录>/gateway.json 里的网关地址（addr 字段）。
export const readGatewayAddr = async (directory) => {
  const doc = JSON.parse(await readFile(join(directory, "gateway.json"), "utf8"))
  if (!doc.addr) throw new Error(`gateway.json 里没有 addr`)
  return doc.addr
}

// 带超时和外部 signal 的 fetch（网关接口和调模型共用）。
const fetchJson = async (url, init, { timeoutMs, signal }) => {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs)
  const onAbort = () => ctrl.abort(signal.reason)
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason)
    else signal.addEventListener("abort", onAbort, { once: true })
  }
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json) throw new Error(`${url} 回 ${res.status}：${json ? JSON.stringify(json).slice(0, 200) : "无法解析"}`)
    return json
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener("abort", onAbort)
  }
}

// 网关 GET：带认证头，解析 JSON。
export const gatewayJson = (path, { addr, timeoutMs = 5000, signal } = {}) =>
  fetchJson(new URL(path, `http://${addr}`), { headers: { authorization: "Bearer novadesk" } }, { timeoutMs, signal })

// 调规划模型：POST /v1/chat/completions，返回解析后的响应体。
// 正文在 choices[0].message.content，可能为 null（内容落在 reasoning_content 里被截断），调用方自己判断。
export const chatCompletion = ({ addr, model, messages, maxTokens, timeoutMs = 30000, signal }) =>
  fetchJson(
    new URL("/v1/chat/completions", `http://${addr}`),
    {
      method: "POST",
      headers: { authorization: "Bearer novadesk", "content-type": "application/json" },
      body: JSON.stringify({ model, messages, ...(maxTokens ? { max_tokens: maxTokens } : {}) }),
    },
    { timeoutMs, signal },
  )
