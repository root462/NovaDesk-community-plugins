/**
 * NovaDesk / OpenCode provider plugin: Tencent CloudBase AI (v0.2.0)
 *
 * 上游是一个部署在云开发里的云函数（aiProxy），它用 @cloudbase/node-sdk 走
 * 「云开发 SDK 通道」调用成长计划赠送额度的模型。
 *
 * 为什么需要插件：CloudBase 的 AI 网关只对「小程序 SDK / 云开发 SDK」开放成长计划额度，
 * 直接拿 API Key 打 /v1/ai/* 会返回 403 AI_CHANNEL_NOT_ALLOWED。云函数内部走 SDK 通道
 * 才合法，而云函数的公网入口只能通过 HTTP API（/v1/functions/<name>），它返回的是
 * 一次性 JSON，不支持真流式 —— 所以由本插件在 fetch 里做协议适配（合成 SSE）。
 *
 * 登录时收集：envId（云开发环境 ID）、region（cn / intl）、CloudBase API Key。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const PROVIDER_ID = 'cloudbase'
const PLUGIN_VERSION = '0.2.0'
const FUNCTION_NAME = process.env.CLOUDBASE_AI_FUNCTION || 'aiProxy'
const USAGE_FILE = join(homedir(), '.config', 'novadesk', 'cloudbase-usage.json')

const GATEWAY_SUFFIX_CN = '.api.tcloudbasegateway.com'
const GATEWAY_SUFFIX_INTL = '.api.intl.tcloudbasegateway.com'

const SSE_CHUNK_CHARS = 200
const DEFAULT_TIMEOUT_MS = 150000

// 成长计划抵扣范围内的模型；context/output 供 agent 计算上下文窗口
const MODELS = {
  hy3: { name: 'Hunyuan 3', context: 262144, output: 16384 },
  hy4: { name: 'Hunyuan 4', context: 1000000, output: 16384 },
  'hy4-preview': { name: 'Hunyuan 4 Preview', context: 1000000, output: 16384 },
  'deepseek-v4.1-flash': { name: 'DeepSeek V4.1 Flash', context: 1000000, output: 16384 },
  'deepseek-v4.1-flash-1017': { name: 'DeepSeek V4.1 Flash 1017', context: 1000000, output: 16384 }
}

const STATUS_BY_CODE = {
  INVALID_REQUEST: 400,
  MODEL_NOT_ALLOWED: 400,
  AI_MODEL_NOT_SUPPORTED: 400,
  IMAGE_INPUT_NOT_SUPPORTED: 400,
  PERMISSION_DENIED: 401,
  EXCEED_TOKEN_QUOTA_LIMIT: 429,
  AI_CHANNEL_NOT_ALLOWED: 500,
  TCB_ENV_MISSING: 500,
  UPSTREAM_ERROR: 502
}

function resolveEnvId(auth) {
  const envId = (auth && auth.metadata && auth.metadata.envId) || (auth && auth.envId) || ''
  return String(envId).trim()
}

function resolveRegion(auth) {
  const r = (auth && auth.metadata && auth.metadata.region) || ''
  return String(r).trim().toLowerCase() === 'intl' ? 'intl' : 'cn'
}

function buildBaseURL(envId, region) {
  const suffix = region === 'intl' ? GATEWAY_SUFFIX_INTL : GATEWAY_SUFFIX_CN
  return 'https://' + envId + suffix + '/v1/functions/' + FUNCTION_NAME + '/v1'
}

async function readUsage() {
  try {
    return JSON.parse(await readFile(USAGE_FILE, 'utf8'))
  } catch {
    return {}
  }
}

async function bumpUsage(envId, tokens) {
  if (!envId || !tokens) return
  try {
    const all = await readUsage()
    const cur = all[envId] || { tokens: 0, requests: 0, updated: null }
    cur.tokens += Number(tokens) || 0
    cur.requests += 1
    cur.updated = new Date().toISOString()
    all[envId] = cur
    await mkdir(join(homedir(), '.config', 'novadesk'), { recursive: true })
    await writeFile(USAGE_FILE, JSON.stringify(all, null, 2))
  } catch {
    // 统计失败不能影响请求
  }
}

function envIdOf(url) {
  const m = String(url || '').match(/^https:\/\/([a-z0-9-]+)\.api\.(?:intl\.)?tcloudbasegateway\.com/i)
  return m ? m[1] : ''
}

/** 按码点切分，避免把 emoji / 代理对劈开 */
function chunkText(text, size) {
  const chars = Array.from(String(text || ''))
  if (!chars.length) return ['']
  const out = []
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''))
  return out
}

function chunkFrame(base, delta, finishReason, usage) {
  const frame = {
    id: base.id,
    object: 'chat.completion.chunk',
    created: base.created,
    model: base.model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  }
  if (usage) frame.usage = usage
  return frame
}

/** 上游一次性返回，这里把文本切成小帧，客户端才有渐进输出的观感 */
function sseResponse(completion, model) {
  const base = {
    id: completion.id || 'chatcmpl-cloudbase',
    created: completion.created || Math.floor(Date.now() / 1000),
    model
  }
  const choice = (completion.choices && completion.choices[0]) || {}
  const content = (choice.message && choice.message.content) || ''
  const finish = choice.finish_reason || 'stop'
  const usage = completion.usage
  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    start(controller) {
      const send = (frame) => controller.enqueue(encoder.encode('data: ' + JSON.stringify(frame) + '\n\n'))
      try {
        send(chunkFrame(base, { role: 'assistant', content: '' }, null))
        for (const piece of chunkText(content, SSE_CHUNK_CHARS)) {
          send(chunkFrame(base, { content: piece }, null))
        }
        send(chunkFrame(base, {}, finish, usage ? { ...usage } : undefined))
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      } catch {
        try { controller.close() } catch { /* already closed */ }
      }
    }
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      'x-accel-buffering': 'no'
    }
  })
}

function makeFetch({ timeoutMs }) {
  return async function adaptFetch(input, init) {
    const url = typeof input === 'string' ? input : input && input.url
    let payload = null
    if (init && typeof init.body === 'string') {
      try { payload = JSON.parse(init.body) } catch { payload = null }
    }

    const wantsStream = !!(payload && payload.stream)
    const model = (payload && payload.model) || 'hy3'

    let outgoing = init
    if (payload) {
      payload.stream = false
      outgoing = { ...init, body: JSON.stringify(payload) }
    }
    if (!outgoing.signal && timeoutMs > 0 && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
      outgoing = { ...outgoing, signal: AbortSignal.timeout(timeoutMs) }
    }

    const res = await fetch(url, outgoing)
    if (!res.ok) return res

    const text = await res.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      return new Response(JSON.stringify({ error: { code: 'UPSTREAM_ERROR', message: 'upstream returned non-JSON' } }), {
        status: 502, headers: { 'content-type': 'application/json' }
      })
    }

    if (data && data.error) {
      const code = data.error.code || 'UPSTREAM_ERROR'
      return new Response(JSON.stringify(data), {
        status: STATUS_BY_CODE[code] || 502,
        headers: { 'content-type': 'application/json' }
      })
    }

    const total = data && data.usage && data.usage.total_tokens
    if (total) await bumpUsage(envIdOf(url), total)

    if (!wantsStream) {
      return new Response(JSON.stringify(data), {
        status: 200, headers: { 'content-type': 'application/json' }
      })
    }
    return sseResponse(data, model)
  }
}

export default async function cloudbasePlugin(_input, options) {
  const timeoutMs = Number(options && options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER_ID] ??= {
        name: 'CloudBase AI',
        npm: '@ai-sdk/openai-compatible',
        models: Object.fromEntries(
          Object.entries(MODELS).map(([id, m]) => [
            id,
            { name: m.name, limit: { context: m.context, output: m.output }, context: m.context, output: m.output }
          ])
        )
      }
    },

    auth: {
      provider: PROVIDER_ID,

      methods: [
        {
          type: 'api',
          label: 'CloudBase API Key',
          placeholder: 'eyJhbGci…（控制台：环境配置 → API Key 配置）',
          prompts: [
            { type: 'text', key: 'envId', message: '云开发环境 ID', placeholder: 'cloudbase-xxxxxxxxxxxx' },
            { type: 'text', key: 'region', message: '区域（cn 国内 / intl 国际，默认 cn）', placeholder: 'cn' }
          ]
        }
      ],

      loader: async (getAuth) => {
        const auth = await getAuth()
        const envId = resolveEnvId(auth)
        if (!envId) {
          throw new Error('缺少云开发环境 ID（envId），请重新登录并填写')
        }
        const region = resolveRegion(auth)
        return {
          baseURL: buildBaseURL(envId, region),
          apiKey: (auth && auth.key) || '',
          fetch: makeFetch({ timeoutMs })
        }
      },

      usage: async (getAuth) => {
        const auth = await getAuth()
        const envId = resolveEnvId(auth)
        const all = await readUsage()
        const u = all[envId]
        const out = {
          user: envId,
          plan: '小程序成长计划（官方额度见控制台）',
          signIn: 'kept'
        }
        if (u && u.tokens) {
          out.balance = `${u.tokens.toLocaleString('en-US')} tokens 已用（本插件累计）`
        }
        return out
      }
    }
  }
}

export const _internal = {
  PLUGIN_VERSION,
  buildBaseURL,
  resolveEnvId,
  resolveRegion,
  chunkText,
  sseResponse,
  makeFetch,
  MODELS,
  STATUS_BY_CODE,
  PROVIDER_ID
}
