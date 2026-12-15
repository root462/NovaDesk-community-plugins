import { randomBytes, randomUUID } from "node:crypto"
import { execFile } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const PROVIDER = "kilo"
const API = "https://api.kilo.ai"
// 真实客户端的默认网关。Kilo 的 resolveKiloOpenRouterBaseUrl 只在 token 里
// 带自定义 URL 时才改写成 /api/openrouter，我们的 device-auth token 不带，
// 所以走 ai-gateway.kilo.ai/api/v1（packages/kilo-gateway/src/api/url.ts）。
const GATEWAY = "https://ai-gateway.kilo.ai/api/v1"

// 请求自称的 Kilo CLI 版本。真源是 npm @kilocode/cli 的 latest
// （2026-11-11 为 7.8.27），客户端从 InstallationVersion 取。
// 上游会按版本判断客户端，落后太多可能被拒，这一行要跟着 npm 走。
const KILO_VERSION = "7.8.27"
const EDITOR_NAME = `Kilo CLI ${KILO_VERSION}`

const POLL_MS = 3000
// 会话 id 的 LRU 容量，与 novadesk 内置 Kilo 客户端一致
const SESSION_KEEP = 1000
// 读不到 token 自身 exp 时的兜底有效期
const FALLBACK_TOKEN_LIFE_MS = 365 * 24 * 60 * 60 * 1000
// 机器 id 落在插件自己的目录里，对应真实客户端的 <dataPath>/telemetry-id
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const MACHINE_ID_FILE = path.join(PLUGIN_DIR, ".machine-id")

// novadesk 只给插件读、不让它们到达上游的 header（internal/plugin/host.js）。
// host 自己也会剥，但插件不能依赖宿主兜底——它们经过我们的手转发出去。
const NOVADESK_ONLY = [
  "x-novadesk-work-dir",
  "x-novadesk-work-git",
  "x-novadesk-fallback",
  "x-novadesk-session",
  "x-novadesk-subagent",
  "x-novadesk-effort",
  "x-novadesk-conversation",
  "x-novadesk-sign-in",
]
const WORK_DIR_HEADER = "x-novadesk-work-dir"

// OpenCode 形态的 id（Kilo Code 是 OpenCode 的 fork，会话 id 就是这一套，
// 见 packages/schema/src/identifier.ts）：前缀_ + 12 位十六进制（毫秒时间戳
// × 0x1000 加同毫秒内计数，会话按位取反使最新排在最前）+ 14 位 base62 随机字符。
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const SESSION_RE = /^[a-z]{3}_[0-9a-f]{12}[0-9A-Za-z]{14}$/

let idLastMs = 0
let idCount = 0
// 会话种子 → 它的 ses_ id。Map 保持插入序，删掉再写入即是最久未使用在前。
const sessionIds = new Map()
// 工作目录 → 项目 id，解析一次就不再问 git
const projectIds = new Map()
let machineId

const STATIC_MODELS = Object.fromEntries(
  [
    ["openai/gpt-6.1-sol", "GPT-6.1 Sol"],
    ["openai/gpt-5.6-sol", "GPT-5.6 Sol"],
    ["openai/gpt-5.3-codex", "GPT-5.3-Codex"],
    ["openai/gpt-5.2-codex", "GPT-5.2-Codex"],
  ].map(([id, name]) => [
    id,
    {
      id,
      name,
      npm: "@ai-sdk/openai",
      api: GATEWAY,
      context: 400000,
      output: 128000,
      input: { text: true, image: true, audio: false, video: false, pdf: true },
      capabilities: {
        temperature: true,
        reasoning: true,
        attachment: true,
        toolcall: true,
        input: { text: true, image: true, audio: false, video: false, pdf: true },
        output: { text: true, image: false, audio: false, video: false, pdf: false },
      },
      variants: {},
      free: false,
      rate: 0,
    },
  ]),
)

/**
 * 生成一个 OpenCode 形态的会话 id。
 *
 * @returns {string} `ses_` 开头的 26 位 id
 */
function newSessionId() {
  const ms = Date.now()
  if (ms !== idLastMs) {
    idLastMs = ms
    idCount = 0
  }
  idCount += 1
  // JS 的位运算只有 32 位，这里的时间戳乘 0x1000 会溢出，必须走 BigInt
  const stamp = ~(BigInt(ms) * 0x1000n + BigInt(idCount)) & 0xffffffffffffn
  const bytes = randomBytes(14)
  let tail = ""
  for (const b of bytes) tail += BASE62[b % BASE62.length]
  return `ses_${stamp.toString(16).padStart(12, "0")}${tail}`
}

/**
 * 判断 id 本来就是不是 OpenCode 形态的会话 id：形状对，且低 12 位
 * （已按位取反）对应的同毫秒计数小于 16。上游会按这个形状校验。
 *
 * @param {unknown} id 待判断的 id
 * @returns {boolean} 是否为可直用的会话 id
 */
function realSession(id) {
  if (typeof id !== "string" || !id.startsWith("ses_") || !SESSION_RE.test(id)) return false
  const low = Number.parseInt(id.slice(13, 16), 16)
  return Number.isFinite(low) && 0xfff - low < 16
}

/**
 * 给一个会话种子返回稳定的 `ses_` id。种子本身已是 OpenCode 形态就直接用；
 * 否则首次见到时生成并记住，同一会话的后续轮次复用同一个 id——上游按它做
 * prompt 缓存，id 变了缓存就丢。
 *
 * @param {string} seed novadesk 给的会话标识
 * @returns {string} 该会话的 `ses_` id
 */
function sessionId(seed) {
  if (realSession(seed)) return seed
  if (!seed) return newSessionId()
  const kept = sessionIds.get(seed)
  if (kept !== undefined) {
    // 重新写入以维持 LRU 顺序
    sessionIds.delete(seed)
    sessionIds.set(seed, kept)
    return kept
  }
  const id = newSessionId()
  sessionIds.set(seed, id)
  if (sessionIds.size > SESSION_KEEP) {
    sessionIds.delete(sessionIds.keys().next().value)
  }
  return id
}

/**
 * 本机的 Kilo 安装 id。真实客户端读 <dataPath>/telemetry-id，没有就写一个
 * 随机 UUID（packages/kilo-telemetry/src/identity.ts）——是安装标识，不是
 * 硬件指纹，所以照原样实现即可，不需要派生或伪造。
 *
 * @returns {string|undefined} 机器 id，读写失败时为 undefined
 */
function getMachineId() {
  if (machineId) return machineId
  const override = process.env.KILO_MACHINE_ID
  if (override) {
    machineId = override
    return machineId
  }
  try {
    if (fs.existsSync(MACHINE_ID_FILE)) {
      const kept = fs.readFileSync(MACHINE_ID_FILE, "utf8").trim()
      if (kept) {
        machineId = kept
        return machineId
      }
    }
    machineId = randomUUID()
    fs.writeFileSync(MACHINE_ID_FILE, machineId, { mode: 0o600 })
    return machineId
  } catch {
    // 写不进去就不发这个头，跟真实客户端拿不到 id 时一样
    return undefined
  }
}

/**
 * 把仓库地址或路径规整成项目 id：取最后一段，去掉 .git，最长 100 字符。
 * 对应 packages/opencode/src/kilocode/project-id.ts 的 normalizeProjectId。
 *
 * @param {string} input git remote 地址或普通字符串
 * @returns {string} 规整后的项目 id
 */
function normalizeProjectId(input) {
  const trimmed = String(input).trim()
  const last = (pathname) => {
    const parts = pathname.replace(/\.git$/i, "").split("/").filter(Boolean)
    const repo = parts[parts.length - 1]
    return repo ? repo.slice(-100) : trimmed.slice(-100)
  }
  try {
    return last(new URL(trimmed).pathname)
  } catch {
    const scp = /^git@[^:]+:(.+)/i.exec(trimmed)
    if (scp) return last(scp[1])
  }
  return trimmed.slice(-100)
}

/**
 * 解析工作目录的项目 id：先看 .kilo/config.json，再看 .kilocode/config.json，
 * 最后问 git 的 remote.origin.url。解析不出就不发这个头——真实客户端在
 * 非 git 目录里同样不发。结果按目录缓存。
 *
 * @param {string} dir 工作目录
 * @returns {Promise<string|undefined>} 项目 id
 */
async function getKiloProjectId(dir) {
  if (!dir) return undefined
  if (projectIds.has(dir)) return projectIds.get(dir)
  let id
  for (const name of [".kilo", ".kilocode"]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name, "config.json"), "utf8"))
      const raw = parsed?.project?.id
      if (typeof raw === "string" && raw.trim()) {
        id = normalizeProjectId(raw)
        break
      }
    } catch {
      // 没有这个文件或读不动，看下一个
    }
  }
  if (!id) {
    try {
      const { stdout } = await execFileAsync("git", ["config", "--get", "remote.origin.url"], {
        cwd: dir,
        timeout: 5000,
      })
      const url = stdout.trim()
      if (url) id = normalizeProjectId(url)
    } catch {
      // 不是 git 仓库，或 git 不在 PATH 上
    }
  }
  projectIds.set(dir, id)
  return id
}

/**
 * Kilo CLI 发给 Gateway 的客户端标识。真源是 Kilo-Org/kilocode 的
 * packages/opencode/src/session/llm/request.ts（会话层）与
 * packages/kilo-gateway/src/{headers,provider}.ts（AI SDK 层）。
 *
 * @param {{session?: string, mode?: string}} [options] 会话 id 与 agent 名
 * @returns {Record<string, string>} 要写入请求的 header
 */
function kiloClientHeaders(options = {}) {
  const headers = {
    "User-Agent": `Kilo-Code/${KILO_VERSION}`,
    "HTTP-Referer": "https://kilocode.ai",
    "X-Title": "Kilo Code",
    "X-KILOCODE-EDITORNAME": EDITOR_NAME,
  }
  const id = getMachineId()
  if (id) headers["X-KILOCODE-MACHINEID"] = id
  if (options.mode) headers["x-kilocode-mode"] = options.mode
  if (options.session) {
    headers["X-KILOCODE-TASKID"] = options.session
    headers["x-session-affinity"] = options.session
    headers["X-Session-Id"] = options.session
  }
  return headers
}

// novadesk 侧本插件的 provider id。`kilo` 被 novadesk 的内置订阅占用时，
// PluginID 会把它改写成 `kilo-plugin`（internal/provider/plugins.go）。
const OWN_PROVIDER_IDS = new Set([PROVIDER, `${PROVIDER}-plugin`])

/**
 * 判断这次请求是不是发给本插件的 provider。
 *
 * novadesk 的宿主按「有没有 chat.headers 钩子」筛选插件，不按 provider 筛选
 * （internal/plugin/host.js 里的 `said`），所以每个插件的钩子都会在**所有**
 * 插件 provider 的请求上被调用。钩子必须自己认领请求：不认领就会把 Kilo 的
 * 身份头写到别的供应商的请求上，那是跨供应商的身份泄漏。
 *
 * @param {any} input novadesk 给 chat.headers 钩子的请求信息
 * @returns {boolean} 请求属于本插件时为 true；认不出 provider 时同样为 true
 */
function ownRequest(input) {
  const ids = [
    input?.message?.model?.providerID,
    input?.provider?.info?.id,
    input?.model?.providerID,
  ].filter((id) => typeof id === "string" && id !== "")
  // 一个 id 都没有：宿主没给 provider 信息（老版本 novadesk，或直接调钩子）。
  // 这时按自己的请求处理，否则会连自己的身份头一起丢掉。
  if (ids.length === 0) return true
  return ids.some((id) => OWN_PROVIDER_IDS.has(id))
}

/**
 * 取认证凭据里的 token。
 *
 * @param {{type?: string, access?: string, key?: string}} auth 认证记录
 * @returns {string} token，取不到时为空串
 */
function tokenOf(auth) {
  if (auth?.type === "oauth") return auth.access || ""
  if (auth?.type === "api") return auth.key || ""
  return ""
}

/**
 * 读 JWT 自身的 exp（毫秒）。Kilo 的 device-auth token 有效期以年计，
 * 写死的兜底值会让 novadesk 提前判定过期并反复要求重新登录。
 *
 * @param {string} token JWT
 * @returns {number|undefined} 过期时间戳，读不出时为 undefined
 */
function tokenExpiry(token) {
  try {
    const part = String(token).split(".")[1]
    if (!part) return undefined
    const payload = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"))
    const exp = Number(payload?.exp)
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : undefined
  } catch {
    return undefined
  }
}

/**
 * 是否是 Vercel 的边缘防护拦下了请求。Kilo 托管在 Vercel，被判定为 bot 的
 * 出口 IP 会拿到 403 和 x-vercel-mitigated: deny。应用层自己的 403（比如
 * device auth 被用户拒绝）没有这个头，不能当成边缘拦截。
 *
 * @param {{status?: number, headers?: any}} res 响应
 * @returns {boolean} 是否被边缘防护拦下
 */
function edgeDenied(res) {
  if (res?.status !== 403) return false
  const h = res.headers
  const v = typeof h?.get === "function" ? h.get("x-vercel-mitigated") : h?.["x-vercel-mitigated"]
  return String(v ?? "").toLowerCase() === "deny"
}

/**
 * 不经宿主代理的请求。宿主把 globalThis.fetch 换成了带代理的版本
 * （internal/plugin/host.js 的 globalProxy），插件自己发起的请求绕不过它：
 * provider 的 proxy 设置只作用于 novadesk 侧的 Fetch RPC，管不到 authorize
 * 里的这次 fetch。用 node:https 直连，宿主注入的代理对它没有影响。
 *
 * @param {string} url 请求地址
 * @param {{method?: string, headers?: Record<string, string>, body?: string, timeout?: number}} [init] 请求参数
 * @returns {Promise<{status: number, ok: boolean, headers: Headers, text: () => Promise<string>, json: () => Promise<any>}>} 响应
 */
function nodeDirectRequest(url, init = {}) {
  const { method = "GET", headers = {}, body, timeout = 30000 } = init
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const mod = u.protocol === "https:" ? https : http
    const req = mod.request(u, { method, headers }, (res) => {
      const chunks = []
      res.on("data", (c) => chunks.push(c))
      res.on("end", () => {
        const buf = Buffer.concat(chunks)
        const out = new Headers()
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) for (const one of v) out.append(k, one)
          else if (v !== undefined) out.set(k, v)
        }
        const status = res.statusCode ?? 0
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: out,
          text: async () => buf.toString("utf8"),
          json: async () => JSON.parse(buf.toString("utf8")),
        })
      })
    })
    req.setTimeout(timeout, () => req.destroy(new Error(`Kilo direct request timed out after ${timeout}ms`)))
    req.on("error", reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

/**
 * 向 Kilo 发请求：先走宿主的 fetch，被 Vercel 边缘防护拦下时直连重试一次。
 * 直连只在边缘拦截时发生，代理通的环境行为不变。
 *
 * @param {string} url 请求地址
 * @param {RequestInit} [init] fetch 的 init
 * @param {{direct?: function}} [deps] 测试注入的直连实现
 * @returns {Promise<any>} 响应，宿主 fetch 的 Response 或直连的等价对象
 */
async function kiloFetch(url, init = {}, deps = {}) {
  const direct = deps.direct ?? nodeDirectRequest
  const response = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(30000) })
  if (!edgeDenied(response)) return response
  const headers = {}
  if (init.headers) {
    const given = init.headers instanceof Headers ? init.headers : new Headers(init.headers)
    for (const [k, v] of given.entries()) headers[k] = v
  }
  return direct(url, {
    method: init.method ?? "GET",
    headers,
    body: typeof init.body === "string" ? init.body : undefined,
  })
}

/**
 * 带 Kilo 客户端标识的 JSON 请求。
 *
 * @param {string} url 请求地址
 * @param {RequestInit} [init] fetch 的 init
 * @returns {Promise<any>} 解析后的响应体
 */
async function jsonFetch(url, init = {}) {
  const response = await kiloFetch(url, init)
  const text = await response.text()
  let body = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { text }
  }
  if (!response.ok) {
    const message = body?.error?.message || body?.message || `Kilo request failed: ${response.status}`
    const error = new Error(message)
    error.status = response.status
    throw error
  }
  return body
}

async function initiateDeviceAuth() {
  return jsonFetch(`${API}/api/device-auth/codes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...kiloClientHeaders() },
  })
}

async function pollDeviceAuth(code) {
  const response = await kiloFetch(`${API}/api/device-auth/codes/${encodeURIComponent(code)}`, {
    headers: kiloClientHeaders(),
    signal: AbortSignal.timeout(15000),
  })
  if (response.status === 202) return { status: "pending" }
  if (response.status === 403) return { status: "denied" }
  if (response.status === 410) return { status: "expired" }
  if (!response.ok) throw new Error(`Kilo authorization failed: ${response.status}`)
  return response.json()
}

async function profile(token) {
  try {
    return await jsonFetch(`${API}/api/profile`, {
      headers: { Authorization: `Bearer ${token}`, ...kiloClientHeaders() },
    })
  } catch {
    return {}
  }
}

function accountIdFromProfile(data) {
  return data?.user?.email || data?.email || "kilo"
}

function modelEntry(model) {
  const id = String(model?.id || "")
  if (!id) return null
  const architecture = model.architecture || {}
  const input = architecture.input_modalities || ["text"]
  const output = architecture.output_modalities || ["text"]
  const context = Number(model.context_length || 0)
  // 最大输出在 top_provider 下，顶层的 max_completion_tokens 常常是 null
  const top = model.top_provider || {}
  const maxOutput = Number(top.max_completion_tokens || model.max_completion_tokens || 0)
  const price = model.pricing || {}
  const promptRate = Number(price.prompt || 0) * 1_000_000
  const outputRate = Number(price.completion || 0) * 1_000_000
  // 是不是 reasoning 模型，看上游声明的参数，不再猜模型名：
  // gpt-4o 名字里有 gpt 但不支持 reasoning，发了会被上游拒绝
  const params = Array.isArray(model.supported_parameters) ? model.supported_parameters : []
  const reasoning = params.includes("reasoning") || params.includes("reasoning_effort")
  return {
    id,
    name: model.name || id,
    npm: "@ai-sdk/openai",
    api: `${GATEWAY}`,
    context,
    output: maxOutput,
    input: { text: input.includes("text"), image: input.includes("image"), audio: false, video: false, pdf: input.includes("pdf") },
    capabilities: {
      temperature: params.includes("temperature"),
      reasoning,
      attachment: input.includes("image") || input.includes("file") || input.includes("pdf"),
      toolcall: true,
      input: { text: input.includes("text"), image: input.includes("image"), audio: false, video: false, pdf: input.includes("pdf") },
      output: { text: output.includes("text"), image: output.includes("image"), audio: false, video: false, pdf: false },
    },
    variants: {},
    free: Boolean(model.isFree),
    rate: promptRate || outputRate ? Math.max(promptRate, outputRate) : 0,
  }
}

/**
 * Kilo 目录里标了 hasUserByokAvailable 的模型，才走 ChatGPT 订阅通道。
 * 其余的（-pro 系列、gpt-chat-latest、第三方厂商的模型等）只能用 Kilo credits，
 * 请求会得到 402 Paid Model - Credits Required。
 *
 * @param {object} model Kilo 目录里的一条
 * @returns {boolean} 订阅通道能不能服务它
 */
function byokAvailable(model) {
  return model?.hasUserByokAvailable === true
}

async function models(token, byokOnly) {
  const headers = { ...kiloClientHeaders() }
  // 带上 token 才有完整的目录和 hasUserByokAvailable 字段；匿名拿到的
  // 目录里根本没这个字段，那时也无从过滤。
  if (token) headers.Authorization = `Bearer ${token}`
  const data = await jsonFetch(`${GATEWAY}/models`, { headers })
  const entries = {}
  for (const model of data?.data || []) {
    if (byokOnly && token && !byokAvailable(model)) continue
    const entry = modelEntry(model)
    if (entry) entries[entry.id] = entry
  }
  return entries
}

async function usage(getAuth) {
  const auth = await getAuth()
  const token = tokenOf(auth)
  if (!token) return { error: "Kilo is not signed in", signIn: "expired" }
  try {
    const data = await profile(token)
    const email = accountIdFromProfile(data)
    return {
      // Kilo does not expose ChatGPT BYOK's live remaining windows. Keep the
      // account routable and let upstream quota errors decide when it stops.
      windows: [],
      account: email,
    }
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) return { error: "Kilo sign-in expired", signIn: "expired" }
    return { error: error?.message || String(error) }
  }
}

function renewal(auth) {
  return {
    access: auth.access,
    refresh: auth.refresh,
    // 以 token 自身的 exp 为准，别让 novadesk 提前判定过期
    expires: tokenExpiry(auth.access) ?? auth.expires,
    ...(auth.accountId ? { accountId: auth.accountId } : {}),
  }
}

async function authorize() {
  const started = await initiateDeviceAuth()
  const code = started.code
  const url = started.verificationUrl
  // 用户在页面上输入的是 user_code，code 是轮询用的。这个响应的字段名是混的：
  // user_code 是 snake_case，同一次响应里的 verificationUrl 和 expiresIn 是 camelCase。
  const userCode = started.user_code || started.userCode || ""
  const expiresIn = Number(started.expiresIn || 600)
  if (!code || !url) throw new Error("Kilo returned no device authorization code")
  return {
    url,
    instructions: userCode ? `Open ${url} and enter code: ${userCode}` : `Open ${url} to approve this device`,
    method: "auto",
    async callback() {
      const deadline = Date.now() + expiresIn * 1000
      for (;;) {
        if (Date.now() >= deadline) throw new Error("Kilo authorization code expired")
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        const result = await pollDeviceAuth(code)
        if (result.status === "pending") continue
        if (result.status === "denied") throw new Error("Kilo authorization denied")
        if (result.status === "expired") throw new Error("Kilo authorization code expired")
        if (!result.token) throw new Error("Kilo returned no access token")
        const data = await profile(result.token)
        return {
          type: "success",
          provider: PROVIDER,
          access: result.token,
          refresh: result.token,
          expires: tokenExpiry(result.token) ?? Date.now() + FALLBACK_TOKEN_LIFE_MS,
          accountId: accountIdFromProfile(data),
        }
      }
    },
  }
}

export default async function kiloPlugin(input) {
  // 只列订阅通道能服务的模型。Kilo 目录里 385 个中只有 38 个是，
  // 其余的请求过去只会得到 402。novadesk 以外（比如 OpenCode）没有
  // input.novadesk，此时同样按只列可用的处理。
  //
  // 必须惰性读：插件函数在 hooks 数组填完之前就执行，此刻读选项拿到的是 false。
  const readOption = input?.novadesk?.option
  const byokOnly = () => (typeof readOption === "function" ? readOption("kilo", "byok-only") !== false : true)
  return {
    config: async (config) => {
      config.provider ??= {}
      const previous = config.provider[PROVIDER] ?? {}
      config.provider[PROVIDER] = {
        ...previous,
        name: "Kilo Gateway",
        npm: "@ai-sdk/openai",
        api: GATEWAY,
        // previous 放在最前面，models 才不会被它整体覆盖掉
        models: { ...STATIC_MODELS, ...(previous.models || {}) },
      }
    },
    provider: {
      id: PROVIDER,
      // novadesk 把账号的认证记录作为第二个参数给这个钩子。带上 token 才能
      // 拿到完整目录，BYOK 过滤也才有意义。
      async models(_provider, opts) {
        const token = tokenOf(opts?.auth)
        const next = { ...STATIC_MODELS }
        try {
          return { ...next, ...(await models(token, byokOnly())) }
        } catch {
          return next
        }
      },
    },
    // novadesk 在每次对话请求前调用它，给出 sessionID 和 agent 名。
    // 写进 out.headers 的内容优先级高于宿主和 AI SDK 写的一切。
    // 别的插件的请求也会走到这里（见 ownRequest），不是自己的请求就不写。
    "chat.headers": (input, out) => {
      if (!ownRequest(input)) return
      const mode = typeof input?.agent === "string" ? input.agent.toLowerCase() : ""
      const headers = kiloClientHeaders({ session: sessionId(input?.sessionID ?? ""), mode })
      for (const [k, v] of Object.entries(headers)) out.headers[k] = v
    },
    auth: {
      provider: PROVIDER,
      options: [
        {
          key: "byok-only",
          label: "Only models the subscription serves",
          description:
            "Kilo lists models its own credits pay for beside the ones your ChatGPT subscription covers; a request for one of those is answered 402 Paid Model - Credits Required. Only the latter are listed while this is on.",
          labels: { zh: "只列订阅能用的模型" },
          descriptions: {
            zh: "Kilo 的目录里，ChatGPT 订阅能服务的模型和只能用它自己额度付费的模型混在一起；请求后者会得到 402 Paid Model - Credits Required。打开时只列前者。",
          },
          default: true,
          filtersModels: true,
          placement: "top",
        },
      ],
      methods: [
        {
          type: "oauth",
          label: "Sign in with Kilo (device code)",
          authorize,
        },
      ],
      async usage(getAuth) {
        return usage(getAuth)
      },
      async loader(getAuth) {
        const auth = await getAuth()
        const token = tokenOf(auth)
        if (!token) return {}
        return {
          baseURL: GATEWAY,
          apiKey: token,
          // 兜住所有出站请求：换上 Kilo CLI 的客户端标识，剥掉宿主给的
          // 占位凭据，并按 novadesk 给的工作目录补上项目 id。
          // 会话头由 chat.headers 钩子写，这里不覆盖它们。
          fetch: async (input, init) => {
            const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
            headers.delete("x-api-key")
            headers.delete("x-goog-api-key")
            // 工作目录先读后删，其余中转标识直接删掉
            const dir = headers.get(WORK_DIR_HEADER)
            for (const name of NOVADESK_ONLY) headers.delete(name)
            headers.set("Authorization", `Bearer ${token}`)
            for (const [k, v] of Object.entries(kiloClientHeaders())) headers.set(k, v)
            if (dir) {
              const projectId = await getKiloProjectId(decodeURIComponent(dir))
              if (projectId) headers.set("X-KILOCODE-PROJECTID", projectId)
            }
            return fetch(input, { ...init, headers })
          },
        }
      },
      refreshLead: 7 * 24 * 60 * 60 * 1000,
      async refresh(auth) {
        if (auth?.type !== "oauth" || !auth.access) return undefined
        return renewal(auth)
      },
    },
  }
}

// 测试用
export const __internals = {
  kiloFetch,
  edgeDenied,
  newSessionId,
  realSession,
  sessionId,
  kiloClientHeaders,
  ownRequest,
  tokenExpiry,
  normalizeProjectId,
  getKiloProjectId,
  getMachineId,
  byokAvailable,
  KILO_VERSION,
  EDITOR_NAME,
  GATEWAY,
  WORK_DIR_HEADER,
  NOVADESK_ONLY,
}
