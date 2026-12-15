// 测试临时目录解析：挑一个**真能 mkdtemp** 的基目录，而不是盲信 os.tmpdir()。
//
// ── 为什么需要这一层 ──────────────────────────────────────────────
// test/hooks.test.mjs 有 4 个用例要落真实文件（payload 读取 + 改文件即生效、
// BOM/CRLF/frontmatter、白名单内外、空白名单），全部走
// `mkdtemp(join(tmpdir(), "poxian-"))`。在 Operit / 容器 / 锁死 tmpfs 的环境里
// os.tmpdir() 返回 /tmp 但 mkdtemp 直接 EACCES（实测 v24.23.0 + Android）：
//
//   FAIL /tmp               EACCES
//   FAIL /data/local/tmp    EACCES
//   OK   <repo>/test/.tmp   （sdcardfs，应用自己可写）
//
// 于是同一份代码在开发机上 197/197、在手机上 193/197，4 个红叉跟被测逻辑毫无关系。
// 这层只做一件事：第一次调用时按候选顺序实测一次可写性，之后复用结论。
//
// ── 为什么放在 scripts/ 而不是 test/ ──────────────────────────────
// node 的测试发现规则把 **test/ 目录下任何 .js/.mjs/.cjs 都当测试文件**，
// 裸 `node --test` 会把这个 helper 也算进去（实测计数 197 → 198）。
// 它没有 test() 调用，被当成空测试文件跑一遍是纯噪音。
//
// ── 候选顺序 ──────────────────────────────────────────────────────
//   1. POXIAN_TEST_TMP     显式覆盖（CI 里指到 ramdisk）
//   2. os.tmpdir()         正常环境，最标准
//   3. <repo>/test/.tmp    仓库内兜底，已进 .gitignore
//
// 探针用「建完立刻删」，不在候选目录留垃圾。全不可写属于环境故障，
// 直接抛错并列出试过的路径 —— 不是测试失败，不该伪装成红叉。

import { mkdtemp, mkdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

// 本文件在 <repo>/scripts/ 下，所以上一级是仓库根。
const REPO = fileURLToPath(new URL("../", import.meta.url))
const FALLBACK = join(REPO, "test", ".tmp")

let basePromise = null

async function usable(dir) {
  try {
    await mkdir(dir, { recursive: true })
    const p = await mkdtemp(join(dir, "probe-"))
    await rm(p, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

async function resolveBase() {
  const cands = []
  const env = (process.env.POXIAN_TEST_TMP || "").trim()
  if (env) cands.push(env)
  cands.push(tmpdir(), FALLBACK)

  for (const dir of cands) {
    if (await usable(dir)) return dir
  }
  throw new Error(
    "no writable temp dir for tests; tried: " + cands.join(", ") +
      " (set POXIAN_TEST_TMP to override)",
  )
}

export function tmpBase() {
  if (!basePromise) basePromise = resolveBase()
  return basePromise
}

// 测试里唯一该用的入口：语义等同 mkdtemp(join(tmpdir(), prefix))。
export async function mkTmp(prefix = "poxian-") {
  return mkdtemp(join(await tmpBase(), prefix))
}

export const REPO_ROOT = REPO