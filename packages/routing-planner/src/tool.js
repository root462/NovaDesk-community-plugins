// 工具 plan_rules：agent 调的入口。默认只出方案（和服务层的页面路径走同一个 runPlan），
// 带 apply 才把该分组的待确认方案写回（applyProposal）——agent 得先把方案给用户看，用户点头再写。
// novadesk 给工具 55 秒硬上限，超时直接报错，所以 deadlineMs 50000、规划模型最多 35000。
// args 用 JSON Schema（零依赖，不引 zod），novadesk 会按它校验入参再调 execute。
import { runPlan, applyProposal } from "./plan.js"

// 规则一行：条件 → 主模型 → 替补。条件取规划字段里可读的部分。tokens 的语义是「请求长度达到这个数才命中」。
const fmtRule = (r) => {
  const cond = []
  if (r.intent) cond.push(`意图「${r.intent}」`)
  if (r.compact) cond.push("压缩")
  if (r.images) cond.push("带图")
  if (r.tokens) cond.push(`长度≥${r.tokens}`)
  if (r.useEffort) cond.push(`思考强度 ${r.useEffort}`)
  const target = [r.use, ...(r.more || [])].join(" → ")
  return (cond.length ? `${cond.join("，")} → ` : "") + target
}

const failText = (r) => {
  if (!r?.ok) {
    let head
    if (r?.stage === "validate") {
      head = `${r.stale ? "方案已失效，" : "规划没通过校验，"}什么都没写，分组保持原样：\n${(r.errors || []).map((e) => `- ${e}`).join("\n")}`
    } else {
      const what = r?.stage === "apply" ? "应用失败" : r?.stage === "verify" ? "写回失败" : "规划失败"
      head = `${what}（${r?.stage || "未知"}）：${r?.reason || "没有返回原因"}`
    }
    return r?.logPath ? `${head}\n过程日志：${r.logPath}` : head
  }
  return null
}

const rulesText = (r) => [
  `规则 ${r.rules.length} 条（手写保留的 ${r.retainedCount ?? 0} 条在前）：`,
  ...r.rules.map((x) => `- ${fmtRule(x)}`),
  "",
  `和上一版的差别：${r.diff?.length ? `\n${r.diff.map((d) => `- ${d}`).join("\n")}` : "无"}`,
]

// runPlan 的结果（方案，还没写回）→ 给 agent 看的文本。
export const formatPlanResult = (r) => {
  const fail = failText(r)
  if (fail) return fail
  const lines = [
    `方案已生成，还没写回分组（等确认）。规划模型 ${r.planner}。`,
    "",
    ...rulesText(r),
    "",
    "把方案给用户看。用户同意后写回：",
    `novadesk tool routing-planner_plan_rules --group ${r.group ?? "<分组>"} --apply`,
    "不满意就带着需求再规划一次（--request），新方案会覆盖这份。",
  ]
  if (r.notes?.length) lines.push("", "规划模型说明：", ...r.notes.map((n) => `- ${n}`))
  return lines.join("\n")
}

// applyProposal 的结果 → 给 agent 看的文本。
export const formatApplyResult = (r) => {
  const fail = failText(r)
  if (fail) return fail
  return [
    `已写回分组规则（规划模型 ${r.planner}）。`,
    "",
    ...rulesText(r),
    "",
    `备份：${r.backupPath}`,
    "恢复上一版：页面上点「恢复上一版」，或把备份文件的内容经 novadesk group import - --over <分组> 导回去。",
  ].join("\n")
}

export const buildTool = () => ({
  description:
    "用规划模型重排 novadesk 路由组的规则：读分组现状和真实用量数据，生成意图/压缩/长度/带图规则。默认只出方案、不写回，把方案给用户看；用户同意后带 apply 再调一次才写回，写回前自动备份。",
  args: {
    type: "object",
    properties: {
      group: { type: "string", description: "分组 id，novadesk groups 输出里 group/<id> 的 <id>" },
      request: { type: "string", description: "对规则的需求，一句话，可省略" },
      planner: { type: "string", description: "规划模型 id，可省略；第一次用先在插件页面的「规划模型」里选一次，或在这里指定" },
      apply: { type: "boolean", description: "true：把该分组待确认的方案写回（用户看过方案并同意之后才用）" },
    },
    required: ["group"],
  },
  execute: async (args, ctx) => {
    const directory = ctx.directory
    if (args.apply === true) return formatApplyResult(await applyProposal({ group: args.group, directory }))
    const r = await runPlan({
      group: args.group,
      request: typeof args.request === "string" ? args.request : "",
      planner: typeof args.planner === "string" && args.planner !== "" ? args.planner : undefined,
      directory,
      deadlineMs: 50000,
      plannerMaxMs: 35000,
    })
    return formatPlanResult({ ...r, group: args.group })
  },
})
