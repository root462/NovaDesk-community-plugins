import { randomUUID } from "node:crypto"
import { PATHS } from "./config.mjs"
import { WEB_BASE } from "./manifest.mjs"
import { exchangeCode, fetchNewApiKey, fetchUser, persistentDeviceId, refreshTokens } from "./desktop-api.mjs"
import { claimSignupCredits } from "./signup-credits.mjs"

export function buildSignInUrl(state) {
  const url = new URL(`${WEB_BASE}${PATHS.signIn}`)
  url.searchParams.set("state", state)
  return url.toString()
}

export function tokenOf(auth) {
  return String(auth?.access || auth?.key || "").trim()
}

export function uidOf(auth) {
  const uid = String(auth?.uid || "").trim()
  if (uid) return uid
  const token = tokenOf(auth)
  return token ? `tok_${token.slice(-8)}` : "default"
}

export function expiresAt(seconds) {
  return seconds ? Date.now() + Number(seconds) * 1000 : 0
}

export function jwtExpiresIn(token, fallback = 15 * 60) {
  try {
    const payload = String(token).split(".")[1]
    if (!payload) return fallback
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
    const seconds = Number(data?.exp) - Math.floor(Date.now() / 1000)
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  } catch {
    return fallback
  }
}

export function newState() {
  return randomUUID()
}

export function accountLabelOf(user) {
  return String(user?.email || user?.name || user?.id || "Floatboat 账号")
}

export async function completeLogin(tokens, { signal } = {}) {
  let session = tokens
  const abortIfCancelled = () => {
    if (signal?.aborted) throw signal.reason ?? new DOMException("登录已取消", "AbortError")
  }
  abortIfCancelled()

  let profileError = null

  const loadProfile = async (current) => {
    const [user, key] = await Promise.all([
      fetchUser(current.accessToken, { signal }).catch((e) => {
        if (e?.name === "AbortError" || signal?.aborted) throw e
        profileError = e
        return null
      }),
      fetchNewApiKey(current.accessToken, { signal }).catch((e) => {
        if (e?.name === "AbortError" || signal?.aborted) throw e
        profileError = e
        return ""
      }),
    ])
    abortIfCancelled()
    return { user, key }
  }

  let profile = await loadProfile(session)
  const firstKey = profile.key

  if (!profile.user && session.refreshToken) {
    try {
      session = await refreshTokens({ refreshToken: session.refreshToken, signal })
      profile = await loadProfile(session)
      if (!profile.key) profile.key = firstKey
    } catch (e) {
      if (e?.name === "AbortError") throw e
    }
  }
  abortIfCancelled()

  const user = profile.user
  const newapiKey = profile.key
  if (!user && !newapiKey) {
    throw profileError ?? new Error("Floatboat 登录失败：无法获取账号资料和模型网关 key")
  }
  const tail = session.accessToken ? session.accessToken.slice(-8) : ""
  const uid = String(user?.id || user?.email || "").trim() || (tail ? `tok_${tail}` : randomUUID())
  const accountId = user ? accountLabelOf(user) : tail ? `Floatboat ${tail}` : "Floatboat 账号"

  void claimSignupCredits({ accessToken: session.accessToken, uid, log: (m) => console.log(m), signal })

  return {
    type: "success",
    access: session.accessToken,
    refresh: session.refreshToken,
    expires: expiresAt(session.expiresIn),
    accountId,
    uid,
    metadata: {
      newapiKey,
      ...(user?.email ? { email: user.email } : {}),
    },
  }
}

export async function loginWithCode({ code, state, deviceId, signal }) {
  const tokens = await exchangeCode({ code, state, deviceId: deviceId || persistentDeviceId(), signal })
  return completeLogin(tokens, { signal })
}
