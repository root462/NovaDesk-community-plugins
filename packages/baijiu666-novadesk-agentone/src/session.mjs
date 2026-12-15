import { ORIGIN, SESSION_PATH, REQUEST_TIMEOUT_MS } from "./provider.mjs"
import { request } from "./http.mjs"
import { CODES } from "./errors.mjs"

const TOKEN_MIN = 16
const TOKEN_MAX = 512
const TOKEN_RE = /^[A-Za-z0-9._~+/-]+=*$/

export function normalizeSecret(raw) {
  if (raw == null) return ""
  let value = typeof raw === "string" ? raw.trim() : raw
  if (typeof value === "string" && value) {
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      try {
        const parsed = JSON.parse(value)
        if (typeof parsed === "string") value = parsed.trim()
      } catch {
        value = value.slice(1, -1).trim()
      }
    } else if (value.startsWith("{") && value.endsWith("}")) {
      try {
        const parsed = JSON.parse(value)
        if (parsed && typeof parsed === "object") return normalizeSecret(parsed)
      } catch {}
    }
  }
  if (typeof value === "object" && value !== null) {
    for (const key of ["access_token", "accessToken", "token", "key", "value"]) {
      const inner = value[key]
      if (typeof inner === "string" && inner.trim()) return normalizeSecret(inner)
    }
    return ""
  }
  if (typeof value !== "string") return ""
  return value.trim()
}

export function looksLikeToken(value) {
  const token = typeof value === "string" ? value.trim() : ""
  if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) return false
  return TOKEN_RE.test(token)
}

export function tokenOf(auth) {
  if (!auth || typeof auth !== "object") return ""
  const raw = auth.access ?? auth.key ?? auth.token ?? ""
  const token = typeof raw === "string" ? raw.trim() : ""
  return token && looksLikeToken(token) ? token : ""
}

export async function getSession(token, { fetchImpl = globalThis.fetch, origin = ORIGIN } = {}) {
  if (!looksLikeToken(token)) {
    return { ok: false, status: 0, reason: CODES.BAD_TOKEN, session: null, user: null }
  }
  const res = await request(`${origin}${SESSION_PATH}`, {
    token,
    fetchImpl,
    timeout: REQUEST_TIMEOUT_MS,
    headers: { accept: "application/json" },
  })
  const session = res.json?.session ?? null
  const user = res.json?.user ?? null
  if (res.status === 200 && user) return { ok: true, status: 200, reason: "", session, user }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, reason: CODES.UNAUTHORIZED, session, user }
  }
  if (res.status === 200) return { ok: false, status: 200, reason: CODES.UNAUTHORIZED, session, user }
  return { ok: false, status: res.status, reason: CODES.UPSTREAM, session, user }
}

export function accountOf({ user, session }) {
  const email = typeof user?.email === "string" ? user.email.trim() : ""
  const name = typeof user?.name === "string" ? user.name.trim() : ""
  const uid = typeof user?.id === "string" ? user.id.trim() : ""
  const expiresAt = Date.parse(String(session?.expiresAt ?? ""))
  return {
    accountId: email || name || "",
    uid,
    ...(Number.isFinite(expiresAt) ? { expires: expiresAt } : {}),
  }
}

export function successOf(token, session, user) {
  const who = accountOf({ user, session })
  return {
    type: "success",
    access: token,
    refresh: "",
    ...(who.accountId ? { accountId: who.accountId } : {}),
    ...(who.uid ? { uid: who.uid } : {}),
    ...(who.expires ? { expires: who.expires } : {}),
  }
}
