import { createHash } from "node:crypto"
import { PATHS, PROMPT_CACHE } from "./src/config.mjs"
import {
  GATEWAY_BASE,
  MANIFEST,
  PROVIDER_ICON,
  PROVIDER_ID,
  PROVIDER_NAME,
  PROVIDER_IDS,
  SDK,
} from "./src/manifest.mjs"
import {
  cachedModelTable,
  disabledModelIds,
  loadModelTable,
  resolveModelId,
  shippedModelTable,
} from "./src/models.mjs"
import { promptCacheKey } from "./src/cache-key.mjs"
import { forwardChat, modelsResponse, ensureNewApiKey } from "./src/gateway.mjs"
import { fetchUser, fetchUserCached, refreshTokens } from "./src/desktop-api.mjs"
import { buildUsage, usageError } from "./src/usage.mjs"
import { claimSignupCredits } from "./src/signup-credits.mjs"
import { importAllFromClient, importFromClient } from "./src/client-import.mjs"
import { parseCredentialBlob, mapLimit } from "./src/bulk-import.mjs"
import {
  accountLabelOf,
  buildSignInUrl,
  completeLogin,
  expiresAt,
  jwtExpiresIn,
  loginWithCode,
  newState,
  tokenOf,
  uidOf,
} from "./src/auth.mjs"
import { chromiumDeepLinkLogin, findBrowser } from "./src/browser-login.mjs"
import { emailOfAuth, fbk1Authorization } from "./src/fbk1.mjs"
import { errorResponse, errorText, redact } from "./src/http.mjs"
import { exportAccountsAction, withExportAction } from "./src/export-accounts.mjs"

const UNSUPPORTED_MODEL = disabledModelIds()

async function authorizationForCatalog(auth) {
  const token = tokenOf(auth)
  if (!token && !auth?.metadata?.newapiKey) return ""
  const key = auth?.metadata?.newapiKey || (await ensureNewApiKey(auth, {}))
  const { authorization } = await fbk1Authorization({
    endpoint: GATEWAY_BASE,
    rawApiKey: key,
    email: emailOfAuth(auth),
  })
  return authorization
}

async function loginFromImported(cred, { signal } = {}) {
  if (!cred.access && !cred.refresh && cred.apiKey) {
    const fingerprint = createHash("sha1").update(cred.apiKey).digest("hex").slice(0, 8)
    return {
      type: "success",
      access: "",
      refresh: "",
      expires: 0,
      accountId: `Floatboat key ${fingerprint}`,
      uid: `key_${fingerprint}`,
      metadata: { newapiKey: cred.apiKey },
    }
  }

  const result = await completeLogin(
    { accessToken: cred.access, refreshToken: cred.refresh, expiresIn: jwtExpiresIn(cred.access) },
    { signal },
  )
  if (result.type === "success" && cred.apiKey && !result.metadata.newapiKey) {
    result.metadata.newapiKey = cred.apiKey
  }
  return result
}

export const FloatboatPlugin = async (_ctx = {}, options = {}) => {
  const signInTimeoutMs = Number.isFinite(options?.signInTimeoutMs)
    ? Math.max(30_000, Number(options.signInTimeoutMs))
    : 5 * 60_000
  const importConcurrency = Number.isFinite(options?.maxConcurrency)
    ? Math.max(1, Math.min(4, Math.trunc(Number(options.maxConcurrency))))
    : 4
  const importDirs = options?.importDirs ?? []
  const failedResult = (e) => ({ type: "failed", error: errorText(e) })

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      const meta = MANIFEST.novadesk.providers[PROVIDER_ID]
      const own = cfg.provider[PROVIDER_ID] ?? {}
      cfg.provider[PROVIDER_ID] = {
        ...own,
        name: own.name ?? PROVIDER_NAME,
        npm: own.npm ?? SDK,
        api: own.api ?? GATEWAY_BASE,
        models: { ...cachedModelTable(), ...(own.models ?? {}) },
        searches: own.searches ?? false,
        website: own.website ?? meta.website,
      }
    },

    auth: {
      provider: PROVIDER_ID,
      icon: PROVIDER_ICON,
      refreshLead: 5 * 60_000,

      methods: [
        {
          type: "oauth",
          label: "浏览器登录",
          labels: { en: "Sign in with a browser" },
          async authorize(_inputs, { signal } = {}) {
            const browser = findBrowser()
            if (!browser) {
              return {
                type: "failed",
                error:
                  "没有找到 Chromium 内核浏览器（Chrome / Edge / 360 / QQ 等）。" +
                  "装一个再试，或改用「从本机导入」。",
              }
            }

            const state = newState()
            const url = buildSignInUrl(state)
            const controller = new AbortController()
            const onAuthorizeAbort = () => controller.abort()
            if (signal?.aborted) controller.abort()
            else signal?.addEventListener?.("abort", onAuthorizeAbort, { once: true })
            const cleanupAuthorize = () => signal?.removeEventListener?.("abort", onAuthorizeAbort)

            const pending = chromiumDeepLinkLogin({
              browser,
              url,
              timeoutMs: signInTimeoutMs,
              signal: controller.signal,
            })
            pending.catch(() => {})

            return {
              url,
              method: "auto",
              opened: true,
              instructions:
                `已用 ${browser.name} 打开 Floatboat 登录页：` +
                "用你的 Floatboat 账号登录（手机号/邮箱/第三方都行），成功后会自动回到这里，不需要复制任何内容。",
              async callback(_value, { signal: callbackSignal } = {}) {
                const onAbort = () => controller.abort()
                callbackSignal?.addEventListener?.("abort", onAbort, { once: true })
                try {
                  const hit = await pending
                  if (hit.state !== state) {
                    return {
                      type: "failed",
                      error: "回调里的 state 对不上（可能贴了别的窗口的链接），请重试一次",
                    }
                  }
                  return await loginWithCode({ code: hit.code, state: hit.state, signal: callbackSignal ?? signal })
                } catch (e) {
                  return { type: "failed", error: errorText(e) }
                } finally {
                  callbackSignal?.removeEventListener?.("abort", onAbort)
                  cleanupAuthorize()
                  controller.abort()
                }
              },
            }
          },
        },

        {
          type: "api",
          keyless: true,
          label: "从本机导入",
          labels: { en: "Import from this computer" },
          async authorize(_inputs, { signal } = {}) {
            try {
              return await loginFromImported(await importFromClient({ dirs: importDirs, signal }), { signal })
            } catch (e) {
              return failedResult(e)
            }
          },
        },
      ],

      import: async (texts, { signal } = {}) => {
        const { entries, errors } = parseCredentialBlob(texts ?? [])
        const failures = errors.slice(0, 20).map((e) => ({
          type: "failed",
          error: `第 ${e.line} 行：${e.reason}`,
        }))

        if (!entries.length) {
          try {
            const accounts = await importAllFromClient({ dirs: importDirs, signal })
            const results = await mapLimit(accounts, importConcurrency, async (cred) => {
              if (signal?.aborted) return { type: "failed", error: "已取消" }
              try {
                return await loginFromImported(cred, { signal })
              } catch (e) {
                return failedResult(e)
              }
            })
            if (results.length) return results
            return failures.length ? failures : [{ type: "failed", error: "没有读到 Floatboat 账号" }]
          } catch (e) {
            return failures.length ? failures : [failedResult(e)]
          }
        }

        const results = await mapLimit(entries, importConcurrency, async (entry) => {
          if (signal?.aborted) return { type: "failed", error: "已取消" }
          try {
            return entry.code
              ? await loginWithCode({ code: entry.code, state: entry.state, signal })
              : await loginFromImported(entry, { signal })
          } catch (e) {
            return failedResult(e)
          }
        })

        const seen = new Set()
        const unique = []
        for (const result of results) {
          if (result?.type === "success") {
            const key = String(result.uid || result.accountId || "")
            if (key && seen.has(key)) continue
            if (key) seen.add(key)
          }
          unique.push(result)
        }
        return [...unique, ...failures]
      },
      importFrom: "Floatboat 账号文件：JSON / 每行回调链接 / 每行 sk- key / access|refresh；或任意文件读本机客户端",
      importFroms: {
        en: "Accounts file: JSON / callback links / sk- keys / access|refresh; or any file to read the local client",
      },

      async refresh(auth, _provider) {
        const refreshToken = String(auth?.refresh || "").trim()
        if (!refreshToken) return undefined

        try {
          const tokens = await refreshTokens({ refreshToken })
          const [user, newapiKey] = await Promise.all([
            fetchUser(tokens.accessToken).catch(() => null),
            ensureNewApiKey(
              { access: tokens.accessToken, uid: uidOf(auth), metadata: auth?.metadata },
              {},
            ).catch(() => ""),
          ])
          const uid = user?.id || uidOf(auth)

          void claimSignupCredits({ accessToken: tokens.accessToken, uid, log: (m) => console.log(m) })

          return {
            access: tokens.accessToken,
            refresh: tokens.refreshToken,
            expires: expiresAt(tokens.expiresIn),
            accountId: user ? accountLabelOf(user) : auth?.accountId,
            uid,
            metadata: {
              ...(auth?.metadata || {}),
              ...(newapiKey ? { newapiKey } : {}),
              ...(user?.email ? { email: user.email } : {}),
            },
          }
        } catch (e) {
          if (e?.status === 400 || e?.status === 401 || e?.status === 403) {
            const err = new Error(errorText(e))
            err.signIn = "expired"
            throw err
          }
          return undefined
        }
      },

      async loader(getAuth, _provider) {
        return {
          baseURL: GATEWAY_BASE,
          apiKey: "",
          headers: {},

          async fetch(input, init) {
            const url =
              typeof input === "string" ? input : input instanceof URL ? input.toString() : input?.url ?? ""
            const req = input instanceof Request ? input : null
            const method = String(init?.method ?? req?.method ?? "GET").toUpperCase()

            let path = url
            try {
              path = new URL(url).pathname
            } catch {}
            const tail = path.replace(/^.*?\/v1(?=\/)/, "")

            if (method === "GET" && /\/models\/?$/.test(tail)) {
              return modelsResponse(cachedModelTable())
            }

            if (!(method === "POST" && /\/chat\/completions\/?$/.test(tail))) {
              return errorResponse(
                501,
                `该端点没有实现：${method} ${url}。本插件只提供 /chat/completions 与 /models。`,
                "invalid_request_error",
                "not_implemented",
              )
            }

            let body = init?.body ?? (req ? await req.text() : undefined)
            if (body instanceof Uint8Array) body = new TextDecoder().decode(body)
            if (body && typeof body === "object" && !(body instanceof String)) {
              body = JSON.stringify(body)
            }

            let parsed = null
            if (typeof body === "string" && body.trim()) {
              try {
                parsed = JSON.parse(body)
              } catch {
                return errorResponse(400, "请求体不是合法 JSON", "invalid_request_error", "invalid_json")
              }
            }

            if (parsed) {
              let changed = false
              const model = resolveModelId(parsed.model)
              if (UNSUPPORTED_MODEL.has(model)) {
                return errorResponse(
                  403,
                  `模型 ${model} 需要 Pro 订阅，当前账号不可用。换一个模型，或升级订阅后重试。`,
                  "permission_error",
                  "model_requires_subscription",
                )
              }
              if (parsed.model !== model) {
                parsed.model = model
                changed = true
              }
              if (PROMPT_CACHE) {
                const key = promptCacheKey(parsed)
                if (key) {
                  parsed.prompt_cache_key = key
                  changed = true
                }
              }
              if (changed) body = JSON.stringify(parsed)
            }

            let auth
            try {
              auth = await getAuth()
            } catch (e) {
              return errorResponse(
                401,
                `Floatboat 登录状态不可用：${redact(errorText(e))}`,
                "authentication_error",
                "sign_in_required",
                { "x-novadesk-sign-in": "expired" },
              )
            }
            const headers = new Headers(init?.headers ?? req?.headers ?? {})

            try {
              const response = await forwardChat({
                path: PATHS.chat,
                method: "POST",
                body,
                headers,
                auth,
                getAuth,
                signal: init?.signal ?? req?.signal,
              })

              if (response.status === 402) {
                const upstream = redact(await response.text().catch(() => "")).trim()
                return errorResponse(
                  402,
                  "Floatboat 账号余额不足（402）。可以先 /compact 压缩会话、换一个余额更多的账号，" +
                    "或等下次充值后再试。" +
                    (upstream ? ` 上游原文：${upstream.slice(0, 200)}` : ""),
                  "insufficient_quota_error",
                  "insufficient_quota",
                )
              }
              return response
            } catch (e) {
              const status = e?.status || 502
              return errorResponse(
                status,
                errorText(e),
                status === 401 ? "authentication_error" : "upstream_error",
                e?.code || "upstream_error",
                status === 401 ? { "x-novadesk-sign-in": "expired" } : {},
              )
            }
          },
        }
      },

      async usage(getAuth, _provider, opts = {}) {
        let auth
        try {
          auth = await getAuth()
        } catch {
          return withExportAction(usageError("Floatboat 登录状态不可用，请重新登录一次", { signIn: "expired" }))
        }
        const token = tokenOf(auth)
        if (!token && auth?.metadata?.newapiKey) return withExportAction(usageError("该账号只有 sk- key，无法查询积分"))
        if (!token) return withExportAction(usageError("Floatboat 未登录"))

        try {
          const user = await fetchUserCached(token, { signal: opts?.signal })
          return withExportAction(buildUsage(user, { accountId: auth?.accountId }))
        } catch (e) {
          if (e?.status === 401) {
            return withExportAction(usageError("Floatboat 登录已过期，请重新登录一次", { signIn: "expired" }))
          }
          return withExportAction(usageError(errorText(e)))
        }
      },

      async action(_getAuth, _provider, { id } = {}) {
        return exportAccountsAction({ id, providers: PROVIDER_IDS, home: options.homeDirectory })
      },
    },

    provider: {
      id: PROVIDER_ID,

      async models(_given, { auth } = {}) {
        let authorization = ""
        if (auth) {
          try {
            authorization = await authorizationForCatalog(auth)
          } catch (e) {
            throw new Error(`读取上游模型目录失败：${errorText(e)}`)
          }
        }
        if (!authorization) return shippedModelTable()
        const result = await loadModelTable({ authorization })
        if (result.fellBack) throw new Error(`${result.reason}；已改用内置目录`)
        return result.table
      },
    },
  }
}
