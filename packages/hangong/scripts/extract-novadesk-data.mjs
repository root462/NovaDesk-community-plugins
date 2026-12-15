// 构建时提取本机 novadesk 状态 → 生成 page/novadesk-data.js（控制台页面的数据源）。
//
// 为什么是构建时提取而不是运行时 read：novadesk 页面桥接只提供两个 read
// （providers:list / usage:summary），没有 agents / models / routing groups 的 read。
// 所以 agent 名单、每供应商模型表、路由组表在构建时从本机 novadesk 的状态文件提取：
//
//   ~/.cache/novadesk/agents-state.json   agents 数组（id/name）
//   ~/.config/novadesk/providers.json     供应商与模型（picked models）、路由组
//
// 供应商列表另有一条运行时通道：页面里 await novadesk.read("providers:list")
// （package.json 的 novadesk.page.permissions 已声明），read 失败或旧版 novadesk
// 没有该能力时回退到本脚本生成的静态表。
//
//   node scripts/extract-novadesk-data.mjs   生成（novadesk 状态文件不存在 → 空表，不报错）
//
// 体积控制：每供应商只留已选模型 id（去重），不带走 huge 的 pickedFrom /
// unserved / 图标等字段。本模块可被 import（extractData / buildPage），
// 只有作为脚本直接运行时才写文件。
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { homedir } from "node:os"

const root = dirname(dirname(fileURLToPath(import.meta.url)))

/** 默认数据源路径（本机 novadesk 的状态文件） */
export const SOURCES = {
  agentsState: join(homedir(), ".cache", "novadesk", "agents-state.json"),
  providers: join(homedir(), ".config", "novadesk", "providers.json"),
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return null
  }
}

/** agents-state.json → [{id, name}]（只保留字符串 id 的条目，name 缺省回退 id） */
function extractAgents(doc) {
  const agents = doc && doc.state && Array.isArray(doc.state.agents) ? doc.state.agents : []
  const out = []
  const seen = new Set()
  for (const a of agents) {
    if (!a || typeof a.id !== "string" || !a.id.trim()) continue
    const id = a.id.trim()
    if (seen.has(id)) continue
    seen.add(id)
    const name = typeof a.name === "string" && a.name.trim() ? a.name.trim() : id
    out.push({ id: id, name: name })
  }
  out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
  return out
}

/** providers.json → 供应商表 + 每供应商模型 id 表 + 路由组表 */
function extractProviders(doc) {
  const providers = doc && Array.isArray(doc.providers) ? doc.providers : []
  const groups = doc && Array.isArray(doc.groups) ? doc.groups : []
  const out = []
  const models = {}
  const seen = new Set()
  for (const p of providers) {
    if (!p || typeof p.id !== "string" || !p.id.trim()) continue
    const id = p.id.trim()
    if (seen.has(id)) continue
    seen.add(id)
    const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : id
    out.push({ id: id, name: name })
    const list = []
    const seenM = new Set()
    for (const m of Array.isArray(p.models) ? p.models : []) {
      if (typeof m !== "string" || !m.trim()) continue
      const v = m.trim()
      if (seenM.has(v)) continue
      seenM.add(v)
      list.push(v)
    }
    if (list.length) models[id] = list
  }
  out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
  const routingGroups = []
  const seenG = new Set()
  for (const g of groups) {
    if (!g || typeof g.id !== "string" || !g.id.trim()) continue
    const id = g.id.trim()
    if (seenG.has(id)) continue
    seenG.add(id)
    const name = typeof g.name === "string" && g.name.trim() ? g.name.trim() : id
    const members = Array.isArray(g.members) ? g.members.length : 0
    routingGroups.push({ id: id, name: name, members: members })
  }
  routingGroups.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
  return { providers: out, providerModels: models, routingGroups: routingGroups }
}

/**
 * 从给定的状态文件提取数据。文件不存在 / 损坏 → 对应空表，不抛异常
 * （CI 或没有 novadesk 的机器上 build 也能过）。
 */
export function extractData(agentsStatePath, providersPath) {
  const agents = extractAgents(readJson(agentsStatePath))
  const { providers, providerModels, routingGroups } = extractProviders(readJson(providersPath))
  return { AGENTS: agents, PROVIDERS: providers, PROVIDER_MODELS: providerModels, ROUTING_GROUPS: routingGroups }
}

export function buildPage(data) {
  const out = []
  out.push("// 由 scripts/extract-novadesk-data.mjs 生成 —— 不要手改。")
  out.push("// 构建时从本机 novadesk 状态文件提取（agent 名单 / 供应商与模型 / 路由组）。")
  out.push("// 桥接不提供这些 read（只有 providers:list / usage:summary），所以走构建时快照；")
  out.push("// 供应商列表在运行时还会先尝试 novadesk.read(\"providers:list\")。")
  out.push("// 状态文件不存在时这里是空表，页面回退到 page/agents.js 与内置名单。")
  out.push("")
  out.push("window.HG_NOVADESK_DATA = " + JSON.stringify(data, null, 1))
  out.push("")
  return out.join("\n")
}

function main() {
  const data = extractData(SOURCES.agentsState, SOURCES.providers)
  const modelCount = Object.values(data.PROVIDER_MODELS).reduce((n, xs) => n + xs.length, 0)
  const page = buildPage(data)
  const path = join(root, "page", "novadesk-data.js")
  writeFileSync(path, page)
  const kb = (Buffer.byteLength(page, "utf8") / 1024).toFixed(1)
  console.log(
    `已生成 page/novadesk-data.js：${data.AGENTS.length} 个 agent、` +
      `${data.PROVIDERS.length} 个供应商（${modelCount} 个模型 id）、` +
      `${data.ROUTING_GROUPS.length} 个路由组，共 ${kb} KB`,
  )
  if (!data.AGENTS.length && !data.PROVIDERS.length) {
    console.log("  （本机没找到 novadesk 状态文件 → 生成了空表，页面将用内置名单）")
  }
}

const invokedAsScript =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedAsScript) main()
