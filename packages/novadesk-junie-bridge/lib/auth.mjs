import { execFile } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"
import { promisify } from "node:util"
import { OAUTH } from "./config.mjs"
import { httpFetch } from "./http.mjs"

const execFileAsync = promisify(execFile)

export function jwtClaims(token) {
  try {
    const parts = String(token ?? "").split(".")
    if (parts.length !== 3) return null
    let payload = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    while (payload.length % 4) payload += "="
    return JSON.parse(Buffer.from(payload, "base64").toString("utf8"))
  } catch {
    return null
  }
}

export function jwtExpiresAt(token) {
  const claims = jwtClaims(token)
  return typeof claims?.exp === "number" && claims.exp > 0 ? Math.floor(claims.exp) * 1000 : null
}

function sanitizeErrorSnippet(text) {
  const cleaned = String(text ?? "")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .replace(/("(?:access_token|id_token|refresh_token|token)"\s*:\s*")[^"]+"/gi, '$1[REDACTED]"')
  return cleaned.slice(0, 240)
}

export async function readMacKeychainCredentials() {
  if (process.platform !== "darwin") {
    return { ok: false, reason: `keychain-unsupported-platform:${process.platform}` }
  }
  try {
    const { stdout: listing } = await execFileAsync(
      "security",
      ["find-generic-password", "-s", "junie-cli"],
      { timeout: 15_000 },
    )
    const accounts = [...String(listing).matchAll(/"acct"<blob>="([^"]+)"/g)].map((m) => m[1])
    const account = accounts.find((a) => a.endsWith("jb-account-stored"))
    if (!account) return { ok: false, reason: "keychain-no-account" }

    const { stdout } = await execFileAsync(
      "security",
      ["find-generic-password", "-s", "junie-cli", "-a", account, "-w"],
      { timeout: 15_000 },
    )
    let raw = String(stdout).trim()
    if (raw.startsWith("junie.b64:")) {
      raw = Buffer.from(raw.slice("junie.b64:".length), "base64").toString("utf8")
    }
    const parsed = JSON.parse(raw)
    const jbAccount = parsed?.jbAccount
    const bearer = jbAccount?.id_token ?? jbAccount?.access_token
    if (!bearer) return { ok: false, reason: "keychain-no-token" }

    const expires =
      jwtExpiresAt(bearer) ??
      (typeof jbAccount.expires_in === "number" ? Date.now() + jbAccount.expires_in * 1000 : 0)

    return {
      ok: true,
      auth: {
        type: "oauth",
        access: bearer,
        key: bearer,
        accessToken: jbAccount.access_token ?? "",
        idToken: jbAccount.id_token ?? "",
        refresh: jbAccount.refresh_token ?? "",
        expires,
        accountId: jbAccount.email || jbAccount.name || "",
        email: jbAccount.email || "",
        name: jbAccount.name || "",
        metadata: { source: "junie-cli-keychain" },
      },
    }
  } catch (err) {
    const code = err?.code != null ? `code=${err.code}` : "unknown"
    return { ok: false, reason: `keychain-failed:${code}` }
  }
}

export async function readCliCredentials() {
  if (process.platform === "darwin") {
    return readMacKeychainCredentials()
  }
  return { ok: false, reason: `cli-credentials-unsupported-on-${process.platform}` }
}

export function generatePKCE() {
  const codeVerifier = randomBytes(32).toString("base64url")
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url")
  return { codeVerifier, codeChallenge }
}

export function buildAuthUrl({ callbackPort, codeChallenge, state }) {
  const redirectUri = `http://localhost:${callbackPort}`
  return (
    `${OAUTH.loginInitialUrl}?client_id=${OAUTH.clientId}` +
    `&scope=${encodeURIComponent(OAUTH.scopes)}` +
    `&state=${state}` +
    `&code_challenge=${codeChallenge}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}`
  )
}

export async function exchangeToken(params, { proxy } = {}) {
  const body = new URLSearchParams({ client_id: OAUTH.clientId, ...params })
  const res = await httpFetch(
    OAUTH.tokenEndpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    },
    { proxy },
  )
  const text = await res.text()
  if (!res.ok) {
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    const err = new Error(`OAuth token exchange failed (${res.status}): ${sanitizeErrorSnippet(parsed?.error_description || parsed?.error || text)}`)
    err.status = res.status
    err.code = parsed?.error ?? null
    throw err
  }
  return JSON.parse(text)
}

export async function refreshAccessToken(auth, { proxy } = {}) {
  if (!auth?.refresh) return null
  try {
    const t = await exchangeToken(
      { grant_type: "refresh_token", refresh_token: auth.refresh },
      { proxy },
    )
    const access = t.id_token ?? t.access_token ?? auth.access
    const expires =
      jwtExpiresAt(access) ??
      (typeof t.expires_in === "number" ? Date.now() + t.expires_in * 1000 : auth.expires ?? 0)
    return {
      access,
      key: access,
      accessToken: t.access_token ?? auth.accessToken ?? "",
      idToken: t.id_token ?? auth.idToken ?? "",
      refresh: t.refresh_token ?? auth.refresh,
      expires,
    }
  } catch (err) {
    if (err?.code === "invalid_grant") {
      throw Object.assign(new Error("Junie 登录已失效，请重新登录"), {
        status: 401,
        code: "invalid_grant",
        signIn: "expired",
      })
    }
    throw err
  }
}

export async function resolveAccountId(accessToken, { proxy } = {}) {
  if (!accessToken) return ""
  try {
    const res = await httpFetch(
      OAUTH.userinfoEndpoint,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { proxy },
    )
    if (!res.ok) return ""
    const user = await res.json()
    return user?.email || user?.sub || ""
  } catch {
    return ""
  }
}

async function startCallbackServer() {
  let resolveCallback
  let rejectCallback
  const callback = new Promise((resolve, reject) => {
    resolveCallback = resolve
    rejectCallback = reject
  })

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    const code = url.searchParams.get("code")
    const state = url.searchParams.get("state")
    const error = url.searchParams.get("error") ?? url.searchParams.get("error_description")

    if (error) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end("<html><body><h1>登录失败</h1><p>可以关闭此窗口。</p></body></html>")
      rejectCallback(new Error(`OAuth error: ${error}`))
      return
    }
    if (code && state) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end("<html><body><h1>登录成功</h1><p>可以关闭此窗口，回到 novadesk。</p></body></html>")
      resolveCallback({ code, state })
      return
    }
    res.writeHead(404)
    res.end()
  })

  const port = await new Promise((resolve, reject) => {
    let current = OAUTH.callbackPortStart
    const tryPort = () => {
      if (current > OAUTH.callbackPortEnd) {
        reject(new Error(`No free OAuth callback port in ${OAUTH.callbackPortStart}-${OAUTH.callbackPortEnd}`))
        return
      }
      server.once("error", () => {
        current++
        tryPort()
      })
      server.listen(current, "localhost", () => resolve(current))
    }
    tryPort()
  })

  return { server, port, callback, done: { resolve: resolveCallback, reject: rejectCallback } }
}

export async function startPkceLogin({ proxy } = {}) {
  const { codeVerifier, codeChallenge } = generatePKCE()
  const state = randomBytes(16).toString("hex")
  const { server, port, callback, done } = await startCallbackServer()
  const redirectUri = `http://localhost:${port}`

  return {
    url: buildAuthUrl({ callbackPort: port, codeChallenge, state }),
    instructions: "在浏览器完成 JetBrains 登录；完成后回到 novadesk。",
    method: "auto",
    callback: async ({ signal } = {}) => {
      try {
        const { code, state: gotState } = await Promise.race([
          callback,
          new Promise((_, reject) => {
            if (signal?.aborted) reject(new Error("aborted"))
            else signal?.addEventListener?.("abort", () => reject(new Error("aborted")), { once: true })
          }),
        ])
        if (gotState !== state) throw new Error("OAuth state mismatch")
        const t = await exchangeToken(
          {
            grant_type: "authorization_code",
            code,
            code_verifier: codeVerifier,
            redirect_uri: redirectUri,
          },
          { proxy },
        )
        const access = t.id_token ?? t.access_token
        const accountId = await resolveAccountId(t.access_token ?? access, { proxy })
        const expires = jwtExpiresAt(access) ?? (typeof t.expires_in === "number" ? Date.now() + t.expires_in * 1000 : 0)
        return {
          type: "success",
          key: access,
          access,
          accessToken: t.access_token ?? "",
          idToken: t.id_token ?? "",
          refresh: t.refresh_token ?? "",
          expires,
          accountId,
          metadata: { source: "browser-pkce", email: accountId },
        }
      } catch (err) {
        return { type: "failed", error: sanitizeErrorSnippet(err?.message ?? err) }
      } finally {
        server.close()
      }
    },
    _cleanup() {
      server.close()
      done.reject(new Error("cancelled"))
    },
  }
}

export async function signInWithRefreshToken(refresh, { proxy } = {}) {
  const token = String(refresh ?? "").trim()
  if (!token) throw new Error("refresh token 不能为空")
  const t = await exchangeToken({ grant_type: "refresh_token", refresh_token: token }, { proxy })
  const access = t.id_token ?? t.access_token
  if (!access) throw new Error("上游未返回可用 token")
  const accountId = await resolveAccountId(t.access_token ?? access, { proxy })
  const expires = jwtExpiresAt(access) ?? (typeof t.expires_in === "number" ? Date.now() + t.expires_in * 1000 : 0)
  return {
    type: "success",
    key: access,
    access,
    accessToken: t.access_token ?? "",
    idToken: t.id_token ?? "",
    refresh: t.refresh_token ?? token,
    expires,
    accountId,
    metadata: { source: "refresh-token", email: accountId },
  }
}

function effectiveExpiry(auth) {
  if (typeof auth?.expires === "number" && auth.expires > 0) return auth.expires
  const bearer = auth?.access ?? auth?.key
  return bearer ? (jwtExpiresAt(bearer) ?? 0) : 0
}

export function createTokenManager({
  getAuth,
  onRefresh,
  proxy,
  refreshLeadMs = OAUTH.refreshLeadMs,
  credentialReader = readCliCredentials,
} = {}) {
  let standaloneAuth = null
  const refreshedByKey = new Map()
  const inFlightByKey = new Map()
  let lastSnapshot = null

  function cacheKeyFor(auth) {
    return auth?.refresh || auth?.accountId || auth?.email || "default"
  }

  async function loadBaseAuth() {
    if (typeof getAuth === "function") {
      const a = await getAuth()
      if (!a) return null
      const key = cacheKeyFor(a)
      const cached = refreshedByKey.get(key)
      if (cached && effectiveExpiry(cached) >= effectiveExpiry(a)) {
        return { ...a, ...cached }
      }
      return a
    }

    if (!standaloneAuth) {
      const res = await credentialReader()
      if (!res?.ok || !res.auth) {
        const err = new Error(`Junie 未找到可用凭据（${res?.reason ?? "unknown"}）`)
        err.status = 401
        throw err
      }
      standaloneAuth = res.auth
    }
    return standaloneAuth
  }

  async function performRefresh(auth) {
    const key = cacheKeyFor(auth)
    const existing = inFlightByKey.get(key)
    if (existing) return existing

    const job = (async () => {
      const refreshed = await refreshAccessToken(auth, { proxy })
      if (!refreshed?.access) {
        const err = new Error("Junie token 无法刷新：缺少 refresh token")
        err.status = 401
        throw err
      }
      const merged = { ...auth, ...refreshed }
      refreshedByKey.set(key, merged)
      if (refreshed.refresh && refreshed.refresh !== key) {
        refreshedByKey.set(refreshed.refresh, merged)
      }
      if (typeof getAuth !== "function") {
        standaloneAuth = merged
      }
      lastSnapshot = merged
      if (typeof onRefresh === "function") {
        await Promise.resolve(onRefresh(merged)).catch(() => {})
      }
      return merged
    })().finally(() => {
      inFlightByKey.delete(key)
    })

    inFlightByKey.set(key, job)
    return job
  }

  return {
    async getToken({ forceRefresh = false } = {}) {
      let auth = await loadBaseAuth()
      if (!auth || (!auth.access && !auth.key)) {
        const err = new Error("Junie 尚未登录或缺少凭据")
        err.status = 401
        throw err
      }
      lastSnapshot = auth

      const bearer = auth.access ?? auth.key
      const expiresAt = effectiveExpiry(auth)
      const isExpiring = expiresAt > 0 && Date.now() >= expiresAt - refreshLeadMs

      if ((forceRefresh || isExpiring) && auth.refresh) {
        auth = await performRefresh(auth)
        return auth.access ?? auth.key
      }

      if (forceRefresh && !auth.refresh) {
        const err = new Error("Junie 当前凭据不支持自动刷新")
        err.status = 401
        throw err
      }

      return bearer
    },

    getAccountInfo() {
      const a = lastSnapshot ?? standaloneAuth
      if (!a) {
        return { authenticated: false, type: null, accountId: "", email: "", name: "", expires: 0, source: "" }
      }
      return {
        authenticated: Boolean(a.access || a.key),
        type: a.type ?? (a.refresh ? "oauth" : "api"),
        accountId: a.accountId || a.email || a.name || "",
        email: a.email || a.metadata?.email || "",
        name: a.name || "",
        expires: effectiveExpiry(a),
        source: a.metadata?.source || "",
      }
    },

    invalidate() {
      standaloneAuth = null
      refreshedByKey.clear()
      lastSnapshot = null
    },
  }
}
