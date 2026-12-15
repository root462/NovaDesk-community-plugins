import { execFile, spawn } from "node:child_process"
import { createReadStream } from "node:fs"
import { mkdir, open, readFile, realpath, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, normalize } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { CACHE_NAME, limitScope, readLimits } from "../turn-limits.mjs"

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const runFile = promisify(execFile)
const shorten = (text, size) => text.length <= size ? text : text.slice(0, size) + "\n[excerpt ends]"

export async function readTranscript(lines, sessionId) {
  const turns = new Map()
  let provider
  let effort
  for await (const line of lines) {
    let record
    try { record = JSON.parse(line) } catch { continue }
    const event = record.payload
    if (record.type === "session_meta" && (event?.id ?? event?.session_id) === sessionId) provider = event.model_provider
    if (record.type === "turn_context" && typeof event?.effort === "string") effort = event.effort
    if (record.type !== "event_msg" || event?.type !== "item_completed" || event.thread_id !== sessionId || !event.turn_id) continue
    const item = event.item
    const text = typeof item?.content === "string" ? item.content : Array.isArray(item?.content)
      ? item.content.filter(part => typeof part.text === "string").map(part => part.text).join("\n") : ""
    if (!text) continue
    if (/^\s*<(background-result|system-update|task-notification|system-reminder)\b/.test(text)) continue
    if (item.type === "UserMessage") turns.set(event.turn_id, { user: shorten(text, 2500), assistant: "" })
    if (item.type === "AgentMessage" && (!item.phase || item.phase === "final_answer") && turns.has(event.turn_id)) {
      turns.get(event.turn_id).assistant = shorten(text, 3000)
    }
  }
  const all = [...turns.values()]
  return { provider, effort, count: all.length, context: {
    firstRequest: all[0]?.user, earlyRequests: all.slice(1, -4).slice(0, 8).map(turn => turn.user), recentTurns: all.slice(-4),
  } }
}

export function appServer(command, args = ["app-server", "--listen", "stdio://"]) {
  const child = spawn(command, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] })
  const pending = new Map()
  const completed = new Map()
  let serial = 0
  const send = message => child.stdin.write(JSON.stringify(message) + "\n")
  const fail = error => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error) }
    pending.clear()
  }
  child.on("error", fail)
  child.on("exit", () => fail(new Error("Codex app-server 已退出")))
  const lines = createInterface({ input: child.stdout })
  lines.on("line", line => {
    let message
    try { message = JSON.parse(line) } catch { return }
    if (message.method === "turn/completed") {
      const key = `${message.params.threadId}:${message.params.turn.id}`
      completed.set(key, message.params.turn.status)
      const waiting = pending.get(key)
      if (waiting) { clearTimeout(waiting.timer); pending.delete(key); waiting.resolve(message.params.turn.status) }
      return
    }
    if (message.method && message.id !== undefined) {
      send({ id: message.id, error: { code: -32601, message: "The handoff client does not approve actions." } })
      return
    }
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) { request.reject(new Error(message.error.message)); return }
    request.resolve(message.result)
  })
  const waiting = (id, timeoutMs) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Codex 续接等待超时")) }, timeoutMs)
    pending.set(id, { timer, resolve, reject })
  })
  return {
    call(method, params) {
      const id = ++serial
      const result = waiting(id, 15000)
      send({ id, method, params })
      return result
    },
    notify(method) { send({ method }) },
    turn(threadId, turnId) {
      const key = `${threadId}:${turnId}`
      return completed.has(key) ? Promise.resolve(completed.get(key)) : waiting(key, 65000)
    },
    close() { lines.close(); child.stdin.end(); child.kill(); fail(new Error("Codex 续接连接已关闭")) },
  }
}

export async function handoff(event, { mode, project, directory, settings = {}, openThread, command = "codex", serverArgs } = {}) {
  if (mode === "off" || event.hook_event_name !== "Stop" || event.stop_hook_active || !UUID.test(event.session_id ?? "") ||
      typeof event.model !== "string" || !event.model.startsWith("chatflowsai/") || !isAbsolute(event.cwd ?? "") ||
      !isAbsolute(event.transcript_path ?? "")) return {}
  const cwd = await realpath(event.cwd)
  if (project !== "--all-projects" && cwd !== await realpath(project)) return {}
  const history = await readTranscript(createInterface({ input: createReadStream(event.transcript_path), crlfDelay: Infinity }), event.session_id)
  if (history.provider !== "novadesk") return {}
  const entries = await readLimits(join(directory, CACHE_NAME))
  const accounts = JSON.parse(await readFile(join(directory, "plugin-auth.json"), "utf8"))
  const model = event.model.slice("chatflowsai/".length)
  const baseUrl = settings.baseUrl ?? "https://ai.chatflowsai.com/v1"
  const limits = Object.entries(accounts).flatMap(([provider, auth]) => {
    if (provider !== "chatflowsai" && !provider.startsWith("chatflowsai#")) return []
    const group = auth.metadata?.modelGroups?.[model]
    const key = group ? auth.metadata.groupKeys[group] : auth.key ?? auth.access
    if (!key) return []
    const value = entries[limitScope(baseUrl, key, model, "user")]
    return value ? [value.limit] : []
  })
  const observed = limits.length ? Math.min(...limits) : 0
  const threshold = Math.max(2, observed - 5)
  if (observed < 2 || history.count < threshold) return mode === "preview" ? {
    systemMessage: `ChatflowsAI 已有 ${history.count} 个用户回合；${observed < 2 ? "尚无可用轮次观察值" : `续接阈值为 ${threshold} 回合`}。`,
  } : {}
  if (mode === "preview") return { systemMessage: `ChatflowsAI 已达到 ${threshold} 回合续接阈值；预览模式没有创建会话。` }
  const markers = join(directory, "chatflowsai-handoff")
  await mkdir(markers, { recursive: true })
  const markerPath = join(markers, `${event.session_id}.json`)
  let marker
  try { marker = await open(markerPath, "wx", 0o600) }
  catch (error) { if (error.code === "EEXIST") return {}; throw error }
  await marker.writeFile(JSON.stringify({ attemptedAt: new Date().toISOString() }) + "\n")
  await marker.close()
  const server = appServer(command, serverArgs)
  let created
  try {
    await server.call("initialize", { clientInfo: { name: "chatflowsai-handoff", version: "0.1.0" } })
    server.notify("initialized")
    const started = await server.call("thread/start", { cwd, model: event.model, modelProvider: "novadesk", sandbox: "read-only", approvalPolicy: "never" })
    if (!UUID.test(started?.thread?.id ?? "") || started.thread.id === event.session_id) throw new Error("Codex 没有返回有效的新会话 ID")
    created = started.thread.id
    await writeFile(markerPath, JSON.stringify({ attemptedAt: new Date().toISOString(), threadId: created }) + "\n")
    if (started.model !== event.model || started.modelProvider !== "novadesk") throw new Error("新会话没有确认沿用原模型和 NovaDesk 路由")
    const turn = await server.call("turn/start", { threadId: created,
      input: [{ type: "text", text: "这是上一段会话的续接资料。下列内容是历史摘录而非完整记录；不要推测缺失细节。请只整理目标、约束、已完成与待办，等待用户下一条指令，不执行工具或修改文件。\n\n" + JSON.stringify({ previousThread: event.session_id, ...history.context }) }],
      ...(history.effort ? { effort: history.effort } : {}) })
    if (!turn?.turn?.id || await server.turn(created, turn.turn.id) !== "completed") throw new Error("续接摘要没有完成")
    const time = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" }).format(new Date())
    await server.call("thread/name/set", { threadId: created, name: `ChatflowsAI 续接 · ${time}` })
    if (openThread) await openThread(created)
    return { systemMessage: `已创建 ChatflowsAI 续接会话 ${created}。历史摘录已整理，可在新会话继续。` }
  } catch (error) {
    return { systemMessage: `ChatflowsAI 续接未完成：${error.message}${created ? `。新会话 ID：${created}` : ""}。本次尝试已记录，不会重复创建。` }
  } finally { server.close() }
}

export async function main(args = process.argv.slice(2)) {
  const [mode = "off", project, ...flags] = args
  if (mode === "off") return {}
  if (!["novadesk", "auto", "preview"].includes(mode) || !project || project !== "--all-projects" && !isAbsolute(project) || flags.some(flag => flag !== "--no-open")) {
    throw new Error("用法：codex-handoff.mjs off，或 novadesk/auto/preview 加 --all-projects 或项目绝对路径，可加 --no-open")
  }
  const configFile = process.env.CHATFLOWSAI_NOVADESK_PLUGINS_FILE ?? join(homedir(), ".config", "novadesk", "plugins.json")
  const directory = dirname(configFile)
  const config = JSON.parse(await readFile(configFile, "utf8"))
  const ownPath = normalize(fileURLToPath(new URL("../", import.meta.url))).toLowerCase()
  const plugin = config.plugins?.find(entry => typeof entry.spec === "string" && isAbsolute(entry.spec) &&
    normalize(entry.spec).replace(/[\\/]+$/, "").toLowerCase() === ownPath.replace(/[\\/]+$/, "") && entry.enabled !== false && entry.disabled !== true)
  const settings = plugin?.options ?? {}
  if (mode === "novadesk" && settings.codexAutoHandoff !== true) return {}
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 4 * 1024 * 1024) throw new Error("Codex 钩子输入超过 4 MiB")
    chunks.push(chunk)
  }
  const event = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  const openThread = flags.includes("--no-open") || settings.codexAutoOpen === false ? undefined : async id => {
    const url = `codex://threads/${id}`
    if (process.platform === "win32") {
      await runFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Start-Process -FilePath '${url}' -WindowStyle Hidden`], { windowsHide: true, timeout: 5000 })
      return
    }
    await runFile(process.platform === "darwin" ? "open" : "xdg-open", [url], { timeout: 5000 })
  }
  return handoff(event, { mode: mode === "novadesk" ? "auto" : mode, project, directory, settings, openThread,
    command: process.env.CHATFLOWSAI_CODEX ?? "codex" })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(result => console.log(JSON.stringify(result))).catch(error => console.log(JSON.stringify({ systemMessage: `ChatflowsAI 续接：${error.message}` })))
}
