// 设置：<配置目录>/routing-planner/settings.json。文件不存在或解析失败用默认值，不抛。
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

// 不预置规划模型：用户第一次在插件页面上选，选了存进 settings.json。
const DEFAULTS = { planner: "", notes: [] }
const settingsPath = (directory) => join(directory, "routing-planner", "settings.json")

const normalize = (doc) => ({
  planner: typeof doc?.planner === "string" && doc.planner !== "" ? doc.planner : DEFAULTS.planner,
  notes: Array.isArray(doc?.notes) ? doc.notes : [],
})

export async function readSettings(directory) {
  try {
    return normalize(JSON.parse(await readFile(settingsPath(directory), "utf8")))
  } catch {
    return { ...DEFAULTS, notes: [] }
  }
}

// 合并 patch 后写回，返回写进去的设置。
export async function writeSettings(directory, patch = {}) {
  const next = normalize({ ...(await readSettings(directory)), ...patch })
  await mkdir(join(directory, "routing-planner"), { recursive: true })
  await writeFile(settingsPath(directory), JSON.stringify(next, null, 2), "utf8")
  return next
}
