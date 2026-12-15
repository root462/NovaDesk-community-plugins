// docker 侧：读容器现状、按新 env 重建容器、失败回滚。
// 关键点：hindsight 的模型是启动时 env，没有运行时重载，所以「应用」= 用新 env 重建容器。
// 为了可回滚，流程是 rename 旧容器 → 停掉 → 用同名起新容器；失败时把旧容器改回来。
import { existsSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

const CANDIDATES = [process.env.DOCKER_BIN, "/usr/local/bin/docker", "/opt/homebrew/bin/docker", "docker"]
const KEEP_BACKUPS = 5

export function findDocker() {
  for (const p of CANDIDATES.filter(Boolean)) {
    try {
      if (p === "docker" || existsSync(p)) return p
    } catch {}
  }
  return "docker"
}

export async function docker(args, { timeoutMs = 120_000 } = {}) {
  const bin = findDocker()
  const started = Date.now()
  let proc
  try {
    proc = Bun.spawn([bin, ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore" })
  } catch (err) {
    return { ok: false, code: -1, stdout: "", stderr: String(err?.message || err), ms: 0 }
  }
  const timer = setTimeout(() => {
    try {
      proc.kill()
    } catch {}
  }, timeoutMs)
  let stdout = ""
  let stderr = ""
  try {
    ;[stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  } finally {
    clearTimeout(timer)
  }
  const code = await proc.exited
  return { ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim(), ms: Date.now() - started }
}

/** `docker inspect` 一个容器；找不到返回 null。 */
export async function inspectContainer(name) {
  const res = await docker(["inspect", name, "--format", "{{json .}}"], { timeoutMs: 30_000 })
  if (!res.ok) return null
  try {
    return JSON.parse(res.stdout)
  } catch {
    return null
  }
}

export function summarizeContainer(info) {
  if (!info) return null
  const ports = []
  for (const [containerPort, binds] of Object.entries(info.HostConfig?.PortBindings || {})) {
    for (const bind of binds || []) {
      ports.push({
        container: Number(String(containerPort).split("/")[0]),
        host: bind.HostPort || "",
        hostIp: bind.HostIp || "",
      })
    }
  }
  return {
    name: String(info.Name || "").replace(/^\//, ""),
    id: String(info.Id || "").slice(0, 12),
    image: info.Config?.Image || "",
    status: info.State?.Status || "unknown",
    running: Boolean(info.State?.Running),
    startedAt: info.State?.StartedAt || "",
    restartPolicy: info.HostConfig?.RestartPolicy?.Name || "",
    shmSize: info.HostConfig?.ShmSize || 0,
    ports,
    mounts: (info.Mounts || []).map((m) => ({
      type: m.Type,
      source: m.Name || m.Source || "",
      destination: m.Destination || "",
      rw: m.RW !== false,
    })),
  }
}

/**
 * 按现有容器（镜像/卷/端口/重启策略/shm）构造 docker run 的参数，env 用新的那份。
 * 返回的参数里含明文密钥，只在服务端使用；给页面看之前要脱敏。
 */
export function buildRunArgs(info, envMap, name) {
  const hc = info.HostConfig || {}
  const args = ["run", "-d", "--name", name]
  if (hc.RestartPolicy?.Name) args.push("--restart", hc.RestartPolicy.Name)
  if (hc.ShmSize) args.push("--shm-size", String(hc.ShmSize))
  if (hc.Init) args.push("--init")
  for (const [containerPort, binds] of Object.entries(hc.PortBindings || {})) {
    for (const bind of binds || []) {
      const port = String(containerPort).split("/")[0]
      const hostPart = bind.HostIp ? `${bind.HostIp}:` : ""
      args.push("-p", `${hostPart}${bind.HostPort}:${port}`)
    }
  }
  for (const mount of info.Mounts || []) {
    const source = mount.Type === "volume" ? mount.Name : mount.Source
    if (!source) continue
    args.push("-v", `${source}:${mount.Destination}${mount.RW === false ? ":ro" : ""}`)
  }
  const network = hc.NetworkMode
  if (network && !["default", "bridge"].includes(network)) args.push("--network", network)
  for (const key of Object.keys(envMap).sort()) {
    args.push("-e", `${key}=${envMap[key]}`)
  }
  args.push(info.Config?.Image || "")
  return args
}

/** 给页面看的命令：密钥打码。 */
export function redactArgs(args = []) {
  const out = []
  for (const arg of args) {
    if (/API_KEY=/.test(arg)) out.push(arg.replace(/=.*$/, "=***"))
    else out.push(arg)
  }
  return out
}

export function timestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0")
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
}

export async function listBackups(name) {
  const res = await docker([
    "ps",
    "-a",
    "--filter",
    `name=^/${name}-bak-`,
    "--format",
    "{{.Names}}\t{{.Status}}\t{{.CreatedAt}}",
  ])
  if (!res.ok) return []
  return res.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [backupName, status, createdAt] = line.split("\t")
      return { name: backupName, status: status || "", createdAt: createdAt || "" }
    })
    .sort((a, b) => b.name.localeCompare(a.name))
}

function backupDirOf(baseDir) {
  const dir = join(baseDir, "panel", "backups")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export function saveBackup(baseDir, payload) {
  const dir = backupDirOf(baseDir)
  const file = join(dir, `apply-${timestamp()}.json`)
  writeFileSync(file, JSON.stringify(payload, null, 2), { mode: 0o600 })
  // 只留最近 20 份
  const files = readdirSync(dir)
    .filter((f) => f.startsWith("apply-"))
    .sort()
  for (const old of files.slice(0, Math.max(0, files.length - 20))) {
    try {
      rmSync(join(dir, old))
    } catch {}
  }
  return file
}

async function pruneBackups(name) {
  const backups = await listBackups(name)
  for (const stale of backups.slice(KEEP_BACKUPS)) {
    await docker(["rm", "-f", stale.name], { timeoutMs: 60_000 })
  }
}

export async function waitHealthy(apiBase, { timeoutMs = 240_000, intervalMs = 2000 } = {}) {
  const started = Date.now()
  let lastError = ""
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${apiBase}/version`, { signal: AbortSignal.timeout(3000), cache: "no-store" })
      if (res.ok) {
        const body = await res.json().catch(() => ({}))
        return { ok: true, apiVersion: body?.api_version || "", waitedMs: Date.now() - started }
      }
      lastError = `HTTP ${res.status}`
    } catch (err) {
      lastError = String(err?.message || err)
    }
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return { ok: false, error: `等待 hindsight 就绪超时（${lastError || "无响应"}）`, waitedMs: Date.now() - started }
}

/**
 * 应用新 env：备份 → rename 旧容器 → 起新容器 → 等就绪；任何一步失败都尽量回滚。
 * @returns {{ok:boolean, steps:Array, backupName?:string, backupFile?:string, error?:string, rolledBack?:boolean, health?:object}}
 */
export async function applyEnv({ name, info, envMap, baseDir, apiBase, log = () => {} }) {
  const steps = []
  const step = (label, ok, detail = "") => {
    steps.push({ label, ok, detail })
    log(ok ? "info" : "warn", `${label}${detail ? `：${detail}` : ""}`)
  }
  if (!info) return { ok: false, steps, error: "没有找到这个容器" }

  const backupName = `${name}-bak-${timestamp()}`
  const backupFile = saveBackup(baseDir, {
    at: new Date().toISOString(),
    container: name,
    backupContainer: backupName,
    containerConfig: info,
    env: envMap,
  })
  step("备份原容器配置", true, backupFile)

  const rename = await docker(["rename", name, backupName])
  if (!rename.ok) {
    step("重命名原容器", false, rename.stderr || rename.stdout)
    return { ok: false, steps, backupName, backupFile, error: `重命名原容器失败：${rename.stderr || rename.stdout}` }
  }
  step("重命名原容器", true, backupName)

  const stop = await docker(["stop", backupName], { timeoutMs: 180_000 })
  if (!stop.ok) {
    step("停掉原容器", false, stop.stderr)
    await docker(["rename", backupName, name])
    await docker(["start", name])
    return { ok: false, steps, backupName, backupFile, error: `停掉原容器失败：${stop.stderr}`, rolledBack: true }
  }
  step("停掉原容器", true)

  const args = buildRunArgs(info, envMap, name)
  const run = await docker(args, { timeoutMs: 300_000 })
  if (!run.ok) {
    step("用新配置启动容器", false, run.stderr || run.stdout)
    const rolled = await rollbackNow({ name, backupName, apiBase, steps, step })
    return {
      ok: false,
      steps,
      backupName,
      backupFile,
      error: `启动新容器失败：${run.stderr || run.stdout}`,
      rolledBack: rolled,
    }
  }
  step("用新配置启动容器", true, run.stdout)

  const health = await waitHealthy(apiBase)
  if (!health.ok) {
    step("等待 hindsight 就绪", false, health.error)
    const rolled = await rollbackNow({ name, backupName, apiBase, steps, step })
    return { ok: false, steps, backupName, backupFile, error: health.error, rolledBack: rolled, health }
  }
  step("等待 hindsight 就绪", true, health.apiVersion ? `API ${health.apiVersion}` : "")
  await pruneBackups(name)
  return { ok: true, steps, backupName, backupFile, health }
}

async function rollbackNow({ name, backupName, apiBase, steps, step }) {
  await docker(["rm", "-f", name], { timeoutMs: 60_000 })
  const rename = await docker(["rename", backupName, name])
  if (!rename.ok) {
    step("回滚：改回原容器名", false, rename.stderr)
    return false
  }
  const start = await docker(["start", name])
  if (!start.ok) {
    step("回滚：启动原容器", false, start.stderr)
    return false
  }
  const health = await waitHealthy(apiBase, { timeoutMs: 180_000 })
  step("回滚：启动原容器", health.ok, health.ok ? "已恢复原配置" : health.error)
  return health.ok
}

/** 手动回滚到一个备份容器。 */
export async function rollbackTo({ name, backupName, apiBase }) {
  const steps = []
  const step = (label, ok, detail = "") => steps.push({ label, ok, detail })
  const info = await inspectContainer(backupName)
  if (!info) return { ok: false, steps, error: `找不到备份容器 ${backupName}` }
  const remove = await docker(["rm", "-f", name], { timeoutMs: 60_000 })
  step("删掉当前容器", true, remove.ok ? "" : remove.stderr)
  const rename = await docker(["rename", backupName, name])
  if (!rename.ok) return { ok: false, steps, error: `改回容器名失败：${rename.stderr}` }
  step("备份容器改回原名", true, name)
  const start = await docker(["start", name])
  if (!start.ok) return { ok: false, steps, error: `启动失败：${start.stderr}` }
  step("启动", true)
  const health = await waitHealthy(apiBase)
  step("等待 hindsight 就绪", health.ok, health.ok ? `API ${health.apiVersion}` : health.error)
  return { ok: health.ok, steps, error: health.ok ? undefined : health.error, health }
}
