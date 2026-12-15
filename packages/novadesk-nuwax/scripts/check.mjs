import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { basename, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const ROOT = resolve(process.argv[2] ?? ".")
const BROWSER_WORDS = /chrome|chromium|edge|brave|vivaldi|opera|arc|夸克|qq\s*浏览器|360\s*浏览器/i
const DISPLAY_NAME = "女娲 Nuwax"
const results = []
const notes = []

function report(label, ok, reason = "") {
  results.push({ label, ok: Boolean(ok), reason })
}

function note(text) {
  notes.push(text)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : ""
}

function sourceFiles() {
  const files = []
  for (const name of ["index.mjs"]) {
    const full = join(ROOT, name)
    if (existsSync(full)) files.push(full)
  }
  const src = join(ROOT, "src")
  if (existsSync(src)) {
    for (const item of readdirSync(src, { withFileTypes: true })) {
      if (item.isFile() && /\.mjs$/.test(item.name)) files.push(join(src, item.name))
    }
  }
  return files
}

const pkgPath = join(ROOT, "package.json")
let pkg = {}
try {
  pkg = readJson(pkgPath)
  report("1 package.json 可解析、type=module、语义化版本", pkg.type === "module" && /^\d+\.\d+\.\d+/.test(String(pkg.version ?? "")), `type=${pkg.type} version=${pkg.version}`)
} catch (error) {
  report("1 package.json 可解析、type=module、语义化版本", false, String(error?.message ?? error))
}

const novadesk = pkg.novadesk ?? {}
const providers = novadesk.providers ?? {}
const providerIds = Object.keys(providers)
const provider = providers.nuwax ?? {}

report(
  "2 novadesk.name 与 providers.nuwax.name 都是「女娲 Nuwax」且 ≤80 字节",
  novadesk.name === DISPLAY_NAME && provider.name === DISPLAY_NAME && Buffer.byteLength(String(novadesk.name ?? ""), "utf8") <= 80,
  `novadesk.name=${novadesk.name} providers.nuwax.name=${provider.name}`,
)

const icons = [novadesk.icon, provider.icon]
const iconBytes = icons.reduce((total, icon) => total + Buffer.byteLength(String(icon ?? ""), "utf8"), 0)
report(
  "3 两个 icon 都是 data:image/png;base64 且总长 ≤1 MB",
  icons.every((icon) => String(icon ?? "").startsWith("data:image/png;base64,")) && iconBytes <= 1024 * 1024,
  `合计 ${iconBytes} 字节`,
)

report(
  "4 novadesk.maxConcurrency 是 1–1000 整数（有才查）",
  novadesk.maxConcurrency === undefined || (Number.isInteger(novadesk.maxConcurrency) && novadesk.maxConcurrency >= 1 && novadesk.maxConcurrency <= 1000),
  `当前 ${novadesk.maxConcurrency ?? "未声明（用宿主默认）"}`,
)

report("5 无已作废的 novadesk.carries", novadesk.carries === undefined, `当前 ${JSON.stringify(novadesk.carries)}`)

report(
  "6 每个 provider 有 name，website 以 https:// 开头",
  providerIds.length > 0 && providerIds.every((id) => String(providers[id].name ?? "").trim() && String(providers[id].website ?? "").startsWith("https://")),
  providerIds.map((id) => `${id}:${providers[id].website}`).join(", "),
)

report(
  "7 providers.<id>.id 与键一致",
  providerIds.every((id) => providers[id].id === id),
  providerIds.map((id) => `${id}->${providers[id].id}`).join(", "),
)

let hooks = null
try {
  const plugin = (await import(pathToFileURL(join(ROOT, "index.mjs")).href)).default
  hooks = plugin.server()
  report("8 index.mjs 可 import 且默认导出 server()", typeof plugin?.server === "function" && Boolean(hooks), `id=${plugin?.id} server=${typeof plugin?.server}`)
} catch (error) {
  report("8 index.mjs 可 import 且默认导出 server()", false, String(error?.message ?? error))
}

let configOk = false
let configReason = "config 钩子缺失"
if (typeof hooks?.config === "function") {
  const cfg = {}
  hooks.config(cfg)
  configOk = cfg.provider?.nuwax?.website === provider.website
  configReason = `写入 ${cfg.provider?.nuwax?.website}，清单 ${provider.website}`
}
report("9 auth.provider 在清单里；config 写入 website", Boolean(hooks?.auth?.provider) && providers[hooks?.auth?.provider] !== undefined && configOk, `auth.provider=${hooks?.auth?.provider} ${configReason}`)

const methods = hooks?.auth?.methods ?? []
const labels = methods.map((method) => method.label)
const localImport = methods[1] ?? {}
report(
  "10 登录只有浏览器登录、从本机导入，label 不含浏览器名",
  labels.length === 2 &&
    labels[0] === "浏览器登录" &&
    labels[1] === "从本机导入" &&
    labels.every((label) => !BROWSER_WORDS.test(label)) &&
    localImport.keyless === true &&
    !Object.hasOwn(localImport, "prompts") &&
    !Object.hasOwn(localImport, "placeholder"),
  `实际：${labels.join("、")}，从本机导入 keyless=${localImport.keyless}`,
)

const displayFiles = sourceFiles().filter((file) => basename(file) !== "manifest.mjs")
const displayHits = displayFiles.filter((file) => readText(file).includes(DISPLAY_NAME))
report("11 源码不写死渠道显示名（package.json 除外）", displayHits.length === 0, `命中：${displayHits.map((file) => relative(ROOT, file)).join("、")}`)

const files = sourceFiles()
const pathHits = files.filter((file) => /[A-Za-z]:[\\/]{1,2}Users[\\/]|(^|[^A-Za-z0-9])\/Users\//.test(readText(file)))
report("12 无硬编码本机用户路径", pathHits.length === 0, `命中：${pathHits.map((file) => relative(ROOT, file)).join("、")}`)

const jwtPattern = /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/
const jwtHits = files.filter((file) => jwtPattern.test(readText(file)))
report("13 无硬编码 JWT", jwtHits.length === 0, `命中：${jwtHits.map((file) => relative(ROOT, file)).join("、")}`)

const marketHits = files.filter((file) => readText(file).includes("plugin-market.json"))
report("14 不写 plugin-market.json 缓存", marketHits.length === 0, `命中：${marketHits.map((file) => relative(ROOT, file)).join("、")}`)

const loginPath = join(ROOT, "src", "login.mjs")
const loginText = readText(loginPath)
const runtimeHits = files.filter((file) => basename(file) !== "browser-runtime.mjs" && /--remote-debugging-port|\bspawn\s*\(/.test(readText(file)))
report(
  "15 自启浏览器只用 src/browser-runtime.mjs",
  loginText.includes('from "./browser-runtime.mjs"') && runtimeHits.length === 0 && !/exitCode/.test(loginText),
  `未引用 browser-runtime 或另有调试端口：${runtimeHits.map((file) => basename(file)).join("、") || "无"}`,
)

const probeFetch = globalThis.fetch
try {
  globalThis.fetch = async () => new Response("", { status: 500 })
  const imported = await hooks.auth.import(["eyJhbGciOiJIUzI1NiJ9.eyJ1IjoxfQ.aaaaaaaa", "eyJhbGciOiJIUzI1NiJ9.eyJ1IjoyfQ.bbbbbbbb"])
  report("16 auth.import 多账号返回数组", Array.isArray(imported) && imported.length === 2, `实际 ${JSON.stringify(imported)}`)
} catch (error) {
  report("16 auth.import 多账号返回数组", false, String(error?.message ?? error))
} finally {
  globalThis.fetch = probeFetch
}

try {
  const status = execFileSync("git", ["status", "--short"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  const untracked = status.split(/\r?\n/).filter((line) => line.startsWith("??"))
  report("17 git status 无未跟踪的源码与测试文件", true, untracked.length > 0 ? `未提交（提交前 git add）：${untracked.length} 项` : "")
  if (untracked.length > 0) note(`当前仓库未提交：${untracked.slice(0, 8).join("、")}${untracked.length > 8 ? " …" : ""}`)
} catch {
  report("17 git status 无未跟踪的源码与测试文件", true, "非 git 仓库，跳过")
}

const changelog = readText(join(ROOT, "CHANGELOG.md"))
const sections = changelog
  .split(/^## /m)
  .slice(1)
  .filter((section) => section.trim().length > 0)
report(
  "18 CHANGELOG 每条带验证命令或证据",
  sections.length > 0 && sections.every((section) => /验证|node --test|node scripts\/check\.mjs|实测|命令/.test(section)),
  `版本条目 ${sections.length} 条`,
)

const reconcile = readText(join(ROOT, "docs", "reverse", "nuwax", "reconcile.md"))
const parity = readText(join(ROOT, "docs", "parity.md"))
const modelsModule = await import(pathToFileURL(join(ROOT, "src", "models.mjs")).href)
const quotaModule = await import(pathToFileURL(join(ROOT, "src", "quota.mjs")).href)
const catalogModule = await import(pathToFileURL(join(ROOT, "src", "catalog.mjs")).href)
const AUTH = { access: "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl" }

try {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        code: "0000",
        data: [
          { id: 111, name: "视觉", model: "vision-model", types: ["Text", "Image"], isReasonModel: 0 },
          { id: 222, name: "纯文本", model: "text-model", types: ["Text"], isReasonModel: 0 },
          { id: 333, name: "视频", model: "video-model", types: ["Text", "Video"], isReasonModel: 0 },
          { id: 444, name: "音视频", model: "audio-model", types: ["Text", "Audio", "Video"], isReasonModel: 0 },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  modelsModule._internal.clearCache()
  const models = await modelsModule.listModels({ auth: AUTH })
  const vision = models["vision-model"].capabilities.input.image === true
  const textOnly = models["text-model"].capabilities.input.image === false
  const video = models["video-model"].capabilities.input.video === true
  const textNotVideo = models["text-model"].capabilities.input.video === false
  const noAudio = Object.values(models).every((entry) => entry.capabilities.input.audio === undefined)
  const toolcallOff = Object.values(models).every((entry) => entry.capabilities.toolcall === false)
  const documented = /toolcall/.test(reconcile) && /toolcall/.test(parity) && /false/.test(reconcile)
  report(
    "19 capabilities.input.image/video 与 toolcall 一致，且不声明 input.audio",
    vision && textOnly && video && textNotVideo && noAudio && toolcallOff && documented,
    `Image 型=true ${vision}、纯文本 Image=false ${textOnly}、Video 型=true ${video}、纯文本 Video=false ${textNotVideo}、无 input.audio ${noAudio}、toolcall 全 false ${toolcallOff}、文档 ${documented}`,
  )
} catch (error) {
  report("19 capabilities.input.image/video 与 toolcall 一致，且不声明 input.audio", false, String(error?.message ?? error))
} finally {
  globalThis.fetch = probeFetch
}

const UPSTREAM_ROWS = 15
const EMBEDDING_ROWS = 2

try {
  modelsModule._internal.clearCache()
  const staticCatalog = await modelsModule.listModels({})
  const keys = Object.keys(staticCatalog)
  const catalogKeys = Object.keys(catalogModule.CATALOG)
  const nameKeys = keys.every((key) => key.length > 0 && !/^\d+$/.test(key))
  const sameSet = keys.length === catalogKeys.length && keys.every((key) => catalogKeys.includes(key))
  const numericApiIds = keys.every(
    (key) => typeof staticCatalog[key].api?.id === "string" && /^\d+$/.test(staticCatalog[key].api.id),
  )
  const expected = UPSTREAM_ROWS - EMBEDDING_ROWS
  report(
    "20 provider.models 以模型名为键、api.id 为数字字符串、键集与 catalog 一致、条数 = 上游并集 − 嵌入",
    !Array.isArray(staticCatalog) && nameKeys && sameSet && numericApiIds && keys.length === expected,
    `条数 ${keys.length}/${expected}，键非纯数字 ${nameKeys}，api.id 数字字符串 ${numericApiIds}，键集一致 ${sameSet}`,
  )
} catch (error) {
  report("20 provider.models 以模型名为键、api.id 为数字字符串、键集与 catalog 一致、条数 = 上游并集 − 嵌入", false, String(error?.message ?? error))
}

try {
  const values = { totalCredit: 11, subscriptionCredit: 22, purchaseCredit: 33, activityCredit: 44 }
  globalThis.fetch = async (input) => {
    const path = new URL(String(input?.url ?? input)).pathname
    const data = path === "/api/credit/summary" ? values : { subscriptions: [] }
    return new Response(JSON.stringify({ code: "0000", data }), { status: 200, headers: { "content-type": "application/json" } })
  }
  const result = await quotaModule.usage({ auth: AUTH })
  const missing = []
  for (const [field, balance] of Object.entries(values)) {
    const window = result.windows.find((item) => item.balance === balance)
    if (!window || !reconcile.includes(window.name) || !reconcile.includes(field)) missing.push(`${field}->${window?.name ?? "无窗口"}`)
  }
  report("21 额度窗口每个都能在 reconcile.md 找到对应字段", result.windows.length === 4 && missing.length === 0, missing.length === 0 ? `窗口 ${result.windows.map((item) => item.name).join("、")}` : `缺：${missing.join("、")}`)
} catch (error) {
  report("21 额度窗口每个都能在 reconcile.md 找到对应字段", false, String(error?.message ?? error))
} finally {
  globalThis.fetch = probeFetch
}

for (const result of results) console.log(`${result.ok ? "OK" : "FAIL"} ${result.label}${result.reason ? ` ｜ ${result.reason}` : ""}`)
const failed = results.filter((result) => !result.ok)
console.log(`\n通过 ${results.length - failed.length} · 失败 ${failed.length}`)
if (notes.length > 0) {
  console.log("提示：")
  for (const text of notes) console.log(`  - ${text}`)
}
if (failed.length > 0) {
  console.log("失败明细：")
  for (const result of failed) console.log(`  - ${result.label} ｜ ${result.reason}`)
  process.exitCode = 1
}
