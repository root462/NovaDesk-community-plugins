// 本地调试：拿真实 key 跑一遍插件的 provider.models 钩子，看筛出来的列表。
// 用法: HCN_PROBE_KEY=sk-... node scripts/try.mjs
// 想强制重测就删掉缓存文件（默认 ~/.novadesk/probe/<provider id>.json）。

import { homedir } from "node:os"
import { join } from "node:path"

import HcnsecProbePlugin from "../index.mjs"
import { config } from "../config.mjs"

const key = process.env.HCN_PROBE_KEY || process.argv[2]
if (!key) {
  console.error("缺少 key：HCN_PROBE_KEY=sk-... node scripts/try.mjs")
  process.exit(1)
}

console.log(`站点 ${config.provider.baseURL} / 超时 ${config.probe.timeoutMs}ms / 并发 ${config.probe.concurrency}`)
console.log(`缓存 ${join(homedir(), ".novadesk", "probe", `${config.provider.id}.json`)}`)
console.log("-".repeat(70))

const hooks = await HcnsecProbePlugin()
const cfg = { provider: {} }
await hooks.config(cfg)
const provider = cfg.provider[config.provider.id]

const t0 = Date.now()
const listed = await hooks.provider.models(provider, { auth: { type: "api", key } })
const ids = Object.keys(listed).sort()

console.log("-".repeat(70))
console.log(`耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s，列出 ${ids.length} 个模型：`)
for (const id of ids) console.log(`  + ${id}`)
