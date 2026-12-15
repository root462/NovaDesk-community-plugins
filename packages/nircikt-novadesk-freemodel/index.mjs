// novadesk-FreeModel —— freemodel.in 一体化插件
//
// 一个插件里做完这些事：
//   · 登录：fm_ 密钥粘贴 / 邮箱+密码（自动解滑片拼图）/ 自动注册（同样自动解拼图）
//   · 反代：/v1/chat/completions 与 /v1/models 原样透传（含 SSE 流）
//   · 额度：/api/telegram/status 的 1M 免费额度 + /dashboard/usage/data 的按天用量
//   · 活动：Telegram 验证解锁（状态与深链随额度卡片给出）
//   · 签到 hook：不造假签到，如实回读「本月剩余额度 / 未解锁提醒」

import { freeModelAuth, keyOf } from "./src/auth.mjs"
import { createCatalog, createRelay, PLUGIN_VERSION } from "./src/relay.mjs"
import { createUsageReader } from "./src/usage.mjs"
import { createCheckinHook } from "./src/checkin.mjs"
import {
  BASE,
  ICON,
  PROVIDER,
  PROVIDER_NAME,
  PROVIDER_WEBSITE,
  SDK,
  modelsForConfig,
  modelsForProvider,
} from "./src/context.mjs"

export const FreeModelPlugin = async (ctx = {}, options = {}) => {
  const fetchImpl = typeof options?.fetch === "function" ? options.fetch : globalThis.fetch
  const catalog = createCatalog({ fetchImpl })
  const usageReader = createUsageReader({ fetchImpl })
  const checkin = createCheckinHook({ fetchImpl })
  const logger = (message, level = "info") => {
    try {
      ctx?.client?.app?.log?.({ service: "freemodel", level, message })
    } catch {
      // 没有日志通道就算了
    }
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: SDK,
        api: BASE,
        models: modelsForConfig(),
        searches: false,
        website: PROVIDER_WEBSITE,
      }
      cfg.provider[PROVIDER].website ??= PROVIDER_WEBSITE
    },

    auth: {
      provider: PROVIDER,
      icon: ICON,
      // 上游免费档硬限 3 并发（FREE_LIMITS.concurrent），给 4 会稳定吃 429
      maxConcurrency: 3,

      methods: freeModelAuth({ fetchImpl }),

      async loader(getAuth) {
        const base = {
          baseURL: BASE,
          apiKey: "",
          // 第十五轮修 catalog 的 0.3 时漏了这里：base UA 还停在 0.1，与 relay/catalog 两个出口不一致
          headers: { "user-agent": `novadesk-freemodel/${PLUGIN_VERSION}` },
        }
        let auth = null
        try {
          auth = await getAuth()
        } catch {
          auth = null
        }
        const key = keyOf(auth)
        if (!key) {
          return {
            ...base,
            fetch: async () => new Response(
              JSON.stringify({
                error: {
                  message: "还没有登录 FreeModel：在 novadesk 里选「fm_ 密钥」或「邮箱密码登录」",
                  type: "freemodel_error",
                  code: "sign_in_required",
                },
              }),
              { status: 401, headers: { "content-type": "application/json" } },
            ),
          }
        }
        // 预热模型目录（失败不影响请求）
        catalog.read(key).catch(() => {})
        return {
          ...base,
          fetch: createRelay({ getAuth, fetchImpl, catalog, onEvent: logger }),
        }
      },

      async usage(getAuth) {
        let auth = null
        try {
          auth = await getAuth()
        } catch {
          return { error: "读取登录态失败", windows: [] }
        }
        return usageReader.read(auth)
      },

      checkin,
    },

    provider: {
      id: PROVIDER,
      async models(_fallback, { auth } = {}) {
        const key = keyOf(auth)
        if (key) {
          const models = await catalog.read(key)
          if (models && Object.keys(models).length > 0) return models
        }
        return modelsForProvider()
      },
    },

  }
}

export default FreeModelPlugin
