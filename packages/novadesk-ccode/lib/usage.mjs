// CCode 额度/用量端点 → novadesk auth.usage 返回值的映射。纯函数，便于单测。
//
// 2026-11-28 free key 实测两个端点：
//
// GET /v1/limits
// {
//   plan: "free",
//   windows: {
//     five_hour: { used: 0.000615, limit: 2,  remaining: 1.999385, percent: 0, resets_at: "2026-11-28T17:09:08.800Z" | null },
//     weekly:    { used: …, limit: 5,  …, resets_at: … },
//     monthly:   { used: …, limit: 10, …, resets_at: … },
//   },
//   tiers: { free: {...}, paid: null, topup: {...} }
// }
// 计量单位是美元（plan credits 花费口径）。resets_at 可为 null（窗口未激活）。
//
// GET /v1/key
// { plan: "free", credits: { limit: 0, used: 0, remaining: 0 },
//   rate_limits: { requests_per_minute: 30, tokens_per_minute: null, concurrent_requests: 4 } }
// free plan 的 credits.limit=0（额度只在 windows 三池里），付费 plan 这里有真实余额。

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function fmtUsd(v) {
  const n = num(v) ?? 0
  const a = Math.abs(n)
  if (a >= 100) return String(Math.round(n))
  if (a >= 1) return String(Math.round(n * 100) / 100)
  if (a >= 0.01) return String(Math.round(n * 1000) / 1000)
  return String(Math.round(n * 100000) / 100000)
}

const WINDOW_NAMES = { five_hour: "5-hour / 5 小时池", weekly: "Weekly / 周池", monthly: "Monthly / 月池" }

// /v1/limits 响应 → novadesk usage 值。三个池各一个窗口；limit 缺失或 0 的池跳过。
export function limitsToNovaDesk(data) {
  if (!data || typeof data !== "object" || !data.windows) {
    return { error: "CCode quota response is empty / CCode 额度响应为空", windows: [] }
  }

  const windows = []
  for (const [key, label] of Object.entries(WINDOW_NAMES)) {
    const w = data.windows[key]
    if (!w) continue
    const limit = num(w.limit)
    if (limit == null || limit <= 0) continue
    const used = num(w.used) ?? 0
    windows.push({
      name: label,
      used: Math.round((used / limit) * 1000) / 10,
      ...(w.resets_at ? { resetsAt: Date.parse(w.resets_at) || undefined } : {}),
      span: key === "five_hour" ? 5 * 3600 : key === "weekly" ? 7 * 86400 : 30 * 86400,
      display: `$${fmtUsd(used)} / $${fmtUsd(limit)}`,
      amount: used,
      limit,
      unit: "usd",
    })
  }

  const out = { plan: `CCode ${data.plan ?? "unknown"}`, windows }
  return out
}

// /v1/key 响应 → novadesk usage 值的补充信息（余额档）。free plan credits.limit=0
// 时不产生窗口（余额没意义），付费 plan 生成一个「余额」窗口。
// 语义对齐 novadesk：used = 已用百分比、amount = 已用金额（不是剩余！）。
export function keyToNovaDesk(data) {
  if (!data || typeof data !== "object") return null
  const credits = data.credits ?? {}
  const limit = num(credits.limit)
  if (limit == null || limit <= 0) return null
  const used = num(credits.used) ?? 0
  const remaining = num(credits.remaining) ?? Math.max(limit - used, 0)
  return {
    name: "Balance / 余额",
    used: Math.round((used / limit) * 1000) / 10,
    span: 30 * 86400,
    display: `$${fmtUsd(remaining)} left of $${fmtUsd(limit)}`,
    amount: used,
    limit,
    unit: "usd",
  }
}

// plan_required 的固定话术：free key 从外部调用被 403 时的降级提示（双语）。
export function planRequiredError() {
  return (
    "CCode's free plan works in the CCode app only; calling the API from other tools needs a Starter or Pro plan (app.ccode.si/plans). " +
    "If you already have a paid plan, make sure you signed in with the API key created at app.ccode.si/keys. / " +
    "CCode free plan 只能在官方应用内使用；从外部工具调用需要 Starter 或 Pro plan（app.ccode.si/plans）。" +
    "若你已是付费 plan，请确认登录用的是 /keys 页创建的 API key。"
  )
}
