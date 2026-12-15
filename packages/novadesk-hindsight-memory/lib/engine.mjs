// 同步引擎：盯 novadesk 写下的 bridge.json，
//   · 连接/换模型 → 把 novadesk 模型换算成 hindsight 的模型 env，重建容器；
//   · 断开（bridge 失效）→ 把之前记下的原 env 恢复回去，再重建容器。
// 容器重建走 docker.mjs（rename 旧容器做备份，失败自动改回来）。
import { existsSync, readFileSync } from "node:fs"
import { containerGatewayUrl, parseBridge, validateBridge } from "./bridge.mjs"
import {
  capturePrevious,
  desiredEnv,
  diffEnv,
  envToObject,
  maskValue,
  mergeEnv,
  restorePlan,
} from "./roles.mjs"
import { emptyState, readState, writeState } from "./state-store.mjs"
import { applyEnv, inspectContainer, rollbackTo } from "./docker.mjs"

export const DEFAULT_POLL_MS = 2000
const RETRY_AFTER_MS = 120_000

export function selectionKey({ bridge, containerUrl, options, container }) {
  return JSON.stringify({
    model: bridge?.model || "",
    models: bridge?.models || [],
    gatewayUrl: bridge?.gatewayUrl || "",
    key: bridge?.gatewayKey || "",
    containerUrl,
    container,
    roles: options?.roles || {},
    embeddings: options?.embeddings || null,
    reranker: options?.reranker || null,
  })
}

export class Engine {
  constructor({
    bridgePath,
    statePath,
    backupDir,
    container = "hindsight",
    apiBase = "http://127.0.0.1:8888",
    options = {},
    pollMs = DEFAULT_POLL_MS,
    dryRun = false,
    log = () => {},
    deps = {},
  }) {
    this.bridgePath = bridgePath
    this.statePath = statePath
    this.backupDir = backupDir
    this.container = container
    this.apiBase = apiBase
    this.options = options || {}
    this.pollMs = pollMs
    this.dryRun = dryRun
    this.log = log
    this.state = readState(statePath)
    this.stopped = false
    this.applying = false
    this.lastText = null
    this.retryAt = 0
    this.deps = {
      inspect: deps.inspect || (async (name) => inspectContainer(name)),
      apply: deps.apply || ((args) => applyEnv(args)),
      rollback: deps.rollback || ((args) => rollbackTo(args)),
    }
  }

  start() {
    if (this.loopPromise) return
    this.stopped = false
    this.loopPromise = this.loop()
  }

  stop() {
    this.stopped = true
  }

  async loop() {
    while (!this.stopped) {
      try {
        await this.tick()
      } catch (err) {
        this.log("error", `同步出错：${err?.message || err}`)
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollMs))
    }
  }

  readBridgeText() {
    try {
      if (!existsSync(this.bridgePath)) return ""
      return readFileSync(this.bridgePath, "utf8")
    } catch {
      return ""
    }
  }

  async tick(now = Date.now()) {
    if (this.applying) return
    if (now < this.retryAt) return

    const text = this.readBridgeText().trim()
    const stable = text === this.lastText
    this.lastText = text

    let file = null
    if (text !== "") {
      try {
        file = JSON.parse(text)
      } catch {
        file = null
      }
    }
    const bridge = parseBridge(file)
    const problem = validateBridge(bridge)

    if (problem) {
      if (this.state.applied) await this.restore(problem)
      return
    }

    const containerUrl = containerGatewayUrl(bridge.gatewayUrl)
    const key = selectionKey({ bridge, containerUrl, options: this.options, container: this.container })
    if (this.state.applied?.key === key) return // 已经同步过
    if (!stable) return // 等文件稳定一轮再动，避免 novadesk 正写到一半

    await this.apply({ bridge, containerUrl, key })
  }

  async apply({ bridge, containerUrl, key }) {
    this.applying = true
    try {
      const info = await this.deps.inspect(this.container)
      if (!info) {
        this.log("error", `找不到容器「${this.container}」：确认 docker 在运行、容器名对吗`)
        this.retryAt = Date.now() + RETRY_AFTER_MS
        return
      }
      const current = envToObject(info.Config?.Env || [])
      const { sets, notes } = desiredEnv({
        model: bridge.model,
        gatewayUrl: containerUrl,
        gatewayKey: bridge.gatewayKey,
        options: this.options,
      })
      for (const note of notes) this.log("warn", note)
      const changes = diffEnv(current, sets)
      if (changes.length === 0) {
        this.save({ applied: { ...(this.state.applied || {}), key, at: new Date().toISOString(), model: bridge.model, changed: false } })
        this.log("info", `环境已经是 novadesk 的 ${bridge.model}，无需重建容器`)
        return
      }

      this.log(
        "info",
        `把 hindsight 的模型切到 novadesk：${bridge.model}（${changes.length} 个 env 变化），重建容器…`,
      )
      if (this.dryRun) {
        for (const change of changes) {
          this.log(
            "info",
            `[dry-run] ${change.key}: ${maskValue(change.key, change.from) ?? "∅"} → ${maskValue(change.key, change.to)}`,
          )
        }
        return
      }
      const next = mergeEnv(current, sets)
      const previous = this.state.applied?.previous && this.state.applied.changed !== false
        ? this.state.applied.previous
        : capturePrevious(current, sets)
      const result = await this.deps.apply({
        name: this.container,
        info,
        envMap: next,
        baseDir: this.backupDir,
        apiBase: this.apiBase,
        log: this.log,
      })
      if (!result.ok) {
        this.log("error", `重建容器失败：${result.error}${result.rolledBack ? "（已自动回滚）" : ""}`)
        this.save({ lastError: String(result.error || "") })
        this.retryAt = Date.now() + RETRY_AFTER_MS
        return
      }
      this.save({
        lastError: "",
        applied: {
          key,
          at: new Date().toISOString(),
          model: bridge.model,
          changed: true,
          previous,
          backup: result.backupName || "",
          apiVersion: result.health?.apiVersion || "",
        },
      })
      this.log("info", `已切到 novadesk 模型 ${bridge.model}，hindsight 已就绪`)
    } finally {
      this.applying = false
    }
  }

  async restore(reason = "") {
    this.applying = true
    try {
      const info = await this.deps.inspect(this.container)
      if (!info) {
        this.log("warn", "容器不在，暂不恢复模型配置")
        this.retryAt = Date.now() + RETRY_AFTER_MS
        return
      }
      const current = envToObject(info.Config?.Env || [])
      const { sets, deletions } = restorePlan(current, this.state.applied?.previous || {})
      const remainingDeletions = deletions.filter((k) => k in current)
      const changes = diffEnv(current, sets)
      if (changes.length === 0 && remainingDeletions.length === 0) {
        this.save({ applied: null, lastError: "" })
        this.log("info", `已断开 novadesk（${reason}），容器配置本来就是原样，无需重建`)
        return
      }
      this.log("info", `断开 novadesk（${reason}）：恢复 hindsight 原来的模型配置，重建容器…`)
      if (this.dryRun) {
        for (const change of changes) {
          this.log(
            "info",
            `[dry-run] 恢复 ${change.key}: ${maskValue(change.key, change.from) ?? "∅"} → ${maskValue(change.key, change.to)}`,
          )
        }
        for (const key of remainingDeletions) this.log("info", `[dry-run] 删除 ${key}`)
        return
      }
      const next = mergeEnv(current, sets, deletions)
      const result = await this.deps.apply({
        name: this.container,
        info,
        envMap: next,
        baseDir: this.backupDir,
        apiBase: this.apiBase,
        log: this.log,
      })
      if (!result.ok) {
        this.log("error", `恢复失败：${result.error}${result.rolledBack ? "（已自动回滚）" : ""}`)
        this.save({ lastError: String(result.error || "") })
        this.retryAt = Date.now() + RETRY_AFTER_MS
        return
      }
      this.save({ applied: null, lastError: "" })
      this.log("info", "已恢复 hindsight 原来的模型配置")
    } finally {
      this.applying = false
    }
  }

  save(patch) {
    this.state = { ...emptyState(), ...this.state, ...patch }
    try {
      writeState(this.statePath, this.state)
    } catch (err) {
      this.log("warn", `写状态文件失败：${err?.message || err}`)
    }
  }
}
