import {
  DEFAULT_AUTH_BASE,
  DEFAULT_CLIENT_VERSION,
  DiaAuthError,
  createDeviceIdentity,
  createDiaAuthClient,
  fetchViaNodeHttp,
  parseCallbackInput,
} from "./dia-auth.mjs"
import { COUNTERABUSE_STATUS, DEFAULT_API_BASE, DIA_MODELS, createDiaDirectClient } from "./dia-client.mjs"
import {
  createChromiumFetch,
  findChromiumBinary,
  getSharedChromiumTransport,
} from "./chromium-fetch.mjs"
import { createDiaLocalBrowserClient } from "./local-provider.mjs"

export const PROVIDER_ID = "dia"
const EXPIRY_SKEW_MS = 30_000
const REFRESH_LEAD_MS = 5 * 60 * 1000
const LOCAL_BROWSER_KEYS = new Set(["local", "local-browser", "local_browser", "browser", "ax", "uia", "dia-local"])

/**
 * Detects an anti-abuse (HTTP 470) response produced by the direct client, so the
 * provider can transparently replay the identical request through the local Dia app.
 */
/**
 * 选项模型是布尔（NovaDesk 的 option 只支持开关），所以：
 *   true  → 强制用 Chromium 传输层
 *   false → auto（有 Chromium 就用，没有才退回 Node；不再等于「强制 Node」）
 *   "node" / "chromium" / "auto" 等字符串留给环境变量与高级配置
 *   undefined / null / "" → auto
 * 想强制 Node 原生传输用 DIA_TRANSPORT=node 或 options.direct_transport="node"。
 */
export function resolveTransportMode(raw) {
  if (raw === true) return "chromium"
  if (raw === false) return "auto"
  if (raw === undefined || raw === null) return "auto"
  const text = String(raw).trim().toLowerCase()
  if (!text) return "auto"
  if (text === "true") return "chromium"
  if (text === "false") return "auto"
  if (text === "chromium" || text === "browser" || text === "chrome") return "chromium"
  if (text === "node" || text === "undici" || text === "native") return "node"
  return "auto"
}

/**
 * 本地 Dia 通路「起不来」的响应：Dia 没开、没有聊天窗口、辅助功能被拒。
 * 这些是可预判的不可用，可以在反向兜底里安全地改走直连（不涉及重复提交）。
 */
/**
 * 把「登录/刷新被反滥用拦截」和「凭据真的失效」区分开：
 * 前者不该让宿主整个 provider 挂掉（本地通路或现有 token 还能用），后者必须让用户重新登录。
 */
export function isCounterabuseError(err) {
  if (!err) return false
  if (Number(err.status) === COUNTERABUSE_STATUS) return true
  const text = `${err.code || ""} ${err.message || ""}`.toLowerCase()
  return text.includes("counterabuse") || text.includes("suspicious_activity")
}

export function isLocalUnavailableResponse(resp) {
  if (!resp || typeof resp.status !== "number") return false
  return resp.status === 503 || resp.status === 403
}

export function isCounterabuseResponse(resp) {
  if (!resp || typeof resp !== "object") return false
  if (resp.status === COUNTERABUSE_STATUS) return true
  const headers = resp.headers
  if (headers && typeof headers.get === "function" && headers.get("x-dia-counterabuse") === "1") return true
  return false
}

/** Materializes a request body so the same request can be issued twice. */
export async function replayableInit(init = {}) {
  const body = init.body
  if (body === undefined || body === null) return init
  if (typeof body === "string") return init
  if (body instanceof Uint8Array) return init
  try {
    if (typeof body === "object" && typeof body.getReader === "function") {
      return { ...init, body: await new Response(body).text() }
    }
    return { ...init, body: await new Response(body).text() }
  } catch {
    return init
  }
}

/** Copies a response while adding a marker header (body stream stays intact). */
export function tagResponse(resp, name, value) {
  try {
    const headers = new Headers(resp.headers)
    headers.set(name, value)
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers,
    })
  } catch {
    return resp
  }
}

export function isLocalBrowserKey(rawKey) {
  const text = String(rawKey || "").trim()
  if (!text) return false
  if (LOCAL_BROWSER_KEYS.has(text.toLowerCase())) return true
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === "object") {
        if (parsed.localBrowser === true || parsed.local_browser === true) return true
        if (typeof parsed.mode === "string" && LOCAL_BROWSER_KEYS.has(parsed.mode.trim().toLowerCase())) return true
      }
    } catch {
      // ignore invalid JSON
    }
  }
  return false
}

export function isLocalBrowserAuth(auth) {
  if (!auth || typeof auth !== "object") return false
  if (auth.type === "api") return isLocalBrowserKey(auth.key)
  return false
}

export function buildModelCatalog() {
  const models = {}
  for (const spec of DIA_MODELS) {
    models[spec.id] = {
      id: spec.id,
      name: spec.name,
      attachment: true,
      reasoning: spec.reasoning,
      temperature: true,
      tool_call: true,
      limit: {
        context: spec.context,
        output: spec.output,
      },
      modalities: {
        input: ["text", "image"],
        output: ["text"],
      },
    }
  }
  return models
}

export function parseManualAuthKey(rawKey) {
  const text = String(rawKey || "").trim()
  if (!text) return null
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === "object") {
        return {
          accessToken: String(parsed.accessToken || parsed.access_token || parsed.access || "").trim(),
          refreshToken: String(parsed.refreshToken || parsed.refresh_token || parsed.refresh || "").trim(),
          expiresAt: Number(parsed.expiresAt || parsed.expires || 0) || 0,
        }
      }
    } catch {
      // fall through as raw token
    }
  }
  // Treat JWT-like three-segment token without refresh as access token only if explicitly prefixed with "bearer:"
  if (/^bearer\s+/i.test(text)) {
    return { accessToken: text.replace(/^bearer\s+/i, "").trim(), refreshToken: "", expiresAt: 0 }
  }
  return { accessToken: "", refreshToken: text, expiresAt: 0 }
}

export function createDiaProviderHooks(input = {}, options = {}) {
  const deviceIdentity = options.deviceIdentity || createDeviceIdentity({ stateDir: options.stateDir })
  const authClient =
    options.authClient ||
    createDiaAuthClient({
      authBase: options.authBase || DEFAULT_AUTH_BASE,
      clientVersion: options.clientVersion || DEFAULT_CLIENT_VERSION,
      deviceIdentity,
      // 登录接口同样被按指纹风控：走同一个解析出来的传输层
      fetchImpl: (url, init) => resolveTransportFetch()(url, init),
      fallbackFetch: options.fetchImpl ? null : fetchViaNodeHttp,
    })

  const novadeskOptions = input?.novadesk?.options && typeof input.novadesk.options === "object" ? input.novadesk.options : undefined
  const toolBridgeEnabled = () => {
    if (typeof input?.novadesk?.option === "function") {
      const val = input.novadesk.option(PROVIDER_ID, "tool_bridge")
      if (typeof val === "boolean") return val
    }
    if (typeof options.tool_bridge === "boolean") return options.tool_bridge
    if (typeof options.toolBridge === "boolean") return options.toolBridge
    if (typeof novadeskOptions?.tool_bridge === "boolean") return novadeskOptions.tool_bridge
    if (typeof novadeskOptions?.toolBridge === "boolean") return novadeskOptions.toolBridge
    return true
  }

  const localBrowserEnabled = () => {
    if (typeof input?.novadesk?.option === "function") {
      const val = input.novadesk.option(PROVIDER_ID, "local_browser")
      if (typeof val === "boolean") return val
    }
    if (typeof options.local_browser === "boolean") return options.local_browser
    if (typeof options.localBrowser === "boolean") return options.localBrowser
    if (typeof novadeskOptions?.local_browser === "boolean") return novadeskOptions.local_browser
    if (typeof novadeskOptions?.localBrowser === "boolean") return novadeskOptions.localBrowser
    return false
  }

  // 470 自动接管：直连通路被反滥用拦截时，同一请求改由本机官方客户端发出。
  const localBrowserFallbackEnabled = () => {
    if (typeof input?.novadesk?.option === "function") {
      const val = input.novadesk.option(PROVIDER_ID, "local_browser_fallback")
      if (typeof val === "boolean") return val
    }
    if (typeof options.local_browser_fallback === "boolean") return options.local_browser_fallback
    if (typeof options.localBrowserFallback === "boolean") return options.localBrowserFallback
    if (typeof novadeskOptions?.local_browser_fallback === "boolean") return novadeskOptions.local_browser_fallback
    if (typeof novadeskOptions?.localBrowserFallback === "boolean") return novadeskOptions.localBrowserFallback
    return true
  }

  // ── 传输层选择 ────────────────────────────────────────────────────────────────
  // Dia 的反滥用层按 TLS/HTTP2 指纹判定请求来源：Node 的 undici/node:https 会被
  // 直接 470，而同样的请求从真 Chromium 页面发出则是 200/401。所以默认把「最后一跳
  // HTTP」交给后台 headless Chromium，BCNY 加密仍在 Node 里算。
  const requestedTransport = () => {
    let raw
    if (typeof input?.novadesk?.option === "function") {
      raw = input.novadesk.option(PROVIDER_ID, "direct_transport")
    }
    if (raw === undefined || raw === null || raw === "") {
      raw = options.direct_transport ?? novadeskOptions?.direct_transport ?? process.env.DIA_TRANSPORT
    }
    return resolveTransportMode(raw)
  }

  let chromiumTransport = options.chromiumTransport || null
  let chromiumFetch = null
  let chromiumFailed = null

  function resolveTransportFetch() {
    if (options.fetchImpl) return options.fetchImpl // 显式注入（测试 / 自定义代理）
    if (chromiumFetch) return chromiumFetch
    const mode = requestedTransport()
    if (mode === "node" || chromiumFailed) return globalThis.fetch
    try {
      if (!chromiumTransport) {
        const bin = options.chromium_bin || process.env.DIA_CHROMIUM_BIN || findChromiumBinary()
        if (!bin) {
          if (mode === "chromium") {
            throw new Error(
              "CHROMIUM_NOT_FOUND: 直连传输层需要 Chromium 内核浏览器（Chrome / Chromium / Edge），或用 DIA_CHROMIUM_BIN 指定",
            )
          }
          chromiumFailed = "no-chromium"
          return globalThis.fetch
        }
        chromiumTransport = getSharedChromiumTransport({
          bin,
          profileDir: options.chromium_profile || process.env.DIA_CHROMIUM_PROFILE || null,
        })
      }
      chromiumFetch = createChromiumFetch({ transport: chromiumTransport })
      return chromiumFetch
    } catch (err) {
      chromiumFailed = err?.message || String(err)
      if (mode === "chromium") throw err
      return globalThis.fetch
    }
  }

  const directClient =
    options.directClient ||
    createDiaDirectClient({
      apiBase: options.apiBase || DEFAULT_API_BASE,
      clientVersion: options.clientVersion || DEFAULT_CLIENT_VERSION,
      deviceIdentity,
      bridgeTools: toolBridgeEnabled,
      fetchImpl: (url, init) => resolveTransportFetch()(url, init),
    })

  const localBrowserClient =
    options.localBrowserClient ||
    createDiaLocalBrowserClient({
      bridge: options.localBridge || null,
      bridgeConfig: options.localBridgeConfig || {},
      bridgeTools: options.localBridgeTools === true,
      timeoutMs: options.localTimeoutMs,
    })

  // Per-refresh-token in-memory cache & single-flight refresh lock.
  const tokenCache = new Map()
  const inflightRefresh = new Map()

  async function persistRefreshedAuth(auth, entry) {
    const setAuth = input?.client?.auth?.set
    if (typeof setAuth !== "function" || !auth || typeof auth !== "object") return
    try {
      if (auth.type === "oauth") {
        const body = {
          type: "oauth",
          refresh: entry.refreshToken,
          access: entry.accessToken,
          expires: entry.expiresAt,
          ...(auth.accountId ? { accountId: auth.accountId } : {}),
        }
        await setAuth({ path: { id: PROVIDER_ID }, body })
      } else if (auth.type === "api" && entry.refreshToken) {
        const body = {
          type: "api",
          key: JSON.stringify({
            accessToken: entry.accessToken,
            refreshToken: entry.refreshToken,
            expiresAt: entry.expiresAt,
          }),
        }
        await setAuth({ path: { id: PROVIDER_ID }, body })
      }
    } catch {
      // non-fatal: keep refreshed token in memory even if host persistence fails
    }
  }

  async function refreshEntryWithLock(cacheKey, email, signal, auth = null) {
    if (inflightRefresh.has(cacheKey)) {
      return inflightRefresh.get(cacheKey)
    }
    const promise = (async () => {
      const currentRefresh = tokenCache.get(cacheKey)?.refreshToken || cacheKey
      const refreshed = await authClient.refresh(currentRefresh, { email, signal })
      const nextRefresh = refreshed.refreshToken || currentRefresh
      const entry = {
        accessToken: refreshed.accessToken,
        refreshToken: nextRefresh,
        expiresAt: refreshed.expiresAt || Date.now() + 3600_000,
      }
      tokenCache.set(cacheKey, entry)
      if (nextRefresh !== cacheKey) {
        tokenCache.set(nextRefresh, entry)
      }
      if (auth) {
        await persistRefreshedAuth(auth, entry)
      }
      return entry
    })()
    inflightRefresh.set(cacheKey, promise)
    try {
      return await promise
    } finally {
      inflightRefresh.delete(cacheKey)
    }
  }

  async function refreshWithLock(cacheKey, email, signal, auth = null) {
    const entry = await refreshEntryWithLock(cacheKey, email, signal, auth)
    return entry.accessToken
  }

  async function resolveTokenFromAuth(auth, { forceRefresh = false, signal } = {}) {
    if (!auth || typeof auth !== "object") {
      throw new DiaAuthError("Not signed in to Dia. Connect your Dia account in NovaDesk provider settings.", {
        status: 401,
      })
    }

    if (auth.type === "oauth") {
      const refresh = String(auth.refresh || "").trim()
      const access = String(auth.access || "").trim()
      const expires = Number(auth.expires || 0)
      const cached = refresh ? tokenCache.get(refresh) : null

      if (!forceRefresh) {
        if (cached && cached.accessToken && (!cached.expiresAt || cached.expiresAt > Date.now() + EXPIRY_SKEW_MS)) {
          return cached.accessToken
        }
        if (access && (!expires || expires > Date.now() + EXPIRY_SKEW_MS)) {
          return access
        }
      }
      if (!refresh) {
        if (!forceRefresh && access) return access
        throw new DiaAuthError("Dia access token expired and no refresh token is stored. Sign in again.", {
          status: 401,
        })
      }
      return refreshWithLock(refresh, String(auth.accountId || ""), signal, auth)
    }

    if (auth.type === "api") {
      const parsed = parseManualAuthKey(auth.key)
      if (!parsed || (!parsed.accessToken && !parsed.refreshToken)) {
        throw new DiaAuthError("Invalid Dia token configuration.", { status: 401 })
      }
      const refresh = parsed.refreshToken
      const cached = refresh ? tokenCache.get(refresh) : null
      if (!forceRefresh) {
        if (cached && cached.accessToken && (!cached.expiresAt || cached.expiresAt > Date.now() + EXPIRY_SKEW_MS)) {
          return cached.accessToken
        }
        if (parsed.accessToken && (!parsed.expiresAt || parsed.expiresAt > Date.now() + EXPIRY_SKEW_MS)) {
          return parsed.accessToken
        }
      }
      if (!refresh) {
        if (!forceRefresh && parsed.accessToken) return parsed.accessToken
        throw new DiaAuthError("Dia access token expired and no refreshToken was provided.", { status: 401 })
      }
      return refreshWithLock(refresh, "", signal, auth)
    }

    throw new DiaAuthError(`Unsupported Dia auth type: ${String(auth.type || "unknown")}`, { status: 401 })
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER_ID] ??= {
        name: "Dia",
        npm: "@ai-sdk/anthropic",
        api: "https://ai-service.diabrowser.engineering/v1",
        models: buildModelCatalog(),
      }
    },

    auth: {
      provider: PROVIDER_ID,
      refreshLead: REFRESH_LEAD_MS,
      options: [
        {
          key: "direct_transport",
          label: "直连走 Chromium（抗 470，推荐）/ Direct via Chromium",
          description:
            "开：直连的最后一跳交给后台 headless Chromium 发出，绕开服务端按 TLS/HTTP2 指纹做的 470 拦截。关：等同上一条（探测到 Chromium 才用）；想强制 Node 原生传输请设 DIA_TRANSPORT=node。",
          default: true,
        },
        {
          key: "local_browser",
          label: "改用本地 Dia 客户端（兜底）/ Local Dia client",
          description:
            "开：请求由本机 Dia 官方客户端发出（免登录、天然免疫 470），需要 Dia 在后台开着窗口并有辅助功能授权。它是兜底通路，默认关。",
          default: false,
        },
        {
          key: "local_browser_fallback",
          label: "两条通路互相兜底（推荐）/ Auto-switch both ways",
          description:
            "直连遇到 HTTP 470 时自动改走本地 Dia；本地 Dia 起不来（未运行 / 无窗口 / 无授权）且有账号凭据时自动改走直连。",
          default: true,
        },
        {
          key: "tool_bridge",
          label: "启用工具调用桥接 / Enable tool bridge",
          description:
            "Bridge non-allowlisted tools and MCP tools through prompt tags so Claude Code / DSH tools work seamlessly.",
          default: true,
        },
      ],
      async refresh(auth) {
        if (!auth || typeof auth !== "object") return undefined
        if (isLocalBrowserAuth(auth)) return undefined
        if (auth.type === "oauth") {
          const refresh = String(auth.refresh || "").trim()
          if (!refresh) return undefined
          try {
            const entry = await refreshEntryWithLock(refresh, String(auth.accountId || ""))
            return {
              access: entry.accessToken,
              refresh: entry.refreshToken,
              expires: entry.expiresAt,
            }
          } catch (err) {
            // 刷新被 470 counterabuse 拦截：不是凭据失效，别把整个 provider 弄挂。
            // 宿主会继续用现有 access token；真的过期了，对话阶段会拿到 470 →
            // 自动走本地 Dia 通路（local_browser_fallback）。
            if (isCounterabuseError(err)) return undefined
            throw err
          }
        }
        return undefined
      },
      methods: [
        {
          type: "api",
          label: "本地 Dia 浏览器后台模式 (推荐 · 免登录抗 470)",
          placeholder: "输入 local 即可启用 / Type: local",
        },
        {
          type: "oauth",
          label: "Dia SSO 登录 (邮箱)",
          prompts: [
            {
              type: "text",
              key: "email",
              message: "Dia 账号邮箱 / Dia account email",
              placeholder: "you@example.com",
              validate: (value) => {
                const v = typeof value === "string" ? value.trim() : ""
                if (!v || !v.includes("@")) return "请输入有效的 Dia 邮箱地址 / Enter a valid email"
                return undefined
              },
            },
          ],
          async authorize(inputs = {}) {
            const email = String(inputs.email || "").trim()
            const sso = await authClient.beginSso(email)
            return {
              url: sso.redirectUrl,
              instructions:
                "在浏览器中完成 Dia / Atlassian 登录，复制最终回跳地址（或 code）粘贴到下方。/ Complete Dia SSO in your browser and paste the callback URL (or code) below.",
              method: "code",
              async callback(rawInput) {
                try {
                  const { code, state } = parseCallbackInput(rawInput, sso.state)
                  if (!code) return { type: "failed", error: "Missing authorization code in callback input." }
                  const creds = await authClient.completeSso({
                    email: sso.email,
                    code,
                    state: state || sso.state,
                  })
                  return {
                    type: "success",
                    refresh: creds.refreshToken,
                    access: creds.accessToken,
                    expires: creds.expiresAt || Date.now() + 3600_000,
                    accountId: creds.email || creds.userId,
                  }
                } catch (err) {
                  return { type: "failed", error: err?.message || String(err || "Dia sign-in failed") }
                }
              },
            }
          },
        },
        {
          type: "api",
          label: "手动导入 Dia Refresh Token",
          placeholder: "Paste Dia refresh token (or JSON { refreshToken })",
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth().catch(() => undefined)
        if (!auth) return {}
        const resolveAccessToken = async ({ forceRefresh = false, signal } = {}) => {
          const latestAuth = (await getAuth().catch(() => undefined)) || auth
          return resolveTokenFromAuth(latestAuth, { forceRefresh, signal })
        }
        const directFetch = directClient.createAnthropicFetch(resolveAccessToken)
        const localFetch = localBrowserClient.createAnthropicFetch()
        return {
          baseURL: "https://dia.local/v1",
          apiKey: "dia-bridge",
          fetch: async (reqInput, init) => {
            const latestAuth = (await getAuth().catch(() => undefined)) || auth
            const localAuthOnly = isLocalBrowserAuth(latestAuth) // api key 填 local：没有 Dia 账号凭据
            const replayable = await replayableInit(init)

            if (localAuthOnly || localBrowserEnabled()) {
              const local = await localFetch(reqInput, replayable)
              // 本地通路「起不来」（Dia 未运行 / 没有聊天窗口 / 辅助功能未授权）时，
              // 只要手里有账号凭据就改走直连，别让宿主卡在 503；
              // 纯 local 认证没有凭据可退，原样返回。
              if (localAuthOnly || !localBrowserFallbackEnabled() || !isLocalUnavailableResponse(local)) {
                return local
              }
              const direct = await directFetch(reqInput, replayable)
              return tagResponse(direct, "x-dia-bridge-mode", "direct-fallback")
            }

            const resp = await directFetch(reqInput, replayable)
            if (!isCounterabuseResponse(resp) || !localBrowserFallbackEnabled()) {
              return resp
            }
            // HTTP 470: the upstream counterabuse layer refuses non-official clients.
            // Replay the identical payload through the local Dia app instead.
            const local = await localFetch(reqInput, replayable)
            const tagged = tagResponse(local, "x-dia-bridge-mode", "local-browser-fallback")
            try {
              // 让宿主/doctor 能看出直连是哪一层被拦的
              const headers = new Headers(tagged.headers)
              headers.set("x-dia-bridge-direct-status", String(resp.status))
              return new Response(tagged.body, { status: tagged.status, statusText: tagged.statusText, headers })
            } catch {
              return tagged
            }
          },
        }
      },
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider) {
        return { ...buildModelCatalog(), ...(provider?.models || {}) }
      },
    },
  }
}
