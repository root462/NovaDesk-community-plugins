#!/usr/bin/env node
// 断网直连时的备用推送通道：不走 git wire protocol，直接走 GitHub Git Data API。
//
// 为什么需要它：proot 环境里 `git push` 访问 github.com:443 常被中间网络掐断
// （GnuTLS recv / Failed to connect），而 api.github.com 走 HTTPS 正常。本脚本
// 用 blob → tree → commit → PATCH ref 四步，把本地工作树同步到远端 main。
//
// 用法：
//   GITHUB_TOKEN=xxx node scripts/push-api.mjs
//   GITHUB_TOKEN=xxx node scripts/push-api.mjs --dry-run
//   GITHUB_TOKEN=xxx node scripts/push-api.mjs --message "自定义提交信息"
//   GITHUB_TOKEN=xxx node scripts/push-api.mjs --no-verify     跳过推送前构建+校验
//   GITHUB_TOKEN=xxx node scripts/push-api.mjs --verify        在 --dry-run 下也跑构建+校验
//
// 设计要点：
//   1. 推送前默认先跑 `npm run build` 与 `npm run check`，任一失败即中止（--no-verify 可跳过）。
//      这一步把「产物不同步 / 版本戳漂移 / 尺度越界」挡在推送之前，而不是推完才发现。
//   2. 只上传与远端 blob sha 不同的文件，未变的直接复用（用 git hash-object 本地算 sha）。
//   3. 远端有、本地已删的文件 → 在 tree 里置 sha:null 删除。
//   4. base_tree 取远端 main 当前 tree，只叠加差异，保证不误删无关文件。
//   5. 默认提交信息从 package.json version + CHANGELOG 该版本段落标题生成。

import { execFileSync } from "node:child_process"
import { readFileSync, existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"))

const repoUrl = (pkg.repository && pkg.repository.url) || ""
const mm = repoUrl.match(/github\.com[/:]([^/]+)\/([^/.]+)/)
if (!mm) die(`package.json repository.url 里找不到 GitHub 仓库: ${repoUrl}`)
const [, owner, repo] = mm
const BRANCH = process.env.POXIAN_BRANCH || "main"

const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim()
if (!token) die("缺少 GITHUB_TOKEN（Operit 包环境变量，或直接注入 env）")

const argv = process.argv.slice(2)
const dryRun = argv.includes("--dry-run")
const msgIdx = argv.indexOf("--message")
const noVerify = argv.includes("--no-verify")
const forceVerify = argv.includes("--verify")
const version = pkg.version

// git 加 safe.directory，避免 /sdcard 上 dubios ownership 报错
function git(...a) {
  return execFileSync("git", ["-c", "safe.directory=*", ...a], { cwd: ROOT, encoding: "utf8" }).trim()
}
function gitZ(...a) {
  const out = execFileSync("git", ["-c", "safe.directory=*", ...a, "-z"], { cwd: ROOT, encoding: "utf8" })
  return out.split(String.fromCharCode(0)).filter(Boolean)
}

function die(msg) {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

async function api(method, url, payload, allow404 = false) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `token ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "poxian-push-api",
      ...(payload ? { "Content-Type": "application/json" } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  })
  const text = await res.text()
  if (res.status === 404 && allow404) return null
  if (!res.ok) die(`${method} ${url} → ${res.status} ${text.slice(0, 400)}`)
  return text ? JSON.parse(text) : null
}

// 本地文件清单：已跟踪 + 未跟踪但未被 .gitignore 忽略
function localFiles() {
  const tracked = gitZ("ls-files")
  const untracked = gitZ("ls-files", "--others", "--exclude-standard")
  const deleted = new Set(gitZ("ls-files", "--deleted"))
  const all = new Set([...tracked, ...untracked])
  for (const d of deleted) all.delete(d)
  return { files: [...all].sort(), deleted: [...deleted].sort() }
}

// 本地文件对应 git blob sha（GitHub blob sha 同算法：sha1("blob <len>\0"+content)）
function blobSha(rel) {
  return git("hash-object", rel)
}

function pickSection(md, v) {
  const lines = md.split(/\r?\n/)
  const head = new RegExp(`^##\\s+${v.replace(/\./g, "\\.")}(?:\\s|$)`)
  const start = lines.findIndex((l) => head.test(l))
  if (start === -1) return null
  const heading = lines[start].replace(/^##\s+/, "")
  return heading.includes("·") ? heading.split("·").slice(1).join("·").trim() : heading.trim()
}

const changelogPath = path.join(ROOT, "CHANGELOG.md")
const sectionTitle = existsSync(changelogPath) ? pickSection(readFileSync(changelogPath, "utf8"), version) : null
const defaultMessage = `${version}: ${sectionTitle || "sync working tree"}`
const commitMessage = msgIdx >= 0 && argv[msgIdx + 1] ? argv[msgIdx + 1] : defaultMessage

// 推送前校验：先 build（重生成产物 + 同步版本戳），再 check（页面一致性 + 尺度守卫）。
// build 会改工作树，故 dry-run 默认跳过；--verify 可强制在 dry-run 下也跑（会改文件）。
// 任一 command 非零退出即整体中止，绝不把「产物不同步 / 戳漂移 / 越界」推上去。
function runStep(label, npmScript) {
  process.stdout.write(`▸ verify: npm run ${npmScript} … `)
  try {
    execFileSync("npm", ["run", "-s", npmScript], { cwd: ROOT, encoding: "utf8", stdio: "pipe" })
    console.log("ok")
  } catch (e) {
    console.log("FAILED")
    const out = (e.stdout || "") + (e.stderr || "")
    die(`推送前校验失败于 \`npm run ${npmScript}\`（用 --no-verify 可跳过）：\n${out.trim().slice(-1200)}`)
  }
}

;(async () => {
  console.log(`▸ repo   ${owner}/${repo}  branch=${BRANCH}`)
  console.log(`▸ 提交信息 ${commitMessage}`)

  // 0. 推送前构建 + 校验（把问题挡在推送之前）
  const shouldVerify = !noVerify && (!dryRun || forceVerify)
  if (shouldVerify) {
    runStep("build", "build")
    runStep("check", "check")
  } else {
    console.log(`▸ 跳过推送前校验（${noVerify ? "--no-verify" : "dry-run 且未加 --verify"}）`)
  }

  // 1. 远端 main 当前 ref / tree
  const ref = await api("GET", `/repos/${owner}/${repo}/git/refs/heads/${BRANCH}`)
  const baseSha = ref.object.sha
  const baseCommit = await api("GET", `/repos/${owner}/${repo}/git/commits/${baseSha}`)
  const baseTree = baseCommit.tree.sha
  console.log(`▸ 远端 base ${baseSha.slice(0, 12)} tree ${baseTree.slice(0, 12)}`)

  // 2. 远端整棵树（递归），用于按 sha 比对与检测删除
  const remoteTree = await api("GET", `/repos/${owner}/${repo}/git/trees/${baseTree}?recursive=1`)
  const remoteMap = new Map()
  for (const e of remoteTree.tree || []) if (e.type === "blob") remoteMap.set(e.path, e.sha)

  // 3. 本地清单
  const { files, deleted } = localFiles()
  console.log(`▸ 本地文件 ${files.length} 个，已删除 ${deleted.length} 个`)

  const entries = []
  let uploaded = 0
  let reused = 0

  for (const rel of files) {
    const abs = path.join(ROOT, rel)
    if (!existsSync(abs)) continue
    const sha = blobSha(rel)
    if (remoteMap.get(rel) === sha) {
      reused++
      continue
    }
    uploaded++
    if (dryRun) {
      console.log(`  + ${rel} (${sha.slice(0, 10)})`)
      entries.push({ path: rel, mode: "100644", type: "blob", sha })
      continue
    }
    const content = readFileSync(abs).toString("base64")
    const blob = await api("POST", `/repos/${owner}/${repo}/git/blobs`, { content, encoding: "base64" })
    entries.push({ path: rel, mode: "100644", type: "blob", sha: blob.sha })
    console.log(`  ✓ ${rel} (${blob.sha.slice(0, 10)})`)
  }

  // 删除：远端存在、本地已删
  for (const rel of deleted) {
    if (remoteMap.has(rel)) {
      entries.push({ path: rel, mode: "100644", type: "blob", sha: null })
      console.log(`  − ${rel} (delete)`)
    }
  }

  console.log(`▸ 需上传 ${uploaded}，复用 ${reused}，删除 ${entries.filter((e) => e.sha === null).length}`)

  if (entries.length === 0) {
    console.log("✓ 远端已是最新，无需提交")
    return
  }
  if (dryRun) {
    console.log("✓ dry-run：以上为将要做的事，未真正写入")
    return
  }

  // 4. 建 tree → commit → 更新 ref
  const tree = await api("POST", `/repos/${owner}/${repo}/git/trees`, { base_tree: baseTree, tree: entries })
  const commit = await api("POST", `/repos/${owner}/${repo}/git/commits`, {
    message: commitMessage,
    tree: tree.sha,
    parents: [baseSha],
  })
  const upd = await api("PATCH", `/repos/${owner}/${repo}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false })
  console.log(`✓ 已推送 → ${upd.object.sha}`)
  console.log(`  https://github.com/${owner}/${repo}/commit/${commit.sha}`)
})().catch((e) => die(e && e.message ? e.message : String(e)))
