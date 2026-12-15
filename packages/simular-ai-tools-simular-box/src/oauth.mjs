// Browser sign-in to box: OAuth 2.1 with PKCE and dynamic client
// registration, a loopback callback on 127.0.0.1. Adapted from
// packages/goanyapi/src/oauth.ts in novadesk-community/plugins (MIT).
import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"
import { serviceURL } from "./types.mjs"

// boxes: the user's boxes only. connect adds every account the user has
// connected to box (Gmail, GitHub, ...), so it is asked for only when the
// user picks the sign-in that says so.
export const SCOPE_BOXES = "boxes"
export const SCOPE_WITH_CONNECTED = "boxes connect"
const NETWORK_TIMEOUT = 15_000
const LOGIN_TIMEOUT = 5 * 60_000

async function json(url, init = {}) {
  const timeout = AbortSignal.timeout(NETWORK_TIMEOUT)
  const response = await fetch(serviceURL(url), {
    ...init,
    redirect: "error",
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  })
  if (!response.ok) {
    await response.body?.cancel()
    // Never surface response bodies: token errors can carry private data.
    const expired = response.status === 400 || response.status === 401
    throw Object.assign(
      new Error(`box sign-in request failed (HTTP ${response.status}). Sign in again if access was revoked.`),
      expired ? { signIn: "expired" } : {},
    )
  }
  return response.json()
}

// box publishes its resource metadata under the MCP path
// (/.well-known/oauth-protected-resource/mcp); the bare path is tried second.
export async function discover(baseUrl, mcpPath = "/mcp") {
  let resource
  let lastError
  for (const path of [`/.well-known/oauth-protected-resource${mcpPath}`, "/.well-known/oauth-protected-resource"]) {
    try {
      resource = await json(baseUrl + path)
      break
    } catch (error) {
      lastError = error
    }
  }
  if (!resource) throw lastError
  const issuer = resource.authorization_servers?.[0]
  if (!issuer) throw new Error("box did not advertise an OAuth authorization server.")
  const issuerURL = serviceURL(issuer)
  const discoveryURL = new URL(issuerURL)
  discoveryURL.pathname = `/.well-known/oauth-authorization-server${issuerURL.pathname.replace(/\/$/, "")}`
  const metadata = await json(discoveryURL.href)
  if (metadata.issuer?.replace(/\/$/, "") !== issuer.replace(/\/$/, "")) throw new Error("box OAuth issuer mismatch.")
  for (const endpoint of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.registration_endpoint]) {
    if (!endpoint || serviceURL(endpoint).origin !== issuerURL.origin) throw new Error("Invalid box OAuth endpoint.")
  }
  if (!metadata.code_challenge_methods_supported?.includes("S256")) throw new Error("box OAuth requires PKCE S256.")
  return { ...metadata, resource: typeof resource.resource === "string" ? resource.resource : undefined }
}

function credential(tokens, clientId, metadata, priorRefresh = "") {
  if (
    typeof tokens.access_token !== "string" ||
    !tokens.access_token ||
    (tokens.token_type && tokens.token_type.toLowerCase() !== "bearer")
  )
    throw new Error("box sign-in returned an invalid access token.")
  if (tokens.expires_in !== undefined && (!Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0))
    throw new Error("box sign-in returned an invalid token lifetime.")
  return {
    type: "oauth",
    access: tokens.access_token,
    refresh: tokens.refresh_token ?? priorRefresh,
    expires: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : 0,
    clientId,
    tokenEndpoint: metadata.token_endpoint,
    issuer: metadata.issuer,
  }
}

export async function refreshToken(auth, signal) {
  if (!auth.refresh)
    throw Object.assign(new Error("box session expired. Sign in again in NovaDesk."), { signIn: "expired" })
  const issuer = serviceURL(auth.issuer)
  if (serviceURL(auth.tokenEndpoint).origin !== issuer.origin)
    throw new Error("box token endpoint does not match its issuer.")
  const tokens = await json(auth.tokenEndpoint, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: auth.refresh, client_id: auth.clientId }),
  })
  return credential(tokens, auth.clientId, { issuer: auth.issuer, token_endpoint: auth.tokenEndpoint }, auth.refresh)
}

function listen(server) {
  return new Promise((resolve, reject) => {
    const failed = (error) => reject(error)
    server.once("error", failed)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", failed)
      resolve()
    })
  })
}

// box keeps nothing per registered client and accepts a loopback redirect
// on any port (RFC 8252 section 7.3), so each sign-in registers afresh on a
// free port.
export async function startOAuth(baseUrl, { timeoutMs = LOGIN_TIMEOUT, mcpPath = "/mcp", scope = SCOPE_BOXES } = {}) {
  const metadata = await discover(baseUrl, mcpPath)
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(48).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  let settle
  const result = new Promise((resolve) => {
    settle = resolve
  })
  let accepted = false
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    res.setHeader("Content-Type", "text/plain; charset=utf-8")
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("X-Content-Type-Options", "nosniff")
    if (req.method !== "GET" || url.pathname !== "/callback") return res.writeHead(404).end("Not found.")
    // A stray request must not cancel the real browser sign-in.
    if (url.searchParams.get("state") !== state) return res.writeHead(400).end("Authorization state mismatch.")
    if (url.searchParams.has("iss") && url.searchParams.get("iss") !== metadata.issuer)
      return res.writeHead(400).end("OAuth issuer mismatch.")
    if (accepted) return res.writeHead(409).end("Authorization was already received.")
    const code = url.searchParams.get("code")
    const error = url.searchParams.get("error")
    if (!code && !error) return res.writeHead(400).end("Missing authorization code.")
    accepted = true
    settle(error ? { error: "box sign-in was declined. Try signing in again." } : { code })
    res.end(error ? "Sign-in declined. Return to NovaDesk." : "Signed in to box. Return to NovaDesk.")
  })
  await listen(server)
  server.unref()
  const close = () => {
    server.close()
    server.closeAllConnections()
  }
  const timer = setTimeout(() => {
    settle({ error: "box sign-in timed out. Try again in NovaDesk." })
    close()
  }, timeoutMs)
  timer.unref()
  try {
    const redirect = `http://127.0.0.1:${server.address().port}/callback`
    const registration = await json(metadata.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "box for NovaDesk",
        application_type: "native",
        redirect_uris: [redirect],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope,
      }),
    })
    if (
      !registration.client_id ||
      (registration.token_endpoint_auth_method && registration.token_endpoint_auth_method !== "none")
    )
      throw new Error("box did not register a public OAuth client.")
    const clientId = registration.client_id
    const url = new URL(metadata.authorization_endpoint)
    const params = {
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirect,
      scope,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }
    if (metadata.resource) params.resource = metadata.resource
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    let completed = false
    return {
      url: url.href,
      instructions: "Sign in to box in your browser, then return to NovaDesk. The browser must run on the same computer as NovaDesk.",
      method: "auto",
      async callback() {
        if (completed) return { type: "failed", error: "This sign-in was already completed. Start a new sign-in." }
        completed = true
        try {
          const response = await result
          if (response.error) return { type: "failed", error: response.error }
          const body = {
            grant_type: "authorization_code",
            code: response.code,
            redirect_uri: redirect,
            client_id: clientId,
            code_verifier: verifier,
          }
          if (metadata.resource) body.resource = metadata.resource
          const tokens = await json(metadata.token_endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(body),
          })
          const { type: _, ...auth } = credential(tokens, clientId, metadata)
          return { type: "success", ...auth }
        } catch (error) {
          return { type: "failed", error: error instanceof Error ? error.message : "box sign-in failed." }
        } finally {
          clearTimeout(timer)
          close()
        }
      },
    }
  } catch (error) {
    clearTimeout(timer)
    close()
    throw error
  }
}
