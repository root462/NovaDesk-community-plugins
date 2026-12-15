/**
 * Yakit AIBalance 免费模型（memfit-*-free）—— NovaDesk / OpenCode provider 插件
 *
 * https://aibalance.yaklang.com/v1
 *
 * 认证逻辑（实测）：
 *   - 名字以 `-free` 结尾的模型不校验 API Key（匿名可调，`free-user` 只是占位）；
 *   - 名字以 `memfit-` 开头的模型在 Key 校验之前强制要求 TOTP：
 *       X-Memfit-OTP-Auth: base64(6 位 TOTP)
 *   - TOTP secret 是全局的，由 GET /v1/memfit-totp-uuid 公开下发，
 *     形式 `MEMFIT-AI<uuid>MEMFIT-AI`；去掉前后缀后用 uuid 的 UTF-8 字节
 *     做 HMAC-SHA1、30 秒窗口、6 位数字。
 *
 * 出口 IP 池：
 *   - 读 ~/.config/novadesk/proxy-pool.json（由 novadesk-proxy-pool 插件生成）；
 *   - 每个请求轮换一个 proxy（Clash 节点的 username:port，或你加的自定义代理）；
 *   - 429/403/407/5xx/连接失败时换下一个出口重试（最多 4 个）。
 *   池子为空时退化为直连。
 *
 * 只有 YakitFree 一个插件工厂被导出：宿主会把入口的每个导出函数都当作
 * 插件调用，辅助函数一律留在模块内部不导出。
 */

import { createHmac } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { MODELS } from "./lib/models.mjs"

const PROVIDER_ID = "yakit"
const NPM = "@ai-sdk/openai-compatible"
const BASE_URL = "https://aibalance.yaklang.com/v1"
const TOTP_URL = "https://aibalance.yaklang.com/v1/memfit-totp-uuid"
const ALLOWED_ORIGIN = "https://aibalance.yaklang.com"
// 免费池的占位 Key：`-free` 模型不校验它，带上只是为了让 OpenAI SDK 有位可放。
const FREE_API_KEY = "free-user"

const SECRET_TTL_MS = 10 * 60 * 1000
const NODE_COOLDOWN_MS = 2 * 60 * 1000
function pickPoolFile() {
  const primary = join(homedir(), ".config/novadesk/proxy-pool.json")
  const legacy = join(homedir(), ".config/novadesk/yakit-pool.json")
  return existsSync(primary) ? primary : existsSync(legacy) ? legacy : primary
}
const POOL_FILE = process.env.YAKIT_POOL_FILE || process.env.PROXY_POOL_FILE || pickPoolFile()


// ---------------------------------------------------------------------------
// 出口 IP 池
// ---------------------------------------------------------------------------

let poolCache = { mtimeMs: -1, nodes: [] }
const nodeCooldown = new Map()
let rr = 0

function poolNodes() {
  try {
    const st = statSync(POOL_FILE)
    if (st.mtimeMs !== poolCache.mtimeMs) {
      const d = JSON.parse(readFileSync(POOL_FILE, "utf8"))
      poolCache = {
        mtimeMs: st.mtimeMs,
        nodes: (d.nodes || []).filter((n) => n.enabled !== false && n.alive !== false),
      }
    }
  } catch {
    /* 没有池子文件就直连 */
  }
  return poolCache.nodes
}

function nextNode() {
  const all = poolNodes()
  if (!all.length) return null
  const now = Date.now()
  const usable = all.filter((n) => (nodeCooldown.get(n.name) || 0) < now)
  let list = usable.length ? usable.slice() : all.slice()
  // 优先快节点：有足够多 <4s 的就先把慢的剔出去
  const fast = list.filter((n) => n.latencyMs > 0 && n.latencyMs < 4000)
  if (fast.length >= 5) list = fast
  list.sort((a, b) => (a.latencyMs || 99999) - (b.latencyMs || 99999))
  return list[rr++ % list.length]
}

function punish(node, ms = NODE_COOLDOWN_MS) {
  if (node?.name) nodeCooldown.set(node.name, Date.now() + ms)
}

// ---------------------------------------------------------------------------
// TOTP（与服务端 totp.go / twofa 完全一致的算法）
// ---------------------------------------------------------------------------

let secretCache = { value: "", at: 0 }
let secretInflight = null

async function getTotpSecret(force = false) {
  if (!force && secretCache.value && Date.now() - secretCache.at < SECRET_TTL_MS) {
    return secretCache.value
  }
  // 并发首请求只取一次，避免一堆请求同时打 /v1/memfit-totp-uuid
  if (!force && secretInflight) return secretInflight
  const task = (async () => {
    const res = await fetch(TOTP_URL, { headers: { accept: "application/json" }, redirect: "error" })
    if (!res.ok) throw new Error(`yakit: 取 TOTP secret 失败 HTTP ${res.status}`)
    const body = await res.json()
    let secret = String(body?.uuid ?? "")
    secret = secret.replace(/^MEMFIT-AI/, "").replace(/MEMFIT-AI$/, "")
    if (!secret) throw new Error("yakit: TOTP secret 为空")
    secretCache = { value: secret, at: Date.now() }
    return secret
  })()
  secretInflight = task
  try {
    return await task
  } finally {
    if (secretInflight === task) secretInflight = null
  }
}

function totpCode(secret) {
  const counter = Math.floor(Date.now() / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 0x100000000) >>> 0, 0)
  buf.writeUInt32BE(counter >>> 0, 4)
  const digest = createHmac("sha1", Buffer.from(secret, "utf8")).update(buf).digest()
  const offset = digest[19] & 0x0f
  const bin =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3]
  return String(bin % 1000000).padStart(6, "0")
}

function totpHeader(secret) {
  return Buffer.from(totpCode(secret), "utf8").toString("base64")
}

// ---------------------------------------------------------------------------
// 请求侧
// ---------------------------------------------------------------------------

const urlOf = (input) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : String(input?.url ?? input)

const canProxy = () => typeof Bun !== "undefined"

/**
 * 每个请求注入新鲜 TOTP；有池子就轮换出口，429/403/407 换下一个重试。
 * 401（secret 轮换）时刷新 TOTP 再重试同一出口。
 */
const RETRYABLE = (status) => status === 429 || status === 403 || status === 407 || status >= 500

function makeYakitFetch(apiKey) {
  return async (input, init = {}) => {
    const url = urlOf(input)
    let origin = ""
    try {
      origin = new URL(url).origin
    } catch {
      throw new Error("yakit: 拒绝请求无法识别的 URL")
    }
    if (origin !== ALLOWED_ORIGIN) {
      throw new Error(`yakit: 拒绝把请求发往 ${origin}`)
    }

    const send = async (secret, proxy) => {
      const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined))
      headers.set("X-Memfit-OTP-Auth", totpHeader(secret))
      if (!headers.has("authorization")) headers.set("authorization", `Bearer ${apiKey}`)
      const extra = proxy && canProxy() ? { proxy } : {}
      // SDK 通常传 (url, init)；若传的是 Request，保留它的 method/body/signal。
      if (input instanceof Request && init.body === undefined) {
        return fetch(new Request(input, { ...init, headers }), extra)
      }
      return fetch(url, { ...init, headers, ...extra })
    }

    // TOTP 与出口无关：先取一次（失败刷新一次），避免把 secret 的网络错误算到出口头上。
    let secret = ""
    let lastErr = null
    for (let i = 0; i < 2 && !secret; i++) {
      try {
        secret = await getTotpSecret(i === 1)
      } catch (error) {
        lastErr = error
      }
    }
    if (!secret) throw lastErr ?? new Error("yakit: 取不到 TOTP secret")

    const hasPool = canProxy() && poolNodes().length > 0
    const attempts = hasPool ? Math.min(4, poolNodes().length) : 1

    for (let i = 0; i < attempts; i++) {
      const node = hasPool ? nextNode() : null
      let response
      try {
        response = await send(secret, node?.proxy)
      } catch (error) {
        // 这个出口连不上：冷却它，换下一个
        if (node) punish(node, 60_000)
        lastErr = error
        continue
      }

      if (response.status === 401) {
        let text = ""
        try {
          text = await response.clone().text()
        } catch {
          /* ignore */
        }
        if (/memfit_totp_auth/i.test(text)) {
          // secret 被管理员轮换了：刷新后同出口再试一次（这次失败也要能换出口）
          try {
            secret = await getTotpSecret(true)
            response = await send(secret, node?.proxy)
          } catch (error) {
            if (node) punish(node, 60_000)
            lastErr = error
            continue
          }
        }
      }

      // 全局日额度用光 / Memfit 客户端策略：换出口没用，立即返回，别冷却健康节点
      if (response.status === 429) {
        let text = ""
        try {
          text = await response.clone().text()
        } catch {
          /* ignore */
        }
        if (/daily_token_quota|daily_token_limit|memfit_client/i.test(text)) return response
      }

      if (RETRYABLE(response.status)) {
        if (node) punish(node, response.status === 403 ? 30_000 : NODE_COOLDOWN_MS)
        if (i < attempts - 1) {
          try {
            await response.arrayBuffer() // 排空，释放连接
          } catch {
            /* ignore */
          }
          continue
        }
        // 最后一次原样返回：body 还没被读掉，调用方能看到真实错误
        return response
      }
      return response
    }
    throw lastErr ?? new Error("yakit: 所有出口都失败")
  }
}

// ---------------------------------------------------------------------------
// 供应商描述
// ---------------------------------------------------------------------------

function modelEntry(m) {
  const input = { text: true }
  if (m.vision) input.image = true
  return {
    id: m.id,
    name: m.name,
    api: { id: m.id, url: BASE_URL, npm: NPM },
    status: "active",
    headers: {},
    options: {},
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context: 128000, output: 8192 },
    capabilities: {
      temperature: true,
      reasoning: m.reasoning === true,
      toolcall: true,
      attachment: m.vision === true,
      input,
      output: { text: true },
    },
    release_date: "",
    variants: {},
  }
}

export const YakitFree = async () => ({
  config: async (cfg) => {
    cfg.provider ??= {}
    const was = cfg.provider[PROVIDER_ID] ?? {}
    cfg.provider[PROVIDER_ID] = {
      name: "Yakit 免费模型",
      npm: NPM,
      api: BASE_URL,
      models: {},
      ...was,
    }
  },

  auth: {
    provider: PROVIDER_ID,
    maxConcurrency: Number(process.env.YAKIT_MAX_CONCURRENCY) || 16, // 出口池轮换；429/断连会自动换节点
    methods: [
      {
        type: "api",
        label: "免费使用（无需 API Key）",
        keyless: true,
        prompts: [],
        async authorize() {
          return { type: "success", key: FREE_API_KEY, metadata: { email: "free-user" } }
        },
      },
    ],
    loader: async (getAuth) => {
      let key = FREE_API_KEY
      try {
        const auth = await getAuth()
        if (typeof auth?.key === "string" && auth.key.trim()) key = auth.key.trim()
      } catch {
        /* 没有账号也能用：免费池不校验 Key */
      }
      return { baseURL: BASE_URL, apiKey: key, fetch: makeYakitFetch(key) }
    },
  },

  provider: {
    id: PROVIDER_ID,
    async models() {
      return Object.fromEntries(MODELS.map((m) => [m.id, modelEntry(m)]))
    },
  },
})
