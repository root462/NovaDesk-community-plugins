// NovaDesk-native provider plugin for OpenMinds (https://openminds.one).
//
// Features:
// - Browser CDP sign-in (isolated profile), Web Token + Refresh Token sign-in,
//   and plain API Key sign-in
// - Automatic group API key discovery & conservative creation on sign-in
// - Model-aware group API key routing in auth.loader (supports separate Astra group)
// - Single-flight token refresh with rotation recovery and persistence retries
// - Live /v1/models discovery (filtering gpt-image*) with authoritative defaults
// - Balance, today's spend, and Astra dedicated credit usage windows
// - Verified daily credit claiming (preflight status -> POST daily -> postflight check)

import { openBrowserSession } from "./lib/browser.mjs"
import { createCheckinRunner, failed, ineligible } from "./lib/checkin.mjs"
import {
  API_BASE_URL,
  CHAT_SDK,
  LOGIN_URL,
  OpenMindsError,
  PROVIDER_ID,
  PROVIDER_NAME,
  clipMessage,
  isRecord,
  jwtExpiresAtMs,
  nonEmptyString,
} from "./lib/http.mjs"
import { resolveKeyForModel, syncAccountKeys } from "./lib/keys.mjs"
import { DEFAULT_MODELS, discoverModels } from "./lib/models.mjs"
import { createSessionManager, fetchProfile, normalizeAuth, refreshTokens } from "./lib/session.mjs"
import { readUsage } from "./lib/usage.mjs"

const BROWSER_LOGIN_TIMEOUT_MS = 5 * 60_000

export function extractModelFromBody(body) {
  let text = ""
  if (typeof body === "string") {
    text = body
  } else if (body instanceof ArrayBuffer) {
    text = new TextDecoder().decode(new Uint8Array(body))
  } else if (ArrayBuffer.isView(body)) {
    text = new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
  } else {
    return ""
  }
  if (!text.trim().startsWith("{")) return ""
  try {
    const parsed = JSON.parse(text)
    return nonEmptyString(parsed?.model)
  } catch {
    return ""
  }
}

function displayEmailOf(profile, label) {
  const custom = nonEmptyString(label)
  if (custom) return custom
  if (profile.email) return profile.email
  if (profile.username) return profile.username
  if (profile.userId) return `openminds-#${profile.userId}`
  return PROVIDER_NAME
}

function buildGroupNames(groups) {
  const out = {}
  for (const g of groups ?? []) {
    if (g?.id && g?.name) out[String(g.id)] = g.name
  }
  return out
}

async function hydrateSessionAccount(
  { accessToken, refreshToken = "", expiresAtMs = 0, label = "" },
  { fetchImpl, allowCreateKeys = true } = {},
) {
  let token = nonEmptyString(accessToken)
  let refresh = nonEmptyString(refreshToken)
  let expires = expiresAtMs || jwtExpiresAtMs(token)

  if (!token) {
    throw new OpenMindsError("缺少访问令牌（auth_token）", { kind: "auth" })
  }

  let profile
  try {
    profile = await fetchProfile(token, { fetchImpl })
  } catch (error) {
    if (error instanceof OpenMindsError && error.kind === "auth" && refresh) {
      const renewed = await refreshTokens(refresh, { fetchImpl })
      token = renewed.accessToken
      refresh = renewed.refreshToken
      expires = renewed.expiresAtMs
      profile = await fetchProfile(token, { fetchImpl })
    } else {
      throw error
    }
  }

  let keySync = { groupKeys: {}, defaultApiKey: "", defaultGroupId: "", groups: [] }
  try {
    keySync = await syncAccountKeys(token, { allowCreate: allowCreateKeys, fetchImpl })
  } catch {
    // Non-fatal during sign-in if key endpoint is temporarily unavailable;
    // user still keeps a valid session for usage/checkin and later key sync.
  }

  let modelGroupMap = {}
  if (Object.keys(keySync.groupKeys).length || keySync.defaultApiKey) {
    try {
      const discovered = await discoverModels(keySync.groupKeys, keySync.defaultApiKey, { fetchImpl })
      if (discovered?.modelGroupMap) modelGroupMap = discovered.modelGroupMap
    } catch {
      // Best-effort model-to-group mapping.
    }
  }

  const email = displayEmailOf(profile, label)
  const metadata = {
    authMode: "session",
    userId: profile.userId,
    email,
    username: profile.username,
    label: nonEmptyString(label),
    token,
    refreshToken: refresh,
    expiresAt: expires,
    apiKey: keySync.defaultApiKey,
    defaultGroupId: keySync.defaultGroupId,
    groupKeys: keySync.groupKeys,
    groupNames: buildGroupNames(keySync.groups),
    modelGroupMap,
  }

  return { token, refresh, expires, profile, metadata }
}

/**
 * Factory allowing dependency injection in unit tests.
 */
export function createOpenMindsServer({
  fetchImpl = globalThis.fetch,
  openBrowser = openBrowserSession,
  browserTimeoutMs = BROWSER_LOGIN_TIMEOUT_MS,
} = {}) {
  return async function server({ client } = {}, options = {}) {
    const allowCreateKeys = options?.autoCreateKeys !== false
    const sessions = createSessionManager(client, { fetchImpl })
    const checkinRunner = createCheckinRunner({ fetchImpl })

    const toast = async (message, variant = "info") => {
      try {
        await client?.tui?.showToast?.({ body: { title: PROVIDER_NAME, message, variant } })
      } catch {
        // Never fail plugin operations if host has no toast UI.
      }
    }

    return {
      config: async (cfg) => {
        cfg.provider ??= {}
        cfg.provider[PROVIDER_ID] ??= {}
        const p = cfg.provider[PROVIDER_ID]
        p.name ??= PROVIDER_NAME
        p.npm ??= CHAT_SDK
        p.api ??= API_BASE_URL
        p.models = { ...DEFAULT_MODELS, ...(p.models ?? {}) }
      },

      auth: {
        provider: PROVIDER_ID,
        methods: [
          {
            type: "oauth",
            label: "浏览器登录（推荐，支持模型/额度/每日领取）",
            prompts: [
              {
                type: "text",
                key: "label",
                message: "账号备注（可选）",
                placeholder: "留空自动使用站点邮箱或用户名",
                required: false,
              },
            ],
            async authorize(inputs = {}) {
              let browser
              try {
                browser = await openBrowser(LOGIN_URL)
              } catch (error) {
                return {
                  url: LOGIN_URL,
                  instructions: `无法自动打开浏览器（${clipMessage(error?.message || error, 160)}），请改用「网站访问令牌登录」。`,
                  method: "auto",
                  async callback() {
                    return { type: "failed", error: clipMessage(error?.message || error, 240) }
                  },
                }
              }

              return {
                url: LOGIN_URL,
                instructions: "请在打开的浏览器窗口中登录 OpenMinds（完成站点验证后会自动捕获会话并关闭窗口）。",
                method: "auto",
                async callback() {
                  try {
                    const captured = await browser.waitForSession(browserTimeoutMs)
                    if (!captured?.accessToken) {
                      return { type: "failed", error: "浏览器登录超时或窗口已关闭，未获取到会话令牌" }
                    }
                    const hydrated = await hydrateSessionAccount(
                      {
                        accessToken: captured.accessToken,
                        refreshToken: captured.refreshToken,
                        expiresAtMs: captured.expiresAtMs,
                        label: inputs?.label,
                      },
                      { fetchImpl, allowCreateKeys },
                    )
                    await toast(`${hydrated.metadata.email} 已登录 OpenMinds`, "info")
                    return {
                      type: "success",
                      access: hydrated.token,
                      refresh: hydrated.refresh,
                      expires: hydrated.expires,
                      metadata: hydrated.metadata,
                    }
                  } catch (error) {
                    return { type: "failed", error: clipMessage(error?.message || error, 300) }
                  } finally {
                    await browser.close().catch(() => {})
                  }
                },
              }
            },
          },
          {
            type: "api",
            keyless: true,
            label: "网站访问令牌登录（支持自动续期与每日领取）",
            prompts: [
              {
                type: "password",
                key: "accessToken",
                message: "OpenMinds 访问令牌（localStorage.auth_token）",
                placeholder: "粘贴浏览器 localStorage 中的 auth_token",
              },
              {
                type: "password",
                key: "refreshToken",
                message: "刷新令牌（可选，localStorage.refresh_token）",
                placeholder: "粘贴 refresh_token 以开启自动续期",
                required: false,
              },
              {
                type: "text",
                key: "label",
                message: "账号备注（可选）",
                placeholder: "留空自动使用站点邮箱或用户名",
                required: false,
              },
            ],
            async authorize(inputs = {}) {
              try {
                const hydrated = await hydrateSessionAccount(
                  {
                    accessToken: inputs?.accessToken,
                    refreshToken: inputs?.refreshToken,
                    label: inputs?.label,
                  },
                  { fetchImpl, allowCreateKeys },
                )
                await toast(`${hydrated.metadata.email} 已登录 OpenMinds`, "info")
                return {
                  type: "success",
                  key: hydrated.token,
                  metadata: hydrated.metadata,
                }
              } catch (error) {
                return { type: "failed", error: clipMessage(error?.message || error, 300) }
              }
            },
          },
          {
            type: "api",
            label: "API Key 登录（仅模型调用，无面板额度与每日领取）",
          },
        ],

        async loader(getAuth) {
          const auth = normalizeAuth(await getAuth())
          let apiKey = auth.apiKey || resolveKeyForModel(auth, "")
          let groupKeys = auth.groupKeys
          let modelGroupMap = auth.modelGroupMap

          if (auth.mode === "session" && !apiKey && auth.accessToken) {
            try {
              const { result } = await sessions.run(getAuth, (fresh) =>
                syncAccountKeys(fresh.accessToken, { allowCreate: false, fetchImpl }),
              )
              if (result?.defaultApiKey) apiKey = result.defaultApiKey
              if (result?.groupKeys && Object.keys(result.groupKeys).length) groupKeys = result.groupKeys
            } catch {
              // Keep going; request will surface auth error cleanly if no key exists.
            }
          }

          const effectiveAuth = { ...auth, apiKey, groupKeys, modelGroupMap }
          const hasMultipleGroups = Object.keys(groupKeys || {}).length > 1

          if (!hasMultipleGroups) {
            return {
              baseURL: API_BASE_URL,
              ...(apiKey ? { apiKey } : {}),
            }
          }

          const routeFetch = async (input, init = {}) => {
            const req = input instanceof Request ? input : null
            let modelId = extractModelFromBody(init?.body)
            if (!modelId && req && init?.body === undefined && req.method !== "GET" && req.method !== "HEAD") {
              try {
                modelId = extractModelFromBody(await req.clone().text())
              } catch {
                modelId = ""
              }
            }
            const chosenKey = resolveKeyForModel(effectiveAuth, modelId) || apiKey
            if (!chosenKey) return fetchImpl(input, init)
            const headers = new Headers(init?.headers ?? req?.headers ?? undefined)
            headers.set("Authorization", `Bearer ${chosenKey}`)
            return fetchImpl(input, { ...init, headers })
          }

          return {
            baseURL: API_BASE_URL,
            ...(apiKey ? { apiKey } : {}),
            fetch: routeFetch,
          }
        },

        async usage(getAuth) {
          const auth = normalizeAuth(await getAuth())
          if (auth.mode === "apikey") {
            return {
              plan: `${PROVIDER_NAME} (API Key)`,
              windows: [],
              signIn: "kept",
              error: "纯 API Key 登录不支持面板余额查询；如需余额与每日领取，请改用浏览器或网站令牌登录",
            }
          }
          if (!auth.accessToken) {
            return {
              plan: PROVIDER_NAME,
              windows: [],
              signIn: "expired",
              error: "缺少访问令牌，请重新登录 OpenMinds",
            }
          }
          try {
            const { result } = await sessions.run(getAuth, async (fresh, { refreshed }) => {
              const profile = await fetchProfile(fresh.accessToken, { fetchImpl })
              return readUsage(fresh.accessToken, { profile, fetchImpl, refreshed })
            })
            return result
          } catch (error) {
            if (error instanceof OpenMindsError && error.kind === "auth") {
              return {
                plan: PROVIDER_NAME,
                windows: [],
                signIn: "expired",
                error: clipMessage(error.message || "访问令牌已失效，请重新登录", 300),
              }
            }
            return {
              plan: PROVIDER_NAME,
              windows: [],
              signIn: "kept",
              error: clipMessage(error?.message || error, 300),
            }
          }
        },

        async checkin(getAuth) {
          const auth = normalizeAuth(await getAuth())
          if (auth.mode === "apikey") {
            return ineligible("纯 API Key 登录无法执行每日领取，请改用浏览器或网站令牌登录")
          }
          if (!auth.accessToken) {
            return failed("缺少访问令牌，请重新登录 OpenMinds")
          }
          try {
            const { result } = await sessions.run(getAuth, (fresh) =>
              checkinRunner.runCheckin(fresh.accessToken, {
                accountKey: fresh.userId || fresh.email || fresh.accessToken.slice(0, 24),
                fetchImpl,
              }),
            )
            return result
          } catch (error) {
            return failed(clipMessage(error?.message || error, 300))
          }
        },
      },

      provider: {
        id: PROVIDER_ID,
        async models(provider, { auth } = {}) {
          if (!auth) return provider.models
          const normalized = normalizeAuth(auth)
          const groupKeys = isRecord(normalized.groupKeys) ? normalized.groupKeys : {}
          const fallbackKey = normalized.apiKey
          if (!Object.keys(groupKeys).length && !fallbackKey) return provider.models
          try {
            const discovered = await discoverModels(groupKeys, fallbackKey, {
              baseUrl: API_BASE_URL,
              fetchImpl,
            })
            if (!discovered?.models || !Object.keys(discovered.models).length) return provider.models
            return discovered.models
          } catch {
            return provider.models
          }
        },
      },
    }
  }
}

export const server = createOpenMindsServer()
export default { id: PROVIDER_ID, server }
