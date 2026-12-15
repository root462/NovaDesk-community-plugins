// 过程日志：<配置目录>/routing-planner/log.txt，追加式；超 512KB 轮转成 log.old.txt（旧档覆盖）。
// 写日志失败一律吞掉——日志永远不能打断主流程。每条前面加 ISO 时间戳。
import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises"
import { join } from "node:path"

export const logPath = (directory) => join(directory, "routing-planner", "log.txt")

export async function appendLog(directory, text) {
  const path = logPath(directory)
  try {
    const dir = join(directory, "routing-planner")
    await mkdir(dir, { recursive: true })
    try {
      if ((await stat(path)).size > 512 * 1024) {
        await rm(join(dir, "log.old.txt"), { force: true })
        await rename(path, join(dir, "log.old.txt"))
      }
    } catch {
      // 文件还没建出来（第一次写）不用轮转
    }
    await appendFile(path, `${new Date().toISOString()} ${text}\n`)
  } catch {
    // 目录建不了、盘满等：日志失败不炸流程
  }
  return path
}
