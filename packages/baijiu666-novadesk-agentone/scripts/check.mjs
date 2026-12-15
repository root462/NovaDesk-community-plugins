import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const failures = []
const passes = []

async function check(name, runCheck) {
  try {
    const detail = await runCheck()
    passes.push(`${name}${detail ? ` —— ${detail}` : ""}`)
  } catch (error) {
    failures.push(`${name} —— ${error.message}`)
  }
}

const readText = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8")
const pkg = JSON.parse(readText("package.json"))

function walk(dir) {
  const foundPaths = []
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "worktrees") continue
    const relativePath = path.join(dir, entry.name)
    if (entry.isDirectory()) foundPaths.push(...walk(relativePath))
    else foundPaths.push(relativePath)
  }
  return foundPaths
}

const sourceFiles = ["index.mjs", ...walk("src"), ...walk("tests"), ...walk("scripts")].filter((filePath) => /\.m?js$/.test(filePath))

await check("入口只有一个插件工厂", () => {
  const index = readText("index.mjs")
  const factories = [...index.matchAll(/^export const (\w+AuthPlugin) = /gm)].map((m) => m[1])
  if (factories.length !== 1) throw new Error(`找到 ${factories.length} 个：${factories.join(", ")}`)
  if (!/^export default AgentOneAuthPlugin$/m.test(index)) throw new Error("缺 default 导出")
  return factories[0]
})

await check("图标两处都写且是 SVG", () => {
  const icon = pkg.novadesk?.icon ?? ""
  const hasIconConstant = /^export const ICON =$/m.test(readText("src/provider.mjs"))
  if (!icon.startsWith("data:image/svg+xml;base64,")) throw new Error("package.json 的 novadesk.icon 不是 SVG data URL")
  if (!hasIconConstant) throw new Error("src/provider.mjs 里没有 ICON 常量（auth.icon 也要写）")
  const bytes = Buffer.from(icon.split(",")[1], "base64").length
  if (bytes > 3 << 19) throw new Error(`图标过大：${bytes} 字节`)
  return `${bytes} 字节`
})

await check("provider 元数据", () => {
  const provider = readText("src/provider.mjs")
  if (!/export const PROVIDER = "agentone"/.test(provider)) throw new Error("provider id 变了")
  if (!/export const BASE = `\$\{ORIGIN\}\/api\/openai-compat\/v1`/.test(provider)) {
    throw new Error("BASE 不是 openai 兼容前缀")
  }
  if (pkg.novadesk?.name !== "AgentOne") throw new Error("novadesk.name 应为 AgentOne")
  return "agentone / AgentOne"
})

await check("模型表只有一个 agent-one-auto", async () => {
  const mod = await import(new URL("../src/provider.mjs", import.meta.url))
  const models = mod.modelsForConfig()
  const ids = Object.keys(models)
  if (ids.length !== 1 || ids[0] !== "agent-one-auto") throw new Error(`模型表是 ${ids.join(", ")}`)
  const entry = models["agent-one-auto"]
  if (!entry.api || entry.api.npm !== "@ai-sdk/openai-compatible") throw new Error("模型缺 api.npm")
  if (entry.capabilities?.reasoning !== true) throw new Error("reasoning 能力丢了")
  return ids[0]
})

await check("六个钩子都在", () => {
  const index = readText("index.mjs")
  for (const hook of ["config:", "auth:", "methods:", "refresh", "loader", "usage", "provider:"]) {
    if (!index.includes(hook)) throw new Error(`缺 ${hook}`)
  }
  return "config / auth.methods / refresh / loader / usage / provider.models"
})

await check("三种登录方式", () => {
  const index = readText("index.mjs")
  const labels = [...index.matchAll(/label: "([^"]+)"/g)].map((m) => m[1])
  if (labels.length !== 3) throw new Error(`登录方式 ${labels.length} 个：${labels.join(" / ")}`)
  for (const needle of ["浏览器登录", "本机导入", "session token"]) {
    if (!labels.some((label) => label.includes(needle))) throw new Error(`缺「${needle}」`)
  }
  return labels.join(" / ")
})

await check("仓库里没有真实凭据", () => {
  const suspicious = /(?<![A-Za-z0-9])[A-Za-z0-9]{32}(?![A-Za-z0-9])/g
  for (const file of sourceFiles.concat(["README.md", "AGENTS.md"])) {
    const text = readText(file)
    for (const match of text.matchAll(suspicious)) {
      if (!match[0].startsWith("TESTONLY")) throw new Error(`${file} 里有 32 位串：${match[0].slice(0, 4)}…`)
    }
  }
  return "只有 TESTONLY 前缀的假 token"
})

await check("README 体量", () => {
  const lines = readText("README.md").trimEnd().split("\n").length
  if (lines > 40) throw new Error(`${lines} 行，超过 40`)
  return `${lines} 行`
})

await check("package.json files 覆盖实现", () => {
  for (const need of ["index.mjs", "src", "README.md", "AGENTS.md", "LICENSE"]) {
    if (!(pkg.files ?? []).includes(need)) throw new Error(`files 里缺 ${need}`)
  }
  return (pkg.files ?? []).join(", ")
})

for (const line of passes) console.log(`✔ ${line}`)
for (const line of failures) console.error(`✖ ${line}`)
console.log(`\n${passes.length} passed, ${failures.length} failed`)
process.exit(failures.length === 0 ? 0 : 1)
