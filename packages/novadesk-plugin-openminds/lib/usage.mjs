import { API_BASE_URL, PANEL_ORIGIN, OpenMindsError, authHeaders, clipMessage, fetchJson, finiteNumber, formatUsd, isRecord, round2 } from "./http.mjs"

export async function fetchDashboardStats(accessToken, { fetchImpl } = {}) {
  const { json } = await fetchJson(`${PANEL_ORIGIN}/api/v1/usage/dashboard/stats?timezone=Asia%2FShanghai`, { headers: authHeaders(accessToken), fetchImpl })
  const d = json?.data ?? json
  if (!isRecord(d)) return null
  return { todayActualCost: finiteNumber(d.todayActualCost ?? d.today_actual_cost), todayRequests: finiteNumber(d.todayRequests ?? d.today_requests), todayTokens: finiteNumber(d.todayTokens ?? d.today_tokens) }
}

export async function fetchClaimStatus(accessToken, { fetchImpl } = {}) {
  const { json } = await fetchJson(`${PANEL_ORIGIN}/claim/api/status`, { headers: authHeaders(accessToken), timeoutMs: 15_000, fetchImpl })
  const available = isRecord(json) ? finiteNumber(json.available) : undefined
  if (!isRecord(json) || typeof json.enabled !== "boolean" || typeof json.claimed_today !== "boolean" || available === undefined)
    throw new OpenMindsError("每日领取状态响应格式无效", { kind: "protocol" })
  const astraRaw = json.astra
  const astra = isRecord(astraRaw) ? { ...astraRaw, balance: finiteNumber(astraRaw.balance), used: finiteNumber(astraRaw.used), limit: finiteNumber(astraRaw.limit) } : undefined
  return { enabled: json.enabled, claimedToday: json.claimed_today, available, claimedAmount: finiteNumber(json.claimed_amount ?? json.claimedAmount) ?? 0, targetUsd: finiteNumber(json.target_usd ?? json.targetUsd), balance: finiteNumber(json.balance), astra, raw: json }
}

export function buildUsageResult({ profile, stats, claimStatus, refreshed = false } = {}) {
  const windows = []
  const balance = finiteNumber(profile?.balance)
  const dedicated = finiteNumber(profile?.dedicatedBalance ?? profile?.dedicated_balance)
  const astraRaw = claimStatus?.astra
  const astraBalance = finiteNumber(astraRaw?.balance ?? dedicated)
  const hasAstra = Boolean(astraRaw) || (dedicated !== undefined && dedicated > 0)

  if (balance !== undefined && hasAstra) {
    windows.push({ name: "普通余额", balance: round2(balance), unit: "USD", display: `${round2(balance).toFixed(2)} USD`, notModels: ["gpt-6-astra"] })
  }
  if (hasAstra) {
    const astraUsed = finiteNumber(astraRaw?.used)
    const astraLimit = finiteNumber(astraRaw?.limit)
    const window = { name: "Astra 专属额度", unit: "USD", models: ["gpt-6-astra"] }
    if (astraBalance !== undefined) window.balance = round2(astraBalance)
    if (astraLimit !== undefined && astraLimit > 0 && astraUsed !== undefined) {
      const amount = round2(astraUsed)
      const limit = round2(astraLimit)
      window.amount = amount
      window.limit = limit
      window.used = round2(Math.min(100, Math.max(0, (astraUsed / astraLimit) * 100)))
      window.display = `${amount.toFixed(2)} / ${limit.toFixed(2)} USD · 余额 ${round2(astraBalance ?? Math.max(0, astraLimit - astraUsed)).toFixed(2)} USD`
    } else {
      window.display = astraBalance !== undefined ? `${round2(astraBalance).toFixed(2)} USD` : "已启用"
    }
    windows.push(window)
  }
  if (claimStatus) {
    const target = finiteNumber(claimStatus.targetUsd)
    if (target !== undefined && target > 0) {
      const limit = round2(target)
      const amount = round2(Math.max(0, limit - Math.max(0, claimStatus.available)))
      const used = round2(Math.min(100, Math.max(0, (amount / limit) * 100)))
      windows.push({ name: "每日领取", used, amount, limit, unit: "USD", display: claimStatus.claimedToday ? `今日已领 ${round2(claimStatus.claimedAmount).toFixed(2)} USD · 目标 ${limit.toFixed(2)} USD` : `可领 ${round2(claimStatus.available).toFixed(2)} USD · 目标 ${limit.toFixed(2)} USD` })
    } else {
      windows.push({ name: "每日领取", display: claimStatus.claimedToday ? `今日已领 ${round2(claimStatus.claimedAmount).toFixed(2)} USD` : `可领 ${round2(claimStatus.available).toFixed(2)} USD`, aside: true })
    }
  }
  const cost = finiteNumber(stats?.todayActualCost)
  const requests = finiteNumber(stats?.todayRequests)
  if (cost !== undefined || requests !== undefined) {
    const costText = cost !== undefined ? `${round2(cost).toFixed(2)} USD` : ""
    const reqText = requests !== undefined ? `${round2(requests)} 次请求` : ""
    windows.push({ name: "今日消费", display: [costText, reqText].filter(Boolean).join(" · "), aside: true })
  }
  return { plan: "OpenMinds", balance: balance !== undefined ? `${round2(balance).toFixed(2)} USD` : "", windows, signIn: refreshed ? "renewed" : "kept", error: "" }
}

export async function readUsage(accessToken, { profile, fetchImpl, refreshed = false, fetchProfile } = {}) {
  const profilePromise = profile ? Promise.resolve(profile) : fetchProfile ? fetchProfile(accessToken) : fetchJson(`${PANEL_ORIGIN}/api/v1/auth/me`, { headers: authHeaders(accessToken), fetchImpl }).then(({ json }) => {
    const p = json?.data ?? json
    if (!isRecord(p)) throw new OpenMindsError("用户资料响应格式无效", { kind: "protocol" })
    return p
  })
  const [p, stats, claimStatus] = await Promise.all([profilePromise, fetchDashboardStats(accessToken, { fetchImpl }).catch(() => null), fetchClaimStatus(accessToken, { fetchImpl }).catch((e) => { if (e?.kind === "auth") throw e; return null })])
  return buildUsageResult({ profile: p, stats, claimStatus, refreshed })
}
