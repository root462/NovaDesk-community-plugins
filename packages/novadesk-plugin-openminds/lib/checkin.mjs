import { PANEL_ORIGIN, OpenMindsError, authHeaders, clipMessage, fetchJson, finiteNumber, round2, isRecord } from "./http.mjs"
import { fetchClaimStatus } from "./usage.mjs"

export function nextBeijingMidnightIso(now = new Date()) {
  const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000)
  shifted.setUTCHours(0, 0, 0, 0)
  shifted.setUTCDate(shifted.getUTCDate() + 1)
  return `${shifted.toISOString().slice(0, 10)}T00:00:00+08:00`
}

function result(outcome, credit, message, until) { return { outcome, credit: Math.max(0, round2(credit)), message: clipMessage(message, 300), ...(until ? { until } : {}) } }
export const claimed = (credit, message, until = nextBeijingMidnightIso()) => result("claimed", credit, message, until)
export const done = (credit, message, until = nextBeijingMidnightIso()) => result("done", credit, message, until)
export const ineligible = (message) => result("ineligible", 0, message)
export const inactive = (message) => result("inactive", 0, message)
export const failed = (message) => result("failed", 0, message)

export function createCheckinRunner({ fetchImpl } = {}) {
  const inFlight = new Map()
  async function execute(accessToken, accountKey, impl) {
    const before = await fetchClaimStatus(accessToken, { fetchImpl: impl })
    if (!before.enabled) return inactive("OpenMinds 每日领取当前未开启")
    if (before.claimedToday) return done(before.claimedAmount, "今日已领取")
    if (before.available < 0.01) return failed("余额已满，今日尚未领取；使用额度后自动重试")
    const post = await fetchJson(`${PANEL_ORIGIN}/claim/api/daily`, { method: "POST", headers: authHeaders(accessToken), fetchImpl: impl, allowErrorStatus: true })
    const upstreamMsg = isRecord(post.json) ? (post.json.message || post.json.error?.message || post.json.error) : ""
    if (post.status === 401) throw new OpenMindsError("访问令牌已失效，请重新登录", { kind: "auth", status: 401 })
    if (post.status === 403) return ineligible(upstreamMsg || "当前账号暂不符合每日领取条件")
    if (post.ok && !isRecord(post.json)) throw new OpenMindsError("每日领取响应格式无效", { kind: "protocol" })
    const postAmount = finiteNumber(post.json?.amount ?? post.json?.claimed_amount ?? post.json?.claimedAmount) ?? 0
    const after = await fetchClaimStatus(accessToken, { fetchImpl: impl })
    if (post.ok && postAmount > 0 && after.claimedToday && after.claimedAmount > 0 && Math.abs(postAmount - after.claimedAmount) <= 0.01) return claimed(after.claimedAmount, "每日领取成功")
    if (!post.ok && after.claimedToday) return done(after.claimedAmount, "今日已领取（复查确认）")
    if (post.ok && after.claimedToday && after.claimedAmount > 0) return failed("领取金额复核不一致，请查看站点记录")
    return failed(upstreamMsg || "每日领取未确认到账，请稍后重试")
  }
  return {
    runCheckin(accessToken, { accountKey, fetchImpl: overrideFetch } = {}) {
      const impl = overrideFetch || fetchImpl
      const key = String(accountKey || accessToken?.slice?.(0, 24) || "anonymous")
      if (inFlight.has(key)) return inFlight.get(key)
      const promise = execute(accessToken, key, impl).finally(() => inFlight.delete(key))
      inFlight.set(key, promise)
      return promise
    },
  }
}
