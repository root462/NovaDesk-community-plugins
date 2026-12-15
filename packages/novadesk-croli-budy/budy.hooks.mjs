import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const CREDITS = "https://ds.croli.net/credits"
const PAGE = join(dirname(fileURLToPath(import.meta.url)), "page")
const FILE = join(PAGE, "tasks.js")
const EVERY = 60_000
const DONE = new Set(["claimed", "completed", "complete", "done"])

function authFiles() {
  const paths = [
    process.env.CROLI_AUTH_FILE,
    process.env.APPDATA && join(process.env.APPDATA, "croli", "auth.json"),
    join(homedir(), ".config", "croli", "auth.json"),
  ]
  return [...new Set(paths.filter(Boolean))]
}

async function accountToken() {
  for (const file of authFiles()) {
    try {
      const value = JSON.parse(await readFile(file, "utf8")).access_token
      if (typeof value === "string" && value) return value
    } catch {}
  }
  return ""
}

function taskRow(task) {
  return {
    key: task.key,
    name: task.name || task.key,
    description: task.description || "",
    status: task.status,
    progress: Number(task.progress) || 0,
    target: Number(task.target) || 0,
    credits: (task.milestones ?? []).reduce((sum, item) => sum + (Number(item?.credits) || 0), 0),
    done: DONE.has(String(task.status || "").toLowerCase()),
  }
}

async function collect() {
  const updatedAt = new Date().toISOString()
  const token = await accountToken()
  if (!token) return { updatedAt, tasks: [], error: "没有读到 Croli 登录态，任务和额度都读不到" }
  const headers = { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" }
  const get = async (path, init = {}) => {
    const response = await fetch(`${CREDITS}${path}`, { headers, redirect: "error", signal: AbortSignal.timeout(20_000), ...init })
    if (!response.ok) throw new Error(`${path} HTTP ${response.status}`)
    return await response.json()
  }
  const data = { updatedAt, user: "已登录", tasks: [] }
  const problems = []

  try {
    const home = await get("/v1/ops/home")
    data.tasks = (home.programs ?? []).flatMap((program) => (program.tasks ?? []).map(taskRow))
  } catch (error) {
    problems.push(`任务：${error.message}`)
  }

  try {
    const [code, list] = await Promise.all([
      get("/v1/invite/code", { method: "POST", body: JSON.stringify({ rotate: false }) }),
      get("/v1/invite/list?limit=1"),
    ])
    if (code.inviteCode) {
      data.invite = {
        code: code.inviteCode,
        url: `https://www.croli.net/invite/?code=${encodeURIComponent(code.inviteCode)}`,
        inviterReward: Number(code.inviterRewardCredits) || 0,
        inviteeReward: Number(code.inviteeRewardCredits) || 0,
        completedCount: Number(list.completedCount) || 0,
        totalReward: Number(list.totalRewardCredits) || 0,
      }
    }
  } catch (error) {
    problems.push(`邀请：${error.message}`)
  }

  try {
    const balance = await get("/v1/account/balance")
    data.balance = Number(balance.balance)
    if (balance.trial?.active === true) {
      data.trial = {
        used: Number(balance.trial.usedCredits) || 0,
        limit: Number(balance.trial.dailyLimitCredits) || 0,
        resetsAt: balance.trial.nextResetAt || "",
      }
    }
  } catch (error) {
    problems.push(`额度：${error.message}`)
  }

  if (problems.length) data.error = problems.join("；")
  return data
}

async function write() {
  try {
    const data = await collect()
    await mkdir(PAGE, { recursive: true })
    await writeFile(`${FILE}.tmp`, `globalThis.CroliTasks = ${JSON.stringify(data)}\n`, "utf8")
    await rename(`${FILE}.tmp`, FILE)
  } catch {}
}

export async function onRequest() {}

write()
setInterval(write, EVERY).unref?.()
