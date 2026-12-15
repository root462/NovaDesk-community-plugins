// novadesk-hindsight-memory
//
// 把后端的 hindsight 记忆库（Docker 容器）当作 novadesk 的一个 Agent：
//   · novadesk 的 Agents 页负责给这个 Agent 选模型、连接/断开；
//   · 这里（插件宿主进程）盯 novadesk 写下的 bridge.json，把选择换算成 hindsight 的
//     模型环境变量，用新 env 重建容器；断开时把原来的 env 恢复回去。
//
// 为什么必须重建容器：hindsight 的模型是启动时读的环境变量，没有运行时重载接口。
import { mkdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { Engine } from "./lib/engine.mjs"

const HOST_KEY = Symbol.for("novadesk.hindsight.memory.host.v1")
const EXIT_HOOK_KEY = Symbol.for("novadesk.hindsight.memory.exit.v1")

const DEFAULT_ROOT = join(homedir(), ".novadesk-agent", "hindsight-memory")

function readOptionsFile(root) {
  try {
    return JSON.parse(readFileSync(join(root, "options.json"), "utf8"))
  } catch {
    return null
  }
}

function makeLogger(input) {
  const client = input?.client
  return (level, message) => {
    try {
      client?.app?.log?.({ body: { service: "hindsight-memory", level, message } })
    } catch {}
    const sink = level === "error" ? console.error : console.error
    sink(`[hindsight-memory] ${message}`)
  }
}

function startEngine(input = {}) {
  globalThis[HOST_KEY]?.engine?.stop()

  const root = DEFAULT_ROOT
  // novadesk 用「目录存在且非空」判断 connect-only Agent 是否已装好，所以先建目录
  mkdirSync(root, { recursive: true, mode: 0o700 })

  const fileOptions = readOptionsFile(root) || {}
  const options = { ...fileOptions, ...(input?.novadesk?.options || {}) }
  const log = makeLogger(input)

  const engine = new Engine({
    bridgePath: process.env.NOVADESK_HINDSIGHT_BRIDGE || join(root, "bridge.json"),
    statePath: join(root, "state.json"),
    backupDir: root,
    container: String(options.container || "hindsight"),
    apiBase: String(options.hindsightUrl || "http://127.0.0.1:8888"),
    options,
    pollMs: Number(options.pollMs) > 0 ? Number(options.pollMs) : 2000,
    dryRun: options.dryRun === true,
    log,
  })
  globalThis[HOST_KEY] = { engine }
  engine.start()

  if (!globalThis[EXIT_HOOK_KEY]) {
    globalThis[EXIT_HOOK_KEY] = true
    process.once("exit", () => globalThis[HOST_KEY]?.engine?.stop())
  }
  return {}
}

export default async function startHindsightMemory(input) {
  return startEngine(input)
}

// novadesk 可能只 import 入口而不调用默认导出：稍后自己起来，保证 bridge 一直有人盯
setTimeout(() => {
  if (globalThis[HOST_KEY]) return
  startEngine({}).catch?.((err) => console.error(`[hindsight-memory] host error: ${String(err?.message || err)}`))
}, 0)

export const _internal = {
  engine: () => globalThis[HOST_KEY]?.engine,
}
