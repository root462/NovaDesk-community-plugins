import { execFileSync } from "node:child_process"
import { readFileSync, statSync } from "node:fs"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const failures = []
const passes = []
const tasks = []

function check(name, run) {
  tasks.push({ name, run })
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function read(path) {
  return readFileSync(join(root, path), "utf8")
}

function sourceFiles() {
  const files = ["index.mjs"]
  for (const directory of ["src", "scripts", "tests"]) {
    for (const name of readdirSync(join(root, directory))) {
      if (name.endsWith(".mjs") && name !== "check.mjs") files.push(`${directory}/${name}`)
    }
  }
  return files
}

const manifest = JSON.parse(read("package.json"))
const providerKey = Object.keys(manifest.novadesk.providers)[0]
const provider = manifest.novadesk.providers[providerKey]
const sources = sourceFiles().map((file) => ({ file, text: read(file) }))

check("package.json 可解析、type=module、语义化版本", () => {
  assert(typeof manifest.type === "string" && manifest.type === "module", "type 必须是 module")
  assert(/^\d+\.\d+\.\d+$/.test(manifest.version), `版本不是 x.y.z：${manifest.version}`)
  return manifest.version
})

check("novadesk.name 与唯一 provider 的 name 一致且 ≤80 字节", () => {
  assert(Object.keys(manifest.novadesk.providers).length === 1, "本插件只有一个 provider")
  assert(manifest.novadesk.name === provider.name, "novadesk.name 应等于 provider.name")
  assert(Buffer.byteLength(manifest.novadesk.name, "utf8") <= 80, "名字超过 80 字节")
  return manifest.novadesk.name
})

check("novadesk.icon 是 https 或 data:image，且 ≤1MB", () => {
  assert(/^(https:\/\/|data:image\/)/.test(manifest.novadesk.icon), "图标不是 https 或 data:image")
  assert(Buffer.byteLength(manifest.novadesk.icon, "utf8") <= 1024 * 1024, "图标超过 1MB")
  assert(/^(https:\/\/|data:image\/)/.test(provider.icon), "provider.icon 不是 https 或 data:image")
  return `${Math.round(Buffer.byteLength(manifest.novadesk.icon, "utf8") / 1024)} KiB`
})

check("novadesk.maxConcurrency 是 1–1000 整数", () => {
  if (manifest.novadesk.maxConcurrency === undefined) return "未设置"
  const value = manifest.novadesk.maxConcurrency
  assert(Number.isInteger(value) && value >= 1 && value <= 1000, "maxConcurrency 越界")
  return String(value)
})

check("没有已作废的 novadesk.carries", () => {
  assert(manifest.novadesk.carries === undefined, "novadesk.carries 已作废")
})

check("每个 provider 有 name，website 以 https:// 开头", () => {
  for (const [id, item] of Object.entries(manifest.novadesk.providers)) {
    assert(item.name, `${id} 缺 name`)
    assert(/^https:\/\//.test(item.website || ""), `${id}.website 必须以 https:// 开头`)
  }
  return provider.website
})

check("providers.<id>.id 与键一致", () => {
  for (const [id, item] of Object.entries(manifest.novadesk.providers)) assert(item.id === id, `${id} 的 id 不一致`)
})

const pluginModule = await import(new URL("../index.mjs", import.meta.url))
const plugin = await pluginModule.FloatboatPlugin({}, {})

check("入口导出 plugin 工厂", () => {
  assert(typeof pluginModule.FloatboatPlugin === "function", "缺 FloatboatPlugin")
  for (const hook of ["config", "auth", "provider"]) assert(plugin[hook], `缺 ${hook}`)
  assert("checkin" in plugin.auth === false, "新手积分不是每日签到，不能实现 checkin")
})

const cfg = {}
await plugin.config(cfg)
check("config 写 website / npm / api / 模型表", () => {
  assert(plugin.auth.provider === providerKey, "auth.provider 不在清单里")
  const written = cfg.provider[providerKey]
  assert(written.website === provider.website, "config 没写 website")
  assert(written.api === provider.api, "config 没写 api")
  assert(written.npm === provider.sdk, "config 没写 npm")
  assert(Object.keys(written.models).length === 21, "模型表条数不对")
  return `${Object.keys(written.models).length} models`
})

check("登录 label 不写浏览器名", () => {
  for (const method of plugin.auth.methods) assert(!/chrome|edge|夸克|chromium|firefox/i.test(method.label), method.label)
  return plugin.auth.methods.map((method) => method.label).join(" / ")
})

check("源码不写死渠道显示名", () => {
  for (const { file, text } of sources) {
    assert(!/name:\s*"Floatboat"/.test(text), `${file} 写死了渠道显示名`)
  }
  return "从 package.json 读取"
})

check("源码没有硬编码本机用户路径", () => {
  for (const { file, text } of sources) {
    const hasWindowsHome = text.includes("C:\\Users\\")
    const hasPosixHome = /\/Users\/[A-Za-z0-9_-]+\//.test(text)
    const hasUser = text.includes("baijiuya")
    assert(!hasWindowsHome && !hasPosixHome && !hasUser, `${file} 含本机路径`)
  }
})

check("运行时代码没有硬编码 JWT", () => {
  for (const { file, text } of sources) {
    if (file.startsWith("tests/")) continue
    assert(!/eyJ[A-Za-z0-9_-]{10,}\./.test(text), `${file} 含 JWT`)
  }
})

check("不写 plugin-market.json 缓存", () => {
  for (const { file, text } of sources) assert(!text.includes("plugin-market.json"), `${file}`)
})

check("浏览器登录只用 src/browser-runtime.mjs 启动", () => {
  const login = read("src/browser-login.mjs")
  assert(login.includes('from "./browser-runtime.mjs"'), "browser-login 没引用 browser-runtime")
  assert(login.includes("launchChromiumLoginWindow"), "没有调用统一的启动函数")
  assert(!login.includes("--user-data-dir="), "自己拼了启动参数")
  assert(!login.includes("taskkill"), "自己做了进程回收")
  assert(!login.includes("DevToolsActivePort"), "自己判定浏览器就绪")
  return "launchChromiumLoginWindow"
})

check("多账号走 auth.import，返回数组", () => {
  assert(typeof plugin.auth.import === "function", "缺 auth.import")
  assert(typeof plugin.auth.importFrom === "string", "缺 importFrom 文案")
})

check("导出账号动作存在，未知动作有明确消息", async () => {
  assert(typeof plugin.auth.action === "function", "缺 auth.action")
  const result = await plugin.auth.action(null, null, { id: "not-a-real-action" })
  assert(/未知动作/.test(result?.message || ""), "未知动作没有明确消息")
})

check("CHANGELOG 最新版本有验证依据", () => {
  const changelog = read("CHANGELOG.md")
  const sections = changelog.split(/^## /m).slice(1)
  assert(sections.length > 0, "CHANGELOG 没有版本段")
  const latest = sections[0]
  const title = latest.split("\n")[0]
  assert(/测试|验证|node --test|scripts\/|novadesk /.test(latest), `${title} 没有验证依据`)
  return `${sections.length} 个版本，最新 ${title}`
})

check("模型能力与逆向文档一致", () => {
  const doc = read("docs/reverse/floatboat/capabilities.md")
  assert(/视觉/.test(doc), "逆向文档没写视觉结论")
  assert(/未实测/.test(doc), "逆向文档没标未实测")
  assert(/工具/.test(doc), "逆向文档没写工具结论")
})

check("模型条数与上游总数对账", () => {
  const doc = read("docs/reverse/floatboat/capabilities.md")
  const match = doc.match(/上游总数[：:]\s*(\d+)/)
  assert(match, "逆向文档没写上游总数")
  const total = Number(match[1])
  const shipped = Number(doc.match(/内置目录条数[：:]\s*(\d+)/)?.[1] ?? 0)
  assert(shipped === 21, "内置目录条数不是 21")
  assert(total === shipped, `上游总数 ${total} 与内置 ${shipped} 不一致`)
  return `${total} = ${shipped}`
})

check("git status 没有未跟踪的源码与测试文件", () => {
  const output = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })
  const untracked = output
    .split(/\r?\n/)
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3))
    .filter((file) => /^(src|tests|scripts)\//.test(file) || file === "index.mjs" || file === "package.json")
  assert(untracked.length === 0, `未跟踪：${untracked.join(", ")}`)
})

check("package.json 的 files 覆盖运行所需文件", () => {
  for (const entry of ["index.mjs", "src", "README.md", "CHANGELOG.md", "docs"]) {
    assert(manifest.files.includes(entry), `files 缺 ${entry}`)
    assert(statSync(join(root, entry)) !== undefined)
  }
})

for (const { name, run } of tasks) {
  try {
    const detail = await run()
    passes.push(`ok   ${name}${detail ? ` — ${detail}` : ""}`)
  } catch (error) {
    failures.push(`FAIL ${name} — ${error?.message ?? error}`)
  }
}

for (const line of passes) console.log(line)
for (const line of failures) console.log(line)
console.log(`\n${passes.length} passed, ${failures.length} failed`)
if (failures.length > 0) process.exit(1)
