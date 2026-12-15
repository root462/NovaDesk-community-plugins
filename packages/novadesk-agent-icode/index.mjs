// Bun side of the plugin: syncs the ticked models from novadesk's staging file
// into iCode's model profiles, and restores iCode on Disconnect.
import os from "node:os"
import path from "node:path"
import { applySelection, icodeConfigDir, restoreIcode, selectionFrom } from "./lib/icode-config.mjs"
import { readJson } from "./lib/icode-files.mjs"

const STARTED = Symbol.for("novadesk.icode-agent.adapter.v1")
const POLL_MS = 2000
const SELECTION_FILE = ".novadesk-icode-agent.json"
const STATE_FILE = ".novadesk-icode-agent-state.json"

function paths() {
  const home = os.homedir()
  return {
    selection: path.join(home, SELECTION_FILE),
    state: path.join(home, STATE_FILE),
    configDir: icodeConfigDir(),
  }
}

function start(input) {
  if (globalThis[STARTED]) return
  globalThis[STARTED] = true

  const log = (level, message) => {
    try {
      input?.client?.app?.log?.({ body: { service: "icode", level, message } })?.catch?.(() => {})
    } catch {
      // Logging must never take the host down.
    }
  }

  let lastMessage = ""
  const say = (level, message) => {
    if (message === lastMessage) return
    lastMessage = message
    log(level, message)
  }

  log("info", "icode: adapter started")

  const tick = () => {
    const p = paths()
    const picked = readJson(p.selection)
    // A file mid-write fails to parse: retry next tick instead of disconnecting.
    if (!picked.ok && !picked.missing) return
    const selection = picked.ok ? selectionFrom(picked.value) : null
    if (!selection) {
      const result = restoreIcode({ configDir: p.configDir, statePath: p.state })
      if (result.restored) {
        say("info", "iCode 已恢复连接 novadesk 前的模型配置。重开 iCode 或执行 /reload 后生效。")
      } else {
        lastMessage = ""
      }
      return
    }
    const result = applySelection({ configDir: p.configDir, statePath: p.state, selection })
    if (result.changed) {
      say(
        "info",
        `iCode 的模型列表已同步 novadesk 勾选的 ${selection.models.length} 个模型。重开 iCode 或执行 /reload 后在 iCode 的模型列表里选择 NovaDesk · 模型名。`
      )
    } else {
      lastMessage = lastMessage || "iCode 已同步到 novadesk 勾选的模型。"
    }
  }

  const loop = () => {
    try {
      tick()
    } catch (error) {
      say("error", `icode: 同步 iCode 配置失败：${error?.message ?? error}`)
    }
  }

  loop()
  setInterval(loop, POLL_MS).unref?.()
}

export default async function icodeAgent(input) {
  start(input)
  return {}
}
