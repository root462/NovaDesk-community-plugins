// 调试用：把某个模型连打 N 次，看路由组会不会随机落到假货上。
// 用法: HCN_PROBE_KEY=sk-... node scripts/auto-repeat.mjs [模型] [次数]

import { combineRuns, probeModel } from "../probe.mjs"
import { config } from "../config.mjs"

const key = process.env.HCN_PROBE_KEY || process.argv[2]
const model = process.argv[3] || config.probe.pinnedModels[0] || "auto"
const times = Number(process.argv[4] || 8)

if (!key) {
  console.error("缺少 key：HCN_PROBE_KEY=sk-... node scripts/auto-repeat.mjs auto 8")
  process.exit(1)
}

const runs = []
for (let i = 1; i <= times; i += 1) {
  const r = await probeModel({
    baseURL: config.provider.baseURL,
    key,
    model,
    timeoutMs: config.probe.timeoutMs,
    maxTokens: config.probe.maxTokens,
  })
  runs.push(r)
  console.log(
    `#${i} ${r.verdict.padEnd(4)} ${String(r.ms).padStart(6)}ms  ${r.detail}  ${JSON.stringify(r.raw.slice(0, 70))}`,
  )
}

const tally = {}
for (const r of runs) tally[r.verdict] = (tally[r.verdict] ?? 0) + 1
const merged = combineRuns(runs, { anyFakeFails: config.probe.anyFakeFails !== false })
console.log("-".repeat(70))
console.log(`${model} 打 ${times} 次：${JSON.stringify(tally)}`)
console.log(`合并结论：${merged.verdict} — ${merged.detail}`)
