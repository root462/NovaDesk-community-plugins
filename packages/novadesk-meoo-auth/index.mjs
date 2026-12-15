// OpenCode & NovaDesk provider plugin for Meoo 秒悟 (meoo.com).
//
// 由 dsh-meoo-connect（dsh/DeepSeek Harness 插件）与 opencode-meoo-auth 演化而来，
// 同一套 Meoo 官方「AI 服务」链路，对齐 NovaDesk 生态规范：
//
//   登录      系统默认浏览器 OAuth Authorization Code + PKCE（本机 loopback 回调），
//             多账号登录时支持清除上一个账号的网页/SSO 会话并支持多项目手动选择
//   项目 AK   控制面 /open/v1/cli-compat/...（身份 → 项目 → 云服务 environment）
//   模型目录  网关 {gateway}/models（OpenAI 兼容，Bearer 项目服务 AK）+ 候选探测
//   转发      声明 @ai-sdk/openai-compatible，由宿主 SDK 直连网关（请求体 1 MiB 自动瘦身）
//
// 登录方式：
//   1. 默认浏览器授权：由宿主打开系统默认浏览器，已有账号时引导清除旧会话，支持多项目选择。
//   2. 切换 / 登录新账号：显式清除浏览器中上一账号的 Meoo / 阿里云 SSO 会话后重新授权。
//   3. 本机浏览器同步授权：零依赖 CDP 启动临时隔离窗口，一次完成 PKCE + 自动签到 Cookie 采集。
//   4. 绑定网页 Cookie：为默认浏览器账号补充或更新 meoo.com Cookie 以开启自动每日签到。
//   5. 复用本机登录态：严格只读 dsh-meoo-connect（$DSH_HOME/meoo/state.json）或
//      meoo-proxy（~/.meoo-proxy/config.json）已保存的登录态。
//   6. 手填项目服务 AK：meoo_project_service_v1.* 开头，经网关校验后保存。
//
// 凭证只存放在宿主的账号记录里（client.auth.set），本插件不落地任何文件。
// 调用消耗 Meoo 账号自身额度，不绕过任何计费；与 Meoo 官方无关联。

import { createDecipheriv, createHash, pbkdf2Sync, randomBytes } from "node:crypto"
import { execFile, spawn } from "node:child_process"
import { createServer } from "node:http"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

const PROVIDER_ID = "meoo"
// 外层显示名：NovaDesk 的「已安装 / 发现」列表与供应商列表中均显示为 "秒悟Meoo"；
// 完整包名 / 仓库名来自插件清单 —— novadesk-meoo-auth。
const PROVIDER_NAME = "秒悟Meoo"
// 账号记录里没有用户名时的兜底称呼。
const ACCOUNT_FALLBACK = "秒悟Meoo"
const NPM = "@ai-sdk/openai-compatible"

const DEFAULT_API_BASE = "https://meoo.com"
const DEFAULT_GATEWAY = "https://api.meoo.host/meoo-ai/compatible-mode/v1"
const PROD_CLIENT_ID = "meoo_app_tdWlRbpvAxN1EjmZ8XICxdTh"
const TEST_CLIENT_ID = "meoo_app_SFNvmHUFNePxyyfGjCd9hyaE"
const OAUTH_SCOPE = "cli.compat"
const START_PATH = "/oauth/start"
const CALLBACK_PATH = "/oauth/callback"
const ALIYUN_LOGOUT_URL = "https://account.aliyun.com/logout/logout.htm"
// 控制面要求 CLI 客户端标记（与 dsh-meoo-connect 同一套公开契约）。
const CLI_HEADERS = { "x-meoo-client": "cli", "x-meoo-cli-version": "0.5.6" }

const EARLY_MS = 60 * 1000
const LEAD_MS = 5 * 60 * 1000
const KEEP_RENEWED_MS = 60 * 1000
const CATALOG_TTL_MS = 10 * 60 * 1000
// 目录里认不出的新模型先按保守值给，等它也进规格表。
const CONTEXT_WINDOW = 200_000
const DEFAULT_MAX_TOKENS = 64_000

// Meoo 网关对单个请求体的硬上限正好 1 MiB（2026-11 实测：1,048,111 B 放行、
// 1,048,687 B 拒绝）。AI SDK 不知道这一限制，长会话（历史 + 工具输出 + 工具
// schema）序列化后轻易超过 2 MB，于是 100% 413。这里在请求发出前把 body 压到
// 安全水位以下，并把 413 当「还要再压一轮」的信号重试一次。
const MAX_BODY_BYTES = 900 * 1024

/**
 * 模型规格表。网关 /models 只回裸 id，不带上下文/输出上限，所以数字得自己带。
 * 取值来自各家官方文档（2026-11 核对）：
 *   Qwen 3.8/3.7 全家 1M 上下文 / 131072 输出；
 *   DeepSeek V4 全家 1M / 384K；
 *   GLM-5.2 与 GLM-5.2-Fast 1M / 128K；
 *   Qwen VL 262144 / 32768。
 * image 只给官方写明原生多模态的那几个，其余按纯文本，免得让 UI 递图片。
 */
const MODEL_SPECS = [
  { id: "qwen3.8-flash", name: "Qwen3.8-Flash", context: 1_000_000, output: 131_072, image: true },
  { id: "qwen3.8-max", name: "Qwen3.8-Max", context: 1_000_000, output: 131_072, image: true },
  { id: "qwen3.7-max", name: "Qwen3.7-Max", context: 1_000_000, output: 131_072 },
  { id: "qwen3.7-plus", name: "Qwen3.7-Plus", context: 1_000_000, output: 131_072, image: true },
  { id: "deepseek-v4.1-flash-1017", name: "DeepSeek V4.1 Flash", context: 1_000_000, output: 384_000, image: true },
  { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro", context: 1_000_000, output: 384_000 },
  { id: "deepseek-v4-flash-0731", name: "DeepSeek V4 Flash", context: 1_000_000, output: 384_000 },
  { id: "glm-5.2-fast-preview", name: "GLM-5.2-Fast", context: 1_000_000, output: 128_000 },
  { id: "glm-5.2", name: "GLM-5.2", context: 1_000_000, output: 128_000 },
  { id: "qwen3-vl-plus", name: "Qwen VL", context: 262_144, output: 32_768, image: true },
]

/**
 * 候选模型：文档里写了、网关 /models 却不一定列出来的 id。
 *
 * 2026-11 实测：Meoo 文档「支持模型介绍」把 Kimi K3 / K3.1 Pro、GLM-5.3 / 5.3-Flash、
 * MiniMax M3.1 Flash、Qwen3.8-Max-0902 都算作平台模型，但项目的 OpenAI 兼容网关
 * （/meoo-ai/compatible-mode/v1）只收 9 个文本 id；其余一律 400。Kimi / GLM-5.3 /
 * MiniMax 走的是 Meoo 的 Agent 产品，不是这个网关。这里逐个探：网关接了才进目录，
 * 不接就当它不存在。Meoo 哪天放开，插件下次拉目录就自动带上，不需要发版。
 */
const SUPPLEMENT_MODELS = [
  "qwen3-vl-plus", // 视觉理解：实测可用
  "qwen3.8-max-0902",
  "glm-5.3",
  "glm-5.3-flash",
  "kimi-k3",
  "kimi-k3.1-pro",
  "minimax-m3.1-flash",
]

/** 用户自己往目录里塞 id：逗号分隔。仍然要过网关那一探，不接的不进目录。 */
const extraModels = () =>
  String(process.env.MEOO_EXTRA_MODELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)

const MODEL_BY_ID = new Map(MODEL_SPECS.map((m) => [m.id, m]))

/** 目录里出现的未知 id 当纯文本、给保守上限，不把 1M 乱许出去。 */
function specOf(id) {
  return MODEL_BY_ID.get(id) ?? { id, name: id, context: CONTEXT_WINDOW, output: DEFAULT_MAX_TOKENS }
}

const mainOrigin = () => String(process.env.MEOO_MAIN_SITE_URL || DEFAULT_API_BASE).replace(/\/+$/, "")
const gatewayBase = () => String(process.env.MEOO_GATEWAY_BASE_URL || DEFAULT_GATEWAY).replace(/\/+$/, "")
// apiBase 跟着账号记录走（登录用的哪个站点，续期/控制面就打哪个），环境变量只是兜底。
const apiBaseOf = (a) => String(a?.apiBase || mainOrigin()).replace(/\/+$/, "")

function isProdMeoo(apiBaseUrl) {
  try {
    return new URL(apiBaseUrl).hostname.toLowerCase() === "meoo.com"
  } catch {
    return false
  }
}

function clientIdFor(apiBaseUrl) {
  return isProdMeoo(apiBaseUrl) ? PROD_CLIENT_ID : TEST_CLIENT_ID
}

const labelOf = (id) => specOf(id).name
const int = (n, fallback = 0) => {
  const v = Math.trunc(Number(n))
  return Number.isFinite(v) && v >= 0 ? v : fallback
}
const vendorError = (json, text) => json?.detail || json?.message || String(text ?? "").slice(0, 160)

/**
 * 最早作废的一笔积分：返回 { day: "YYYY-MM-DD", remaining }，没有则 null。
 * 对应 novadesk 的 runsOutAt / runsOut —— 路由在没有重置时间的积分上就按它排先后。
 */
function soonestLapse(grants) {
  let best = null
  for (const g of Array.isArray(grants) ? grants : []) {
    for (const d of g?.grantDetails || []) {
      const remaining = int(d?.remainingAmount)
      if (remaining <= 0) continue
      const day = String(d?.expiresDate || "").slice(0, 10)
      if (!day) continue
      if (!best || day < best.day) best = { day, remaining }
    }
  }
  return best
}

/**
 * 官方「每日登录赠送积分」的只读视图：从套餐权益里取 `daily_login`。
 */
function dailyLoginOf(entitlement) {
  const benefits = Array.isArray(entitlement?.benefits) ? entitlement.benefits : []
  const b = benefits.find((x) => x?.typeCode === "daily_login" || x?.typeName === "每日登录赠送积分")
  if (!b) return null
  const raw = Math.trunc(Number(b.quota))
  if (!Number.isFinite(raw) || raw === 0) return null
  return { quota: raw, unit: String(b.unit || "积分") }
}

// ---- OAuth（Authorization Code + PKCE，public client）----------------------

async function tokenRequest(apiBaseUrl, params) {
  const res = await fetch(`${apiBaseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(20_000),
  })
  const text = await res.text()
  let json = {}
  try {
    json = JSON.parse(text)
  } catch {}
  if (!res.ok) {
    const err = new Error(`OAuth 换票失败 HTTP ${res.status}: ${json.error || text.slice(0, 160)}`)
    if (json.error) err.code = json.error
    // invalid_grant 是 OAuth 的终态：refresh token 已被作废，重试也不会好。
    // 宿主读到 signIn:"expired" 会把账号标为需要重新登录并停止退避重试。
    if (json.error === "invalid_grant" || (!json.error && res.status === 400 && /invalid_grant/.test(text))) {
      err.signIn = "expired"
      err.code = "invalid_grant"
    }
    throw err
  }
  return json
}

// 单飞续期：同一 refresh token 的并发续期共享一次请求，60 秒内的结果直接复用。
const renewed = new Map()
const renewing = new Map()

async function callRefreshApi(a) {
  const base = apiBaseOf(a)
  const token = await tokenRequest(base, {
    grant_type: "refresh_token",
    client_id: clientIdFor(base),
    refresh_token: a.refresh,
  })
  return {
    access: token.access_token,
    ...(token.refresh_token ? { refresh: token.refresh_token } : {}),
    expires: Date.now() + int(token.expires_in || 3600, 3600) * 1000,
    ...(token.scope ? { scope: token.scope } : {}),
    ...(token.openid ? { openid: token.openid } : {}),
  }
}

async function renewToken(a, save) {
  const key = a.refresh
  const done = renewed.get(key)
  if (done && Date.now() - done.at < KEEP_RENEWED_MS) {
    const merged = { ...a, ...done.next }
    await save?.(merged)
    return merged
  }
  let r = renewing.get(key)
  if (!r) {
    r = (async () => {
      const next = await callRefreshApi(a)
      // 存成功之后才放进缓存：Meoo 的 refresh token 每次续期都换新的，旧的立刻作废。
      await save?.({ ...a, ...next })
      renewed.set(key, { next, at: Date.now() })
      return next
    })().finally(() => renewing.delete(key))
    renewing.set(key, r)
  }
  const next = await r
  return { ...a, ...next }
}

// Meoo 的 access token 过期时间是登录/续期时给的 expires_in，不是 JWT 声明；
// 没有 expires 就当过期（与 dsh 的 ensureAccessToken 语义一致）。
function isStale(a, marginMs = EARLY_MS) {
  const exp = Number(a?.expires) || 0
  return !(exp > Date.now() + marginMs)
}

async function currentAuth(ctx, auth, force = false) {
  let a = { ...auth }
  for (let i = 0; i < 8 && a.refresh; i++) {
    const d = renewed.get(a.refresh)
    if (!d || Date.now() - d.at >= KEEP_RENEWED_MS) break
    a = { ...a, ...d.next }
  }
  const alreadyRenewed = a.access !== auth.access || a.refresh !== auth.refresh
  if ((alreadyRenewed || !force) && !isStale(a, EARLY_MS)) {
    if (alreadyRenewed) await persistOf(ctx)(a)
    return { a, didRenew: alreadyRenewed }
  }
  if (!a.refresh) {
    if (!force && a.access && !isStale(a, 0)) return { a, didRenew: alreadyRenewed }
    const err = new Error("Meoo 登录态已过期且没有 refresh token，请重新登录")
    err.signIn = "expired"
    throw err
  }
  const next = await renewToken(a, persistOf(ctx))
  return { a: next, didRenew: true }
}

// ---- 控制面：账号 / 项目 / 项目服务 AK --------------------------------------

async function controlCall(apiBase, access, method, apiPath, body) {
  const res = await fetch(`${apiBase}${apiPath}`, {
    method,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...CLI_HEADERS,
      authorization: `Bearer ${access}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  // Meoo 的业务错误也走 HTTP 200（{"success":false,"errCode":...}），要在这里拦下来
  if (json && typeof json === "object" && json.success === false) {
    const err = new Error(`${apiPath} 失败: ${json.message || json.errCode || "unknown error"}`)
    err.status = res.status
    err.errCode = json.errCode
    throw err
  }
  if (!res.ok) {
    const err = new Error(
      res.status === 401
        ? `${apiPath} 失败 HTTP 401（登录态已失效，请重新登录）: ${vendorError(json, text)}`
        : `${apiPath} 失败 HTTP ${res.status}: ${vendorError(json, text)}`,
    )
    err.status = res.status
    if (res.status === 401) err.signIn = "expired"
    throw err
  }
  return json?.data !== undefined ? json.data : json
}

/** 运行期控制面调用：先确保 access 新鲜，401 时强制续期重试一次。 */
async function controlRequest(ctx, a, method, apiPath, body) {
  const { a: fresh } = await currentAuth(ctx, a)
  try {
    return await controlCall(apiBaseOf(fresh), fresh.access, method, apiPath, body)
  } catch (e) {
    if (e?.status === 401 && fresh.refresh) {
      const next = await renewToken(fresh, persistOf(ctx))
      return controlCall(apiBaseOf(fresh), next.access, method, apiPath, body)
    }
    throw e
  }
}

async function fetchIdentity(ctx, a) {
  return await controlRequest(ctx, a, "GET", "/open/v1/cli-compat/account/identity")
}

// 账号版本（identity.edition）当套餐名上报：宿主用 plan 给账号分组/折叠。
const IDENTITY_TTL = 10 * 60 * 1000
const planCache = new Map()
const EDITION_LABELS = { personal: "个人版", team: "团队版", enterprise: "企业版" }
async function planOf(ctx, a) {
  const key = `${apiBaseOf(a)}|${a.openid || a.userId || a.uid || a.username || ""}`
  const hit = planCache.get(key)
  if (hit && Date.now() - hit.at < IDENTITY_TTL) return hit.plan
  try {
    const id = await fetchIdentity(ctx, a)
    const edition = String(id?.edition || "").trim().toLowerCase()
    const plan = EDITION_LABELS[edition] || edition
    planCache.set(key, { at: Date.now(), plan })
    return plan
  } catch {
    return ""
  }
}

async function listProjects(ctx, a, limit = 50) {
  const data = await controlRequest(ctx, a, "GET", `/open/v1/cli-compat/projects?page_size=${limit}`)
  return data?.list || data?.items || data?.projects || (Array.isArray(data) ? data : [])
}

/**
 * 新账号常常一个项目都没有（项目服务 AK 挂在项目下，没有项目就没有 AK）。
 * 先试带名字，失败退回空请求体；创建失败返回 null。
 */
async function createProject(ctx, a) {
  try {
    return await controlRequest(ctx, a, "POST", "/open/v1/cli-compat/projects", { name: "AI 服务" })
  } catch {
    try {
      return await controlRequest(ctx, a, "POST", "/open/v1/cli-compat/projects", {})
    } catch {
      return null
    }
  }
}

/**
 * 选中一个项目：显式指定 > 记录里的 projectUrlId > 身份默认项目 > 唯一项目。
 * 多个项目时不替用户做主（计费归属不同），报错并列出可选项。
 */
async function pickProject(ctx, a, explicitUrlId) {
  if (explicitUrlId) return explicitUrlId
  let preferred = a?.projectUrlId || ""
  if (!preferred) {
    try {
      const me = await fetchIdentity(ctx, a)
      preferred = me?.project_url_id || me?.projectUrlId || ""
    } catch {}
  }
  if (preferred) return preferred
  const projects = await listProjects(ctx, a)
  if (!projects.length) {
    const created = await createProject(ctx, a)
    const urlId = created?.url_id || created?.urlId
    if (!urlId) throw new Error("账号下还没有项目，自动创建也失败了：请在 meoo.com 手动建一个项目后重试")
    return urlId
  }
  if (projects.length === 1) {
    const only = projects[0]?.url_id || projects[0]?.urlId
    if (!only) throw new Error("项目列表里没有 url_id，无法定位项目")
    return only
  }
  const options = projects.map((p) => `${p.url_id || p.urlId}（${p.name || "未命名"}）`).join("、")
  const err = new Error(
    `账号下有多个项目，无法自动确定项目服务 AK 的归属。浏览器登录时回调页会列出项目让你选一个；也可以改用「项目服务 AK」登录方式直接指定。可选：${options}`,
  )
  err.code = "MULTIPLE_PROJECTS"
  err.projects = projects
  throw err
}

/** 取项目服务 AK；项目没开云服务时自动开通一次再取。 */
async function resolveServiceAk(ctx, a, { projectUrlId } = {}) {
  const urlId = await pickProject(ctx, a, projectUrlId)
  if (a?.serviceAk && a.serviceAkProjectId === urlId) return { urlId, ak: a.serviceAk }

  const envPath = `/open/v1/cli-compat/projects/${encodeURIComponent(urlId)}/cloud/environment`
  let ak = null
  try {
    const env = await controlRequest(ctx, a, "GET", envPath)
    ak = env?.meooProjectApiKey || env?.instance?.meooProjectApiKey || null
  } catch {
    ak = null
  }
  let cloudErrMessage = null
  if (!ak) {
    try {
      await controlRequest(ctx, a, "POST", `/open/v1/cli-compat/projects/${encodeURIComponent(urlId)}/cloud`, {
        description: "novadesk-meoo-auth: AI 服务",
      })
      const env = await controlRequest(ctx, a, "GET", envPath)
      ak = env?.meooProjectApiKey || env?.instance?.meooProjectApiKey || null
    } catch (e) {
      cloudErrMessage = e?.message ?? String(e)
      ak = null
    }
  }
  if (!ak) {
    throw new Error(
      `项目 ${urlId} 还没开通 Meoo AI 服务：在 meoo.com 打开该项目，在对话框里发一句「帮我开启云服务」（或让 AI 加一个需要后端/AI 的功能，平台会自动开通并签发 AK），开通后重试` +
        (cloudErrMessage ? `（自动开通失败：${cloudErrMessage}）` : ""),
    )
  }
  return { urlId, ak }
}

/** 运行期取 AK：有缓存就用缓存，否则解析并持久化进账号记录。 */
async function serviceAkOf(ctx, a) {
  const urlId = await pickProject(ctx, a)
  if (a?.serviceAk && a.serviceAkProjectId === urlId) return a.serviceAk
  const { urlId: resolved, ak } = await resolveServiceAk(ctx, a, { projectUrlId: urlId })
  try {
    await persistOf(ctx)({ ...a, projectUrlId: resolved, serviceAk: ak, serviceAkProjectId: resolved })
  } catch {}
  return ak
}

// ---- 模型目录 ---------------------------------------------------------------

let catalogCache = { origin: "", models: null, at: 0 }

const resetCatalogCache = () => {
  catalogCache = { origin: "", models: null, at: 0 }
}

function parseGatewayModels(payload) {
  const list = payload?.models || payload?.data || (Array.isArray(payload) ? payload : [])
  const seen = new Set()
  const out = []
  for (const entry of Array.isArray(list) ? list : []) {
    const id = typeof entry === "string" ? entry.trim() : String(entry?.id ?? "").trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const spec = specOf(id)
    out.push({
      id,
      name: (typeof entry === "object" && entry?.name) || spec.name,
      context: int(entry?.context) || spec.context,
      output: int(entry?.max_output || entry?.max_output_tokens || entry?.max_tokens) || spec.output,
      image: !!spec.image,
    })
  }
  return out
}

/**
 * 探一个目录外的模型：1 token 的对话请求，网关接了才算可用。
 * 只用来补 SUPPLEMENT_MODELS，结果随目录一起缓存，10 分钟最多探一次。
 */
async function acceptsModel(ak, id) {
  try {
    const res = await fetch(`${gatewayBase()}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${ak}`, "content-type": "application/json" },
      body: JSON.stringify({ model: id, messages: [{ role: "user", content: "hi" }], max_tokens: 1, stream: false }),
      signal: AbortSignal.timeout(20_000),
    })
    return res.ok
  } catch {
    return false
  }
}

/** 并发探多个 id，限速 4 条同时，别把网关打满。 */
async function probeModels(ak, ids) {
  const out = []
  const queue = [...ids]
  const worker = async () => {
    for (;;) {
      const id = queue.shift()
      if (!id) return
      if (await acceptsModel(ak, id)) out.push(id)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker))
  return out
}

async function fetchGatewayModels(ak) {
  const base = gatewayBase()
  if (catalogCache.models && catalogCache.origin === base && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.models
  }
  const res = await fetch(`${base}/models`, {
    headers: { authorization: `Bearer ${ak}`, accept: "application/json" },
    signal: AbortSignal.timeout(25_000),
  })
  if (!res.ok) throw new Error(`模型目录 HTTP ${res.status}`)
  const models = parseGatewayModels(await res.json())
  if (!models.length) throw new Error("empty catalog")
  const seen = new Set(models.map((m) => m.id))
  const missing = [...new Set([...SUPPLEMENT_MODELS, ...extraModels()])].filter((id) => !seen.has(id))
  for (const id of await probeModels(ak, missing)) {
    const spec = specOf(id)
    models.push({ id, name: spec.name, context: spec.context, output: spec.output, image: !!spec.image })
  }
  catalogCache = { origin: base, models, at: Date.now() }
  return models
}

// 思考档位：AI SDK 的 openai-compatible 线把 reasoningEffort 映射成请求体的
// reasoning_effort，对应 UI 的 快速 / 适中 / 极致 三档。
const REASONING_VARIANTS = {
  low: { reasoningEffort: "low" },
  medium: { reasoningEffort: "medium" },
  high: { reasoningEffort: "high" },
}

function configModel(m) {
  const spec = specOf(m.id)
  const context = m.context ?? spec.context
  const output = m.output ?? spec.output
  const image = m.image ?? spec.image ?? false
  return {
    name: m.name ?? spec.name,
    limit: { context, output },
    tool_call: true,
    reasoning: true,
    attachment: image,
    modalities: { input: image ? ["text", "image"] : ["text"], output: ["text"] },
    variants: REASONING_VARIANTS,
  }
}

function configModels() {
  return Object.fromEntries(MODEL_SPECS.map((m) => [m.id, configModel(m)]))
}

function runtimeModel(provider, m) {
  const spec = specOf(m.id)
  const context = m.context ?? spec.context
  const output = m.output ?? spec.output
  const image = m.image ?? spec.image ?? false
  return {
    id: m.id,
    providerID: provider.id,
    name: m.name ?? spec.name,
    api: { id: m.id, url: gatewayBase(), npm: NPM },
    status: "active",
    headers: {},
    options: {},
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context, output },
    capabilities: {
      temperature: true,
      reasoning: true,
      attachment: image,
      toolcall: true,
      input: { text: true, image, audio: false, video: false, pdf: false },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
      interleaved: false,
    },
    release_date: "",
    variants: REASONING_VARIANTS,
  }
}

// ---- 登录与多账号识别 -------------------------------------------------------

function uidOf(a) {
  return String(a?.uid || a?.userId || a?.openid || "").trim()
}

/** 换到的 token → 账号记录（后续所有 result 都从这里派生）。 */
function authFromTokens(tokens, apiBase) {
  const access = tokens.access_token
  if (!access) throw new Error("OAuth 响应里没有 access_token")
  return {
    apiBase: apiBase.replace(/\/+$/, ""),
    access,
    refresh: tokens.refresh_token || "",
    expires: Date.now() + int(tokens.expires_in || 3600, 3600) * 1000,
    ...(tokens.scope ? { scope: tokens.scope } : {}),
    ...(tokens.openid ? { openid: tokens.openid } : {}),
  }
}

/** 账号记录 → 宿主 auth 成功结果。带 uid 防止同名账号在 NovaDesk 里互相覆盖。 */
function successOf(a) {
  const uid = uidOf(a)
  return {
    type: "success",
    access: a.access,
    refresh: a.refresh,
    expires: a.expires,
    accountId: a.username || a.openid || uid || ACCOUNT_FALLBACK,
    ...(uid ? { uid } : {}),
    ...(a.username ? { username: a.username } : {}),
    ...(a.userId ? { userId: a.userId } : {}),
    ...(a.openid ? { openid: a.openid } : {}),
    ...(a.scope ? { scope: a.scope } : {}),
    ...(a.webCookie ? { webCookie: a.webCookie } : {}),
    apiBase: a.apiBase,
    projectUrlId: a.projectUrlId,
    serviceAk: a.serviceAk,
    serviceAkProjectId: a.serviceAkProjectId,
  }
}

/**
 * 换票后的完整链路：身份 → 项目 → 云服务 AK，产出宿主可直接保存的账号记录。
 *
 * `projectUrlId` 可显式指定（浏览器回调页里选的那一个）。没指定且账号下多个项目时，
 * 抛的错上带 `projects`（以及已解析的身份 `me`），由调用方决定是让用户选还是报错。
 */
async function buildSignedInAuth(tokens, apiBase, { projectUrlId } = {}) {
  const a = authFromTokens(tokens, apiBase)
  const me = await controlCall(apiBase, a.access, "GET", "/open/v1/cli-compat/account/identity")
  if (me?.name) a.username = me.name
  if (me?.user_id) a.userId = String(me.user_id)
  if (me?.open_id && !a.openid) a.openid = String(me.open_id)
  a.projectUrlId = projectUrlId || me?.project_url_id || me?.projectUrlId || ""
  try {
    const { urlId, ak } = await resolveServiceAk({ client: null }, a, { projectUrlId: a.projectUrlId })
    a.projectUrlId = urlId
    a.serviceAk = ak
    a.serviceAkProjectId = urlId
  } catch (e) {
    if (e && typeof e === "object") e.me = me
    throw e
  }
  return successOf(a)
}

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

const PAGE_CSS = `
  :root { color-scheme: light dark }
  body { font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; padding: 40px 20px; background: #f6f7f9; color: #1c1e21 }
  main { max-width: 720px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 28px 32px; box-shadow: 0 1px 3px rgba(0,0,0,.08) }
  h1 { font-size: 20px; margin: 0 0 10px }
  p { margin: 0 0 14px; color: #4b4f56 }
  .warn { background: #fff4f2; border: 1px solid #ffd6cc; color: #a3321b; padding: 10px 12px; border-radius: 8px; margin-bottom: 16px }
  .ok { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; padding: 10px 12px; border-radius: 8px; margin-bottom: 16px }
  .row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid #e3e5e8; border-radius: 10px; margin-bottom: 8px; cursor: pointer }
  .row:hover { border-color: #b9c0c7; background: #fafbfc }
  .row input { margin: 0; flex: none }
  .row .name { font-weight: 600 }
  .row code { margin-left: auto; color: #6b7280; font-size: 12px }
  .custom { margin-top: 16px; display: flex; gap: 8px; flex-wrap: wrap }
  .custom input { flex: 1 1 260px; padding: 9px 10px; border: 1px solid #d7dbe0; border-radius: 8px; font: inherit }
  .actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 18px }
  button, .btn { display: inline-flex; align-items: center; justify-content: center; padding: 10px 18px; border: 0; border-radius: 9px; background: #1c1e21; color: #fff; font: inherit; font-weight: 500; cursor: pointer; text-decoration: none }
  button:hover, .btn:hover { opacity: .9 }
  button:disabled { opacity: .6; cursor: wait }
  .btn-secondary { background: #e8eaed; color: #1c1e21 }
  .opt { display: flex; align-items: center; gap: 8px; font-size: 14px; color: #4b4f56; margin-top: 12px; cursor: pointer }
  .hint { margin-top: 18px; font-size: 13px; color: #6b7280 }
  .fallback { display: none; margin-top: 16px; padding: 12px 14px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0 }
  .fallback.show { display: block }
  .fallback ol { margin: 8px 0 0; padding-left: 20px }
  .fallback li { margin: 6px 0 }
  @media (prefers-color-scheme: dark) {
    body { background: #111214; color: #eceef2 }
    main { background: #1b1d21; box-shadow: 0 1px 3px rgba(0,0,0,.4) }
    p, .opt { color: #b6bcc6 }
    .row { border-color: #2e323a }
    .row:hover { border-color: #4b5260; background: #22252b }
    .row code, .hint { color: #949ba6 }
    .custom input { background: #111214; color: #eceef2; border-color: #363b45 }
    button, .btn { background: #eceef2; color: #111214 }
    .btn-secondary { background: #2b2f36; color: #eceef2 }
    .warn { background: #2d1816; border-color: #6b2b22; color: #fca5a5 }
    .ok { background: #12261a; border-color: #1e4d2b; color: #86efac }
    .fallback { background: #14161a; border-color: #2e323a }
  }
`

/**
 * 切换/多账号启动页：在系统默认浏览器里先清除上一个 Meoo（及阿里云 SSO）网页会话，
 * 再跳去 `/oauth/authorize`，避免浏览器沿用上一账号的 Cookie 直接自动授权。
 * 必须使用顶层窗口打开 `/api/auth/logout`（`window.open`），因为跨站子资源请求不会携带
 * `SameSite=Lax` Cookie 且 `meoo.com` 带 `X-Frame-Options: SAMEORIGIN`。
 */
function renderStartPage({ authorizeUrl, logoutUrl, aliyunLogoutUrl, nonce }) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>登录 Meoo 秒悟账号</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${PAGE_CSS}</style></head><body><main>
<h1>登录新的 Meoo 秒悟账号</h1>
<p>当前浏览器可能保留了上一个 Meoo（或阿里云 SSO）账号的网页登录状态。如果直接跳转，授权页会继续沿用上一个账号。</p>
<p id="status" class="hint" style="margin-top:0"></p>
${
  aliyunLogoutUrl
    ? `<label class="opt"><input id="clearAliyun" type="checkbox" checked>同时退出阿里云 SSO 会话（推荐，避免一键自动登录回旧账号）</label>`
    : ""
}
<div class="actions">
  <button id="switchBtn" type="button">清除上一个账号登录态并登录新账号</button>
  <a class="btn btn-secondary" href="${escapeHtml(authorizeUrl)}">保留当前会话，直接授权</a>
</div>
<div id="fallback" class="fallback">
  <strong>浏览器拦截了自动退出弹窗</strong>，请按顺序点击下方链接完成切换：
  <ol>
    <li><a href="${escapeHtml(logoutUrl)}" target="_blank" rel="noopener">退出 Meoo 当前网页登录态</a></li>
    ${aliyunLogoutUrl ? `<li><a href="${escapeHtml(aliyunLogoutUrl)}" target="_blank" rel="noopener">退出阿里云 SSO 会话</a></li>` : ""}
    <li><a href="${escapeHtml(authorizeUrl)}">前往 Meoo 授权登录</a></li>
  </ol>
</div>
<p class="hint">本页面运行在本机回环地址上，清除完成后会自动跳转到 Meoo 官方授权页。</p>
<script nonce="${escapeHtml(nonce)}">
(() => {
  const btn = document.getElementById("switchBtn");
  const status = document.getElementById("status");
  const fallback = document.getElementById("fallback");
  const clearAliyunEl = document.getElementById("clearAliyun");
  const logoutUrl = ${JSON.stringify(logoutUrl)};
  const aliyunLogoutUrl = ${JSON.stringify(aliyunLogoutUrl)};
  const authorizeUrl = ${JSON.stringify(authorizeUrl)};

  btn.addEventListener("click", () => {
    btn.disabled = true;
    status.textContent = "1/2 正在清除 Meoo 网页登录态…";
    let popup = null;
    try {
      popup = window.open(logoutUrl, "meoo_logout", "width=480,height=340");
    } catch {}
    if (!popup) {
      btn.disabled = false;
      status.textContent = "未能自动打开退出窗口，请使用下方手动步骤。";
      fallback.classList.add("show");
      return;
    }
    const doAliyun = Boolean(aliyunLogoutUrl && clearAliyunEl && clearAliyunEl.checked);
    setTimeout(() => {
      if (doAliyun) {
        status.textContent = "2/2 正在清除阿里云 SSO 登录态…";
        try { popup.location.href = aliyunLogoutUrl; } catch {}
      }
      setTimeout(() => {
        try { popup.close(); } catch {}
        status.textContent = "旧登录态已清除，正在前往 Meoo 授权页…";
        window.location.replace(authorizeUrl);
      }, doAliyun ? 2000 : 200);
    }, 900);
  });
})();
</script>
</main></body></html>`
}

/**
 * 多项目选择页：授权已经完成，但 AK 挂在项目上（计费也归项目），不能替用户决定。
 * 直接在这一页点选项目或贴一个项目 id，选完由同一个 loopback 请求继续取 AK。
 */
function renderProjectPicker({ projects, username, token, error = "" }) {
  const rows = (Array.isArray(projects) ? projects : [])
    .map((p) => {
      const id = String(p?.url_id || p?.urlId || "")
      if (!id) return ""
      const name = String(p?.name || "未命名")
      return `<label class="row"><input type="radio" name="project" value="${escapeHtml(id)}"><span class="name">${escapeHtml(name)}</span><code>${escapeHtml(id)}</code></label>`
    })
    .join("")
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>选择 Meoo 项目</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${PAGE_CSS}</style></head><body><main>
<h1>选择一个项目</h1>
<p>${escapeHtml(username || "该账号")} 下有 ${(Array.isArray(projects) ? projects : []).length} 个项目。项目服务 AK 挂在项目上、计费也归属项目，所以这一步得由你指定。</p>
${error ? `<div class="warn">${escapeHtml(error)}</div>` : ""}
<form method="POST" action="${CALLBACK_PATH}">
<input type="hidden" name="state" value="${escapeHtml(token)}">
${rows}
<div class="custom"><input name="custom" placeholder="或粘贴项目 id（如 proj-a1b2c3d4）" autocomplete="off" spellcheck="false"><button type="submit">用这个项目登录</button></div>
</form>
<p class="hint">项目 id 就是 meoo.com 项目地址里 <code>/p/&lt;id&gt;</code> 那一段。选完这个页面会完成登录，回到 NovaDesk 即已连上；换项目就重新登录一次再选。</p>
</main></body></html>`
}

function renderCallbackSuccess({ accountId, projectUrlId, logoutUrl, hasWebCookie = false }) {
  const checkinTip = hasWebCookie
    ? `<p class="hint">已同步采集网页会话 Cookie，NovaDesk 每日自动签到已就绪。</p>`
    : `<p class="hint">提示：默认浏览器 PKCE 授权不包含 <code>meoo.com</code> 网页 HttpOnly Cookie；如需在 NovaDesk 启用每日自动签到领 2,000 积分，可在添加账号方式中选用「本机浏览器同步授权」或「绑定网页 Cookie」。</p>`
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Meoo 登录成功</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${PAGE_CSS}</style></head><body><main>
<div class="ok">Meoo 登录成功，可以关闭这个页面回到 NovaDesk。</div>
<h1>已连接账号：${escapeHtml(accountId || ACCOUNT_FALLBACK)}</h1>
${projectUrlId ? `<p>已绑定项目：<code>${escapeHtml(projectUrlId)}</code></p>` : ""}
${checkinTip}
<p class="hint">如果接下来还要在 NovaDesk 里继续登录<strong>第二个 Meoo 账号</strong>，建议在 NovaDesk 中点「切换 / 登录新 Meoo 账号」，或先<a href="${escapeHtml(logoutUrl)}" target="_blank" rel="noopener">点此退出当前网页会话</a>。</p>
</main></body></html>`
}

/**
 * 浏览器 PKCE 授权，默认使用系统默认浏览器（由宿主打开 url），本机 loopback 自动收回调。
 * `switchAccount: true` 时先打开 `/oauth/start` 清除上一个账号的 Meoo / 阿里云 SSO 登录态。
 * `onAuthorized` 可用于在授权完成、发回最终成功结果前补充字段（如同步采集的 webCookie）。
 * 支持传入 `signal`（宿主取消登录时立刻关闭回环服务器）。
 */
async function browserSignIn(timeoutOrOpts = 10 * 60 * 1000, maybeOpts = {}) {
  const opts = typeof timeoutOrOpts === "object" && timeoutOrOpts !== null ? timeoutOrOpts : maybeOpts
  const timeoutMs = typeof timeoutOrOpts === "number" ? timeoutOrOpts : (opts.timeoutMs ?? 10 * 60 * 1000)
  const switchAccount = Boolean(opts.switchAccount)
  const onSuccess = typeof opts.onSuccess === "function" ? opts.onSuccess : null
  const onAuthorized = typeof opts.onAuthorized === "function" ? opts.onAuthorized : null
  const outerSignal = opts.signal

  if (outerSignal?.aborted) {
    return {
      url: "",
      instructions: "",
      method: "auto",
      callback: async () => ({ type: "failed", error: "Meoo 登录已取消" }),
    }
  }

  const apiBase = mainOrigin()
  const clientId = clientIdFor(apiBase)
  const verifier = randomBytes(32).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  const state = randomBytes(32).toString("base64url")
  const logoutUrl = `${apiBase}/api/auth/logout`
  const aliyunLogoutUrl = isProdMeoo(apiBase) ? ALIYUN_LOGOUT_URL : ""

  let complete, timer, origin, authorizeUrl, received = false, settled = false
  let pending = null // 授权已完成、但等用户选项目：{ tokens, apiBase, me, projects }
  const cleanupAbort = []
  const done = new Promise((resolve) => {
    complete = resolve
  })
  const finish = (result) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    while (cleanupAbort.length) {
      try {
        cleanupAbort.pop()()
      } catch {}
    }
    if (result?.type === "success") onSuccess?.(result)
    complete(result)
    server.close()
    server.closeIdleConnections?.()
  }
  const bindAbort = (sig) => {
    if (!sig) return
    if (sig.aborted) {
      finish({ type: "failed", error: "Meoo 登录已取消" })
      return
    }
    if (typeof sig.addEventListener === "function") {
      const handler = () => finish({ type: "failed", error: "Meoo 登录已取消" })
      sig.addEventListener("abort", handler, { once: true })
      cleanupAbort.push(() => sig.removeEventListener?.("abort", handler))
    }
  }
  bindAbort(outerSignal)

  // 等用户选项目时从那一刻重新计时，不占用「授权等待」剩下的秒数
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(
      () => finish({ type: "failed", error: pending ? "Meoo 登录超时（项目还没选），请重新登录" : "Meoo 登录超时，请重新登录" }),
      timeoutMs,
    )
    timer.unref?.()
  }
  const readBody = (req) =>
    new Promise((resolve) => {
      let size = 0
      const chunks = []
      req.on("data", (c) => {
        size += c.length
        if (size > 32 * 1024) {
          req.destroy()
          resolve("")
          return
        }
        chunks.push(c)
      })
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
      req.on("error", () => resolve(""))
    })

  const completeAuthorized = async (rawSuccess) => {
    let finalSuccess = rawSuccess
    if (onAuthorized) {
      try {
        const extra = await onAuthorized(rawSuccess)
        if (extra && typeof extra === "object") finalSuccess = { ...rawSuccess, ...extra }
      } catch {}
    }
    return finalSuccess
  }

  const server = createServer(async (req, res) => {
    const reply = (status, text, html = false, scriptNonce = "") => {
      const csp = html
        ? scriptNonce
          ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${scriptNonce}'; form-action 'self'`
          : "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'"
        : "default-src 'none'"
      res.writeHead(status, {
        "Content-Type": html ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": csp,
      })
      res.end(text)
    }
    const picker = (error = "") =>
      reply(
        200,
        renderProjectPicker({ projects: pending?.projects, username: pending?.me?.name, token: state, error }),
        true,
      )
    const url = new URL(req.url || "/", "http://127.0.0.1")
    if (req.headers.host !== origin) return reply(404, "Not found")

    if (url.pathname === START_PATH) {
      if (req.method !== "GET") return reply(405, "Method not allowed")
      const q = url.searchParams
      if (q.getAll("state").length !== 1 || q.get("state") !== state) {
        return reply(400, "请求不属于本次登录，请回到 NovaDesk 重新发起登录。")
      }
      if (settled) return reply(409, "本次登录已经结束，请回到 NovaDesk 查看结果。")
      const nonce = randomBytes(16).toString("base64url")
      return reply(
        200,
        renderStartPage({ authorizeUrl, logoutUrl, aliyunLogoutUrl, nonce }),
        true,
        nonce,
      )
    }

    if (url.pathname !== CALLBACK_PATH) return reply(404, "Not found")

    // 选项目：同一个 loopback 端口上收表单，接着把 AK 取完
    if (req.method === "POST") {
      const form = new URLSearchParams(await readBody(req))
      if (form.get("state") !== state) return reply(400, "这次选择不属于本次登录，请回到原授权页重试。")
      if (settled) return reply(409, "本次登录已经结束，请回到 NovaDesk 查看结果。")
      if (!pending) return reply(409, "本次登录没有待选的项目，请回到 NovaDesk 重新登录。")
      const wanted = String(form.get("custom") || "").trim() || String(form.get("project") || "").trim()
      if (!wanted) return picker("请先在列表里选一个项目，或填一个项目 id。")
      try {
        const success = await completeAuthorized(
          await buildSignedInAuth(pending.tokens, pending.apiBase, { projectUrlId: wanted }),
        )
        if (settled) return reply(408, "登录已超时，请回到 NovaDesk 重新登录。")
        reply(
          200,
          renderCallbackSuccess({
            accountId: success.accountId,
            projectUrlId: success.projectUrlId,
            logoutUrl,
            hasWebCookie: Boolean(success.webCookie),
          }),
          true,
        )
        finish(success)
      } catch (e) {
        // 项目没开通云服务 / 配额满了之类：留在选择页，换一个项目再试，不用重走登录
        return picker(`项目 ${wanted} 没能取到 AK：${e?.message ?? String(e)}`)
      }
      return
    }
    if (req.method !== "GET") return reply(405, "Method not allowed")

    const q = url.searchParams
    if (q.getAll("state").length !== 1 || q.get("state") !== state) return reply(400, "回调不属于本次登录，请回到原授权页重试。")
    if (pending && !settled) return picker("")
    if (settled || received) return reply(409, "本次回调已经处理，请回到 NovaDesk 查看结果。")
    if (q.get("error")) {
      reply(400, "登录未获授权，请回到 NovaDesk 重新登录。")
      finish({ type: "failed", error: `授权被取消：${q.get("error")}${q.get("error_description") ? " " + q.get("error_description") : ""}` })
      return
    }
    const code = q.get("code") || ""
    if (q.getAll("code").length !== 1 || !code || code.length > 4096) return reply(400, "回调缺少有效授权码，请回到原授权页重试。")
    received = true
    try {
      const tokens = await tokenRequest(apiBase, {
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: `http://${origin}${CALLBACK_PATH}`,
        code_verifier: verifier,
      })
      let success
      try {
        success = await buildSignedInAuth(tokens, apiBase)
      } catch (e) {
        if (!e?.projects?.length) throw e
        pending = { tokens, apiBase, me: e.me ?? null, projects: e.projects }
        arm()
        return picker("")
      }
      success = await completeAuthorized(success)
      if (settled) return reply(408, "登录已超时，请回到 NovaDesk 重新登录。")
      reply(
        200,
        renderCallbackSuccess({
          accountId: success.accountId,
          projectUrlId: success.projectUrlId,
          logoutUrl,
          hasWebCookie: Boolean(success.webCookie),
        }),
        true,
      )
      finish(success)
    } catch (e) {
      reply(502, `登录未完成：${e?.message ?? String(e)}\n\n请返回 NovaDesk 处理后重新登录。`)
      finish({ type: "failed", error: e?.message ?? String(e) })
    }
  })

  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  origin = `127.0.0.1:${server.address().port}`
  const authorize = new URL("/oauth/authorize", apiBase)
  authorize.searchParams.set("client_id", clientId)
  authorize.searchParams.set("redirect_uri", `http://${origin}${CALLBACK_PATH}`)
  authorize.searchParams.set("response_type", "code")
  authorize.searchParams.set("scope", OAUTH_SCOPE)
  authorize.searchParams.set("state", state)
  authorize.searchParams.set("code_challenge", challenge)
  authorize.searchParams.set("code_challenge_method", "S256")
  authorizeUrl = authorize.toString()

  const start = new URL(`http://${origin}${START_PATH}`)
  start.searchParams.set("state", state)
  const launchUrl = switchAccount ? start.toString() : authorizeUrl

  arm()
  return {
    url: launchUrl,
    instructions: switchAccount
      ? "已在系统默认浏览器打开切换账号页面：点「清除上一个账号登录态并登录新账号」后即可登录另一个 Meoo 账号；已有多个项目时回调页会让你选一个。"
      : "已在系统默认浏览器打开 Meoo 授权页：登录 Meoo 并点一次「授权」即可自动返回；账号下有多个项目时，回调页会列出项目让你选一个。",
    method: "auto",
    async callback(_code, { signal } = {}) {
      bindAbort(signal)
      return await done
    },
  }
}

// ---- 本机已有登录态（只读复用，不写入任何文件）------------------------------

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), ".dsh")
}

/**
 * dsh-meoo-connect（$DSH_HOME/meoo/state.json）与 meoo-proxy
 * （~/.meoo-proxy/config.json）保存的登录态，两处都读、dsh 优先、缺的互填。
 */
function readLegacyState(overrides = {}) {
  const dshFile = overrides.dshState || join(dshHome(), "meoo", "state.json")
  const proxyFile = overrides.proxyConfig || join(overrides.proxyHome || process.env.MEOO_PROXY_HOME || join(homedir(), ".meoo-proxy"), "config.json")
  const readJson = (file) => {
    try {
      return JSON.parse(readFileSync(file, "utf8"))
    } catch {
      return null
    }
  }
  const dsh = readJson(dshFile) || {}
  const proxy = readJson(proxyFile) || {}
  const merged = { ...proxy, ...Object.fromEntries(Object.entries(dsh).filter(([, v]) => v !== null && v !== undefined && v !== 0)) }
  if (!merged.refreshToken && !proxy.refreshToken && !merged.serviceAk && !proxy.serviceAk) return null
  return {
    apiBase: merged.apiBaseUrl || DEFAULT_API_BASE,
    accessToken: merged.accessToken || null,
    refreshToken: merged.refreshToken || proxy.refreshToken || null,
    expires: Number(merged.accessExpiresAt) || 0,
    scope: merged.scope || null,
    openid: merged.openid || null,
    username: merged.username || proxy.username || null,
    userId: merged.userId || proxy.userId || null,
    projectUrlId: merged.projectUrlId || proxy.projectUrlId || null,
    serviceAk: merged.serviceAk || proxy.serviceAk || null,
    serviceAkProjectId: merged.serviceAkProjectId || proxy.serviceAkProjectId || null,
  }
}

/** 方式三：复用本机 dsh-meoo-connect / meoo-proxy 的登录态（严格只读）。 */
function reuseSignIn() {
  return {
    url: "",
    instructions: "只读复用本机已有的 Meoo 登录态（dsh-meoo-connect 的 $DSH_HOME/meoo/state.json 或 meoo-proxy 的 ~/.meoo-proxy/config.json），不会写入这两个文件。",
    method: "auto",
    async callback() {
      const legacy = readLegacyState()
      if (!legacy || (!legacy.refreshToken && !legacy.serviceAk)) {
        return {
          type: "failed",
          error: "未找到本机 Meoo 登录态（已查找 $DSH_HOME/meoo/state.json 与 ~/.meoo-proxy/config.json）；请先用浏览器授权登录一次",
        }
      }
      try {
        const a = {
          apiBase: apiBaseOf(legacy),
          access: legacy.accessToken || "",
          refresh: legacy.refreshToken || "",
          expires: legacy.expires || 0,
          ...(legacy.scope ? { scope: legacy.scope } : {}),
          ...(legacy.openid ? { openid: legacy.openid } : {}),
          ...(legacy.username ? { username: legacy.username } : {}),
          ...(legacy.userId ? { userId: String(legacy.userId) } : {}),
          projectUrlId: legacy.projectUrlId || "",
          serviceAk: legacy.serviceAk || "",
          serviceAkProjectId: legacy.serviceAkProjectId || "",
        }
        if (!a.serviceAk && !a.refresh) {
          return { type: "failed", error: "本机登录态既没有项目服务 AK 也没有 refresh token，无法复用；请用浏览器授权重新登录" }
        }
        if (a.refresh) {
          const { a: fresh } = await currentAuth({ client: null }, a, isStale(a, 0))
          a.access = fresh.access || a.access
          a.expires = fresh.expires || a.expires
          a.refresh = fresh.refresh || a.refresh
        }
        if (!a.serviceAk) {
          const { urlId, ak } = await resolveServiceAk({ client: null }, a)
          a.projectUrlId = urlId
          a.serviceAk = ak
          a.serviceAkProjectId = urlId
        } else if (!a.projectUrlId) {
          a.projectUrlId = a.serviceAkProjectId
        }
        const uid = uidOf(a)
        return {
          type: "success",
          access: a.access,
          refresh: a.refresh,
          expires: a.expires,
          accountId: a.username || a.openid || uid || ACCOUNT_FALLBACK,
          ...(uid ? { uid } : {}),
          ...(a.username ? { username: a.username } : {}),
          ...(a.userId ? { userId: a.userId } : {}),
          ...(a.openid ? { openid: a.openid } : {}),
          ...(a.scope ? { scope: a.scope } : {}),
          apiBase: a.apiBase,
          projectUrlId: a.projectUrlId,
          serviceAk: a.serviceAk,
          serviceAkProjectId: a.serviceAkProjectId,
        }
      } catch (e) {
        return { type: "failed", error: `复用本机登录态失败：${e?.message ?? String(e)}` }
      }
    },
  }
}

/** 方式四：手填项目服务 AK（meoo_project_service_v1.*，meoo.com 项目 → 云服务里复制）。 */
function manualKeySignIn() {
  return {
    url: "",
    instructions: "在 meoo.com 打开项目 → 云服务，复制项目服务 AK（meoo_project_service_v1. 开头）粘贴到下方；确认前会用网关 /models 校验一次。",
    method: "code",
    async callback(input) {
      try {
        const key = String(input ?? "").trim().replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "")
        if (!key) throw new Error("请输入项目服务 AK")
        if (key.startsWith("meoo_ak_")) {
          throw new Error("这是用户 Key（meoo_ak_…），不是项目服务 AK；请填 meoo_project_service_v1. 开头的项目服务 AK")
        }
        const res = await fetch(`${gatewayBase()}/models`, {
          headers: { authorization: `Bearer ${key}`, accept: "application/json" },
          signal: AbortSignal.timeout(15_000),
        })
        if (res.status === 401 || res.status === 403) {
          throw new Error(`AK 被网关拒绝（HTTP ${res.status}）：确认是项目服务 AK，且该项目已开通云服务`)
        }
        if (!res.ok) throw new Error(`网关校验失败 HTTP ${res.status}`)
        const suffix = createHash("sha256").update(key).digest("hex").slice(0, 6)
        return {
          type: "success",
          key,
          accountId: `Meoo 项目服务 AK · ${suffix}`,
          uid: `ak-${suffix}`,
        }
      } catch (e) {
        return { type: "failed", error: e?.message ?? String(e) }
      }
    },
  }
}

// ---- 请求体瘦身（Meoo 网关 1 MiB 硬上限）----------------------------------

const MAX_MESSAGE_BYTES = 48 * 1024
const TRUNC_NOTE = "\n…[本条消息过长，已截断（Meoo 网关单请求上限）]…\n"
const IMAGE_OMIT_NOTE = "[图片已省略：Meoo 网关请求体上限]"
const utf8 = new TextEncoder()

const byteLen = (s) => utf8.encode(typeof s === "string" ? s : String(s ?? "")).length

function bytesOf(v) {
  return byteLen(JSON.stringify(v ?? null))
}

const cpBytes = (cp) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4)

/** 按 UTF-8 字节精确切一个字符串的前缀/后缀，不切开码点（emoji 不会被切成半个）。 */
function sliceBytes(text, maxBytes, fromEnd = false) {
  const s = typeof text === "string" ? text : String(text ?? "")
  if (maxBytes <= 0 || !s) return ""
  if (byteLen(s) <= maxBytes) return s
  const chars = Array.from(s)
  let bytes = 0
  let n = 0
  if (fromEnd) {
    for (let i = chars.length - 1; i >= 0; i--) {
      const b = cpBytes(chars[i].codePointAt(0) ?? 0)
      if (bytes + b > maxBytes) break
      bytes += b
      n++
    }
    return chars.slice(chars.length - n).join("")
  }
  for (let i = 0; i < chars.length; i++) {
    const b = cpBytes(chars[i].codePointAt(0) ?? 0)
    if (bytes + b > maxBytes) break
    bytes += b
    n++
  }
  return chars.slice(0, n).join("")
}

/** 掐头去尾，保留 60% 头 + 40% 尾，中间放省略标记；结果不超过 limit 字节。 */
function headTailBytes(text, limit) {
  const s = typeof text === "string" ? text : String(text ?? "")
  if (byteLen(s) <= limit) return s
  const room = Math.max(0, limit - byteLen(TRUNC_NOTE))
  if (room <= 0) return sliceBytes(s, limit)
  const head = Math.floor(room * 0.6)
  const tail = room - head
  return sliceBytes(s, head) + TRUNC_NOTE + (tail > 0 ? sliceBytes(s, tail, true) : "")
}

const imagePart = (p) => p && typeof p === "object" && (p.type === "image_url" || p.type === "image")

function stripImages(content) {
  if (!Array.isArray(content)) return content
  const parts = content.filter((p) => !imagePart(p))
  if (parts.length === content.length) return content
  if (!parts.length) return [{ type: "text", text: IMAGE_OMIT_NOTE }]
  return parts
}

function elideContent(content, limit) {
  if (typeof content === "string") return headTailBytes(content, limit)
  if (Array.isArray(content)) {
    return content.map((p) => (p && typeof p === "object" && typeof p.text === "string" ? { ...p, text: headTailBytes(p.text, limit) } : p))
  }
  return content
}

function elideMessage(message) {
  const content = message?.content
  if (typeof content === "string") {
    return byteLen(content) > MAX_MESSAGE_BYTES ? { ...message, content: headTailBytes(content, MAX_MESSAGE_BYTES) } : message
  }
  if (Array.isArray(content)) {
    let changed = false
    const parts = content.map((p) => {
      if (p && typeof p === "object" && typeof p.text === "string" && byteLen(p.text) > MAX_MESSAGE_BYTES) {
        changed = true
        return { ...p, text: headTailBytes(p.text, MAX_MESSAGE_BYTES) }
      }
      return p
    })
    return changed ? { ...message, content: parts } : message
  }
  return message
}

const blankContent = (content) => {
  if (typeof content === "string") return ""
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === "object" && typeof p.text === "string" ? { ...p, text: "" } : p))
  return content
}

/**
 * 把一个 OpenAI 聊天请求体压到 limit 字节以内，只动 messages、不动 tools 等其余字段。
 */
function shrinkChatBody(body, limit = MAX_BODY_BYTES) {
  if (!body || typeof body !== "object") return body
  if (!Array.isArray(body.messages) || !body.messages.length) return body
  if (bytesOf(body) <= limit) return body

  const headCount = body.messages[0]?.role === "system" ? 1 : 0
  let messages = body.messages.slice()
  const size = (list) => bytesOf({ ...body, messages: list })

  // 1) 去掉除最后一条以外消息里的图片
  messages = messages.map((m, i) => (i === messages.length - 1 ? m : { ...m, content: stripImages(m.content) }))
  if (size(messages) <= limit) return { ...body, messages }

  // 2) 单条超长文本掐头去尾
  messages = messages.map((m) => elideMessage(m))
  if (size(messages) <= limit) return { ...body, messages }

  // 3) 从最旧一端整条丢，保留 system + 最后一条（assistant + tool 成对丢）
  const dropOldest = () => {
    const dropped = messages[headCount]
    let end = headCount + 1
    if (dropped?.role === "assistant" && Array.isArray(dropped.tool_calls) && dropped.tool_calls.length) {
      const ids = new Set(dropped.tool_calls.map((t) => t?.id).filter(Boolean))
      while (end < messages.length && messages[end]?.role === "tool" && ids.has(messages[end]?.tool_call_id)) end++
    }
    messages = [...messages.slice(0, headCount), ...messages.slice(end)]
  }
  while (messages.length > headCount + 1 && size(messages) > limit) dropOldest()
  if (body.messages.length > messages.length) {
    const withNote = () => [
      ...messages.slice(0, headCount),
      { role: "system", content: `[历史已压缩：更早的 ${body.messages.length - messages.length} 条消息被省略（Meoo 网关单请求长度上限）]` },
      ...messages.slice(headCount),
    ]
    while (messages.length > headCount + 1 && size(withNote()) > limit) dropOldest()
    messages = withNote()
  }
  if (size(messages) <= limit) return { ...body, messages }

  // 4) 连最后一条的图片也去掉（保留文字）
  messages = messages.map((m, i) => (i === messages.length - 1 ? { ...m, content: stripImages(m.content) } : m))
  if (size(messages) <= limit) return { ...body, messages }

  // 5) 兜底：按剩余预算精确截断所有文本
  const empty = { ...body, messages: messages.map((m) => ({ ...m, content: blankContent(m.content) })) }
  const textBudget = Math.max(0, limit - bytesOf(empty))
  const nParts = messages.reduce((n, m) => n + (Array.isArray(m.content) ? Math.max(1, m.content.length) : 1), 0)
  const perPartBytes = Math.max(1, Math.floor(textBudget / Math.max(nParts, 1)))
  messages = messages.map((m) => ({ ...m, content: elideContent(m.content, perPartBytes) }))
  return { ...body, messages }
}

/**
 * 包一层 fetch：发往网关 /chat/completions 的请求在发出前按字节数压到安全水位，
 * 仍被 413 时再压一轮重试一次。同时兼容传入 Request 对象（opencode2 等）。
 */
function gatewayFetch() {
  return async (input, init = {}) => {
    const req = typeof input === "object" && typeof input?.text === "function" ? input : null
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? String(input)
    let baseInit = init
    let body = init.body
    if (req && body === undefined) {
      baseInit = { method: req.method, headers: req.headers, signal: req.signal, ...init }
      if (req.method !== "GET" && req.method !== "HEAD") {
        body = await req.text().catch(() => "")
        baseInit = { ...baseInit, body }
      }
    }
    if (!url.includes("/chat/completions") || typeof body !== "string") {
      return fetch(req ? url : input, baseInit)
    }

    try {
      const parsed = JSON.parse(body)
      if (bytesOf(parsed) > MAX_BODY_BYTES) body = JSON.stringify(shrinkChatBody(parsed))
    } catch {}

    const res = await fetch(url, { ...baseInit, body })
    if (res.status !== 413) return res
    try {
      const parsed = JSON.parse(body)
      const smaller = shrinkChatBody(parsed, Math.floor(MAX_BODY_BYTES / 2))
      if (bytesOf(smaller) >= bytesOf(parsed)) return res
      try {
        await res.body?.cancel?.()
      } catch {}
      return await fetch(url, { ...baseInit, body: JSON.stringify(smaller) })
    } catch {
      return res
    }
  }
}

// ---- 每日签到、网页 Cookie 识别与浏览器同步授权（零 Playwright 依赖）------------

const WEB_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
const REQUIRED_WEB_COOKIES = ["oneday_sid", "login_oneday_ticket"]
const PREFERRED_WEB_COOKIES = ["oneday_sid", "oneday_sid.sig", "login_oneday_ticket", "login_oneday_ticket.sig", "lang", "lang.sig", "__meeo_device_id__", "__meoo_visit_id__"]
const WEB_INIT_RETRY_MS = [500, 1000, 2000]
const AUTH_ERROR_CODES = new Set(["NEED_LOGIN", "LOGIN_INVALID", "LOGIN_REQUIRED", "NOT_LOGIN", "UNAUTHORIZED"])
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function execText(file, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, encoding: "utf8", windowsHide: true }, (err, stdout) => {
      resolve(err ? "" : String(stdout ?? "").trim())
    })
  })
}

function normalizeCookieInput(raw) {
  let s = String(raw ?? "").trim()
  s = s.replace(/^cookie:\s*/i, "").replace(/[\r\n]+/g, "; ").trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1).trim()
  return s
}

function parseCookiePairs(header) {
  const map = new Map()
  for (const part of normalizeCookieInput(header).split(";")) {
    const idx = part.indexOf("=")
    if (idx <= 0) continue
    const name = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (name && value) map.set(name, value)
  }
  return map
}

function hasRequiredWebCookies(header) {
  const pairs = parseCookiePairs(header)
  return REQUIRED_WEB_COOKIES.every((k) => Boolean(pairs.get(k)))
}

function formatMeooCookieHeader(cookies, siteHost = "meoo.com") {
  const byName = new Map()
  for (const c of Array.isArray(cookies) ? cookies : []) {
    if (!c?.name || !c?.value) continue
    const domain = String(c.domain ?? c.host ?? c.host_key ?? "").replace(/^\./, "").toLowerCase()
    if (domain && domain !== siteHost && !domain.endsWith(`.${siteHost}`)) continue
    const prev = byName.get(c.name)
    // 同名优先保留精准主域或更新的 cookie
    const score = (domain === siteHost ? 2 : 1) * 1e16 + (Number(c.expires_utc || c.expiry || c.expires || 0) || 0)
    if (!prev || score >= prev.score) byName.set(c.name, { value: String(c.value), score })
  }
  if (!REQUIRED_WEB_COOKIES.every((k) => byName.has(k))) return ""
  const ordered = []
  for (const k of PREFERRED_WEB_COOKIES) {
    if (byName.has(k)) {
      ordered.push(`${k}=${byName.get(k).value}`)
      byName.delete(k)
    }
  }
  for (const [k, v] of byName) ordered.push(`${k}=${v.value}`)
  return ordered.join("; ")
}

function beijingDayOf(value = Date.now()) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? new Date(value + 8 * 3600_000).toISOString().slice(0, 10) : ""
  }
  const s = String(value ?? "").trim()
  if (!s) return ""
  // 无时区后缀的日期/时间串在 Meoo 账本里本身按北京时间表示，不可再 +8 小时
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) && /^\d{4}-\d{2}-\d{2}[T ]/.test(s)) return s.slice(0, 10)
  const ms = Date.parse(s)
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600_000).toISOString().slice(0, 10) : ""
}

function hasDailyLoginGrantToday(activeGrants, nowMs = Date.now()) {
  const today = beijingDayOf(nowMs)
  if (!today || !Array.isArray(activeGrants)) return false
  for (const g of activeGrants) {
    const type = String(g?.sourceType || g?.source || "").toUpperCase()
    const name = String(g?.sourceTypeName || "")
    if (type !== "DAILY_LOGIN" && !/每日登录/.test(name)) continue
    const details = Array.isArray(g?.grantDetails) && g.grantDetails.length ? g.grantDetails : [g]
    for (const d of details) {
      const eff = beijingDayOf(d?.effectiveDate || d?.grantDate || d?.createdAt)
      if (eff === today) return true
    }
  }
  return false
}

async function verifyWebCookieIdentity(apiBase, cookie) {
  const res = await fetch(`${apiBase}/api/v1/user/me`, {
    headers: { accept: "application/json", cookie, referer: `${apiBase}/`, "user-agent": WEB_USER_AGENT },
    signal: AbortSignal.timeout(15_000),
  })
  const text = await res.text().catch(() => "")
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {}
  const code = String(json?.errCode ?? json?.error?.code ?? "")
  if (res.status === 401 || res.status === 403 || AUTH_ERROR_CODES.has(code) || json?.data?.need_login === true) {
    return { ok: false, expired: true, code: code || `HTTP ${res.status}` }
  }
  if (!res.ok || json?.success === false) {
    return { ok: false, expired: false, code: code || `HTTP ${res.status}` }
  }
  const d = json?.data ?? json ?? {}
  const userId = String(d?.user_id ?? d?.userId ?? d?.open_id ?? d?.id ?? "").trim()
  const username = String(d?.username ?? d?.name ?? d?.nickname ?? "").trim()
  if (!userId) return { ok: false, expired: true, code: "NO_USER_ID" }
  return { ok: true, userId, username }
}

async function openReadonlySqlite(file) {
  try {
    const { Database } = await import("bun:sqlite")
    const db = new Database(file, { readonly: true })
    return { all: (sql) => db.query(sql).all(), close: () => db.close() }
  } catch {}
  try {
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(file, { readOnly: true })
    return { all: (sql) => db.prepare(sql).all(), close: () => db.close() }
  } catch {}
  return null
}

async function copySqliteAndQuery(file, sql) {
  const dir = mkdtempSync(join(tmpdir(), "meoo-sq-"))
  const copy = join(dir, "db.sqlite")
  let db = null
  try {
    copyFileSync(file, copy)
    for (const ext of ["-wal", "-shm"]) {
      if (existsSync(file + ext)) copyFileSync(file + ext, copy + ext)
    }
    db = await openReadonlySqlite(copy)
    return db ? db.all(sql) : []
  } catch {
    return []
  } finally {
    try {
      db?.close?.()
    } catch {}
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
}

async function windowsDpapiUnprotect(encryptedKeyB64) {
  if (process.platform !== "win32" || !encryptedKeyB64) return null
  const raw = Buffer.from(encryptedKeyB64, "base64")
  if (raw.subarray(0, 5).toString("latin1") !== "DPAPI") return null
  const enc = raw.subarray(5).toString("base64")
  const ps = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String('${enc}'); $d=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Convert]::ToBase64String($d)`
  const out = await execText("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], 6000)
  return out ? Buffer.from(out, "base64") : null
}

async function chromiumMasterKey(userDataDir, safeStorageName, localState) {
  if (process.platform === "win32") {
    return await windowsDpapiUnprotect(localState?.os_crypt?.encrypted_key)
  }
  if (process.platform === "darwin" && safeStorageName) {
    const pw = await execText("security", ["find-generic-password", "-w", "-s", safeStorageName], 4000)
    return pw ? pbkdf2Sync(pw, "saltysalt", 1003, 16, "sha1") : null
  }
  if (process.platform === "linux") {
    return pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1")
  }
  return null
}

function decryptChromiumValue(masterKey, rawValue, hostKey, plainValue, platform = process.platform) {
  if (typeof plainValue === "string" && plainValue) return plainValue
  if (!rawValue || !rawValue.length || !masterKey) return ""
  const buf = Buffer.isBuffer(rawValue) ? rawValue : Buffer.from(rawValue)
  const head = buf.subarray(0, 3).toString("latin1")
  // v20 = App-Bound Encryption（Windows Chrome/Edge 进程绑密钥），进程外无法解密
  if (head === "v20") return ""
  if (head !== "v10" && head !== "v11") return buf.toString("utf8")
  try {
    let plain
    if (platform === "win32") {
      if (buf.length < 31) return ""
      const iv = buf.subarray(3, 15)
      const data = buf.subarray(15, buf.length - 16)
      const tag = buf.subarray(buf.length - 16)
      const decipher = createDecipheriv("aes-256-gcm", masterKey, iv)
      decipher.setAuthTag(tag)
      plain = Buffer.concat([decipher.update(data), decipher.final()])
    } else {
      const decipher = createDecipheriv("aes-128-cbc", masterKey, Buffer.alloc(16, 0x20))
      plain = Buffer.concat([decipher.update(buf.subarray(3)), decipher.final()])
    }
    if (plain.length >= 32 && hostKey) {
      const digest = createHash("sha256").update(String(hostKey)).digest()
      if (plain.subarray(0, 32).equals(digest)) plain = plain.subarray(32)
    }
    return plain.toString("utf8")
  } catch {
    return ""
  }
}

function chromiumProfileDirs(userDataDir) {
  if (!userDataDir || !existsSync(userDataDir)) return []
  const candidates = ["Default"]
  try {
    for (const ent of readdirSync(userDataDir, { withFileTypes: true })) {
      if (ent.isDirectory() && /^Profile \d+$/i.test(ent.name)) candidates.push(ent.name)
    }
  } catch {}
  return candidates.map((n) => join(userDataDir, n)).filter(existsSync)
}

async function readChromiumCookieJars(userDataDir, safeStorageName, siteHost) {
  let localState = null
  try {
    localState = JSON.parse(readFileSync(join(userDataDir, "Local State"), "utf8"))
  } catch {}
  const profiles = chromiumProfileDirs(userDataDir)
  if (!profiles.length) return []
  let keyPromise = null
  const getKey = () => (keyPromise ??= chromiumMasterKey(userDataDir, safeStorageName, localState))

  const jars = []
  for (const prof of profiles) {
    const dbFile = [join(prof, "Network", "Cookies"), join(prof, "Cookies")].find(existsSync)
    if (!dbFile) continue
    const rows = await copySqliteAndQuery(
      dbFile,
      "SELECT host_key, name, value, encrypted_value, expires_utc FROM cookies WHERE host_key LIKE '%meoo%'",
    )
    if (!rows.length) continue
    const hasOnlyV20 = rows.every((r) => {
      const b = r.encrypted_value ? Buffer.from(r.encrypted_value) : null
      return !r.value && b && b.subarray(0, 3).toString("latin1") === "v20"
    })
    if (hasOnlyV20) continue
    const masterKey = await getKey()
    const decoded = []
    for (const r of rows) {
      const val = decryptChromiumValue(masterKey, r.encrypted_value, r.host_key, r.value)
      if (val) decoded.push({ host_key: r.host_key, name: r.name, value: val, expires_utc: r.expires_utc })
    }
    const header = formatMeooCookieHeader(decoded, siteHost)
    if (header) jars.push(header)
  }
  return jars
}

function firefoxProfileDirs() {
  const roots = []
  if (process.platform === "win32" && process.env.APPDATA) roots.push(join(process.env.APPDATA, "Mozilla", "Firefox", "Profiles"))
  else if (process.platform === "darwin") roots.push(join(homedir(), "Library", "Application Support", "Firefox", "Profiles"))
  else roots.push(join(homedir(), ".mozilla", "firefox"))
  const out = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    try {
      for (const ent of readdirSync(root, { withFileTypes: true })) {
        if (ent.isDirectory()) out.push(join(root, ent.name))
      }
    } catch {}
  }
  return out
}

async function readFirefoxCookieJars(siteHost) {
  const jars = []
  for (const prof of firefoxProfileDirs()) {
    const dbFile = join(prof, "cookies.sqlite")
    if (!existsSync(dbFile)) continue
    const rows = await copySqliteAndQuery(
      dbFile,
      "SELECT host, name, value, expiry FROM moz_cookies WHERE host LIKE '%meoo%'",
    )
    const header = formatMeooCookieHeader(rows, siteHost)
    if (header) jars.push(header)
  }
  return jars
}

function localChromiumRoots() {
  const roots = []
  const explicit = process.env.MEOO_WEB_PROFILE
  if (explicit) roots.push({ dir: explicit, safeStorage: "" })
  roots.push({ dir: join(homedir(), ".meoo", "web-profile"), safeStorage: "" })
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    roots.push({ dir: join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "User Data"), safeStorage: "" })
    roots.push({ dir: join(process.env.LOCALAPPDATA, "Google", "Chrome", "User Data"), safeStorage: "" })
    roots.push({ dir: join(process.env.LOCALAPPDATA, "BraveSoftware", "Brave-Browser", "User Data"), safeStorage: "" })
  } else if (process.platform === "darwin") {
    const app = join(homedir(), "Library", "Application Support")
    roots.push({ dir: join(app, "Microsoft Edge"), safeStorage: "Microsoft Edge Safe Storage" })
    roots.push({ dir: join(app, "Google", "Chrome"), safeStorage: "Chrome Safe Storage" })
    roots.push({ dir: join(app, "BraveSoftware", "Brave-Browser"), safeStorage: "Brave Safe Storage" })
    roots.push({ dir: join(app, "Chromium"), safeStorage: "Chromium Safe Storage" })
  } else {
    roots.push({ dir: join(homedir(), ".config", "microsoft-edge"), safeStorage: "" })
    roots.push({ dir: join(homedir(), ".config", "google-chrome"), safeStorage: "" })
    roots.push({ dir: join(homedir(), ".config", "chromium"), safeStorage: "" })
  }
  return roots
}

/**
 * 在不干扰用户日常浏览器的前提下，尝试从本机可解密的 Cookie 库中找回属于当前 uid 的 meoo.com 会话。
 * 严格校验证书/user_id 一致后才采纳，绝不会把 A 账号的 Cookie 错配到 B 账号。
 */
async function discoverMatchingWebCookie({ apiBase, uid }) {
  if (!uid) return ""
  let siteHost = "meoo.com"
  try {
    siteHost = new URL(apiBase).hostname.toLowerCase()
  } catch {}
  const candidates = []
  for (const r of localChromiumRoots()) {
    try {
      const jars = await readChromiumCookieJars(r.dir, r.safeStorage, siteHost)
      candidates.push(...jars)
    } catch {}
  }
  try {
    candidates.push(...(await readFirefoxCookieJars(siteHost)))
  } catch {}

  const seen = new Set()
  for (const jar of candidates) {
    if (!jar || seen.has(jar)) continue
    seen.add(jar)
    try {
      const id = await verifyWebCookieIdentity(apiBase, jar)
      if (id.ok && String(id.userId) === String(uid)) return jar
    } catch {}
  }
  return ""
}

// ---- 本机默认内核浏览器同步授权（零依赖 CDP，按次临时隔离 Profile）--------

async function detectWindowsBrowserOrder() {
  if (process.platform !== "win32") return ["edge", "chrome", "brave", "chromium"]
  const out = await execText("reg", [
    "query",
    "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice",
    "/v",
    "ProgId",
  ], 2500)
  if (/ChromeHTML/i.test(out)) return ["chrome", "edge", "brave", "chromium"]
  if (/BraveHTML/i.test(out)) return ["brave", "edge", "chrome", "chromium"]
  return ["edge", "chrome", "brave", "chromium"]
}

async function findSyncBrowserExecutables() {
  const byFamily = { edge: [], chrome: [], brave: [], chromium: [] }
  if (process.platform === "win32") {
    const roots = [process.env["PROGRAMFILES(X86)"], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean)
    for (const r of roots) {
      byFamily.edge.push(join(r, "Microsoft", "Edge", "Application", "msedge.exe"))
      byFamily.chrome.push(join(r, "Google", "Chrome", "Application", "chrome.exe"))
      byFamily.brave.push(join(r, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"))
    }
  } else if (process.platform === "darwin") {
    byFamily.edge.push("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")
    byFamily.chrome.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    byFamily.brave.push("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser")
    byFamily.chromium.push("/Applications/Chromium.app/Contents/MacOS/Chromium")
  } else {
    byFamily.edge.push("/usr/bin/microsoft-edge")
    byFamily.chrome.push("/usr/bin/google-chrome")
    byFamily.chromium.push("/usr/bin/chromium", "/usr/bin/chromium-browser")
    byFamily.brave.push("/usr/bin/brave-browser")
  }
  const order = await detectWindowsBrowserOrder()
  const ordered = []
  for (const fam of order) ordered.push(...(byFamily[fam] || []))
  return ordered.filter((p) => {
    try {
      return existsSync(p)
    } catch {
      return false
    }
  })
}

async function openCdpWebSocket(wsUrl) {
  const WS = globalThis.WebSocket
  if (typeof WS !== "function") throw new Error("当前运行时不支持原生 WebSocket")
  const ws = new WS(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener("message", (ev) => {
    try {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id)
        pending.delete(msg.id)
        p(msg)
      }
    } catch {}
  })
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("CDP 连接超时")), 8000)
    ws.addEventListener("open", () => { clearTimeout(t); resolve() }, { once: true })
    ws.addEventListener("error", () => { clearTimeout(t); reject(new Error("无法连接到浏览器调试端口")) }, { once: true })
  })
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq
        const t = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} 超时`)) }, 8000)
        pending.set(id, (msg) => {
          clearTimeout(t)
          if (msg.error) reject(new Error(msg.error.message || `CDP ${method} error`))
          else resolve(msg.result)
        })
        ws.send(JSON.stringify({ id, method, params }))
      })
    },
    close() {
      try {
        ws.close()
      } catch {}
    },
  }
}

async function launchIsolatedCdpBrowser(url, signal) {
  if (process.env.MEOO_NO_BROWSER === "1") throw new Error("MEOO_NO_BROWSER=1，禁止启动本机浏览器")
  const bins = await findSyncBrowserExecutables()
  if (!bins.length) throw new Error("未找到可用的本机 Edge / Chrome / Chromium 浏览器")
  const profileDir = mkdtempSync(join(tmpdir(), "meoo-sync-"))
  let child = null
  let spawnErr = null
  const cleanup = async () => {
    try {
      if (child && !child.killed) child.kill()
    } catch {}
    await sleep(250)
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
    } catch {}
  }

  try {
    child = spawn(
      bins[0],
      [`--user-data-dir=${profileDir}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--new-window", url],
      { stdio: ["ignore", "ignore", "ignore"], detached: false, windowsHide: false },
    )
    child.on("error", (e) => { spawnErr = e })
    const portFile = join(profileDir, "DevToolsActivePort")
    const deadline = Date.now() + 20_000
    let port = 0
    let browserWsPath = ""
    while (Date.now() < deadline && !port) {
      if (signal?.aborted) throw new Error("Meoo 登录已取消")
      if (spawnErr) throw spawnErr
      try {
        const lines = readFileSync(portFile, "utf8").split(/\r?\n/)
        const parsed = Number(lines[0])
        if (Number.isInteger(parsed) && parsed > 0) {
          port = parsed
          browserWsPath = String(lines[1] || "").trim()
          break
        }
      } catch {}
      await sleep(200)
    }
    if (!port) throw new Error("浏览器调试端口启动超时")

    return {
      async readCookies(siteHost = "meoo.com") {
        let wsUrl = browserWsPath ? `ws://127.0.0.1:${port}${browserWsPath}` : ""
        let useStorage = true
        try {
          const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json()
          const page = Array.isArray(list) ? list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) : null
          if (page?.webSocketDebuggerUrl) {
            wsUrl = page.webSocketDebuggerUrl
            useStorage = false
          }
        } catch {}
        if (!wsUrl) return ""
        const cdp = await openCdpWebSocket(wsUrl)
        try {
          const res = await cdp.send(useStorage ? "Storage.getCookies" : "Network.getAllCookies")
          return formatMeooCookieHeader(res?.cookies, siteHost)
        } finally {
          cdp.close()
        }
      },
      close: cleanup,
    }
  } catch (e) {
    await cleanup()
    throw e
  }
}

/**
 * 本机浏览器同步授权：用临时隔离 profile 打开已装的 Edge/Chrome，一次完成 PKCE + 采集网页 Cookie。
 * 每次使用全新临时目录并在退出时销毁，确保多账号完全隔离不串号。
 */
async function browserSyncSignIn(opts = {}) {
  const launcher = typeof opts.launchBrowser === "function" ? opts.launchBrowser : launchIsolatedCdpBrowser
  let browser = null
  let cleaned = false
  const closeBrowser = async () => {
    if (cleaned) return
    cleaned = true
    try {
      await browser?.close?.()
    } catch {}
  }

  let capturedCookie = ""
  const baseSession = await browserSignIn({
    timeoutMs: opts.timeoutMs,
    switchAccount: false,
    signal: opts.signal,
    onSuccess: opts.onSuccess,
    async onAuthorized(rawSuccess) {
      if (!browser) return null
      let host = "meoo.com"
      try {
        host = new URL(rawSuccess?.apiBase || mainOrigin()).hostname.toLowerCase()
      } catch {}
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await sleep(250)
        capturedCookie = await browser.readCookies(host).catch(() => "")
        if (capturedCookie) return { webCookie: capturedCookie }
      }
      return null
    },
  })

  if (!baseSession?.url) return baseSession
  try {
    browser = await launcher(baseSession.url, opts.signal)
  } catch (e) {
    await closeBrowser()
    const abort = new AbortController()
    abort.abort()
    await baseSession.callback(undefined, { signal: abort.signal }).catch(() => {})
    return {
      url: "",
      instructions: "",
      method: "auto",
      callback: async () => ({
        type: "failed",
        error: `未能启动本机同步浏览器（${e?.message ?? e}）；可改用「默认浏览器授权」配合「绑定网页 Cookie」`,
      }),
    }
  }

  return {
    url: baseSession.url,
    opened: true,
    instructions: "已在隔离的本机浏览器窗口打开 Meoo 登录页：完成登录后会自动获取项目服务 AK 与每日签到 Cookie 并关闭窗口。",
    method: "auto",
    async callback(code, cbOpts = {}) {
      const sig = cbOpts?.signal
      const onAbort = () => { void closeBrowser() }
      sig?.addEventListener?.("abort", onAbort, { once: true })
      try {
        return await baseSession.callback(code, cbOpts)
      } finally {
        sig?.removeEventListener?.("abort", onAbort)
        await closeBrowser()
      }
    },
  }
}

/** 方式：将浏览器中复制的 meoo.com Cookie 绑定给已存在的 OAuth 账号（保留原有令牌与项目 AK）。 */
function bindCookieSignIn({ findAccountByUid, onSuccess } = {}) {
  return {
    url: "",
    instructions: "粘贴 meoo.com 的网页请求头 Cookie，为对应默认浏览器账号启用每日自动签到（仅补充 webCookie，保留原 OAuth 凭据与 AK）。",
    method: "auto",
    async callback(inputsOrCookie) {
      try {
        const raw = typeof inputsOrCookie === "object" && inputsOrCookie !== null
          ? inputsOrCookie.webCookie
          : inputsOrCookie
        const cookie = normalizeCookieInput(raw)
        if (!hasRequiredWebCookies(cookie)) {
          throw new Error("Cookie 缺少必要字段（需要同时包含 oneday_sid 与 login_oneday_ticket）；请在 F12 → Network 复制发往 meoo.com 接口的 Request Headers 中的 Cookie 整行")
        }
        const apiBase = mainOrigin()
        const ident = await verifyWebCookieIdentity(apiBase, cookie)
        if (!ident.ok) {
          throw new Error(`Cookie 无效或已过期（${ident.code || "NEED_LOGIN"}），请刷新 meoo.com 重新登录并复制最新 Cookie`)
        }
        const existing = findAccountByUid?.(ident.userId)
        if (!existing) {
          throw new Error(
            `已识别网页账号 ${ident.username || ident.userId}（uid: ${ident.userId}），但当前插件会话尚未加载匹配的已登录 OAuth 账号；直接保存会覆盖原有凭据，请先在供应商页刷新该账号额度或点一次签到，或改用「本机浏览器同步授权」一次取齐凭证`,
          )
        }
        const mergedUid = String(existing.uid || ident.userId)
        const res =
          existing.type === "api" && !existing.access
            ? {
                type: "success",
                key: existing.key,
                accountId: existing.accountId || ident.username || mergedUid || ACCOUNT_FALLBACK,
                uid: mergedUid,
                webCookie: cookie,
              }
            : successOf({
                ...existing,
                uid: mergedUid,
                accountId: existing.accountId || ident.username || mergedUid || ACCOUNT_FALLBACK,
                ...(ident.username && !existing.username ? { username: ident.username } : {}),
                webCookie: cookie,
              })
        onSuccess?.(res)
        return res
      } catch (e) {
        return { type: "failed", error: e?.message ?? String(e) }
      }
    },
  }
}

async function runWebInitEntitlement(base, webCookie, sleepFn = sleep) {
  const fetchInit = async () => {
    const res = await fetch(`${base}/api/mc/entitlement/init`, {
      headers: { accept: "application/json", cookie: webCookie, referer: `${base}/`, "user-agent": WEB_USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    })
    let json = null
    try {
      json = await res.json()
    } catch {}
    return { res, json }
  }

  let { res, json } = await fetchInit()
  for (const ms of WEB_INIT_RETRY_MS) {
    const code = String(json?.errCode ?? json?.error?.code ?? "")
    if (res.status === 401 || res.status === 403 || AUTH_ERROR_CODES.has(code) || !res.ok || json?.success === false) break
    if (json?.data?.initialized || json?.data?.dailyLoginGranted || json?.data?.dailyLoginSkipReason) break
    await sleepFn(ms)
    ;({ res, json } = await fetchInit())
  }
  const code = String(json?.errCode ?? json?.error?.code ?? "")
  if (res.status === 401 || res.status === 403 || AUTH_ERROR_CODES.has(code)) {
    return { expired: true, outcome: "failed", message: "网页会话 Cookie 已失效（NEED_LOGIN），请使用「本机浏览器同步授权」重登或重新「绑定网页 Cookie」" }
  }
  if (!res.ok || json?.success === false) {
    return { expired: false, outcome: "failed", message: json?.message || json?.error?.message || `签到请求失败（HTTP ${res.status}）` }
  }
  const d = json?.data ?? {}
  if (d.dailyLoginGranted) {
    const amount = int(d.dailyLoginGrantAmount, 2000) || 2000
    return { expired: false, outcome: "claimed", credit: amount, message: `+${amount} 积分` }
  }
  return { expired: false, outcome: "done", ...(d.dailyLoginSkipReason === "ALREADY_GRANTED_TODAY" ? { message: "今日每日登录积分已到账" } : {}) }
}

async function checkinAccount(ctx, auth, deps = {}) {
  if (!auth) return { outcome: "failed", message: "还没有连接 Meoo 账号" }
  const storedCookie = normalizeCookieInput(auth.webCookie || auth.metadata?.webCookie || "")
  if (auth.type === "api" && !storedCookie) {
    return { outcome: "ineligible", message: "手填项目服务 AK 不包含网页会话，无法查询或领取每日登录积分" }
  }

  let expiredCookie = false
  if (storedCookie) {
    const base = apiBaseOf(auth)
    const r = await runWebInitEntitlement(base, storedCookie, deps.sleep)
    if (!r.expired) return { outcome: r.outcome, ...(r.credit ? { credit: r.credit } : {}), ...(r.message ? { message: r.message } : {}) }
    expiredCookie = true
  }

  if (auth.type !== "oauth") {
    return expiredCookie
      ? { outcome: "failed", message: "网页会话 Cookie 已失效（NEED_LOGIN），请重新绑定网页 Cookie" }
      : { outcome: "ineligible", message: "当前登录方式不支持每日签到" }
  }

  const { a } = await currentAuth(ctx, auth)
  let uid = uidOf(a)
  if (!uid && a.access) {
    const me = await fetchIdentity(ctx, a).catch(() => null)
    if (me?.user_id) {
      a.userId = String(me.user_id)
      uid = uidOf(a)
    }
  }

  // 自动找回本机可解密、且校验 user_id 严格匹配当前账号的 meoo.com 网页 Cookie
  const discover = deps.discoverCookie ?? discoverMatchingWebCookie
  if (deps.discoverCookie !== false && uid) {
    const adopted = await discover({ apiBase: apiBaseOf(a), uid }).catch(() => "")
    if (adopted && adopted !== storedCookie) {
      const r = await runWebInitEntitlement(apiBaseOf(a), adopted, deps.sleep)
      if (!r.expired && r.outcome !== "failed") {
        const updated = { ...auth, ...a, ...(uid ? { uid } : {}), webCookie: adopted }
        await ctx?.client?.auth?.set?.({ path: { id: PROVIDER_ID }, body: updated }).catch(() => {})
        deps.onUpdated?.(updated)
        return { outcome: r.outcome, ...(r.credit ? { credit: r.credit } : {}), ...(r.message ? { message: r.message } : {}) }
      }
    }
  }

  const [entitlement, points] = await Promise.all([
    controlRequest(ctx, a, "GET", "/open/v1/cli-compat/account/entitlement").catch(() => null),
    controlRequest(ctx, a, "GET", "/open/v1/cli-compat/account/points").catch(() => null),
  ])
  if (entitlement?.dailyLoginGranted === true || hasDailyLoginGrantToday(points?.activeGrants, deps.nowMs)) {
    return { outcome: "done", message: "今日每日登录积分已到账" }
  }
  if (expiredCookie) {
    return { outcome: "failed", message: "网页会话 Cookie 已失效（NEED_LOGIN），请使用「本机浏览器同步授权」重登或通过「绑定网页 Cookie」更新" }
  }
  return {
    outcome: "ineligible",
    message: "当前账号仅含默认浏览器 OAuth 凭据（不含 meoo.com 网页 Cookie）。请使用「本机浏览器同步授权（支持自动每日签到）」重登，或通过「绑定网页 Cookie」补充，即可每天自动领 2,000 积分",
  }
}

// ---- 插件出口 ---------------------------------------------------------------

/**
 * 把更新后的账号记录存回宿主。
 *
 * 存不回是致命的，不能吞掉：Meoo 的 refresh token 每次续期都换新的，旧的立刻
 * 作废。续期成功但没存回去，下一次就会带着已经作废的 token 去换票，拿到
 * invalid_grant。这里把写入失败报出去并标成 signIn:"expired"。
 */
function persistOf(ctx) {
  return async (updated) => {
    try {
      await ctx?.client?.auth?.set?.({ path: { id: PROVIDER_ID }, body: updated })
    } catch (e) {
      const err = new Error(
        `Meoo 登录态没能存回宿主（换到的凭据可能已经作废，请重新登录）：${e?.message ?? e}`,
      )
      err.cause = e
      err.signIn = "expired"
      throw err
    }
  }
}

/** 只检查宿主目录里的 plugin-auth.json 是否已有任何 meoo 账号键，绝不读取任何凭据值。 */
function hasSavedMeooAccount(directory) {
  if (!directory) return false
  try {
    const file = join(directory, "plugin-auth.json")
    if (!existsSync(file)) return false
    const parsed = JSON.parse(readFileSync(file, "utf8"))
    if (!parsed || typeof parsed !== "object") return false
    return Object.keys(parsed).some((k) => k === PROVIDER_ID || k.startsWith(`${PROVIDER_ID}#`))
  } catch {
    return false
  }
}

export const MeooAuthPlugin = async ({ client, directory } = {}) => {
  const ctx = { client }
  const seenAccounts = new Set()
  const accountByUid = new Map()
  const rememberAccount = (auth) => {
    const key = auth?.uid || auth?.userId || auth?.openid || auth?.accountId || auth?.access || auth?.key
    if (key) seenAccounts.add(String(key))
    const uid = uidOf(auth)
    const inferredType =
      auth?.type === "oauth" || auth?.type === "api"
        ? auth.type
        : auth?.access || auth?.refresh
          ? "oauth"
          : auth?.key
            ? "api"
            : ""
    if (uid && inferredType) {
      const prev = accountByUid.get(uid) || {}
      accountByUid.set(uid, { ...prev, ...auth, type: inferredType, uid })
    }
  }
  const hasExistingAccount = () => seenAccounts.size > 0 || hasSavedMeooAccount(directory)

  return {
    config: async (config) => {
      config.provider ??= {}
      const was = config.provider[PROVIDER_ID] ?? {}
      config.provider[PROVIDER_ID] = {
        name: PROVIDER_NAME,
        npm: NPM,
        api: gatewayBase(),
        ...was,
        models: { ...configModels(), ...(was.models ?? {}) },
      }
    },
    provider: {
      id: PROVIDER_ID,
      async models(provider, { auth } = {}) {
        rememberAccount(auth)
        try {
          let ak = ""
          if (auth?.type === "api") ak = auth.key || ""
          else if (auth?.type === "oauth" && (auth.access || auth.refresh || auth.serviceAk)) {
            const { a } = await currentAuth(ctx, auth)
            ak = a.serviceAk || (await serviceAkOf(ctx, a))
          }
          if (!ak) return provider.models
          const ms = await fetchGatewayModels(ak)
          if (!ms.length) return provider.models
          return Object.fromEntries(ms.map((m) => [m.id, runtimeModel(provider, m)]))
        } catch (e) {
          if (e?.signIn === "expired") throw e
          return Object.defineProperty({ ...provider.models }, Symbol.for("novadesk.fellBack"), { value: true })
        }
      },
    },
    auth: {
      provider: PROVIDER_ID,
      refreshLead: LEAD_MS,
      // Meoo 每次续期都换一个新的 refresh token，旧的立刻作废。
      // 宿主读到 rotating: true 就不会把它带去同步或备份。
      rotating: true,
      async refresh(auth) {
        rememberAccount(auth)
        if (auth?.type !== "oauth" || !auth.refresh) return undefined
        const { a, didRenew } = await currentAuth(ctx, auth, true)
        if (!didRenew) return undefined
        const uid = uidOf(a)
        const next = {
          access: a.access,
          refresh: a.refresh,
          expires: a.expires,
          ...(uid ? { uid } : {}),
          ...(a.userId ? { userId: a.userId } : {}),
          ...(a.scope ? { scope: a.scope } : {}),
          ...(a.openid ? { openid: a.openid } : {}),
          ...(a.username ? { username: a.username } : {}),
          ...(a.webCookie ? { webCookie: a.webCookie } : {}),
          ...(a.serviceAk ? { serviceAk: a.serviceAk, serviceAkProjectId: a.serviceAkProjectId, projectUrlId: a.projectUrlId, apiBase: a.apiBase } : {}),
        }
        rememberAccount({ ...next, type: "oauth" })
        return next
      },
      async checkin(getAuth) {
        const auth = await getAuth?.()
        rememberAccount(auth)
        try {
          return await checkinAccount(ctx, auth, { onUpdated: rememberAccount })
        } catch (e) {
          return { outcome: "failed", message: e?.message ?? String(e) }
        }
      },
      // 余额：Meoo 的积分账户（控制面 /account/points + /account/entitlement）。
      // activeGrants 按赠送来源给带 limit/amount/used 的数量窗口，并带 runsOutAt/runsOut；
      // 无批次明细时退回聚合窗口；另附只读「每日登录」窗口和套餐 plan。
      async usage(getAuth) {
        const auth = await getAuth()
        rememberAccount(auth)
        if (!auth) throw new Error("还没有连接 Meoo")
        if (auth.type === "api") {
          throw new Error("手填的项目服务 AK 读不到积分账户；要用余额卡，请用浏览器授权登录一次")
        }
        if (auth.type !== "oauth") throw new Error("登录态类型未知，无法读取积分")
        const { a } = await currentAuth(ctx, auth)
        const [data, entitlement] = await Promise.all([
          controlRequest(ctx, a, "GET", "/open/v1/cli-compat/account/points"),
          controlRequest(ctx, a, "GET", "/open/v1/cli-compat/account/entitlement").catch(() => null),
        ])
        const acc = data?.account || {}
        const left = int(acc.availableBalance)
        const used = int(acc.totalConsumed)
        const frozen = int(acc.frozenBalance)
        const fmt = (n) => new Intl.NumberFormat("en-US").format(n)
        const windows = []
        for (const g of Array.isArray(data?.activeGrants) ? data.activeGrants : []) {
          const initial = int(g?.totalInitialAmount)
          if (initial <= 0) continue
          const remain = Math.min(int(g?.totalRemainingAmount), initial)
          const spent = initial - remain
          const row = {
            name: String(g?.sourceTypeName || g?.sourceType || "赠送积分"),
            used: Math.max(0, Math.min(100, (spent / initial) * 100)),
            amount: spent,
            limit: initial,
            unit: "积分",
            display: `剩 ${fmt(remain)} / ${fmt(initial)} 积分`,
          }
          const lapse = soonestLapse([g])
          if (lapse) {
            row.runsOutAt = lapse.day
            row.runsOut = lapse.remaining
          }
          windows.push(row)
        }
        if (windows.length === 0) {
          const total = left + used + frozen
          if (total > 0) {
            const pct = Math.max(0, Math.min(100, (used / total) * 100))
            const agg = {
              name: "积分用量",
              used: pct,
              amount: used,
              limit: total,
              unit: "积分",
              display: `${fmt(used)} / ${fmt(total)} 积分`,
            }
            const lapse = soonestLapse(data?.activeGrants)
            if (lapse) {
              agg.runsOutAt = lapse.day
              agg.runsOut = lapse.remaining
            }
            windows.push(agg)
          }
        }
        if (frozen > 0) windows.push({ name: "冻结", display: `${fmt(frozen)} 积分`, aside: true })
        const daily = dailyLoginOf(entitlement)
        if (daily) {
          const amount = daily.quota === -1 ? "不限" : `${fmt(daily.quota)} ${daily.unit}/日`
          const granted = entitlement?.dailyLoginGranted === true || hasDailyLoginGrantToday(data?.activeGrants) ? " · 今日已到账" : ""
          windows.push({ name: "每日登录", display: `${amount}${granted}`, aside: true })
        }
        const plan = await planOf(ctx, a)
        return {
          ...(plan ? { plan } : {}),
          user: a.username || "",
          balance: `${fmt(left)} 积分`,
          windows,
        }
      },
      async loader(getAuth) {
        const auth = await getAuth()
        rememberAccount(auth)
        if (auth?.type === "api") return auth.key ? { baseURL: gatewayBase(), apiKey: auth.key, fetch: gatewayFetch() } : {}
        if (auth?.type !== "oauth") return {}
        try {
          const { a } = await currentAuth(ctx, auth)
          const ak = a.serviceAk || (await serviceAkOf(ctx, a))
          if (!ak) return {}
          return { baseURL: gatewayBase(), apiKey: ak, fetch: gatewayFetch() }
        } catch (e) {
          const expired = e?.signIn === "expired"
          return {
            baseURL: gatewayBase(),
            apiKey: "meoo",
            async fetch() {
              return new Response(
                JSON.stringify({ error: { message: e?.message ?? String(e), type: expired ? "authentication_error" : "api_error" } }),
                {
                  status: expired ? 401 : 502,
                  headers: { "Content-Type": "application/json", "X-NovaDesk-Sign-In": expired ? "expired" : "kept" },
                },
              )
            },
          }
        }
      },
      methods: [
        {
          type: "oauth",
          label: "Meoo 账号（默认浏览器授权，自动取项目 AK）",
          authorize: async (_inputs, { signal } = {}) =>
            browserSignIn({ switchAccount: hasExistingAccount(), signal, onSuccess: rememberAccount }),
        },
        {
          type: "oauth",
          label: "切换 / 登录新 Meoo 账号（先清除浏览器旧登录态）",
          authorize: async (_inputs, { signal } = {}) =>
            browserSignIn({ switchAccount: true, signal, onSuccess: rememberAccount }),
        },
        {
          type: "oauth",
          label: "Meoo 账号（本机浏览器同步授权，支持自动每日签到）",
          authorize: async (_inputs, { signal } = {}) =>
            browserSyncSignIn({ signal, onSuccess: rememberAccount }),
        },
        {
          type: "oauth",
          label: "绑定网页 Cookie（为默认浏览器账号开启自动签到）",
          prompts: [
            {
              type: "password",
              key: "webCookie",
              message: "在浏览器打开 meoo.com → F12 → Network → 刷新 → 复制任意接口 Request Headers 中的 Cookie 整行",
              placeholder: "oneday_sid=…; login_oneday_ticket=…",
            },
          ],
          authorize: async (inputs) => {
            const session = bindCookieSignIn({
              findAccountByUid: (uid) => accountByUid.get(String(uid)),
              onSuccess: rememberAccount,
            })
            return {
              ...session,
              callback: async (code) => session.callback(inputs?.webCookie ? inputs : code),
            }
          },
        },
        {
          type: "oauth",
          label: "复用本机登录态（dsh-meoo-connect / meoo-proxy）",
          authorize: async () => reuseSignIn(),
        },
        {
          type: "api",
          label: "项目服务 AK（meoo_project_service_v1.…）",
          placeholder: "meoo_project_service_v1.…",
          authorize: async () => manualKeySignIn(),
        },
      ],
    },
  }
}

export const _internal = {
  tokenRequest,
  renewToken,
  currentAuth,
  isStale,
  controlCall,
  controlRequest,
  fetchIdentity,
  listProjects,
  createProject,
  pickProject,
  resolveServiceAk,
  serviceAkOf,
  parseGatewayModels,
  fetchGatewayModels,
  resetCatalogCache,
  configModels,
  runtimeModel,
  buildSignedInAuth,
  browserSignIn,
  browserSyncSignIn,
  bindCookieSignIn,
  reuseSignIn,
  manualKeySignIn,
  readLegacyState,
  checkinAccount,
  runWebInitEntitlement,
  discoverMatchingWebCookie,
  formatMeooCookieHeader,
  verifyWebCookieIdentity,
  decryptChromiumValue,
  hasDailyLoginGrantToday,
  beijingDayOf,
  clientIdFor,
  apiBaseOf,
  gatewayBase,
  dailyLoginOf,
  soonestLapse,
  shrinkChatBody,
  gatewayFetch,
  bytesOf,
  hasSavedMeooAccount,
}
