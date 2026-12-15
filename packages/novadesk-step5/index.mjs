import manifest from './package.json' with { type: 'json' }
import { readLocalUsage, summarizeUsageRecords, usageLogPath } from './usage-log.mjs'

const PROVIDER = 'step5-airouter'
const API_BASE = 'https://co.air-outer.com/v1'
const SITE_BASE = 'https://co.air-outer.com'
const COST_PATH = '/desk/v2/open/cost'
const MODEL_ID = 'step-5'
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const REQUEST_TIMEOUT = 20_000

function credential(value, label = '专属 API Key') {
  const key = String(value ?? '').trim()
  if (!key || key.length > 4096 || /\s/.test(key)) throw new Error(`请输入${label}。`)
  return key
}

function model() {
  return {
    name: 'Step 5',
    reasoning: true,
    attachment: true,
    modalities: { input: ['text', 'image', 'video'], output: ['text'] },
    limit: { context: 1_000_000, output: 64_000 },
    variants: Object.fromEntries(EFFORTS.map((effort) => [effort, { reasoningEffort: effort }])),
    tool_call: true,
  }
}

function declaredModels() {
  return { [MODEL_ID]: model() }
}

function timeout(signal) {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]) : AbortSignal.timeout(REQUEST_TIMEOUT)
}

async function request(path, key, options = {}) {
  const response = await (options.fetch ?? globalThis.fetch)(new URL(path, SITE_BASE), {
    headers: { Accept: 'application/json', Authorization: `Bearer ${credential(key)}` },
    signal: timeout(options.signal),
  })
  const text = await response.text()
  let payload
  try { payload = JSON.parse(text) } catch { /* HTML responses are not API data. */ }
  if (!response.ok || payload?.success === false) {
    const error = new Error(`Step Thesis 接口返回 HTTP ${response.status}。`)
    error.status = response.status
    throw error
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const error = new Error('Step Thesis 接口没有返回有效的 JSON 数据。')
    error.status = response.status
    throw error
  }
  return payload
}

function finiteAmount(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return undefined
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

function rounded(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function amountText(value) {
  const number = rounded(value)
  return Number.isInteger(number) ? String(number) : number.toFixed(2)
}

function currency(value) {
  const normalized = String(value || 'CNY').trim().toUpperCase()
  if (['CNY', 'RMB', 'CN¥'].includes(normalized)) return 'CNY'
  if (!/^[A-Z]{3}$/.test(normalized)) throw new Error('用量接口没有返回有效的计费币种。')
  return normalized
}

function localUsageWindow(summary) {
  return {
    name: '本地 API 用量',
    amount: Math.round(summary.cost * 1e6) / 1e6,
    unit: 'USD',
    display: `经 NovaDesk 已用 $${summary.cost.toFixed(6)} · ${summary.calls} 次实际调用`,
    aside: true,
  }
}

function costFrom(payload) {
  const summary = payload?.data?.usage_summary
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) throw new Error('用量接口没有返回 usage_summary。')
  const unit = currency(summary.cost_currency)
  const rawUsed = summary.used
  if (summary.unlimited === true) {
    const spent = finiteAmount(rawUsed)
    if (spent === undefined) throw new Error('不限额用量返回了无效的已消耗数值。')
    return {
      balance: `${amountText(spent)} ${unit} 已用`,
      signIn: 'kept',
      windows: [{
        name: '不限额用量',
        amount: rounded(spent),
        unit,
        display: `不限额 · 已用 ${amountText(spent)} ${unit}`,
        aside: true,
      }],
    }
  }
  const total = finiteAmount(summary.total)
  const spent = finiteAmount(rawUsed)
  if (total === undefined || spent === undefined) throw new Error('用量接口没有返回有效的 total 和 used。')
  const remaining = Math.max(total - spent, 0)
  const usedPercent = total === 0 ? (spent > 0 ? 100 : 0) : Math.min(100, spent / total * 100)
  const period = String(summary.period_key || '').trim().slice(0, 100)
  return {
    balance: `${amountText(remaining)} ${unit}`,
    signIn: 'kept',
    windows: [{
      name: period ? `额度 ${period}` : '当前周期额度',
      used: Math.round(usedPercent * 10) / 10,
      amount: rounded(spent),
      limit: rounded(total),
      unit,
      display: `${amountText(spent)} / ${amountText(total)} ${unit} · 剩余 ${amountText(remaining)} ${unit}`,
    }],
  }
}

async function usage(getAuth, _provider, context = {}) {
  const auth = await getAuth()
  if (!auth) return { windows: [] }
  const usageKey = credential(auth.metadata?.usageApiKey, '用量查询专属 API Key（请重新登录后填写）')
  const card = costFrom(await request(COST_PATH, usageKey, { fetch: context.fetch, signal: context.signal }))
  try {
    card.windows.push(localUsageWindow(await (context.readLocalUsage ?? readLocalUsage)(PROVIDER)))
  } catch (error) {
    console.warn('Step Thesis 无法读取 NovaDesk 本地用量日志：', error?.message ?? error)
  }
  return card
}

async function Step5Plugin() {
  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] = {
        name: 'Step Thesis',
        npm: '@ai-sdk/openai-compatible',
        api: API_BASE,
        quotaPerUnit: 500_000,
        models: declaredModels(),
      }
    },
    provider: {
      id: PROVIDER,
      models: async (_provider, { auth, signal } = {}) => {
        const payload = await request('/v1/models', credential(auth?.key, '模型 API Key'), { signal })
        if (!Array.isArray(payload.data) || !payload.data.some((entry) => entry?.id === MODEL_ID)) {
          throw new Error('此模型 API Key 的模型列表没有 step-5，请检查模型 Key 和接口。')
        }
        return declaredModels()
      },
    },
    auth: {
      provider: PROVIDER,
      icon: manifest.novadesk.icon,
      maxConcurrency: 2,
      methods: [{
        type: 'api',
        label: 'Step Thesis 账号',
        keyless: true,
        prompts: [{
          key: 'apiKey',
          message: '模型 API Key（用于 Step 5 调用）',
          type: 'password',
          placeholder: '粘贴原有的模型 API Key',
          validate: (value) => {
            try { credential(value, '模型 API Key') } catch (error) { return error.message }
          },
        }, {
          key: 'usageApiKey',
          message: '用量查询专属 API Key',
          type: 'password',
          placeholder: '粘贴查询用量用的专属 API Key',
          validate: (value) => {
            try { credential(value, '用量查询专属 API Key') } catch (error) { return error.message }
          },
        }],
        authorize: async (inputs = {}, options = {}) => {
          try {
            const key = credential(inputs.apiKey, '模型 API Key')
            const usageKey = credential(inputs.usageApiKey, '用量查询专属 API Key')
            const payload = await request('/v1/models', key, { signal: options.signal })
            if (!Array.isArray(payload.data) || !payload.data.some((entry) => entry?.id === MODEL_ID)) {
              throw new Error('此模型 API Key 的模型列表没有 step-5，请检查模型 Key 和接口。')
            }
            costFrom(await request(COST_PATH, usageKey, { signal: options.signal }))
            return { type: 'success', key, metadata: { usageApiKey: usageKey } }
          } catch (error) {
            return { type: 'failed', error: error?.message ?? String(error) }
          }
        },
      }],
      loader: async (getAuth) => ({ baseURL: API_BASE, apiKey: credential((await getAuth())?.key, '模型 API Key') }),
      usage,
    },
  }
}

export default Step5Plugin
export const testing = { costFrom, credential, declaredModels, localUsageWindow, readLocalUsage, summarizeUsageRecords, usage, usageLogPath }
