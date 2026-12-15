import {
  PROVIDER_ID, PANEL_ORIGIN, OpenMindsError, nonEmptyString, finiteNumber,
  isRecord, jwtExpiresAtMs, authHeaders, fetchJson, clipMessage,
} from "./http.mjs"

function messageOf(json, fallback) {
  return nonEmptyString(json?.message) || nonEmptyString(json?.error?.message) || nonEmptyString(json?.error) || fallback
}

export async function fetchProfile(accessToken, { fetchImpl } = {}) {
  const { status, ok, json } = await fetchJson(`${PANEL_ORIGIN}/api/v1/auth/me`, {
    headers: authHeaders(accessToken), fetchImpl, allowErrorStatus: true,
  })
  if (status === 401 || json?.code === 401) {
    throw new OpenMindsError(messageOf(json, "Session is invalid"), { kind: "auth", status, body: json })
  }
  if (!ok) throw new OpenMindsError(messageOf(json, `HTTP ${status}`), { kind: "http", status, body: json })
  const profile = json?.code === 0 && isRecord(json.data) ? json.data : isRecord(json) && typeof json.id === "number" ? json : null
  if (!profile || typeof profile.id !== "number") throw new OpenMindsError("Malformed profile response", { kind: "protocol", status, body: json })
  return {
    userId: String(profile.id), email: nonEmptyString(profile.email), username: nonEmptyString(profile.username),
    balance: finiteNumber(profile.balance) ?? 0, dedicatedBalance: finiteNumber(profile.dedicated_balance ?? profile.dedicatedBalance) ?? 0, raw: profile,
  }
}

export async function refreshTokens(refreshToken, { fetchImpl } = {}) {
  const { status, ok, json } = await fetchJson(`${PANEL_ORIGIN}/api/v1/auth/refresh`, {
    method: "POST", headers: { Accept: "application/json" }, body: { refresh_token: refreshToken }, fetchImpl, allowErrorStatus: true,
  })
  const msg = messageOf(json, `Token refresh failed${status ? ` (HTTP ${status})` : ""}`)
  if (status === 401 || status === 403 || /invalid.*refresh|refresh.*invalid|expired.*refresh/i.test(msg)) {
    throw new OpenMindsError(msg, { kind: "auth", status, body: json })
  }
  const data = json?.data
  const expiresIn = finiteNumber(data?.expires_in)
  if (!ok || json?.code !== 0 || !isRecord(data) || !nonEmptyString(data.access_token) || !nonEmptyString(data.refresh_token) || !(expiresIn > 0)) {
    throw new OpenMindsError(msg || "Malformed token refresh response", { kind: ok ? "protocol" : "http", status, body: json })
  }
  const accessToken = nonEmptyString(data.access_token)
  return { accessToken, refreshToken: nonEmptyString(data.refresh_token), expiresAtMs: Date.now() + expiresIn * 1000 || jwtExpiresAtMs(accessToken) }
}

export function normalizeAuth(auth) {
  const rawAuth = isRecord(auth) ? auth : {}
  const metadata = isRecord(rawAuth.metadata) ? rawAuth.metadata : {}
  const rawKey = nonEmptyString(rawAuth.key)
  const rawAccess = nonEmptyString(rawAuth.access)
  const panelToken = nonEmptyString(rawAuth.panelToken)
  const accessToken = nonEmptyString(
    panelToken ||
      (!rawAccess.startsWith("sk-") ? rawAccess : "") ||
      metadata.token ||
      metadata.accessToken ||
      metadata.access_token ||
      (metadata.authMode === "session" && !rawKey.startsWith("sk-") ? rawKey : ""),
  )
  const refreshToken = nonEmptyString(rawAuth.refresh ?? metadata.refreshToken ?? metadata.refresh_token)
  const apiKey = nonEmptyString(
    metadata.apiKey ||
      (rawAccess.startsWith("sk-") ? rawAccess : "") ||
      (rawKey.startsWith("sk-") ? rawKey : ""),
  )
  const mode = metadata.authMode === "apikey" || !accessToken ? "apikey" : "session"
  const groupKeys = isRecord(metadata.groupKeys) ? metadata.groupKeys : {}
  const rawModelGroups = isRecord(metadata.modelGroupMap)
    ? metadata.modelGroupMap
    : isRecord(metadata.modelGroups)
      ? metadata.modelGroups
      : {}
  const modelGroupMap = Object.fromEntries(
    Object.entries(rawModelGroups).map(([k, v]) => [k, v == null ? "" : String(v)]),
  )
  const defaultGroupId = metadata.defaultGroupId != null
    ? String(metadata.defaultGroupId)
    : metadata.primaryGroup != null
      ? String(metadata.primaryGroup)
      : ""
  const userId = metadata.userId != null ? String(metadata.userId) : ""
  return {
    mode, accessToken: mode === "session" ? accessToken : "", refreshToken,
    expiresAtMs: finiteNumber(rawAuth.expires ?? metadata.expiresAt) ?? 0,
    apiKey: apiKey.startsWith("sk-") ? apiKey : "",
    groupKeys, modelGroupMap,
    defaultGroupId, userId,
    email: nonEmptyString(metadata.email), username: nonEmptyString(metadata.username), metadata, rawAuth,
  }
}

export function createSessionManager(client, { fetchImpl, refreshBufferMs = 5 * 60_000, persistRetries = 3 } = {}) {
  const flights = new Map()
  const rotated = new Map()
  const identity = (a) => a.userId || a.email || a.refreshToken.slice(0, 16)

  async function persist(updated) {
    for (let i = 0; i < persistRetries; i++) {
      try {
        await client?.auth?.set?.({ path: { id: PROVIDER_ID }, body: updated })
        return
      } catch {
        if (i + 1 < persistRetries) await new Promise((r) => setTimeout(r, 150 * (i + 1)))
      }
    }
  }

  async function ensureFresh(auth, { force = false } = {}) {
    if (!auth || auth.mode === "apikey" || !auth.refreshToken) return { auth, refreshed: false }
    const key = identity(auth)
    const cached = rotated.get(key)
    if (cached && (auth.refreshToken === cached.spent || auth.refreshToken === cached.tokens.refreshToken)) {
      if (auth.refreshToken === cached.tokens.refreshToken && !force && cached.tokens.expiresAtMs - Date.now() > refreshBufferMs) return { auth: cached.auth, refreshed: false }
      if (auth.refreshToken === cached.spent) return { auth: cached.auth, refreshed: true }
    }
    if (!force && auth.expiresAtMs && auth.expiresAtMs - Date.now() > refreshBufferMs) return { auth, refreshed: false }
    if (flights.has(key)) return flights.get(key)
    const task = (async () => {
      const tokens = await refreshTokens(auth.refreshToken, { fetchImpl })
      const raw = auth.rawAuth || {}
      const updated = { ...raw, metadata: { ...(raw.metadata || {}), token: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAtMs } }
      if (raw.type === "api") updated.key = tokens.accessToken
      else if (typeof raw.panelToken === "string") { updated.panelToken = tokens.accessToken; updated.refresh = tokens.refreshToken; updated.expires = tokens.expiresAtMs }
      else { updated.access = tokens.accessToken; updated.refresh = tokens.refreshToken; updated.expires = tokens.expiresAtMs }
      const nextAuth = { ...auth, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAtMs: tokens.expiresAtMs, rawAuth: updated, metadata: updated.metadata }
      rotated.set(key, { spent: auth.refreshToken, tokens, auth: nextAuth })
      await persist(updated)
      return { auth: nextAuth, refreshed: true }
    })().finally(() => flights.delete(key))
    flights.set(key, task)
    return task
  }

  async function run(getAuth, fn) {
    const auth = normalizeAuth(await getAuth())
    const fresh = await ensureFresh(auth)
    try {
      return { result: await fn(fresh.auth, { refreshed: fresh.refreshed }), refreshed: fresh.refreshed, auth: fresh.auth }
    } catch (error) {
      if (!(error instanceof OpenMindsError) || error.kind !== "auth" || !fresh.auth?.refreshToken || fresh.refreshed) throw error
      const forced = await ensureFresh(fresh.auth, { force: true })
      const result = await fn(forced.auth, { refreshed: true })
      return { result, refreshed: true, auth: forced.auth }
    }
  }
  return { ensureFresh, run }
}
