// 取数与归并：分组导出 JSON、/v1/novadesk/usage、/v1/models、/v1/novadesk/quotas 归并成成员表。
// 纯函数 buildMembersTable 可单测；loadContext 负责编排，deps 注入便于测试。
import { runNovaDesk, readGatewayAddr, gatewayJson } from "./novadesk.js"

// 成员 id / 用量行 id 归一到 provider/model：
// 用量行 id 是「provider/model @ 账号」，成员 id 可能带「:effort 级别」后缀（如 zcode/GLM-5.4:low+high+max）。
export const baseIdOf = (id) =>
  id.split(" @ ")[0].split(":")[0].trim()

const QUOTA_WINDOW_FIELDS = ["name", "used", "remaining", "resetsAt", "amount", "limit", "display"]

// 把四个数据源归并成成员表，每个成员一行。纯函数，缺数据的指标给 null，不造 0。
export function buildMembersTable({ groupDoc, usage, models, quotas }) {
  const members = groupDoc?.group?.members || []
  const modelsById = new Map((models?.data || []).map((m) => [m.id, m]))
  const usageByBase = new Map()
  for (const row of usage?.models || []) {
    const base = baseIdOf(row.id)
    const acc = usageByBase.get(base) || { timed: 0 }
    for (const f of ["calls", "errors", "timed", "ttft_ms", "decode_ms", "decode_out", "reasoning", "output"]) {
      acc[f] = (acc[f] || 0) + (typeof row[f] === "number" ? row[f] : 0)
    }
    usageByBase.set(base, acc)
  }
  const subscription = new Set((quotas?.data || []).filter((q) => q.kind === "subscription").map((q) => q.provider))
  const windowsByProvider = new Map()
  for (const q of quotas?.data || []) {
    const list = windowsByProvider.get(q.provider) || []
    for (const w of q.windows || []) list.push(Object.fromEntries(QUOTA_WINDOW_FIELDS.filter((f) => f in w).map((f) => [f, w[f]])))
    windowsByProvider.set(q.provider, list)
  }

  return members.map((id) => {
    const base = baseIdOf(id)
    const provider = base.split("/")[0]
    const model = modelsById.get(base)
    const u = usageByBase.get(base) || {}
    const n = (f) => (typeof u[f] === "number" && u[f] !== 0 ? u[f] : null)
    const calls = typeof u.calls === "number" && u.calls > 0 ? u.calls : null
    return {
      id,
      baseId: base,
      subscription: subscription.has(provider),
      pricing: model?.pricing ?? null,
      contextWindow: model?.context_window ?? null,
      image: !!(model?.modalities?.input?.includes("image")),
      calls,
      errors: n("errors"),
      errorRate: calls ? u.errors / calls : null,
      avgTtftMs: n("timed") ? u.ttft_ms / u.timed : null,
      outTokensPerSec: n("decode_ms") ? (u.decode_out / u.decode_ms) * 1000 : null,
      reasoningShare: n("output") ? u.reasoning / u.output : null,
      quotaWindows: windowsByProvider.get(provider) || [],
    }
  })
}

// 编排读数：分组 JSON 走 novadesk 命令，其余走网关 GET，最后归并成成员表。
export async function loadContext({ group, directory }, deps = {}) {
  const { runNovaDesk: run = runNovaDesk, readGatewayAddr: readAddr = readGatewayAddr, gatewayJson: get = gatewayJson } = deps
  const groupDoc = JSON.parse(await run(["group", "share", group, "--text"]))
  const addr = await readAddr(directory)
  const [usage, models, quotas] = await Promise.all([
    get("/v1/novadesk/usage", { addr }),
    get("/v1/models", { addr }),
    get("/v1/novadesk/quotas", { addr }),
  ])
  return { groupDoc, addr, usage, models, quotas, members: buildMembersTable({ groupDoc, usage, models, quotas }) }
}
