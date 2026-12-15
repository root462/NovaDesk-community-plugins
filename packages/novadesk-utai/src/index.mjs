// The UT account provider for novadesk.
//
// One account is one UTxxxxxx path on the service, with its own API key:
// https://ai.uniontech.com/UTxxxxxx/v1. NovaDesk keeps as many as are
// signed in, and each request goes to its own account's base with that
// account's key.
//
// A base is read once every ten minutes: GET /models for the list, and a
// POST to each endpoint with a body that can't succeed, so the plugin
// knows which of chat, embeddings, rerank, images, speech and the rest
// the account really serves. The models it can't call aren't listed (a
// switch turns that off).

import {
  NPM,
  ORIGIN,
  PROVIDER,
  PROVIDER_NAME,
  accountOfAuth,
  baseOfAuth,
  clip,
  keyOfAuth,
  metadataOf,
  normalizeBase,
} from "./base.mjs"
import { errorOf, maskKey, normalizeKey, request } from "./http.mjs"
import { parseAccounts } from "./accounts.mjs"
import { buildModels } from "./models.mjs"
import { clearScans, mapLimit, scanBase, scanMessage } from "./scan.mjs"

// The scan is the plugin's own step, asked for from the account's card.
const SCAN_ACTION = "scan-endpoints"
const SCAN_LABEL = "重新扫描端点"

// OPTIONS are the switches novadesk shows for this provider. Both change
// the list, so both ask novadesk to relist the account when flipped.
const OPTIONS = [
  {
    key: "scan-endpoints",
    label: "扫描可用端点",
    labels: { en: "Scan endpoints" },
    description: "读取模型列表时探测对话、向量、重排等端点，只保留账户真正能用的模型。",
    descriptions: {
      en: "Probe chat, embeddings, rerank and other endpoints when the model list is read, keeping only the models the account can call.",
    },
    default: true,
    filtersModels: true,
  },
  {
    key: "hide-unsupported",
    label: "隐藏端点不支持的模型",
    labels: { en: "Hide unsupported models" },
    description: "扫描说某个端点不存在时，不列出走这个端点的模型（如没有 /embeddings 就不列向量模型）。",
    descriptions: {
      en: "Leave out models whose endpoint the scan says is missing (no /embeddings, no embedding models).",
    },
    default: true,
    filtersModels: true,
  },
]

const PROMPTS = [
  {
    type: "text",
    key: "account",
    message: "UT 账号或账户地址",
    messages: { en: "UT account or base URL" },
    placeholder: "UT000001",
    validate: (value) => {
      try {
        normalizeBase(value)
        return undefined
      } catch (err) {
        return err.message
      }
    },
  },
  {
    type: "password",
    key: "apiKey",
    message: "这个账户的 API Key",
    messages: { en: "API key for this account" },
    placeholder: "sk-…",
    validate: (value) => {
      try {
        normalizeKey(value)
        return undefined
      } catch (err) {
        return err.message
      }
    },
  },
]

export const UtaiPlugin = async (input = {}, options = {}) => {
  const option = (key, fallback) => {
    const value = input?.novadesk?.option?.(PROVIDER, key)
    return typeof value === "boolean" ? value : fallback
  }
  const scanEnabled = () => option("scan-endpoints", options["scan-endpoints"] ?? true)
  const hideUnsupported = () => option("hide-unsupported", options["hide-unsupported"] ?? true)

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: NPM,
        api: `${ORIGIN}/v1`,
        models: {},
      }
    },

    auth: {
      provider: PROVIDER,
      methods: [
        {
          type: "api",
          label: "UT 账号 + API Key",
          labels: { en: "UT account + API key" },
          placeholder: "UT000001 与该账户的 API Key",
          prompts: PROMPTS,
          authorize: async (inputs = {}, { signal } = {}) => {
            let base
            try {
              base = normalizeBase(inputs.account ?? inputs.baseURL ?? inputs.url ?? "")
            } catch (err) {
              return { type: "failed", error: err.message }
            }
            let key
            try {
              key = normalizeKey(inputs.apiKey ?? inputs.key ?? "")
            } catch (err) {
              return { type: "failed", error: err.message }
            }
            try {
              const record = await scanBase({ baseURL: base.baseURL, key, signal, deep: false })
              return {
                type: "success",
                key,
                accountId: base.accountId,
                metadata: metadataOf(base, record),
              }
            } catch (err) {
              return { type: "failed", error: `${base.accountId}：${err.message}` }
            }
          },
        },
      ],

      importFrom: "选择账号文件（每行“UT000001,API_KEY”，也可以是一段 JSON）",
      importFroms: { en: "Choose an accounts file (UT000001,API_KEY per line, or JSON)" },
      import: async (texts = [], { signal } = {}) => {
        const { entries, problems } = parseAccounts(texts)
        const results = problems.map((problem) => ({
          type: "failed",
          error: problem.line > 0 ? `第 ${problem.line} 行：${problem.error}` : problem.error,
        }))
        if (!entries.length && !results.length) {
          return [{ type: "failed", error: "文件里没有读到账号（每行“UT000001,API_KEY”）" }]
        }
        const checked = await mapLimit(entries, 4, async (entry) => {
          try {
            const record = await scanBase({ baseURL: entry.baseURL, key: entry.key, signal, deep: false })
            return {
              type: "success",
              key: entry.key,
              accountId: entry.accountId,
              metadata: metadataOf(normalizeBase(entry.baseURL), record),
            }
          } catch (err) {
            return { type: "failed", error: `${entry.accountId}（${maskKey(entry.key)}）：${err.message}`, accountId: entry.accountId }
          }
        })
        return [...results, ...checked].slice(0, 100)
      },

      // loader gives novadesk the account's base and key, and the fetch that
      // signs every request with them.
      loader: async (getAuth, provider) => {
        const auth = (await getAuth()) ?? {}
        const base = baseOfAuth(auth)
        const key = keyOfAuth(auth)
        if (!base) throw new Error("这个账户没有保存账户地址，请重新登录")
        if (!key) throw new Error("这个账户没有 API Key，请重新登录")
        return {
          apiKey: key,
          baseURL: base,
          fetch: async (request, init = {}) => signedFetch(request, init, key),
        }
      },

      // The service reports no usage at all. A card with numbers made up
      // for it would be a lie, and the endpoints a base answers are not
      // usage either, so the card carries only what is true: the account,
      // a read that says its key still works, and the scan's own button.
      usage: async (getAuth, provider, { signal } = {}) => {
        const auth = (await getAuth()) ?? {}
        const base = baseOfAuth(auth)
        const key = keyOfAuth(auth)
        const account = accountOfAuth(auth) || base
        const actions = [{ id: SCAN_ACTION, label: SCAN_LABEL }]
        if (!base || !key) return { error: "账户缺少地址或 API Key，请重新登录", actions }
        try {
          const res = await request(`${base}/models`, { key, signal })
          if (!res.ok) throw errorOf(res.status, res.text, "读取模型列表")
          return { user: account, signIn: "kept", actions }
        } catch (err) {
          return { error: err.message, signIn: err.signIn === "expired" ? "expired" : "", actions }
        }
      },

      action: async (getAuth, provider, { id, signal } = {}) => {
        if (id !== SCAN_ACTION) throw new Error(`不认识的操作：${clip(id, 40)}`)
        const auth = (await getAuth()) ?? {}
        const base = baseOfAuth(auth)
        const key = keyOfAuth(auth)
        if (!base || !key) throw new Error("账户缺少地址或 API Key，请重新登录")
        const record = await scanBase({ baseURL: base, key, signal, refresh: true, deep: scanEnabled() })
        return { message: scanMessage(record, accountOfAuth(auth) || base) }
      },

      options: OPTIONS,
    },

    provider: {
      id: PROVIDER,
      models: async (provider, { auth, signal, refresh } = {}) => {
        const base = baseOfAuth(auth)
        const key = keyOfAuth(auth)
        const account = accountOfAuth(auth) || base
        if (!base) throw new Error("这个账户没有保存账户地址，请重新登录")
        if (!key) throw new Error("这个账户没有 API Key，请重新登录")

        const record = await scanBase({ baseURL: base, key, signal, refresh, deep: scanEnabled() })
        if (!record.models.length) {
          const err = new Error(`${account} 没有返回任何模型`)
          err.signIn = ""
          throw err
        }
        const { models, dropped } = buildModels(record, { account, hideUnsupported: hideUnsupported() })
        if (!Object.keys(models).length) {
          throw new Error(`${account} 的 ${dropped} 个模型都不在探测到的端点上（可在供应商设置里关掉“隐藏端点不支持的模型”）`)
        }
        return models
      },
    },
  }
}

// signedFetch is the account's own fetch: its key on every request, and
// novadesk told when the service turns that key away, so the account is
// marked as needing a sign-in.
async function signedFetch(input, init, key) {
  const held = typeof input === "string" || input instanceof URL ? null : input
  const url = held ? held.url : String(input)
  const headers = new Headers(init?.headers ?? held?.headers)
  headers.set("Authorization", `Bearer ${key}`)
  if (!headers.has("Accept")) headers.set("Accept", "application/json")

  const method = init?.method ?? held?.method ?? "GET"
  let body = init?.body
  if (body === undefined && held && method !== "GET" && method !== "HEAD") body = held.body

  const opts = { method, headers, body, signal: init?.signal ?? held?.signal ?? undefined }
  if (body !== undefined && body !== null && typeof body !== "string" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer) && !(body instanceof FormData) && !(body instanceof URLSearchParams) && !(body instanceof Blob)) {
    opts.duplex = "half"
  }

  const res = await fetch(url, opts)
  if (res.status === 401 || res.status === 403) return markExpired(res)
  return res
}

// markExpired adds novadesk's own header to an answer that says the key is
// no good; the body stays the vendor's, streaming as it came.
function markExpired(res) {
  const headers = new Headers(res.headers)
  headers.set("X-NovaDesk-Sign-In", "expired")
  try {
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  } catch {
    return res
  }
}

// clearScanCache forgets cached scans, for tests and for a base that
// moved.
export { clearScans as clearScanCache }

export default UtaiPlugin
