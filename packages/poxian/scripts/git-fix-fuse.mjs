#!/usr/bin/env node
// 修 FUSE 搬运导致的坏库：proot 的 --link2symlink 在 /sdcard(FUSE) 上落 pack 时，
// 会把 pack-<hash>.{pack,idx,rev} 写成 .l2s.tmp_{pack,idx,rev}_<rand>0001.0001，
// git 找不到正式文件名 → `fatal: bad object HEAD`。
//
// 本脚本做三件事：
//   1. 扫描 .git/objects/pack 下的 .l2s.tmp_* 残留，按内容识别类型（pack/idx/rev），
//      用 idx 里记录的 pack 校验和推出 pack-<hash> 正式名，重命名落地。
//   2. 清理重命名后遗留的 .l2s.* 与同名符号链接。
//   3. 跑 git verify-pack 校验；失败则报告而不是静默。
//
// 用法：
//   node scripts/git-fix-fuse.mjs            # 检测 + 修复 + 校验
//   node scripts/git-fix-fuse.mjs --dry-run  # 只报告，不动文件
//   node scripts/git-fix-fuse.mjs --repo /path/to/repo
//
// 判据（通过 = 三行全 ok）：
//   pack 文件齐全   pack-*.pack / .idx / .rev 三件套存在
//   l2s 残留为零    find .git -name '.l2s.*' 无输出
//   verify-pack ok  git verify-pack -v 末行含 ": ok"

import { execFileSync } from "node:child_process"
import { readFileSync, readdirSync, renameSync, unlinkSync, existsSync, statSync, lstatSync, mkdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { inflateSync } from "node:zlib"

const argv = process.argv.slice(2)
const dryRun = argv.includes("--dry-run")
const repoIdx = argv.indexOf("--repo")
const ROOT = repoIdx >= 0 && argv[repoIdx + 1]
  ? path.resolve(argv[repoIdx + 1])
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const PACK_DIR = path.join(ROOT, ".git", "objects", "pack")

function die(msg) {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

if (!existsSync(PACK_DIR)) die(`找不到 ${PACK_DIR}，这不是一个 git 仓库？`)

// idx v2 尾部结构：最后 40 字节 = pack sha1(20) + idx sha1(20)。
// 用 idx 里记录的 pack sha 反推正式 pack 名，比猜文件名可靠。
function packHashFromIdx(file) {
  const buf = readFileSync(file)
  if (buf.length < 40) return null
  const magic = buf.subarray(0, 4).toString("binary")
  if (magic !== "\xfftOc") return null // 只处理 v2
  return buf.subarray(buf.length - 40, buf.length - 20).toString("hex")
}

// 内容嗅探：pack 以 "PACK" 开头，idx v2 以 \xfftOc 开头，rev 是 idx 的倒排表（无魔数，靠大小与命名）。
function sniff(file) {
  const buf = readFileSync(file)
  if (buf.length >= 4 && buf.subarray(0, 4).toString("binary") === "PACK") return "pack"
  if (buf.length >= 4 && buf.subarray(0, 4).toString("binary") === "\xfftOc") return "idx"
  return "rev"
}

function listL2s() {
  return readdirSync(PACK_DIR).filter((n) => n.startsWith(".l2s."))
}

function listReal() {
  return readdirSync(PACK_DIR).filter((n) => /^pack-[0-9a-f]{40}\.(pack|idx|rev)$/.test(n))
}

console.log(`▸ repo ${ROOT}`)
console.log(`▸ pack 目录 ${PACK_DIR}`)

const l2s = listL2s()
const real = listReal()
console.log(`▸ 正式 pack 文件 ${real.length} 个，l2s 残留 ${l2s.length} 个`)

if (l2s.length === 0) {
  console.log("✓ 无 l2s 残留，无需修复")
} else {
  // 按内容分组：先找 idx（能推出 pack hash），再配对 pack / rev
  const groups = new Map() // hash -> { pack?, idx?, rev? }
  const orphans = []

  for (const name of l2s) {
    const abs = path.join(PACK_DIR, name)
    // 跳过符号链接（proot 会留下指向 .0001 的软链，真正内容在 .0001 里）
    if (lstatSync(abs).isSymbolicLink()) {
      if (!dryRun) unlinkSync(abs)
      console.log(`  − 删软链 ${name}`)
      continue
    }
    const kind = sniff(abs)
    if (kind === "idx") {
      const hash = packHashFromIdx(abs)
      if (!hash) {
        orphans.push({ name, kind, reason: "idx 不是 v2 或长度不足" })
        continue
      }
      const g = groups.get(hash) || {}
      g.idx = abs
      groups.set(hash, g)
    } else {
      orphans.push({ name, kind, abs })
    }
  }

  // pack / rev 按大小与顺序配对：同一批 l2s 通常同 hash，用 idx 的 hash 兜底
  const hashes = [...groups.keys()]
  if (hashes.length === 0 && orphans.length > 0) {
    die(`发现 ${orphans.length} 个 l2s 文件但无可用 idx，无法推出 pack 名；请人工检查 ${PACK_DIR}`)
  }

  // 若只有一个 hash，把所有非 idx 的 l2s 归到它名下
  if (hashes.length === 1) {
    const hash = hashes[0]
    const g = groups.get(hash)
    for (const o of orphans) {
      if (o.kind === "pack") g.pack = o.abs
      else if (o.kind === "rev") g.rev = o.abs
    }
  } else {
    // 多 hash 场景：按文件大小配对（pack 最大，idx 次之，rev 最小），逐个 hash 处理
    console.log(`  ! 检测到 ${hashes.length} 个 pack hash，按大小配对`)
    const packs = orphans.filter((o) => o.kind === "pack").map((o) => o.abs)
    const revs = orphans.filter((o) => o.kind === "rev").map((o) => o.abs)
    hashes.forEach((h, i) => {
      const g = groups.get(h)
      if (packs[i]) g.pack = packs[i]
      if (revs[i]) g.rev = revs[i]
    })
  }

  for (const [hash, g] of groups) {
    for (const kind of ["pack", "idx", "rev"]) {
      const src = g[kind]
      if (!src) {
        console.log(`  ! ${hash.slice(0, 12)} 缺 ${kind}`)
        continue
      }
      const dst = path.join(PACK_DIR, `pack-${hash}.${kind}`)
      if (existsSync(dst)) {
        console.log(`  = ${path.basename(dst)} 已存在，删除残留 ${path.basename(src)}`)
        if (!dryRun) unlinkSync(src)
        continue
      }
      if (dryRun) {
        console.log(`  + ${path.basename(src)} → ${path.basename(dst)}（dry-run）`)
      } else {
        renameSync(src, dst)
        console.log(`  ✓ ${path.basename(src)} → ${path.basename(dst)}`)
      }
    }
  }
}

// ===== loose 区修复（新增）=====
// 背景：proot --link2symlink 在 /sdcard(FUSE) 上落 loose 对象时，同样会写成
//   objects/<xx>/.l2s.tmp_obj_<rand>0001.0002；且可能出现「正式名文件内容哈希与文件名不符」
//   （搬运时内容错位）。旧版只扫 objects/pack，loose 区是盲区 → 假阳性 ok。
const OBJECTS_DIR = path.join(ROOT, ".git", "objects")

function sha1(buf) {
  return createHash("sha1").update(buf).digest("hex")
}

function looseDirs() {
  if (!existsSync(OBJECTS_DIR)) return []
  return readdirSync(OBJECTS_DIR).filter((n) => /^[0-9a-f]{2}$/.test(n))
}

function readObj(file) {
  const raw = readFileSync(file)
  let body
  try {
    body = inflateSync(raw)
  } catch {
    return { ok: false, reason: "NOT-ZLIB" }
  }
  const nul = body.indexOf(0)
  if (nul < 0) return { ok: false, reason: "NO-HEADER" }
  const header = body.subarray(0, nul).toString("latin1")
  return { ok: true, header, sha: sha1(body), size: raw.length }
}

console.log("▸ loose 区扫描")
const looseReport = { fixed: [], bad: [], l2sLeft: 0, okCount: 0 }

for (const sub of looseDirs()) {
  const dir = path.join(OBJECTS_DIR, sub)
  let names
  try {
    names = readdirSync(dir)
  } catch {
    continue
  }
  for (const name of names) {
    const abs = path.join(dir, name)
    let st
    try {
      st = lstatSync(abs)
    } catch {
      continue
    }
    if (st.isSymbolicLink()) {
      if (!dryRun) unlinkSync(abs)
      console.log(`  − 删 loose 软链 ${sub}/${name}`)
      continue
    }
    if (!st.isFile()) continue

    const info = readObj(abs)
    if (!info.ok) {
      looseReport.bad.push({ sub, name, reason: info.reason })
      continue
    }

    if (name.startsWith(".l2s.")) {
      // 残影：内容哈希就是它该落的正式名
      const want = info.sha
      const dst = path.join(OBJECTS_DIR, want.slice(0, 2), want.slice(2))
      if (existsSync(dst)) {
        console.log(`  = ${sub}/${name} 内容已存在于 ${want.slice(0, 12)}，删除残影`)
        if (!dryRun) unlinkSync(abs)
      } else if (dryRun) {
        console.log(`  + ${sub}/${name} → ${want.slice(0, 2)}/${want.slice(2)}（dry-run, ${info.header}）`)
      } else {
        const dstDir = path.join(OBJECTS_DIR, want.slice(0, 2))
        if (!existsSync(dstDir)) mkdirSync(dstDir, { recursive: true })
        renameSync(abs, dst)
        looseReport.fixed.push({ from: `${sub}/${name}`, to: want })
        console.log(`  ✓ ${sub}/${name} → ${want.slice(0, 2)}/${want.slice(2)}（${info.header}）`)
      }
      continue
    }

    if (!/^[0-9a-f]{38}$/.test(name)) continue
    const expect = sub + name
    if (info.sha === expect) {
      looseReport.okCount++
    } else {
      looseReport.bad.push({
        sub,
        name,
        reason: `HASH-MISMATCH actual=${info.sha.slice(0, 12)} header=${info.header}`,
      })
    }
  }
}

// 二次扫：统计剩余 l2s
for (const sub of looseDirs()) {
  const dir = path.join(OBJECTS_DIR, sub)
  try {
    looseReport.l2sLeft += readdirSync(dir).filter((n) => n.startsWith(".l2s.")).length
  } catch {}
}

console.log(`  loose 正常对象: ${looseReport.okCount}`)
console.log(`  loose 修复: ${looseReport.fixed.length}`)
console.log(`  loose 坏对象: ${looseReport.bad.length}`)
for (const b of looseReport.bad) console.log(`  ! BAD ${b.sub}/${b.name} ${b.reason}`)
console.log(`  loose l2s 残留: ${looseReport.l2sLeft}`)

// 校验
console.log("▸ 校验")
const after = listL2s()
const realAfter = listReal()
console.log(`  pack 三件套: ${realAfter.length} 个文件`)
console.log(`  l2s 残留: ${after.length}`)

let verifyOk = false
const idxFiles = realAfter.filter((n) => n.endsWith(".idx"))
if (idxFiles.length > 0) {
  try {
    const out = execFileSync(
      "git",
      ["-c", "safe.directory=*", "verify-pack", "-v", ...idxFiles.map((n) => path.join(PACK_DIR, n))],
      { cwd: ROOT, encoding: "utf8", stdio: "pipe" }
    )
    verifyOk = /: ok\s*$/.test(out.trim().split("\n").pop() || "")
    console.log(`  verify-pack: ${verifyOk ? "ok" : "FAILED"}`)
  } catch (e) {
    console.log(`  verify-pack: FAILED (${(e.stderr || e.message || "").toString().trim().slice(0, 200)})`)
  }
} else {
  console.log("  verify-pack: 跳过（无 idx）")
}

// HEAD 可解析性（三级真校验：提交对象 → 根树 → fsck 连通性）
// 旧版只跑 rev-parse --verify HEAD，提交对象存在即判 ok，
// 根树缺失（bad tree object HEAD）时仍报 ok → 假阳性。
const gitRun = (args) =>
  execFileSync("git", ["-c", "safe.directory=*", ...args], { cwd: ROOT, encoding: "utf8", stdio: "pipe" })

let headCommitOk = false
let headTreeOk = false
let fsckOk = false
let headTreeSha = ""
let fsckDetail = ""

try {
  headCommitOk = gitRun(["rev-parse", "--verify", "HEAD"]).trim().length === 40
} catch {
  headCommitOk = false
}
console.log(`  HEAD 提交对象: ${headCommitOk ? "ok" : "FAILED"}`)

if (headCommitOk) {
  try {
    headTreeSha = gitRun(["rev-parse", "--verify", "HEAD^{tree}"]).trim()
    headTreeOk = /^[0-9a-f]{40}$/.test(headTreeSha)
  } catch {
    headTreeOk = false
  }
}
console.log(`  HEAD 根树: ${headTreeOk ? `ok (${headTreeSha.slice(0, 12)})` : "FAILED (bad tree object HEAD)"}`)

if (headCommitOk) {
  try {
    const out = gitRun(["fsck", "--connectivity-only", "--no-dangling"])
    fsckOk = !/error|missing|broken/i.test(out)
    fsckDetail = out.trim().split("\n").filter(Boolean).slice(0, 5).join(" | ")
  } catch (e) {
    fsckOk = false
    fsckDetail = (e.stdout || e.stderr || e.message || "").toString().trim().split("\n").slice(0, 5).join(" | ")
  }
}
console.log(`  fsck 连通性: ${fsckOk ? "ok" : "FAILED"}${fsckOk || !fsckDetail ? "" : ` (${fsckDetail.slice(0, 160)})`}`)

const headOk = headCommitOk && headTreeOk && fsckOk

if (after.length === 0 && looseReport.l2sLeft === 0 && verifyOk && headOk) {
  console.log("✓ 修复完成，仓库可用")
} else {
  console.log("✗ 仍有问题，见上方明细")
  if (looseReport.bad.length > 0) {
    console.log(`  → loose 坏对象 ${looseReport.bad.length} 个，需从远端重新取回或 reset 对齐`)
  }
  if (!headTreeOk) {
    console.log("  → 根树缺失，本地无法自愈；执行 git fetch origin && git reset --hard origin/main 对齐远端")
  }
  process.exit(1)
}