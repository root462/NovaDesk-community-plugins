#!/usr/bin/env node
/**
 * dia-bridge doctor — 体检「本地 Dia 浏览器后台模式」是否可用，并可选复测直连通路是否仍被
 * HTTP 470 counterabuse 拦截。
 *
 *   node bin/dia-bridge-doctor.mjs                 # 只做本地检查（不联网）
 *   node bin/dia-bridge-doctor.mjs --probe-remote  # 额外探测 Dia 服务端 470 风控状态
 *   node bin/dia-bridge-doctor.mjs --json          # 机器可读
 */
import fsSync from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { runSwiftAx } from "../src/ax.mjs"
import { COUNTERABUSE_STATUS, DEFAULT_API_BASE } from "../src/dia-client.mjs"
import { createChromiumFetch, createChromiumTransport, findChromiumBinary } from "../src/chromium-fetch.mjs"
import { DEFAULT_AUTH_BASE, DEFAULT_CLIENT_VERSION, DEFAULT_USER_AGENT } from "../src/dia-auth.mjs"
import { getDefaultContextsDir } from "../src/store.mjs"

const argv = process.argv.slice(2)
const asJson = argv.includes("--json")
const probeRemote = argv.includes("--probe-remote")

const checks = []
function record(name, status, detail) {
  checks.push({ name, status, detail })
}

function findAgentServerSocket() {
  // Dia 把 socket 建在 /tmp（macOS 上是 /private/tmp），而 os.tmpdir() 指向
  // /var/folders/.../T，两者都要看。
  const dirs = [...new Set([os.tmpdir(), "/tmp", "/private/tmp"])]
  const found = []
  for (const dir of dirs) {
    try {
      for (const entry of fsSync.readdirSync(dir)) {
        if (entry.startsWith("dia-agent.server.") && entry.endsWith(".sock")) {
          const full = path.join(dir, entry)
          if (!found.includes(full)) found.push(full)
        }
      }
    } catch {
      // unreadable dir
    }
  }
  return found
}

function newestFeedback(contextsDir) {
  let best = null
  let entries = []
  try {
    entries = fsSync.readdirSync(contextsDir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const file = path.join(contextsDir, entry.name, "logs", "feedback.jsonl")
    try {
      const stat = fsSync.statSync(file)
      if (!best || stat.mtimeMs > best.mtimeMs) {
        best = { file, mtimeMs: stat.mtimeMs, size: stat.size, contextId: entry.name }
      }
    } catch {
      // context without answers yet
    }
  }
  return best
}

function processRunning(pattern) {
  const res = spawnSync("/usr/bin/pgrep", ["-f", pattern], { encoding: "utf8" })
  if (res.status !== 0) return []
  return res.stdout.split("\n").map((line) => line.trim()).filter(Boolean)
}

function findAgentServerListeners() {
  const pids = processRunning("agent-server-resources/dist/agent-server")
  if (pids.length === 0) return []
  const out = []
  for (const pid of pids) {
    const res = spawnSync("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", pid], {
      encoding: "utf8",
    })
    if (res.status !== 0 || !res.stdout) continue
    for (const line of res.stdout.split("\n").slice(1)) {
      const match = line.match(/TCP\s+(\S+)\s+\(LISTEN\)/)
      if (match) out.push(match[1])
    }
  }
  return out
}

async function localChecks() {
  record("platform", process.platform === "darwin" || process.platform === "win32" ? "ok" : "warn", process.platform)

  const diaPids = process.platform === "darwin" ? processRunning("Dia.app/Contents/MacOS/Dia") : []
  record(
    "Dia running",
    diaPids.length > 0 ? "ok" : "fail",
    diaPids.length > 0 ? `pid ${diaPids.join(", ")}` : "Dia 未运行：本地后台模式需要官方客户端在后台打开一个窗口",
  )

  if (process.platform === "darwin") {
    const script = 'import Cocoa\nimport ApplicationServices\nprint(AXIsProcessTrusted() ? "AX_TRUSTED" : "AX_DENIED")'
    try {
      const res = await runSwiftAx(script, { timeoutMs: 60_000 })
      const trusted = /AX_TRUSTED/.test(res.stdout)
      record(
        "Accessibility",
        trusted ? "ok" : "fail",
        trusted ? "AX_TRUSTED" : "AX_DENIED：系统设置 → 隐私与安全性 → 辅助功能 勾选承载 dia-bridge 的进程",
      )
    } catch (err) {
      record("Accessibility", "warn", `无法检测：${err?.message || err}`)
    }
  }

  const contextsDir = getDefaultContextsDir({ platform: process.platform })
  const hasContexts = fsSync.existsSync(contextsDir)
  record("AgentServer contexts", hasContexts ? "ok" : "warn", contextsDir)

  const feedback = hasContexts ? newestFeedback(contextsDir) : null
  record(
    "latest feedback.jsonl",
    feedback ? "ok" : "warn",
    feedback
      ? `${feedback.contextId} · ${(feedback.size / 1024).toFixed(1)}KB · ${new Date(feedback.mtimeMs).toISOString()}`
      : "还没有历史回答（先手动在 Dia 里问一句，本地后台模式才有落盘基线）",
  )

  const sockets = findAgentServerSocket()
  const listeners = findAgentServerListeners()
  const serverDetail = []
  if (sockets.length > 0) serverDetail.push(`unix socket: ${sockets.join(", ")}`)
  if (listeners.length > 0) serverDetail.push(`loopback listener: ${listeners.join(", ")}`)
  record(
    "agent-server",
    serverDetail.length > 0 ? "ok" : "info",
    serverDetail.length > 0
      ? `${serverDetail.join(" · ")}（官方传输层只接受 Dia 自己：第三方进程连接会被立即重置 / 409 Already connected，所以本地模式走官方 UI 提交 + 读取 contexts 落盘）`
      : "未发现 dia-agent.server.*.sock 或 loopback listener（Dia 可能刚启动或未打开助手窗口）",
  )
}

async function remoteChecks() {
  const headers = {
    "User-Agent": DEFAULT_USER_AGENT,
    "X-Client-Version": DEFAULT_CLIENT_VERSION,
  }
  const probeUrl = `${DEFAULT_AUTH_BASE.replace(/\/+$/, "")}/signin/method?embed_flow=true&rebrand=true`
  const probeBody = JSON.stringify({ email: "probe@example.invalid" })
  const probeInit = { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: probeBody }

  async function classify(res, label) {
    const text = await res.text().catch(() => "")
    const counterabuse = res.status === COUNTERABUSE_STATUS || /suspicious_activity|counterabuse/i.test(text)
    return { status: res.status, text, counterabuse, label }
  }

  // 1) Node 原生传输（0.3.7 用的那条路）
  let nodeResult = null
  try {
    nodeResult = await classify(await fetch(probeUrl, { ...probeInit, signal: AbortSignal.timeout(20_000) }), "node")
    record(
      "node transport (auth route)",
      nodeResult.counterabuse ? "fail" : "ok",
      nodeResult.counterabuse
        ? `POST /signin/method → ${nodeResult.status} counterabuse（Node TLS/HTTP2 指纹被识别）`
        : `POST /signin/method → ${nodeResult.status}`,
    )
  } catch (err) {
    record("node transport (auth route)", "warn", `${err?.message || err}`)
  }

  // 2) Chromium 传输（同一请求，换网络栈）
  const bin = findChromiumBinary()
  if (!bin) {
    record("chromium transport", "info", "未安装 Chrome / Chromium / Edge，跳过指纹对照（可用 DIA_CHROMIUM_BIN 指定）")
  } else {
    const doctorProfile = path.join(os.tmpdir(), `dia-bridge-doctor-chromium-${process.pid}-${Date.now()}`)
    const transport = createChromiumTransport({ profileDir: doctorProfile, idleTimeoutMs: 0 })
    try {
      const chromiumFetch = createChromiumFetch({ transport })
      const chromiumResult = await classify(await chromiumFetch(probeUrl, probeInit), "chromium")
      record(
        "chromium transport (auth route)",
        chromiumResult.counterabuse ? "fail" : "ok",
        chromiumResult.counterabuse
          ? `同一请求从 Chromium 发出仍是 ${chromiumResult.status} counterabuse（服务端判定不止指纹）`
          : `同一请求从 Chromium 发出 → ${chromiumResult.status}（指纹层已通过）`,
      )
      if (nodeResult?.counterabuse && !chromiumResult.counterabuse) {
        record(
          "470 判定",
          "ok",
          "已确认：470 只看传输层指纹，直连把最后一跳交给 Chromium 即可恢复",
        )
      }

      const chatUrl = DEFAULT_API_BASE
      const chat = await classify(
        await chromiumFetch(chatUrl, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 8, messages: [{ role: "user", content: "ping" }] }),
        }),
        "chromium-chat",
      )
      record(
        "chromium transport (chat route)",
        chat.counterabuse ? "fail" : "ok",
        chat.counterabuse
          ? `POST /claude/messages → ${chat.status} counterabuse`
          : `POST /claude/messages → ${chat.status}（未登录时 401 正常，说明未被反滥用拦截）`,
      )
    } catch (err) {
      record("chromium transport", "warn", `${err?.message || err}`)
    } finally {
      transport.shutdown({ force: true })
      fsSync.rmSync(doctorProfile, { recursive: true, force: true })
    }
  }

  // 3) 账号路由（refreshToken）走 Node，用于确认凭据端点是否单独被挡
  try {
    const res = await fetch(`${DEFAULT_AUTH_BASE.replace(/\/+$/, "")}/signin/refreshToken`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "doctor-probe-invalid-token" }),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await res.text()
    const counterabuse = res.status === COUNTERABUSE_STATUS || /suspicious_activity|counterabuse/i.test(text)
    record(
      "account routes (node)",
      counterabuse ? "warn" : "ok",
      counterabuse ? `refreshToken → ${res.status} counterabuse` : `refreshToken → ${res.status}（401/4xx 属正常）`,
    )
  } catch (err) {
    record("account routes (node)", "warn", `${err?.message || err}`)
  }
}

function verdict() {
  const failed = checks.filter((c) => c.status === "fail")
  const localOk = !failed.some((c) => ["Dia running", "Accessibility"].includes(c.name))
  const nodeBlocked = checks.some((c) => /node transport/.test(c.name) && c.status === "fail")
  const chromiumOk = checks.some((c) => /chromium transport \(auth route\)/.test(c.name) && c.status === "ok")
  const chromiumBlocked = checks.some((c) => /chromium transport \(chat route\)/.test(c.name) && c.status === "fail")
  return { localOk, nodeBlocked, chromiumOk, chromiumBlocked, failed: failed.map((c) => c.name) }
}

const ICON = { ok: "✔", warn: "!", fail: "✖", info: "·" }

async function main() {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("用法: node bin/dia-bridge-doctor.mjs [--probe-remote] [--json]")
    return
  }
  await localChecks()
  if (probeRemote) await remoteChecks()

  const summary = verdict()
  if (asJson) {
    console.log(JSON.stringify({ checks, summary }, null, 2))
    process.exitCode = summary.localOk ? 0 : 1
    return
  }

  console.log("dia-bridge doctor")
  console.log(`  mode: ${probeRemote ? "local + remote" : "local only (加 --probe-remote 复测 470)"}`)
  console.log("")
  for (const check of checks) {
    console.log(`  ${ICON[check.status] || "?"} ${check.name}: ${check.detail}`)
  }
  console.log("")
  console.log(
    summary.localOk
      ? "本地 Dia 浏览器后台模式: 可用（provider api key 填 local，或开启 local_browser 选项）"
      : `本地 Dia 浏览器后台模式: 不可用（${summary.failed.join(", ")}）`,
  )
  if (probeRemote) {
    if (summary.chromiumOk && summary.nodeBlocked) {
      console.log("直连通路: 恢复可用 —— Node 被 470，同一请求走 Chromium 通过；provider 默认 direct_transport=auto 即走这条路")
    } else if (summary.chromiumBlocked) {
      console.log("直连通路: 连 Chromium 也被 470 —— 服务端判定升级了，改用本地 Dia 浏览器后台模式（API Key 填 local）")
    } else if (summary.nodeBlocked) {
      console.log("直连通路: Node 被 470，Chromium 未验证（装 Chrome 或指定 DIA_CHROMIUM_BIN 再测）")
    } else {
      console.log("直连通路: 未观察到 470（两条传输层都通）")
    }
    console.log("兜底: local_browser_fallback 默认开，任何 470 都会自动改走本机 Dia 客户端")
  }
  process.exitCode = summary.localOk ? 0 : 1
}

main().catch((err) => {
  console.error(`doctor failed: ${err?.stack || err}`)
  process.exitCode = 1
})
