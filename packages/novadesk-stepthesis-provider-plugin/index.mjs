// StepFun StepThesis（阶跃科研助力计划）provider plugin for novadesk and OpenCode.
//
// Gateway: https://co.air-outer.com/v1
//   - GET  /v1/models              (Authorization: Bearer ak-...)
//   - POST /v1/chat/completions    (OpenAI Chat Completions, returns reasoning + reasoning_content)
//   - POST /v1/messages            (Anthropic Messages, native thinking + signature)
//   - POST /v1/responses           (OpenAI Responses)
//
// Quota / Cost:
//   - GET  https://co.air-outer.com/desk/v2/open/cost (Authorization: Bearer ak-...)

const ID = "stepthesis"
const PROVIDER_NAME = "StepThesis"
const DEFAULT_BASE = "https://co.air-outer.com/v1"
const DEFAULT_COST_URL = "https://co.air-outer.com/desk/v2/open/cost"
const REQUEST_TIMEOUT_MS = 15_000

const PROTOCOLS = {
  openai: "@ai-sdk/openai-compatible",
  chat: "@ai-sdk/openai-compatible",
  anthropic: "@ai-sdk/anthropic",
  messages: "@ai-sdk/anthropic",
  responses: "@ai-sdk/openai",
}

const efforts = (...names) => Object.fromEntries(names.map((e) => [e, { reasoningEffort: e }]))

const KNOWN_MODELS = {
  "step-5": {
    name: "Step 5",
    context: 1_000_000,
    output: 64_000,
    reasoning: true,
    vision: true,
    video: true,
    variants: efforts("low", "medium", "high", "xhigh", "max"),
  },
  "step-5-preview": {
    name: "Step 5 Preview",
    context: 1_000_000,
    output: 64_000,
    reasoning: true,
    vision: true,
    video: true,
    variants: efforts("low", "medium", "high", "xhigh", "max"),
  },
  "step-3.7-flash": {
    name: "Step 3.7 Flash",
    context: 262_144,
    output: 64_000,
    reasoning: true,
    vision: true,
    video: true,
    variants: efforts("low", "medium", "high"),
  },
  "step-3.5-flash": {
    name: "Step 3.5 Flash",
    context: 262_144,
    output: 64_000,
    reasoning: true,
    vision: false,
    video: false,
  },
}

const BOOTSTRAP_IDS = ["step-5"]

function normalizeKey(raw) {
  if (typeof raw !== "string") return ""
  return raw.trim().replace(/^bearer\s+/i, "").trim()
}

function normalizeBase(raw) {
  let value = typeof raw === "string" ? raw.trim() : ""
  if (!value) return DEFAULT_BASE
  if (!/^https?:\/\//i.test(value)) value = "https://" + value
  value = value.replace(/\/+$/, "")
  if (/\/v1$/i.test(value)) return value
  try {
    const url = new URL(value)
    if (url.pathname === "" || url.pathname === "/") return `${url.origin}/v1`
  } catch {
    return DEFAULT_BASE
  }
  return value
}

function normalizeCostURL(raw, baseURL) {
  let value = typeof raw === "string" ? raw.trim() : ""
  if (value) {
    if (!/^https?:\/\//i.test(value)) value = "https://" + value
    return value.replace(/\/+$/, "")
  }
  try {
    const origin = new URL(baseURL).origin
    return `${origin}/desk/v2/open/cost`
  } catch {
    return DEFAULT_COST_URL
  }
}

function protocolOf(raw) {
  const key = typeof raw === "string" ? raw.trim().toLowerCase() : ""
  return PROTOCOLS[key] ? key : "openai"
}

function npmOf(protocol) {
  return PROTOCOLS[protocolOf(protocol)]
}

function numberOr(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (typeof value !== "string" || !value.trim()) return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value))
}

function currencyPrefix(code) {
  const upper = String(code || "CNY").trim().toUpperCase()
  if (upper === "CNY" || upper === "RMB") return "¥"
  if (upper === "USD") return "$"
  if (upper === "EUR") return "€"
  return `${upper} `
}

function fmtAmount(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return "0"
  const abs = Math.abs(n)
  if (abs === 0) return "0"
  if (Math.abs(n - Math.round(n)) < 1e-6) {
    return Math.round(n).toLocaleString("en-US")
  }
  if (abs < 0.01) {
    return n.toFixed(4).replace(/\.?0+$/, "")
  }
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtMoney(value, currency) {
  return `${currencyPrefix(currency)}${fmtAmount(value)}`
}

function fmtTokens(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return "0"
  if (n >= 1e8) return `${(n / 1e8).toFixed(2).replace(/\.?0+$/, "")} 亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, "")} 万`
  return Math.round(n).toLocaleString("en-US")
}

function prettyName(id) {
  if (KNOWN_MODELS[id]?.name) return KNOWN_MODELS[id].name
  return id
    .split("/")
    .pop()
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim()
}

function modelRow(entry, baseURL, npm) {
  const id = typeof entry === "string" ? entry : String(entry?.id ?? "")
  const known = KNOWN_MODELS[id]
  const context =
    numberOr(entry?.context_length ?? entry?.context_window ?? entry?.max_input_tokens) ??
    known?.context ??
    262_144
  const output =
    numberOr(entry?.max_output_tokens ?? entry?.max_completion_tokens) ??
    known?.output ??
    64_000
  const reasoning = known ? known.reasoning : true
  const vision = known ? known.vision : /step-5|step-3\.7|vision|vl/i.test(id)
  const video = known ? known.video : /step-5|step-3\.7/i.test(id)
  const inputModalities = ["text", ...(vision ? ["image"] : []), ...(video ? ["video"] : [])]

  return {
    id,
    name: prettyName(id),
    provider: { npm, api: baseURL },
    limit: { context, output },
    reasoning,
    tool_call: true,
    attachment: vision || video,
    modalities: { input: inputModalities, output: ["text"] },
    capabilities: {
      reasoning,
      toolcall: true,
      attachment: vision || video,
      input: { text: true, image: vision, video },
      output: { text: true },
    },
    ...(known?.variants ? { variants: known.variants } : {}),
  }
}

function rowsFor(entries, baseURL, npm) {
  const seen = new Set()
  const out = {}
  for (const entry of entries) {
    const id = typeof entry === "string" ? entry : entry?.id
    if (typeof id !== "string" || !id || seen.has(id)) continue
    seen.add(id)
    out[id] = modelRow(entry, baseURL, npm)
  }
  return out
}

function parseCostUsage(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "StepThesis 用量接口返回格式异常", windows: [] }
  }
  const code = numberOr(body.code)
  if (code !== undefined && code !== 200) {
    const msg = typeof body.msg === "string" && body.msg.trim() ? body.msg.trim() : `code ${code}`
    if (code === 401 || code === 403) {
      return { error: `StepThesis 拒绝了当前 API Key（${msg}），请重新登录`, signIn: "expired", windows: [] }
    }
    return { error: `StepThesis 用量查询失败：${msg}`, windows: [] }
  }

  const data = body.data && typeof body.data === "object" ? body.data : null
  if (!data) {
    return { error: "StepThesis 用量接口缺少 data 字段", windows: [] }
  }

  const pools = Array.isArray(data.budget_pool_usages) && data.budget_pool_usages.length
    ? data.budget_pool_usages
    : Array.isArray(data.usages) && data.usages.length
      ? data.usages
      : data.usage_summary && typeof data.usage_summary === "object"
        ? [data.usage_summary]
        : []

  const summary = data.usage_summary && typeof data.usage_summary === "object" ? data.usage_summary : pools[0] ?? {}
  const windows = []

  let primaryPlan = "StepThesis"
  let primaryBalance = ""

  for (const pool of pools) {
    if (!pool || typeof pool !== "object") continue
    const poolName =
      (typeof pool.pool_name === "string" && pool.pool_name.trim()) ||
      (typeof pool.channel_name === "string" && pool.channel_name.trim()) ||
      "StepThesis 额度"
    if (primaryPlan === "StepThesis" && poolName) primaryPlan = poolName

    const currency = (typeof pool.cost_currency === "string" && pool.cost_currency.trim()) || "CNY"
    const unlimited = pool.binding_unlimited === true || pool.unlimited === true
    const used = Math.max(0, numberOr(pool.used) ?? 0)
    const total = numberOr(pool.binding_quota_limit ?? pool.total_quota ?? pool.total)
    const remainingRaw = numberOr(pool.remaining_quota)

    if (unlimited) {
      if (!primaryBalance) primaryBalance = "不限额"
      windows.push({
        name: poolName,
        aside: true,
        display: `已用 ${fmtMoney(used, currency)}（不限额）`,
      })
      continue
    }

    if (total !== undefined && total > 0) {
      const remaining = remainingRaw !== undefined ? Math.max(0, remainingRaw) : Math.max(0, total - used)
      const disabled = pool.binding_enabled === false
      const pct = disabled
        ? 100
        : clamp(total > 0 ? ((total - remaining) / total) * 100 : 100, 0, 100)
      if (!primaryBalance) primaryBalance = fmtMoney(remaining, currency)
      windows.push({
        name: poolName,
        used: pct,
        amount: used,
        limit: total,
        unit: currency,
        display: `剩 ${fmtMoney(remaining, currency)} / 共 ${fmtMoney(total, currency)}`,
      })
    }
  }

  const totalCalls = numberOr(summary.total_calls) ?? 0
  const totalTokens = numberOr(summary.total_tokens) ?? 0
  if (totalCalls > 0 || totalTokens > 0) {
    windows.push({
      name: "累计调用",
      aside: true,
      display: `${Math.round(totalCalls).toLocaleString("en-US")} 次 · ${fmtTokens(totalTokens)} tokens`,
    })
  }

  return {
    plan: primaryPlan,
    ...(primaryBalance ? { balance: primaryBalance } : {}),
    windows,
  }
}

function createPlugin({ fetchImpl = globalThis.fetch, options = {} } = {}) {
  const baseURL = normalizeBase(options?.baseURL)
  const costURL = normalizeCostURL(options?.costURL, baseURL)
  const protocol = protocolOf(options?.protocol)
  const npm = npmOf(protocol)

  async function requestJSON(url, key, signal) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        authorization: `Bearer ${key}`,
        accept: "application/json",
      },
      signal: combined,
      redirect: "error",
    })
    return res
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[ID] ??= {
        name: PROVIDER_NAME,
        npm,
        api: baseURL,
        models: rowsFor(BOOTSTRAP_IDS, baseURL, npm),
      }
    },

    auth: {
      provider: ID,
      methods: [
        {
          type: "api",
          label: "StepThesis 专属 API Key（ak-...）",
          placeholder: "ak-...",
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        if (auth?.type !== "api") return {}
        const key = normalizeKey(auth.key)
        if (!key) return {}
        return { baseURL, apiKey: key }
      },

      async usage(getAuth, _provider, usageOpts = {}) {
        const auth = await getAuth()
        if (auth?.type !== "api") return {}
        const key = normalizeKey(auth.key)
        if (!key) return {}

        let res
        try {
          res = await requestJSON(costURL, key, usageOpts?.signal)
        } catch (error) {
          return {
            error: `StepThesis 用量接口不可达：${error?.cause?.code || error?.message || "network error"}`,
            windows: [],
          }
        }

        if (res.status === 401 || res.status === 403) {
          return {
            error: `StepThesis 拒绝了当前 API Key（HTTP ${res.status}），请重新登录`,
            signIn: "expired",
            windows: [],
          }
        }
        if (!res.ok) {
          return { error: `StepThesis 用量接口返回 HTTP ${res.status}`, windows: [] }
        }

        let body
        try {
          body = await res.json()
        } catch {
          return { error: "StepThesis 用量接口返回的不是有效 JSON", windows: [] }
        }

        return parseCostUsage(body)
      },
    },

    provider: {
      id: ID,
      async models(provider, { auth, signal } = {}) {
        if (auth?.type !== "api") return provider.models
        const key = normalizeKey(auth.key)
        if (!key) return provider.models

        let res
        try {
          res = await requestJSON(`${baseURL}/models`, key, signal)
        } catch {
          return provider.models
        }

        if (res.status === 401 || res.status === 403) {
          throw Object.assign(
            new Error(`StepThesis refused this API key (HTTP ${res.status}); sign in again`),
            { signIn: "expired" },
          )
        }
        if (!res.ok) return provider.models

        let body
        try {
          body = await res.json()
        } catch {
          throw new Error("StepThesis sent invalid JSON for model list")
        }

        if (!Array.isArray(body?.data) || body.data.some((m) => typeof m?.id !== "string" || !m.id)) {
          throw new Error("StepThesis sent no model list")
        }
        return rowsFor(body.data, baseURL, npm)
      },
    },
  }
}

export const StepThesisPlugin = async (_input, options) => createPlugin({ options })

export const _internal = {
  ID,
  PROVIDER_NAME,
  DEFAULT_BASE,
  DEFAULT_COST_URL,
  PROTOCOLS,
  KNOWN_MODELS,
  createPlugin,
  normalizeKey,
  normalizeBase,
  normalizeCostURL,
  protocolOf,
  npmOf,
  fmtAmount,
  fmtMoney,
  fmtTokens,
  modelRow,
  rowsFor,
  parseCostUsage,
}
