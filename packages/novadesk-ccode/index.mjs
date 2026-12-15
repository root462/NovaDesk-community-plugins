// novadesk-ccode：把 CCode (ccode.si) 的订阅变成 novadesk 供应商。
//
// CCode 是 "the coding agent for every model, in your terminal"——自家 CLI
// （@ccode-si/cli）+ 自家的 Free / Starter / Pro 订阅与 5 小时/周/月限额；
// 插件用订阅的 API key（app.ccode.si/keys 创建）接入，与 Command Code 的
// 收录插件同一形态。
//
// 入口只导出一个插件函数——novadesk 会把入口文件的每个导出函数都当成插件调用，
// 辅助函数全部放在 lib/ 里（见插件开发文档「模块导出什么」）：
//   CCodePlugin() → 供应商 `ccode`
//
// 接入方式：agent 请求由 novadesk 网关转成 chat completions（@ai-sdk/openai-compatible），
// 插件的 loader 提供 baseURL 与自定义 fetch——在标准鉴权头之外补
// `x-ccode-client: ccode/1.12.2` 客户端标识。官方文档写明 free plan 只在官方应用内
// 可用（外部调用 403 plan_required）；实测服务端按该头放行（2026-11-28 free key 真机
// 验证），插件如实带上、并把这个弱门兼容写进 README 与 registry 摘要——free key
// 被拒时 fetch 把 403 翻译成双语提示（见 lib/usage.mjs planRequiredError）。

import { API_BASE, KEYS_URL, CLIENT_TAG, USER_AGENT, fetchJSON } from "./lib/platform.mjs"
import { FALLBACK_MODELS, catalogToModels, MAX_CONCURRENCY } from "./lib/catalog.mjs"
import { limitsToNovaDesk, keyToNovaDesk, planRequiredError } from "./lib/usage.mjs"

const MODEL_REFRESH_MS = 60_000

function retryDelay(header, now) {
  const value = header?.trim() ?? ""
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  return Number.isFinite(delay) ? Math.max(MODEL_REFRESH_MS, delay) : MODEL_REFRESH_MS
}

// novadesk 契约：入口的每个导出函数被调用一次就直接返回 hooks（amd-cloud 同款），
// 目录缓存随函数作用域共享（模块加载时创建一份）。
function makeCCode() {
  // 同一 key 只保留一份目录和一次在途刷新。
  const catalogs = new Map()

  async function listModels(key) {
    let entry = catalogs.get(key)
    if (!entry) {
      entry = { refreshAt: 0 }
      catalogs.set(key, entry)
    }
    if (entry.pending) return entry.pending
    // 空目录（catalog 失败）时不缓存 60s —— 下次调用重试，避免一次失败冻结一分钟。
    if (Date.now() < entry.refreshAt && entry.current) return entry.current

    entry.pending = (async () => {
      const res = await fetchJSON(`${API_BASE}/models`, key)
      const now = Date.now()
      entry.refreshAt = now + (res.retryAfter ? retryDelay(res.retryAfter, now) : MODEL_REFRESH_MS)
      if (res.retryAfter) {
        // 限流退避：保留上一次成功的目录，本次不更新。
      } else if (res.ok) {
        try {
          // 验证目录后再缓存原始响应，保留每个调用方自己的模型默认值。
          catalogToModels(res.data)
          entry.current = entry.lastGood = res.data
        } catch {
          // 空目录（如服务端收紧后 free key 无头目录）时不更新缓存，
          // 保持上次成功值；本次返回 undefined 触发静态表兜底。
        }
      }
      return entry.current
    })().finally(() => {
      entry.pending = undefined
    })
    return entry.pending
  }

  return { listModels }
}

export const CCodePlugin = async function ccodePlugin() {
  const { listModels } = makeCCode()
    return {
      // 供应商与静态兜底模型。用 ??= 以免覆盖用户在 plugins.json 里的同名配置。
      config: async (cfg) => {
        cfg.provider ??= {}
        cfg.provider.ccode ??= {
          name: "CCode",
          npm: "@ai-sdk/openai-compatible", // chat completions
          api: API_BASE,
          models: FALLBACK_MODELS,
        }
      },

      auth: {
        provider: "ccode",
        maxConcurrency: MAX_CONCURRENCY,
        methods: [
          {
            type: "api",
            label: "CCode API key",
            placeholder: "sk-…",
            // novadesk api method 不带 authorize 时 key 原样保存；无效 key 由首个请求的
            // 401 触发 novadesk 的账号标记（401 原样透传，fetch 里不拦）。
          },
        ],
        async loader(getAuth) {
          const auth = await getAuth()
          if (auth?.type !== "api") return {}
          return {
            baseURL: API_BASE,
            async fetch(input, init) {
              const headers = new Headers(init?.headers)
              headers.set("user-agent", USER_AGENT)
              // free plan 外部调用的服务端门槛；付费 key 带上无害。
              headers.set("x-ccode-client", CLIENT_TAG)
              const res = await fetch(input, { ...init, headers })
              if (res.status === 403) {
                // 403 plan_required：free key 从外部调用被拒（或服务端收紧了客户端
                // 校验）。原样透传对用户只是干巴巴的 vendor 错误体——改写成双语
                // 提示（保留状态码让调用方按 4xx 处理，不重试）。
                // 用 clone 读 body：非 plan_required 的 403 仍要把原响应（连同 body）
                // 完整交回 novadesk，text() 消费掉原流会让调用方拿到空 body。
                // 只认 code 精确等于 plan_required 才改写：非 JSON 的 403（WAF/
                // Cloudflare 页等）原样透传，不误导付费用户去"升级 plan"。
                let code = null
                try {
                  const parsed = JSON.parse(await res.clone().text())
                  code = parsed?.error?.code ?? null
                } catch {
                  // 非 JSON 错误体：原样透传
                }
                if (code === "plan_required") {
                  return new Response(JSON.stringify({ error: { message: planRequiredError(), type: "permission_error", code: "plan_required" } }), {
                    status: 403,
                    headers: { "content-type": "application/json" },
                  })
                }
              }
              return res
            },
          }
        },
        async usage(getAuth) {
          const auth = await getAuth()
          if (auth?.type !== "api") {
            return { plan: "CCode", error: "Not signed in to CCode / 尚未登录 CCode", windows: [] }
          }
          const key = auth.key

          const [limits, keyInfo] = await Promise.all([
            fetchJSON(`${API_BASE}/limits`, key),
            fetchJSON(`${API_BASE}/key`, key).catch(() => ({ ok: false, status: 0, data: null })),
          ])

          if (!limits.ok) {
            if (limits.status === 401) {
              return { plan: "CCode", error: "Invalid CCode key, sign in again / CCode 密钥无效，请重新登录", windows: [] }
            }
            return {
              plan: "CCode",
              error:
                limits.status === 0
                  ? `CCode unreachable: ${limits.error} / CCode 不可达：${limits.error}`
                  : `CCode quota query failed (HTTP ${limits.status}) / CCode 额度查询失败（HTTP ${limits.status}）`,
              windows: [],
            }
          }

          const out = limitsToNovaDesk(limits.data)
          if (out.error) return out

          // 付费 plan 的 credits 余额作为补充窗口（free plan credits.limit=0，跳过）。
          const balance = keyToNovaDesk(keyInfo?.data)
          if (balance) out.windows.push(balance)
          return out
        },
      },

      provider: {
        id: "ccode",
        async models(providerModels, { auth } = {}) {
          const hostProvider = providerModels.id === "ccode"
          const defaults = hostProvider ? providerModels.models : providerModels
          if (auth?.type !== "api" || !auth.key) return defaults
          const catalog = await listModels(auth.key)
          if (catalog) return catalogToModels(catalog, defaults)
          if (!hostProvider) return defaults
          // 告诉 novadesk 静态表不是实时目录，即使本次查询没有发 HTTP 请求。
          return { ...defaults, [Symbol.for("novadesk.fellBack")]: true }
        },
      },
    }
}

// 仅供单测对齐的内部件；导出纪律：辅助成员收进 _internal，避免被当插件入口误调。
export const _internal = { PLAN_REQUIRED_HINT: planRequiredError(), CCODE_KEYS_URL: KEYS_URL }
