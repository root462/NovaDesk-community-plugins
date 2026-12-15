import { PATHS } from "./config.mjs"
import { WEB_BASE } from "./manifest.mjs"
import { apiFetch, errorText, numberOrNull } from "./http.mjs"
import { unwrap } from "./desktop-api.mjs"

const HOUR = 3600_000
const ALREADY = /already|claimed|已领取|重复/i

const nextCheck = new Map()
const inflight = new Map()

async function request(accessToken, method = "GET", signal) {
  return apiFetch(`${WEB_BASE}${PATHS.signupClaim}`, {
    method,
    token: accessToken,
    signal,
    ...(method === "POST" ? { json: {}, retries: 0 } : {}),
  })
}

export async function claimSignupCredits({ accessToken, uid, log, signal } = {}) {
  if (!accessToken) return

  const key = String(uid || accessToken.slice(-12) || "default")
  const now = Date.now()
  if (now < (nextCheck.get(key) ?? 0)) return
  const running = inflight.get(key)
  if (running) return running

  const task = (async () => {
    try {
      const status = unwrap(await request(accessToken, "GET", signal))
      if (status?.claimable) {
        const body = unwrap(await request(accessToken, "POST", signal))
        const credit = numberOrNull(body?.creditsAmount) ?? numberOrNull(body?.amount)
        const balance = numberOrNull(body?.creditBalance?.remainingCredits)
        const detail = credit !== null ? `：${credit}` : balance !== null ? `，当前余额 ${balance}` : ""
        log?.(`[floatboat] 新手积分已领取${detail}`)
        const nextAt = Date.parse(body?.endsAt)
        nextCheck.set(key, Number.isFinite(nextAt) ? Math.max(now, nextAt) + 2000 : now + 24 * HOUR)
        return
      }

      const endsAt = status?.endsAt ? Date.parse(status.endsAt) : NaN
      nextCheck.set(key, Number.isFinite(endsAt) ? Math.max(now, endsAt) + 2000 : now + 24 * HOUR)
    } catch (e) {
      if (signal?.aborted) return
      const msg = errorText(e)
      if (ALREADY.test(msg)) {
        nextCheck.set(key, now + 24 * HOUR)
        return
      }
      if (e?.status === 401) {
        nextCheck.delete(key)
        return
      }
      if (e?.status === 404) {
        nextCheck.set(key, now + 6 * HOUR)
        return
      }
      log?.(`[floatboat] 新手积分检查失败：${msg}`)
      nextCheck.set(key, now + HOUR)
    } finally {
      inflight.delete(key)
    }
  })()

  inflight.set(key, task)
  return task
}