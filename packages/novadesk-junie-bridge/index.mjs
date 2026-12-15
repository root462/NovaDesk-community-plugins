import { DISPLAY_NAME, INGRAZZIO_BASE, OAUTH, PROVIDER_ID } from "./lib/config.mjs"
import {
  createTokenManager,
  readCliCredentials,
  refreshAccessToken,
  signInWithRefreshToken,
  startPkceLogin,
} from "./lib/auth.mjs"
import {
  discoverModels,
  getBaselineDescriptors,
  toNovaDeskModelsMap,
} from "./lib/models.mjs"
import { makeNovaDeskFetch } from "./lib/ingrazzio.mjs"
import { usageHook } from "./lib/usage.mjs"

export async function JunieUltimatePlugin(input, options = {}) {
  const pluginOptions = options ?? {}

  return {
    config: async (cfg = {}) => {
      cfg.provider ??= {}
      const existing = cfg.provider[PROVIDER_ID] ?? {}
      const baseline = toNovaDeskModelsMap(getBaselineDescriptors({ includeFree: true }), {
        providerId: PROVIDER_ID,
      })
      cfg.provider[PROVIDER_ID] = {
        ...existing,
        name: existing.name ?? DISPLAY_NAME,
        npm: existing.npm ?? "@ai-sdk/openai",
        api: existing.api ?? `${INGRAZZIO_BASE}/v1`,
        models: { ...baseline, ...(existing.models ?? {}) },
      }
    },

    auth: {
      provider: PROVIDER_ID,
      maxConcurrency: 4,
      refreshLead: OAUTH.refreshLeadMs,

      methods: [
        {
          type: "oauth",
          label: "从本机 Junie CLI 导入登录态",
          async authorize() {
            return {
              url: "",
              instructions: "从本机 Junie CLI 读取登录态。",
              method: "auto",
              callback: async () => {
                const res = await readCliCredentials()
                if (!res.ok) {
                  return { type: "failed", error: `未找到可用的 Junie CLI 登录态（${res.reason}）。` }
                }
                return {
                  type: "success",
                  key: res.auth.access,
                  access: res.auth.access,
                  accessToken: res.auth.accessToken,
                  idToken: res.auth.idToken,
                  refresh: res.auth.refresh,
                  expires: res.auth.expires,
                  accountId: res.auth.accountId,
                  metadata: {
                    ...(res.auth.metadata ?? {}),
                    email: res.auth.email || res.auth.accountId,
                  },
                }
              },
            }
          },
        },
        {
          type: "oauth",
          label: "浏览器登录（JetBrains 账号）",
          async authorize() {
            try {
              const session = await startPkceLogin({ proxy: pluginOptions.proxy })
              return {
                url: session.url,
                instructions: session.instructions,
                method: session.method,
                callback: session.callback,
              }
            } catch (err) {
              return {
                type: "failed",
                error: `无法开始登录：${String(err?.message ?? err).slice(0, 300)}`,
              }
            }
          },
        },
        {
          type: "api",
          label: "Junie API key (perm-*)",
          placeholder: "perm-…",
        },
        {
          type: "api",
          label: "Refresh token (oW66… / fHx…)",
          prompts: [{ type: "password", key: "refresh", message: "Junie refresh token" }],
          async authorize(inputs = {}) {
            try {
              return await signInWithRefreshToken(inputs.refresh, { proxy: pluginOptions.proxy })
            } catch (err) {
              return {
                type: "failed",
                error: `refresh token 无效或上游拒绝：${String(err?.message ?? err).slice(0, 300)}`,
              }
            }
          },
        },
      ],

      async loader(getAuth, provider) {
        const mergedOptions = { ...pluginOptions, ...(provider?.options ?? {}) }
        const auth = await getAuth().catch(() => null)
        if (!auth || (!auth.access && !auth.key)) {
          return {
            baseURL: `${INGRAZZIO_BASE}/v1`,
            apiKey: "",
            fetch: async () =>
              new Response(
                JSON.stringify({
                  error: {
                    message: "Junie 尚未登录，请在 novadesk 中添加或切换账号",
                    type: "auth_error",
                  },
                }),
                { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } },
              ),
          }
        }

        const tokenManager = createTokenManager({
          getAuth,
          proxy: mergedOptions.proxy,
        })

        return {
          baseURL: `${INGRAZZIO_BASE}/v1`,
          apiKey: "junie-managed",
          fetch: makeNovaDeskFetch(tokenManager, {
            proxy: mergedOptions.proxy,
            cliVersion: mergedOptions.cliVersion,
            purpose: mergedOptions.purpose,
          }),
        }
      },

      async refresh(auth) {
        return refreshAccessToken(auth, { proxy: pluginOptions.proxy })
      },

      async usage(getAuth) {
        return usageHook(getAuth, { proxy: pluginOptions.proxy })
      },
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider, { auth, refresh } = {}) {
        const providerId = provider?.id ?? PROVIDER_ID
        const fallback = () =>
          toNovaDeskModelsMap(getBaselineDescriptors({ includeFree: true }), { providerId })

        if (!auth || (!auth.access && !auth.key)) {
          return fallback()
        }

        const tokenManager = createTokenManager({
          getAuth: async () => auth,
          proxy: pluginOptions.proxy,
        })
        const cacheKey = auth.accountId || auth.email || auth.metadata?.email || "default"

        try {
          const token = await tokenManager.getToken()
          try {
            const descriptors = await discoverModels(token, {
              proxy: pluginOptions.proxy,
              includeFree: true,
              cacheKey,
              force: Boolean(refresh),
              throwOnAllAuthErrors: true,
            })
            return toNovaDeskModelsMap(descriptors, { providerId })
          } catch (err) {
            if (err?.status === 401 && auth.refresh) {
              const freshToken = await tokenManager.getToken({ forceRefresh: true })
              const descriptors = await discoverModels(freshToken, {
                proxy: pluginOptions.proxy,
                includeFree: true,
                cacheKey,
                force: true,
              })
              return toNovaDeskModelsMap(descriptors, { providerId })
            }
            throw err
          }
        } catch {
          return fallback()
        }
      },
    },
  }
}

export const _internal = {
  createTokenManager,
  discoverModels,
  readCliCredentials,
  refreshAccessToken,
  signInWithRefreshToken,
  startPkceLogin,
  toNovaDeskModelsMap,
  usageHook,
}

export default { id: PROVIDER_ID, server: JunieUltimatePlugin }
