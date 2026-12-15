// Today AI · 设备侧工具（device tools）
//
// 服务端只把工具调用派发给「connector 类型」的设备：
//   clientType ∈ { linux-connector, macos-connector, windows-connector }
// 普通 web-dashboard 设备即使 PUT 了工具目录，服务端也不会下发 invocation.request
// （实测 2026-12-06：web 设备 PUT 200 但 0 帧；linux-connector 设备立刻收到）。
//
// 流程：
//   ① POST /registry/devices           注册一台 linux-connector 设备（每账号一次，落盘复用）
//   ② PUT  /registry/devices/{id}/tools 上报工具目录（capabilityId + inputSchema）
//   ③ WS 上收到 invocation.request      → invocation.ack → 交给 agent 执行
//   ④ agent 回传结果                    → invocation.result → 同一条 run 继续
//
// 这里只管 ①②④ 和挂起表；③ 在 stream.mjs 的收帧循环里。

import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { API_BASE, APP_VERSION, CLIENT_PLATFORM } from "./constants.mjs"

const CONNECTOR_CLIENT_TYPE = "linux-connector"
const CONNECTOR_PLATFORM = "linux"
const EXECUTOR_TYPE = "device_node"

/** OpenAI tools[] → Today 工具目录条目 */
export function toToolCatalog(tools) {
  const entries = []
  for (const tool of Array.isArray(tools) ? tools : []) {
    const fn = tool?.type === "function" ? tool.function : tool?.function ?? tool
    const name = typeof fn?.name === "string" ? fn.name.trim() : ""
    if (!name) continue
    entries.push({
      capabilityId: name,
      description: typeof fn.description === "string" ? fn.description : "",
      enabled: true,
      executorType: EXECUTOR_TYPE,
      inputSchema:
        fn.parameters && typeof fn.parameters === "object"
          ? fn.parameters
          : { type: "object", properties: {}, additionalProperties: false },
      riskLevel: "low",
      version: "1.0.0",
    })
  }
  return entries
}

function dataDir() {
  return process.env.PROXY_DATA_DIR || ""
}

function deviceFile() {
  const dir = dataDir()
  return dir ? join(dir, "connector-device.json") : ""
}

function headers(token, deviceId) {
  return {
    accept: "application/json",
    "content-type": "application/json",
    "accept-language": "zh-CN,zh;q=0.9",
    "x-app-version": APP_VERSION,
    "x-client-platform": CLIENT_PLATFORM,
    "x-device-id": deviceId,
    "x-timezone": "Asia/Shanghai",
    "user-agent": "TodayDesktop/1.24.0 (web)",
    authorization: `Bearer ${token}`,
  }
}

/** token → connector 设备 id（进程内缓存；落盘跨重启复用，避免每次造新设备） */
const connectorDevices = new Map()
const registering = new Map()

function readSaved(token) {
  const file = deviceFile()
  if (!file) return ""
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"))
    const key = createHash("sha256").update(token).digest("hex").slice(0, 16)
    return saved?.[key]?.deviceId ?? ""
  } catch {
    return ""
  }
}

function saveDevice(token, deviceId, machineId) {
  const file = deviceFile()
  if (!file) return
  try {
    const key = createHash("sha256").update(token).digest("hex").slice(0, 16)
    let saved = {}
    try {
      saved = JSON.parse(readFileSync(file, "utf8")) ?? {}
    } catch {
      saved = {}
    }
    saved[key] = { deviceId, machineId, savedAt: new Date().toISOString() }
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(saved, null, 2), { mode: 0o600 })
  } catch {
    // 存不下就每次重启重新注册一台，不影响功能
  }
}

/**
 * 确保有一台 connector 类型的设备可用。
 *
 * @returns {Promise<string>} 设备 id
 */
export async function ensureConnectorDevice({ token, log = () => {} }) {
  const hit = connectorDevices.get(token)
  if (hit) return hit
  const pending = registering.get(token)
  if (pending) return await pending

  const task = (async () => {
    const saved = readSaved(token)
    if (saved) {
      connectorDevices.set(token, saved)
      return saved
    }
    const machineId = `web_${crypto.randomUUID()}`
    const response = await fetch(`${API_BASE}/registry/devices`, {
      method: "POST",
      headers: headers(token, machineId),
      body: JSON.stringify({
        name: "Today Desktop",
        clientPlatform: CONNECTOR_PLATFORM,
        clientType: CONNECTOR_CLIENT_TYPE,
        platform: CONNECTOR_PLATFORM,
        version: APP_VERSION,
        notificationEnabled: false,
        clientMachineId: machineId,
      }),
    })
    if (!response.ok) throw new Error(`注册 connector 设备失败：HTTP ${response.status}`)
    const payload = await response.json()
    const deviceId = payload?.device?.id
    if (typeof deviceId !== "string" || !deviceId) throw new Error("注册响应里没有 device.id")
    connectorDevices.set(token, deviceId)
    saveDevice(token, deviceId, machineId)
    log(`已注册 connector 设备 ${deviceId}`, "debug")
    return deviceId
  })()

  registering.set(token, task)
  try {
    return await task
  } finally {
    registering.delete(token)
  }
}

/** token+设备 → 上次上报的工具目录哈希 */
const catalogHashes = new Map()

/**
 * 上报工具目录；同一份目录只 PUT 一次。
 *
 * @returns {Promise<boolean>} 是否真的发了请求
 */
export async function syncToolCatalog({ token, deviceId, entries, signal, log = () => {} }) {
  if (!entries?.length) return false
  const key = `${token}\n${deviceId}`
  const body = JSON.stringify({
    tools: entries,
    connectorSnapshot: {
      connectors: entries.map((entry) => ({ connectorId: entry.capabilityId, granted: true })),
      timestamp: new Date().toISOString(),
    },
  })
  const hash = createHash("sha256").update(body).digest("hex")
  // connectorSnapshot 带 timestamp，所以只对 tools 部分取哈希去重
  const toolsHash = createHash("sha256").update(JSON.stringify(entries)).digest("hex")
  if (catalogHashes.get(key) === toolsHash) return false
  const response = await fetch(`${API_BASE}/registry/devices/${encodeURIComponent(deviceId)}/tools`, {
    method: "PUT",
    headers: headers(token, deviceId),
    body,
    signal,
  })
  if (!response.ok) {
    log(`工具目录上报失败：HTTP ${response.status}`, "warning")
    return false
  }
  catalogHashes.set(key, toolsHash)
  log(`已上报 ${entries.length} 个工具（${hash.slice(0, 8)}）`, "debug")
  return true
}

// ── 挂起中的 run：等 agent 把工具结果拿回来 ──────────────────────────

/** sessionKey → run，以及 toolCallId → run（后者更可靠：novadesk 不保证转发会话头） */
const pendingBySession = new Map()
const pendingByToolCall = new Map()

export function rememberPendingRun(sessionKey, run) {
  if (sessionKey) pendingBySession.set(sessionKey, run)
  if (run?.toolCallId) pendingByToolCall.set(run.toolCallId, run)
}

/**
 * 取回挂起的 run。
 *
 * 优先按 tool_call_id 找 —— agent 回传的工具消息里一定带着它，
 * 而会话头 novadesk 不一定转发。
 */
export function takePendingRun({ sessionKey = "", toolCallId = "" } = {}) {
  if (toolCallId) return pendingByToolCall.get(toolCallId) ?? null
  if (sessionKey) return pendingBySession.get(sessionKey) ?? null
  return null
}

export function forgetPendingRun(run) {
  if (!run) return
  if (run.sessionKey) pendingBySession.delete(run.sessionKey)
  if (run.toolCallId) pendingByToolCall.delete(run.toolCallId)
}

/** 最后一条 role:"tool" 的消息（agent 回传的工具结果） */
export function lastToolMessage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "tool") return messages[i]
  }
  return null
}
