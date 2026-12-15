// 从提示词仓库（hangong-prompt-pack）拉取载荷，镜像进 payloads/。
//
// 用法：
//   node scripts/sync-pack.mjs <git-url-或-本地路径>   首次（或换源）：记录来源并拉取
//   node scripts/sync-pack.mjs                         不带参数：拉取锁定来源的最新版（默认行为）
//   node scripts/sync-pack.mjs --prune                 额外删掉 pack 里已不存在的载荷
//
// 规则：
//   · 镜像 pack 的 categories/**/*.md → payloads/（保留分类子目录）
//   · **只增改不删除**：本地自建的载荷永远不会被 sync 清掉；--prune 也只删
//     「上次 sync 进来、这次 pack 里已不存在」的文件（按 pack.lock.json 判定）
//   · 写 pack.lock.json：来源、pack 版本、syncedAt、每份载荷的 sha256
//   · sync 完自动跑 scripts/build-payloads.mjs（重新生成载荷表）
//
// 来源的判定：路径在磁盘上存在 → 当本地目录直接读；否则当 git url，
// git clone --depth 1 到临时目录，用完即删。
//
// 本模块可被 import（syncPack 函数，测试用 fixture 目录驱动），只有作为
// 脚本直接运行时才走 main()。
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { spawnSync } from "node:child_process"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const PRUNE = process.argv.includes("--prune")
const sourceArg = process.argv.slice(2).find((a) => a && !a.startsWith("-"))

const toPosix = (p) => String(p).split("\\").join("/")

/** 递归收集目录下所有 .md（跳过 README.md），返回相对 posix 路径列表 */
function walkMd(dir, prefix) {
  const out = []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isFile() && e.name.toLowerCase().endsWith(".md") && e.name.toLowerCase() !== "readme.md") {
      out.push(prefix + e.name)
    } else if (e.isDirectory()) {
      out.push(...walkMd(join(dir, e.name), prefix + e.name + "/"))
    }
  }
  return out
}

function readLock(lockPath) {
  try {
    const lock = JSON.parse(readFileSync(lockPath, "utf8"))
    if (lock && typeof lock === "object" && typeof lock.source === "string" && lock.source) return lock
  } catch {
    /* 没有锁文件或锁文件坏了：当作从未 sync 过 */
  }
  return null
}

/** 读 pack 版本：优先 dist/manifest.json，其次 pack.json */
function packVersion(packDir) {
  try {
    const m = JSON.parse(readFileSync(join(packDir, "dist", "manifest.json"), "utf8"))
    if (m && typeof m.version === "string") return m.version
  } catch {
    /* 没有 dist 就看 pack.json */
  }
  try {
    const p = JSON.parse(readFileSync(join(packDir, "pack.json"), "utf8"))
    if (p && typeof p.version === "string") return p.version
  } catch {
    /* 没有版本信息也能继续 */
  }
  return "unknown"
}

/**
 * 把 pack 拉到本地可读的目录。本地路径原样返回；git url 克隆到临时目录，
 * 返回 { dir, cleanup }。
 */
function obtainPack(source) {
  if (existsSync(source)) {
    if (!statSync(source).isDirectory()) {
      throw new Error(`${source} 不是目录：来源应是提示词仓库的 git url 或本地目录`)
    }
    return { dir: source, cleanup: null }
  }
  const tmp = mkdtempSync(join(tmpdir(), "hangong-pack-"))
  const r = spawnSync("git", ["clone", "--depth", "1", source, tmp], { stdio: "pipe", encoding: "utf8" })
  if (r.status !== 0) {
    rmSync(tmp, { recursive: true, force: true })
    throw new Error(`git clone 失败（${source}）：${(r.stderr || r.stdout || "").trim().slice(0, 400)}`)
  }
  return { dir: tmp, cleanup: () => rmSync(tmp, { recursive: true, force: true }) }
}

/**
 * 执行一次 sync。测试可以用 opts 换掉目标目录 / 锁文件、关掉自动构建。
 *
 * opts:
 *   source    来源（git url 或本地路径）；缺省 = 命令行参数 = 锁定的来源
 *   payloadDir 镜像目标（默认 <root>/payloads）
 *   lockPath   锁文件（默认 <root>/pack.lock.json）
 *   prune      删掉 pack 里已不存在的载荷（默认 false）
 *   runBuild   sync 完自动跑 build-payloads（默认 true）
 */
export async function syncPack(opts = {}) {
  const payloadDir = opts.payloadDir || join(root, "payloads")
  const lockPath = opts.lockPath || join(root, "pack.lock.json")
  const prune = opts.prune === true
  const runBuild = opts.runBuild !== false

  const lock = readLock(lockPath)
  const source = opts.source || sourceArg || (lock ? lock.source : "")
  if (!source) {
    throw new Error("没有可用的来源：传一个 git url 或本地路径（首次 sync 必须带参数），或先 sync 一次让 pack.lock.json 记住来源")
  }

  const pack = obtainPack(source)
  try {
    const catDir = join(pack.dir, "categories")
    const files = walkMd(catDir, "")
    if (!files.length) throw new Error(`${source} 的 categories/ 下没有找到任何 .md 载荷（这是个提示词仓库吗？）`)

    const oldPayloads = (lock && lock.payloads) || {}

    // 1) 镜像：只增改不删除。内容一致（sha256 相同）就不动文件（保住 mtime）。
    //    锁里记录的 file 是相对 payloads/ 的路径（如 workspace/team-conventions.md）。
    const synced = {}
    let added = 0
    let updated = 0
    for (const rel of files) {
      const src = join(catDir, rel)
      const dst = join(payloadDir, toPosix(rel))
      const content = readFileSync(src, "utf8")
      const sha = createHash("sha256").update(content, "utf8").digest("hex")
      const id = rel.slice(0, -3)
      let same = false
      try {
        same = readFileSync(dst, "utf8") === content
      } catch {
        same = false
      }
      if (!same) {
        mkdirSync(dirname(dst), { recursive: true })
        writeFileSync(dst, content)
        if (oldPayloads[id]) updated++
        else added++
      }
      synced[id] = { file: toPosix(rel), sha256: sha }
    }

    // 2) prune：只删「上次 sync 进来、这次 pack 里已不存在」的文件。
    //    判定依据是旧锁文件里记录的 id —— 本地自建的载荷不在锁里，永远不会被删。
    //    不带 --prune 时，这些「已不在 pack」的载荷在锁里留幽灵记录（missing:true），
    //    否则一次普通 sync 就会把痕迹抹掉，之后的 --prune 无从下手。
    let pruned = []
    const ghosts = {}
    for (const id of Object.keys(oldPayloads)) {
      if (synced[id]) continue
      const file = oldPayloads[id] && oldPayloads[id].file
      if (!file) continue
      const abs = join(payloadDir, file)
      if (prune) {
        if (existsSync(abs)) {
          rmSync(abs, { force: true })
          pruned.push(id)
        }
      } else if (existsSync(abs)) {
        ghosts[id] = { file: file, sha256: oldPayloads[id].sha256, missing: true }
      }
    }

    // 3) 写锁：来源、版本、时间、每份载荷 sha256（+ 幽灵记录）
    const nextLock = {
      source: source,
      version: packVersion(pack.dir),
      syncedAt: new Date().toISOString(),
      payloads: { ...synced, ...ghosts },
    }
    writeFileSync(lockPath, JSON.stringify(nextLock, null, 2) + "\n")

    return { source, version: nextLock.version, added, updated, pruned, payloads: synced }
  } finally {
    if (pack.cleanup) pack.cleanup()
  }
}

/** sync 完自动跑载荷构建（独立子进程，stdio 直通，失败把退出码带出来） */
function runBuildScript() {
  const r = spawnSync(process.execPath, [join(root, "scripts", "build-payloads.mjs")], { stdio: "inherit" })
  return r.status === 0
}

async function main() {
  const lock = readLock(join(root, "pack.lock.json"))
  if (!sourceArg && !lock) {
    console.error("首次 sync 需要一个来源：node scripts/sync-pack.mjs <git-url-或-本地路径>")
    console.error("之后的 sync 不带参数，默认拉取锁定来源的最新版。")
    process.exit(1)
  }
  if (sourceArg && lock && lock.source !== sourceArg) {
    console.log(`来源变更：${lock.source} → ${sourceArg}（pack.lock.json 会记录新来源）`)
  }
  const r = await syncPack({ prune: PRUNE })
  console.log(
    `已从 ${r.source} 同步（pack ${r.version}）：新增 ${r.added}，更新 ${r.updated}` +
      (r.pruned.length ? `，删除 ${r.pruned.length}（--prune）` : "") +
      `，共 ${Object.keys(r.payloads).length} 份载荷`,
  )
  if (PRUNE) console.log("  本地自建载荷不受影响：--prune 只删 pack 里已不存在的同步文件")
  if (!runBuildScript()) process.exit(1)
}

// 只有作为脚本直接运行才执行主流程；被 import（测试）时只暴露 syncPack
const invokedAsScript =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedAsScript) {
  main().catch((e) => {
    console.error(String((e && e.message) || e))
    process.exit(1)
  })
}
