// 构建载荷表：递归扫描 payloads/（支持分类子目录）→ 生成两个产物
//
//   hangong-payloads.js   中间件 import 的载荷表（PAYLOADS + PAYLOAD_META + 常量）
//   page/payloads.js      控制台下拉用的轻量清单（id/name/字数，不含正文）
//
// 载荷 id = 相对路径去掉 .md：
//   payloads/example.md                     → example
//   payloads/workspace/team-conventions.md  → workspace/team-conventions
//   （分类子目录通常来自 sync-pack 从提示词仓库的镜像，见 scripts/sync-pack.mjs）
//
// 网关运行时是 moejs：没有 fs、没有 fetch、不能装 node_modules，只能相对 import
// 包内文件。所以载荷正文必须被内联成 JS 模块，运行时不再读文件。
//
//   node scripts/build-payloads.mjs         生成
//   node scripts/build-payloads.mjs --check 只校验，不写文件（CI 用）
//
// 本模块可被 import（loadAllFrom / buildMiddleware / buildPage / MARKER / LIMITS
// 都是导出），只有作为脚本直接运行时才写文件。
import { createHash } from "node:crypto"
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const payloadDir = join(root, "payloads")
const checkOnly = process.argv.includes("--check")

// 共享常量：中间件与页面用同一份数字，改这里就够
export const MARKER = "<!--hangong-->"
export const LIMITS = { customMaxCount: 20, customMaxChars: 200 * 1024 }

const REQUIRED = ["id", "name", "source", "license"]
const SEG_RE = /^[a-z0-9][a-z0-9._-]*$/

/** 相对路径 → posix 风格（Windows 上拼出来的是反斜杠） */
const toPosix = (p) => String(p).split("\\").join("/")

/** 递归收集目录下所有 .md（跳过任何层级的 README.md） */
function walk(dir, prefix) {
  const out = []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isFile() && e.name.toLowerCase().endsWith(".md") && e.name.toLowerCase() !== "readme.md") {
      out.push({ abs: join(dir, e.name), rel: prefix + e.name })
    } else if (e.isDirectory()) {
      out.push(...walk(join(dir, e.name), prefix + e.name + "/"))
    }
  }
  return out
}

/** 解析文件开头的 frontmatter，返回 { meta, body } */
function parse(file, raw) {
  const text = raw.replace(/^\uFEFF/, "")
  if (!text.startsWith("---")) throw new Error(`${file}: 缺少 frontmatter（文件必须以 --- 开头）`)
  const end = text.indexOf("\n---", 3)
  if (end === -1) throw new Error(`${file}: frontmatter 没有闭合的 ---`)
  const head = text.slice(3, end)
  let body = text.slice(end + 4)
  // 去掉闭合分隔线后的空行，正文从第一个非空行开始
  body = body.replace(/^[\r\n]+/, "")
  const meta = {}
  for (const line of head.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue
    const i = line.indexOf(":")
    if (i === -1) throw new Error(`${file}: frontmatter 行无法解析：${line}`)
    const key = line.slice(0, i).trim()
    const val = line.slice(i + 1).trim()
    if (!key) throw new Error(`${file}: frontmatter 行缺少键名：${line}`)
    if (Object.prototype.hasOwnProperty.call(meta, key)) throw new Error(`${file}: frontmatter 键重复：${key}`)
    meta[key] = val
  }
  return { meta, body }
}

/**
 * 递归扫描载荷目录。id 固定 = 相对路径去掉 .md（目录名就是分类，
 * 一般由 sync-pack 从提示词仓库镜像而来），id 与路径不一致直接报错。
 */
export function loadAllFrom(dir, label) {
  const files = walk(dir, "")
  const payloads = []
  const seen = new Set()
  for (const f of files) {
    const rel = toPosix(f.rel)
    const file = `${label}/${rel}`
    const { meta, body } = parse(file, readFileSync(f.abs, "utf8"))
    for (const k of REQUIRED) {
      if (!meta[k]) throw new Error(`${file}: frontmatter 缺少必填字段 "${k}"（来源与授权必须标注）`)
    }
    const pathId = rel.slice(0, -3)
    if (meta.id !== pathId) {
      throw new Error(`${file}: id "${meta.id}" 与路径不一致，应为 "${pathId}"（id = 相对路径去掉 .md）`)
    }
    for (const s of pathId.split("/")) {
      if (!SEG_RE.test(s)) {
        throw new Error(`${file}: 路径段 "${s}" 不合法，只允许小写字母数字和 . _ -`)
      }
    }
    if (seen.has(meta.id)) throw new Error(`${file}: id "${meta.id}" 与其它载荷重复`)
    seen.add(meta.id)
    if (!body.trim()) throw new Error(`${file}: 正文为空`)
    payloads.push({
      file: file,
      id: meta.id,
      name: meta.name,
      source: meta.source,
      license: meta.license,
      text: body,
      sha256: createHash("sha256").update(body, "utf8").digest("hex"),
    })
  }
  payloads.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return payloads
}

export function buildMiddleware(payloads) {
  const out = []
  out.push("// 由 scripts/build-payloads.mjs 生成 —— 不要手改。")
  out.push("// 改 payloads/**/*.md，然后 node scripts/build-payloads.mjs 重新生成。")
  out.push("")
  out.push(`export const MARKER = ${JSON.stringify(MARKER)}`)
  out.push("")
  out.push("export const LIMITS = {")
  out.push(`  customMaxCount: ${LIMITS.customMaxCount},`)
  out.push(`  customMaxChars: ${LIMITS.customMaxChars},`)
  out.push("}")
  out.push("")
  out.push(`export const PAYLOADS = [`)
  for (const p of payloads) {
    out.push("  {")
    out.push(`    id: ${JSON.stringify(p.id)},`)
    out.push(`    name: ${JSON.stringify(p.name)},`)
    out.push(`    source: ${JSON.stringify(p.source)},`)
    out.push(`    license: ${JSON.stringify(p.license)},`)
    out.push(`    sha256: ${JSON.stringify(p.sha256)},`)
    out.push(`    chars: ${p.text.length},`)
    out.push(`    file: ${JSON.stringify(p.file)},`)
    out.push(`    text: ${JSON.stringify(p.text)},`)
    out.push("  },")
  }
  out.push("]")
  out.push("")
  // 元数据表：不含正文，供校验 / 展示 / 清单使用
  out.push("export const PAYLOAD_META = {")
  for (const p of payloads) {
    out.push(`  ${JSON.stringify(p.id)}: {`)
    out.push(`    name: ${JSON.stringify(p.name)},`)
    out.push(`    source: ${JSON.stringify(p.source)},`)
    out.push(`    license: ${JSON.stringify(p.license)},`)
    out.push(`    sha256: ${JSON.stringify(p.sha256)},`)
    out.push(`    chars: ${p.text.length},`)
    out.push(`    file: ${JSON.stringify(p.file)},`)
    out.push("  },")
  }
  out.push("}")
  out.push("")
  return out.join("\n")
}

export function buildPage(payloads, pack) {
  const out = []
  out.push("// 由 scripts/build-payloads.mjs 生成 —— 不要手改。")
  out.push("// 控制台页面用的轻量载荷清单：只有 id / name / 字数，不含正文。")
  out.push("// 页面在 sandbox iframe 里，不能用 ES module，所以挂到 window 上。")
  out.push("")
  out.push(`window.HG_MARKER = ${JSON.stringify(MARKER)}`)
  out.push("")
  out.push("window.HG_LIMITS = {")
  out.push(`  customMaxCount: ${LIMITS.customMaxCount},`)
  out.push(`  customMaxChars: ${LIMITS.customMaxChars},`)
  out.push("}")
  out.push("")
  // pack.lock.json 的元数据：设置页信息区展示「载荷包来源 / 版本 / 同步时间」。
  // 没有 lock（本地纯手写载荷）时是 null，页面会显示「未携带 pack 元数据」。
  const packMeta = pack
    ? {
        source: String(pack.source || ""),
        version: String(pack.version || ""),
        syncedAt: String(pack.syncedAt || ""),
        count: payloads.length,
      }
    : null
  out.push(`window.HG_PACK = ${JSON.stringify(packMeta)}`)
  out.push("")
  out.push("window.HG_PAYLOADS = [")
  for (const p of payloads) {
    out.push(`  { id: ${JSON.stringify(p.id)}, name: ${JSON.stringify(p.name)}, chars: ${p.text.length}, source: ${JSON.stringify(p.source)}, license: ${JSON.stringify(p.license)} },`)
  }
  out.push("]")
  out.push("")
  return out.join("\n")
}

function main() {
  const payloads = loadAllFrom(payloadDir, "payloads")
  const middlewareOut = buildMiddleware(payloads)
  let pack = null
  try {
    pack = JSON.parse(readFileSync(join(root, "pack.lock.json"), "utf8"))
  } catch {
    pack = null // 没有 lock（本地纯手写载荷）——页面显示「未携带 pack 元数据」
  }
  const pageOut = buildPage(payloads, pack)

  const middlewarePath = join(root, "hangong-payloads.js")
  const pagePath = join(root, "page", "payloads.js")

  if (checkOnly) {
    const a = readFileSync(middlewarePath, "utf8")
    const b = readFileSync(pagePath, "utf8")
    if (a !== middlewareOut || b !== pageOut) {
      console.error("产物与源不一致：请运行 node scripts/build-payloads.mjs")
      process.exit(1)
    }
    console.log(`载荷表已是最新：${payloads.length} 个载荷`)
  } else {
    writeFileSync(middlewarePath, middlewareOut)
    writeFileSync(pagePath, pageOut)
    const total = payloads.reduce((n, p) => n + p.text.length, 0)
    console.log(`已生成 hangong-payloads.js / page/payloads.js：${payloads.length} 个载荷，正文合计 ${total} 字符`)
    for (const p of payloads) console.log(`  - ${p.id}  ${p.name}  ${p.text.length} 字符  sha256:${p.sha256.slice(0, 12)}…`)
  }
}

// 只有作为脚本直接运行才执行主流程；被 import（测试 / sync）时只暴露函数
const invokedAsScript =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedAsScript) main()
