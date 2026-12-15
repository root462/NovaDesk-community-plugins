import { api, inferenceFetch, readList, readPlatform } from "./src/zenmux.mjs"
import { allowedModels, listModels } from "./src/models.mjs"
import { builderUsage, paygUsage } from "./src/usage.mjs"
import { createWarmupController } from "./src/warmup-loop.mjs"

const builder = {
  id: "zenmux-builder",
  name: "ZenMux Builder Plan",
  label: "Builder Subscription Key",
  labelZh: "Builder 订阅 Key",
  hint: "sk-subs-…",
}
const payg = {
  id: "zenmux-payg",
  name: "ZenMux PAYG",
  label: "Pay As You Go Key",
  labelZh: "按量付费 Key",
  hint: "sk-payg-…",
}

const extraUsageOption = {
  key: "extra-usage",
  label: "Extra Usage via ZenMux",
  labels: { zh: "由 ZenMux 处理 Extra Usage" },
  description: "Match the Extra Usage switch in the ZenMux console. On lets ZenMux handle overage on the subscription key. Off lets NovaDesk use the quota for routing.",
  descriptions: { zh: "请与 ZenMux 控制台的 Extra Usage 开关保持一致。开启后，超额计费交给 ZenMux。关闭后，额度由 NovaDesk 用于路由。" },
  default: false,
  placement: "top",
}

const autoWarmup7dOption = {
  key: "auto-warmup-7d",
  label: "Auto warm-up 7-day window",
  labels: { zh: "自动预热 7 天窗口" },
  description: "Send one short request when the 7-day rolling window resets and has not started yet. Requires a matching Platform Key and Extra Usage turned off.",
  descriptions: { zh: "7 天滚动窗口重置且尚未启动时，自动发送一条短请求以启动计时。需要同账号的 Platform Key，并先关闭 Extra Usage。" },
  confirm: "Automatic warm-up sends one short request using your Builder Key when the 7-day window resets and may use plan quota. Confirm both keys belong to the same account and Extra Usage is off in ZenMux.",
  confirms: { zh: "开启后，7 天窗口重置时将自动使用 Builder Key 发送一条短请求，可能消耗少量套餐额度。请确认两把 Key 来自同一账号，且 ZenMux 控制台的 Extra Usage 已关闭。" },
  default: false,
}

const autoWarmup5hOption = {
  key: "auto-warmup-5h",
  label: "Auto warm-up 5-hour window",
  labels: { zh: "自动预热 5 小时窗口" },
  description: "Send one short request when the 5-hour rolling window resets and has not started yet. Holds back before configured daily warm-up times.",
  descriptions: { zh: "5 小时滚动窗口重置且尚未启动时，自动发送一条短请求以启动计时。临近每日定时预热时间前会自动暂缓。" },
  confirm: "Automatic warm-up sends one short request using your Builder Key when the 5-hour window resets and may use plan quota. Confirm both keys belong to the same account and Extra Usage is off in ZenMux.",
  confirms: { zh: "开启后，5 小时窗口重置时将自动使用 Builder Key 发送一条短请求，可能消耗少量套餐额度。请确认两把 Key 来自同一账号，且 ZenMux 控制台的 Extra Usage 已关闭。" },
  default: false,
}

const keyText = value => typeof value === "string" ? value.trim() : ""

function signIn(account) {
  return {
    type: "api",
    label: account.label,
    labels: { zh: account.labelZh },
    placeholder: account.hint,
    prompts: [
      {
        type: "password",
        key: "platformKey",
        message: "Platform Key for usage monitoring (optional)",
        messages: { zh: "Platform Key（用于查询用量，可留空）" },
        placeholder: "sk-mgmt-…",
      },
    ],
  }
}

function providerPlugin(account, isBuilder, input = {}, pluginOptions = {}) {
  const novadesk = input?.novadesk
  const directory = typeof input?.directory === "string" ? input.directory : ""
  const endpoint = isBuilder ? "subscription" : "balance"
  const formatUsage = isBuilder ? builderUsage : paygUsage
  const extraUsage = () => isBuilder && novadesk?.option?.(account.id, extraUsageOption.key) === true
  const warm7d = () => isBuilder && novadesk?.option?.(account.id, autoWarmup7dOption.key) === true
  const warm5h = () => isBuilder && novadesk?.option?.(account.id, autoWarmup5hOption.key) === true

  const warmup = isBuilder
    ? createWarmupController({
      providerId: account.id,
      directory,
      getConfig: () => ({
        extraUsage: extraUsage(),
        warm5h: warm5h(),
        warm7d: warm7d(),
        dailyTimes: pluginOptions?.dailyWarmupTimes,
      }),
      reportUsage: call => {
        try {
          novadesk?.usage?.(account.id, call)
        } catch {}
      },
    })
    : null

  return {
    async config(cfg) {
      cfg.provider ??= {}
      cfg.provider[account.id] = {
        name: account.name,
        npm: "@ai-sdk/openai-compatible",
        api: api.openai,
        models: {},
      }
    },
    auth: {
      provider: account.id,
      methods: [signIn(account)],
      ...(isBuilder && { options: [extraUsageOption, autoWarmup7dOption, autoWarmup5hOption] }),
      async loader(getAuth) {
        if (!keyText((await getAuth())?.key)) return {}
        return {
          async fetch(input, init) {
            const key = keyText((await getAuth())?.key)
            if (!key) throw Object.assign(new Error("ZenMux inference key is missing."), { signIn: "expired" })
            return inferenceFetch(input, init, key)
          },
        }
      },
      async usage(getAuth, _provider, { signal } = {}) {
        const auth = await getAuth()
        const platformKey = keyText(auth?.metadata?.platformKey)
        const empty = { plan: account.name, windows: [], signIn: "kept" }
        if (!platformKey) {
          return { ...empty, error: "Add a Platform Key (sk-mgmt-…) to this sign-in to view ZenMux usage." }
        }
        try {
          const data = await readPlatform(endpoint, platformKey, signal)
          const overage = extraUsage()
          const usage = formatUsage(data, overage)
          if (warmup) {
            const key = keyText(auth?.key)
            const accountId = typeof novadesk?.account === "function" ? novadesk.account(account.id) : account.id
            warmup.observe({ accountId, key, platformKey, detail: data })
          }
          return usage
        } catch (error) {
          return { ...empty, error: error.message }
        }
      },
    },
    provider: {
      id: account.id,
      async models(_provider, { auth, signal } = {}) {
        const key = keyText(auth?.key)
        if (!key) return {}
        const platformKey = keyText(auth?.metadata?.platformKey)
        const [listed, metadata, tiers, detail] = await Promise.all([
          readList("models", key, signal),
          readList("catalog", "", signal).catch(() => []),
          isBuilder ? readList("plans", "", signal) : null,
          isBuilder && platformKey ? readPlatform("subscription", platformKey, signal) : null,
        ])
        const allowed = isBuilder ? allowedModels(tiers, detail?.plan?.tier, Boolean(platformKey)) : null
        return listModels(listed, metadata, allowed, account.id)
      },
    },
  }
}

export async function ZenMuxBuilder(input = {}, pluginOptions = {}) {
  return providerPlugin(builder, true, input, pluginOptions)
}

export async function ZenMuxPayg(input = {}) {
  return providerPlugin(payg, false, input)
}
