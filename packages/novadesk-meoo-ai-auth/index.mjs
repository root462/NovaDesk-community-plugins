// novadesk 插件：把 Meoo 秒悟的两条产品线各做成一个供应商。
//
//   meoo-ai     「AI 服务」——OpenAI 兼容网关，裸模型推理，无副作用。
//               端点 api.meoo.host/meoo-ai/compatible-mode/v1（chat completions）
//               凭证：项目服务 AK（meoo_project_service_v1.…），可由个人 AK 自动签出
//
//   meoo-agent  「创作」——Agent Run，带项目上下文、会调工具、会改文件。
//               端点 meoo.com/open/v1/projects/{id}/agent/runs + SSE events
//               凭证：个人 AK（meoo_ak_…），在 meoo.com → 设置 → API 密钥 创建
//
// 两条线的模型集合不同，不能互相替代：
//   AI 服务  9 个文本 + 视觉 + 图片生成，按 token/张数计费
//   创作     11 个（含 auto / Kimi / MiniMax / GLM-5.3·5.4），按积分计费
//
// 凭证只保存在 novadesk 的账号记录里，不落任何文件，不绕过 Meoo 的计费。

const BASE = "https://meoo.com"
const OPEN = `${BASE}/open/v1`
const GATEWAY = "https://api.meoo.host/meoo-ai/compatible-mode/v1"

const P_AI = "meoo-ai"
const P_AGENT = "meoo-agent"
const TITLE_AI = "Meoo AI 服务"
const TITLE_AGENT = "Meoo 创作"

const NPM = "@ai-sdk/openai-compatible"
const ICON = "https://gw.alicdn.com/imgextra/i4/O1CN01MxUXzS1xYRjMwA2la_!!6000000006455-2-tps-184-184.png"

const TIMEOUT_MS = 15_000
const AGENT_TIMEOUT_MS = 10 * 60_000
// 请求体上限（网关实测约 1MiB）。
const BODY_LIMIT = 1_000_000
// 套餐 → 每秒并发访问（价目表，权益接口不可用时兜底）。
const PLAN_CONCURRENCY = { free: 5, lite: 10, pro: 20, max: 50 }
const PLAN_LABEL = { free: "Free", lite: "Lite", pro: "Pro", max: "Max" }

const cache = {
  project: new Map(),
  serviceAk: new Map(),
  caps: new Map(),
  entitlement: new Map(),
}
const TTL = { project: 10 * 60_000, serviceAk: 30 * 60_000, caps: 5 * 60_000, entitlement: 10 * 60_000 }
const jobs = new Map()

/* ---------------------------------------------------------------- 工具 */

const asInt = (v, d = 0) => {
  const n = Math.trunc(Number(v))
  return Number.isFinite(n) && n >= 0 ? n : d
}
const fmt = (n) => new Intl.NumberFormat("en-US").format(asInt(n))
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

const keyOf = (auth) => {
  const id = auth?.accountId || auth?.openid
  if (id) return String(id)
  const k = String(auth?.key || "")
  let h = 0
  for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0
  return `k${(h >>> 0).toString(36)}`
}
const cached = (store, key, ttl) => {
  const hit = cache[store].get(key)
  return hit && Date.now() - hit.at < ttl ? hit.value : undefined
}
const remember = (store, key, value) => {
  cache[store].set(key, { at: Date.now(), value })
  return value
}

function single(store, key, fn) {
  const id = `${store}:${key}`
  const running = jobs.get(id)
  if (running) return running
  const job = fn().finally(() => jobs.delete(id))
  jobs.set(id, job)
  return job
}

/* -------------------------------------------------------------- 请求 */

/** 调 Meoo Open API。个人 AK 与项目 AK 都用 Bearer。 */
async function open(ak, path, { method = "GET", body, signal } = {}) {
  const headers = { accept: "application/json", authorization: `Bearer ${ak}` }
  if (body !== undefined) headers["content-type"] = "application/json"
  const res = await fetch(OPEN + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text().catch(() => "")
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {}
  if (!res.ok) {
    const detail = json?.detail || json?.message || text.slice(0, 200)
    const err = new Error(`Meoo ${method} ${path} → HTTP ${res.status}：${detail}`)
    if (res.status === 401) err.signIn = "expired"
    throw err
  }
  return json
}

/** 调网关（OpenAI 兼容），返回原始 Response，流式与非流式都由调用方处理。 */
async function gateway(path, sak, { method = "GET", body, headers, signal } = {}) {
  const h = new Headers(headers || {})
  h.set("authorization", `Bearer ${sak}`)
  return fetch(GATEWAY + path, {
    method,
    headers: h,
    body,
    signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
  })
}

/* ------------------------------------------------------------ 项目 */

/**
 * 选一个承载服务凭证的项目。
 * 个人 AK 能列项目；优先用记录里选过的，其次列表第一个。
 */
async function resolveProject(auth, { force = false, signal } = {}) {
  if (!force && auth.projectId) return auth.projectId
  const key = keyOf(auth)
  const hit = cached("project", key, TTL.project)
  if (hit) return hit
  return single("project", key, async () => {
    const json = await open(auth.key, "/projects?page_size=100", { signal })
    const list = Array.isArray(json?.projects) ? json.projects : []
    if (!list.length) {
      throw new Error("这个 Meoo 账号下还没有项目：请先到 meoo.com 建一个项目（或让创作 Agent 建），再重新登录")
    }
    return remember("project", key, list[0].url_id)
  })
}

/**
 * 从项目云服务环境取项目服务 AK（网关凭证）。
 * 云服务没开时开一次再取；个人 AK 就能走通这条路。
 */
async function resolveServiceAk(auth, { force = false, signal } = {}) {
  if (auth.type === "project") return auth.key
  const projectId = await resolveProject(auth, { signal })
  if (!force && auth.serviceAk && auth.serviceAkProject === projectId) return auth.serviceAk
  const key = `${keyOf(auth)}:${projectId}`
  if (!force) {
    const hit = cached("serviceAk", key, TTL.serviceAk)
    if (hit) return hit
  }
  return single("serviceAk", key + (force ? ":force" : ""), async () => {
    const path = `/cli-compat/projects/${encodeURIComponent(projectId)}/cloud/environment`
    let env = await open(auth.key, path, { signal }).catch(() => null)
    const read = (v) => v?.data?.meooProjectApiKey || v?.data?.instance?.meooProjectApiKey || v?.meooProjectApiKey || ""
    let sak = read(env)
    if (!sak) {
      await open(auth.key, `/cli-compat/projects/${encodeURIComponent(projectId)}/cloud`, {
        method: "POST",
        body: { description: "NovaDesk 连接 Meoo AI 服务" },
        signal,
      })
      env = await open(auth.key, path, { signal }).catch(() => null)
      sak = read(env)
    }
    if (!sak) {
      throw new Error(`项目 ${projectId} 没有可用的 AI 服务凭证：请到 meoo.com 打开该项目的 AI 服务后重试`)
    }
    return remember("serviceAk", key, sak)
  })
}

/* ------------------------------------------------------- 账号权益 */

/** 套餐档位、并发额度、积分余额、各类权益。 */
async function accountInfo(auth, { signal } = {}) {
  const key = keyOf(auth)
  const hit = cached("entitlement", key, TTL.entitlement)
  if (hit) return hit
  return single("entitlement", key, async () => {
    const [ent, points] = await Promise.all([
      open(auth.key, "/cli-compat/account/entitlement", { signal }).catch(() => null),
      open(auth.key, "/cli-compat/account/points", { signal }).catch(() => null),
    ])
    const d = ent?.data || ent || {}
    const benefits = Array.isArray(d.benefits) ? d.benefits : []
    const planCode = String(d.planCode || "").toLowerCase() || null
    const visits = benefits.find((b) => b?.typeCode === "visits_count")
    const visitQuota = visits ? Number(visits.quota) : null
    // -1 表示不限；novadesk 的并发上限是 1~1000 的整数。
    const concurrency =
      visitQuota === -1 ? 1000 : asInt(visitQuota, 0) > 0 ? clamp(asInt(visitQuota), 1, 1000) : PLAN_CONCURRENCY[planCode] ?? PLAN_CONCURRENCY.free
    const acc = points?.data?.account || points?.account || {}
    const grants = points?.data?.activeGrants || points?.activeGrants || []
    const info = {
      planCode,
      planName: d.planName || "",
      concurrency,
      concurrencyFinite: visitQuota !== -1,
      balance: asInt(acc.availableBalance, 0),
      granted: asInt(acc.totalGranted, 0),
      consumed: asInt(acc.totalConsumed, 0),
      frozen: asInt(acc.frozenBalance, 0),
      benefits,
      grants,
    }
    return remember("entitlement", key, info)
  })
}

/**
 * 积分按类型拆成窗口：activeGrants 里每个 sourceType 是一类（登录赠送 / 订阅会员 / 邀请奖励…）。
 * 每类给出真实发放量与剩余量，novadesk 自己算已用 = limit - amount，并画各自的曲线。
 * 某一类已耗尽时不在 activeGrants 里，所以卡片上不再出现——这是服务端的下发口径。
 */
function creditWindows(info) {
  const out = []
  for (const g of Array.isArray(info?.grants) ? info.grants : []) {
    const initial = asInt(g?.totalInitialAmount, 0)
    const remaining = asInt(g?.totalRemainingAmount, 0)
    if (initial <= 0) continue
    // 每类里最早过期的一笔，供路由决定先用哪批
    let runsOut = null
    for (const d of Array.isArray(g?.grantDetails) ? g.grantDetails : []) {
      if (asInt(d?.remainingAmount, 0) <= 0) continue
      const day = String(d?.expiresDate || "").slice(0, 10)
      if (day && (!runsOut || day < runsOut)) runsOut = day
    }
    out.push({
      name: g?.sourceTypeName || g?.sourceType || "积分",
      limit: initial,
      amount: Math.max(0, initial - remaining),
      unit: "积分",
      display: `剩 ${fmt(remaining)} / ${fmt(initial)}`,
      ...(runsOut ? { runsOutAt: runsOut } : {}),
    })
  }
  return out
}

function planLabel(info) {
  if (!info) return ""
  const plan = PLAN_LABEL[info.planCode] || info.planCode || ""
  const parts = []
  if (plan) parts.push(plan)
  if (Number.isFinite(info.concurrency)) parts.push(`并发 ${info.concurrency}`)
  return parts.join(" · ")
}

/* --------------------------------------------------------- Agent 模型 */

/** capabilities：当前项目可用的 Agent 模型（服务端权威，不硬编码）。 */
async function agentCapabilities(auth, { signal } = {}) {
  const projectId = await resolveProject(auth, { signal })
  const key = `${keyOf(auth)}:${projectId}`
  const hit = cached("caps", key, TTL.caps)
  if (hit) return hit
  return single("caps", key, async () => {
    const json = await open(auth.key, `/projects/${encodeURIComponent(projectId)}/agent/capabilities`, { signal })
    const list = Array.isArray(json?.models) ? json.models : []
    return remember("caps", key, { projectId, models: list, tiers: json?.speed_tiers || [], defaults: json?.defaults || {} })
  })
}

const TIERS = ["fast", "standard", "deep"]
const TIER_LABEL = { fast: "快速", standard: "标准", deep: "深度" }

/** 模型 id 带 @档位 后缀时拆出来；novadesk 的 variants 会把它拼进 id。 */
function splitTier(id) {
  const m = /^(.+)@(fast|standard|deep)$/.exec(String(id || ""))
  return m ? { model: m[1], tier: m[2] } : { model: String(id || ""), tier: null }
}

/* ----------------------------------------------------------- SSE */

function parseFrame(raw) {
  let event = "message"
  const dataLines = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue
    const i = line.indexOf(":")
    const field = i < 0 ? line : line.slice(0, i)
    const value = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "")
    if (field === "event") event = value
    else if (field === "data") dataLines.push(value)
  }
  if (!dataLines.length) return null
  const text = dataLines.join("\n")
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  return { event, data }
}

async function* sseFrames(res, signal) {
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ""
  try {
    for (;;) {
      if (signal?.aborted) break
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let m
      while ((m = buf.match(/\r?\n\r?\n/))) {
        const frame = parseFrame(buf.slice(0, m.index))
        buf = buf.slice(m.index + m[0].length)
        if (frame) yield frame
      }
    }
    if (buf.trim()) {
      const frame = parseFrame(buf)
      if (frame) yield frame
    }
  } finally {
    reader.releaseLock?.()
  }
}

/* ------------------------------------------------ Agent → 对话 */

/**
 * 把 Agent Run 的事件流转成模型回复。
 * onDelta 收到增量文本；返回最终文本与积分消耗。
 */
async function runAgent(auth, { message, model, tier, signal, onDelta }) {
  if (!message.trim()) throw new Error("消息不能为空")
  const projectId = await resolveProject(auth, { signal })
  const idem = `novadesk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  const run = await open(auth.key, `/projects/${encodeURIComponent(projectId)}/agent/runs`, {
    method: "POST",
    body: {
      message: message.slice(0, 100_000),
      ...(model && model !== "auto" ? { model } : {}),
      speed_tier: tier || "standard",
      disable_cloud: false,
    },
    signal,
  })
  const runId = run?.run_id
  if (!runId) throw new Error("Meoo 没有返回 run_id")

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error("Agent 运行超时")), AGENT_TIMEOUT_MS)
  const onAbort = () => controller.abort(signal?.reason)
  signal?.addEventListener("abort", onAbort, { once: true })

  let text = ""
  let credits = 0
  let failure = null
  try {
    const res = await fetch(`${OPEN}/projects/${encodeURIComponent(projectId)}/agent/runs/${encodeURIComponent(runId)}/events`, {
      headers: { accept: "text/event-stream", authorization: `Bearer ${auth.key}` },
      signal: controller.signal,
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      throw new Error(`订阅 Agent 事件失败 HTTP ${res.status}：${body.slice(0, 200)}`)
    }
    for await (const { event, data } of sseFrames(res, controller.signal)) {
      if (event === "message.delta" && data?.delta) {
        text += data.delta
        onDelta?.(data.delta)
      } else if (event === "message.snapshot" && typeof data?.content === "string" && data.content.length > text.length) {
        // 快照偶尔比分片更完整（比如补发了前缀），补齐差额。
        const extra = data.content.slice(text.length)
        if (extra) {
          text = data.content
          onDelta?.(extra)
        }
      } else if (event === "run.usage" && data?.credits_used !== undefined) {
        credits += asInt(data.credits_used, 0)
      } else if (event === "run.input_required") {
        // Agent 在等用户确认：自动应答，避免整轮卡住。
        await open(auth.key, `/projects/${encodeURIComponent(projectId)}/agent/action-responses`, {
          method: "POST",
          body: {
            run_id: runId,
            request_id: data?.request_id || data?.id,
            action: "approve",
            message: "请自行选择最合理的方案并继续，不要向我提问。",
          },
          signal: controller.signal,
        }).catch(() => {})
      } else if (event === "run.failed" || event === "run.error") {
        failure = data?.error?.message || data?.message || "Agent 运行失败"
      } else if (event === "run.completed" || event === "run.cancelled") {
        break
      }
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
  if (failure && !text) throw new Error(failure)
  return { text: failure ? `${text}\n\n[${failure}]` : text, credits, runId, projectId }
}

/** 把 chat completions 的 messages 摊成一条给 Agent 的文本。 */
function messagesToText(messages) {
  if (!Array.isArray(messages) || !messages.length) return ""
  const parts = []
  for (const m of messages) {
    const content =
      typeof m?.content === "string"
        ? m.content
        : Array.isArray(m?.content)
          ? m.content.filter((c) => c?.type === "text").map((c) => c.text).join("\n")
          : ""
    if (!content) continue
    const role = m.role === "user" ? "" : `${m.role === "assistant" ? "助手" : m.role}: `
    parts.push(role + content)
  }
  return parts.join("\n\n")
}

/* ------------------------------------------------------ 响应构造 */

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function errorResponse(status, message, code) {
  return jsonResponse({ error: { message, type: "invalid_request_error", code: code || "meoo_error" } }, status)
}

function sseChunk(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`
}

/**
 * 每日签到。
 *
 * Meoo 没有可供第三方凭证调用的签到接口：每日积分由服务端在「每日首次登录 meoo.com」时
 * 自动发放，触发点是网页 session 专用的 /api/mc/entitlement/init（个人 AK 与 OAuth token
 * 都会被拒：API_KEY_ROUTE_FORBIDDEN / NEED_LOGIN）。
 *
 * 所以这里只能读积分批次里的发放记录，如实告诉 novadesk 今天领没领：
 *   activeGrants[sourceType=DAILY_LOGIN].grantDetails[].effectiveDate 就是每次发放的时间。
 * 今天已发 → done（带上金额）；今天未发 → inactive（Meoo 没有可主动触发的签到动作，
 * 用户打开 meoo.com 登录一次即可领取）。
 */
/**
 * 把 Set-Cookie 合并进现有 cookie 串：同名的覆盖，新的追加。
 * 只取 name=value，丢掉 Path/Expires 等属性。
 */
function mergeCookieHeader(current, setCookies) {
  const pairs = new Map()
  for (const part of String(current || "").split(";")) {
    const i = part.indexOf("=")
    if (i <= 0) continue
    pairs.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
  }
  for (const line of setCookies || []) {
    const first = String(line).split(";")[0]
    const i = first.indexOf("=")
    if (i <= 0) continue
    pairs.set(first.slice(0, i).trim(), first.slice(i + 1).trim())
  }
  return [...pairs].map(([k, v]) => `${k}=${v}`).join("; ")
}

async function dailyCheckin(getAuth, client) {
  const auth = await getAuth()
  if (!auth?.key) throw new Error("还没有连接 Meoo")
  const points = await open(auth.key, "/cli-compat/account/points")
  const data = points?.data || points || {}
  const grants = Array.isArray(data.activeGrants) ? data.activeGrants : []
  const daily = grants.find((g) => String(g?.sourceType || "").toUpperCase() === "DAILY_LOGIN")
  const details = Array.isArray(daily?.grantDetails) ? daily.grantDetails : []
  // novadesk 按北京日问一次，所以用 UTC+8 判断「今天」。
  const beijing = new Date(Date.now() + 8 * 3600_000)
  const today = beijing.toISOString().slice(0, 10)
  const todayGrants = details.filter((d) => String(d?.effectiveDate || "").slice(0, 10) === today)
  if (todayGrants.length) {
    const credit = todayGrants.reduce((sum, d) => sum + asInt(d?.remainingAmount, 0), 0)
    return {
      outcome: "done",
      ...(credit > 0 ? { credit } : {}),
      message: `今日每日登录积分已发放${credit > 0 ? `（剩余 ${fmt(credit)}）` : ""}`,
    }
  }

  // 今天还没发：有网页 Cookie 就去按真正的签到（/api/mc/entitlement/init 只认网页会话）。
  const cookie = String(auth?.metadata?.cookie || auth?.cookie || "").trim()
  if (cookie) {
    try {
      const res = await fetch(`${BASE}/api/mc/entitlement/init`, {
        headers: { accept: "application/json", cookie },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      // 服务端若在响应里刷新了 Cookie，合并保存，下一轮继续用。
      const fresh = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : []
      if (fresh.length && client?.auth?.set) {
        const merged = mergeCookieHeader(cookie, fresh)
        if (merged && merged !== cookie) {
          await client.auth.set({ ...auth, metadata: { ...(auth.metadata || {}), cookie: merged } }).catch(() => {})
        }
      }
      const json = await res.json().catch(() => null)
      const d = json?.data || json
      if (res.ok && d?.initialized && d?.dailyLoginGranted) {
        const credit = asInt(d.dailyLoginGrantAmount, 0)
        // 签到成功，清掉权益缓存让余额卡片下次读到新值。
        cache.entitlement.delete(keyOf(auth))
        return {
          outcome: "claimed",
          ...(credit > 0 ? { credit } : {}),
          message: `已签到，领取 ${fmt(credit)} 积分`,
        }
      }
      if (d?.dailyLoginSkipReason === "ALREADY_GRANTED_TODAY") {
        return { outcome: "done", message: "今天已经签到过了" }
      }
      return { outcome: "failed", message: `签到接口没领到积分：${d?.dailyLoginSkipReason || res.status}` }
    } catch (e) {
      return { outcome: "failed", message: `签到请求失败：${e?.message || e}` }
    }
  }

  // 没有 Cookie：只能如实报告状态，并引导去网页。
  return {
    outcome: "inactive",
    message: "今天还没领每日积分。Meoo 的签到接口只认网页会话：在登录时填一下 meoo.com 的 Cookie 就能自动签，或者打开 meoo.com 登录一次",
  }
}

/* ------------------------------------------------------------- 插件 */

/**
 * 两个供应商共用的登录方式：个人 AK。
 * 个人 AK 能调全部 Open API，也能为网关签出项目服务 AK。
 *
 * 必须用 password prompt 把密钥问出来：novadesk 的 api 方式在 authorize 里只给
 * 各问题的回答（inputs），不会把内建密钥框的值传进来；声明了 password prompt 时
 * novadesk 也不再额外问一次，用户只填一遍。
 */
function akMethods() {
  return [
    {
      type: "api",
      label: "个人 API 密钥（meoo_ak_…）",
      prompts: [
        { type: "password", key: "token", message: "Meoo 个人 API 密钥（meoo.com → 设置 → API 密钥）" },
        { type: "password", key: "cookie", message: "（可选，自动签到用）meoo.com 的 Cookie" },
      ],
      async authorize(inputs = {}) {
        const key = String(inputs?.token ?? "").trim()
        const cookie = String(inputs?.cookie ?? "").trim()
        if (!key) return { type: "failed", error: "请填写 Meoo 个人 API 密钥" }
        if (!key.startsWith("meoo_ak_")) {
          return {
            type: "failed",
            error: "这看起来不是个人 API 密钥。个人密钥以 meoo_ak_ 开头，在 meoo.com → 设置 → API 密钥 创建",
          }
        }
        try {
          const me = await open(key, "/cli-compat/account/identity")
          const name = me?.data?.name || me?.data?.username || ""
          const id = me?.data?.openid || me?.data?.user_id || ""
          return {
            type: "success",
            key,
            accountId: id || undefined,
            metadata: { name, userId: me?.data?.user_id || "", ...(cookie ? { cookie } : {}) },
          }
        } catch (e) {
          return { type: "failed", error: `密钥校验失败：${e?.message || e}` }
        }
      },
    },
  ]
}

/* ------------------------------------------------- meoo-ai（网关） */

export const MeooAIServicePlugin = async ({ client } = {}) => ({
  async config(cfg) {
    cfg.provider ??= {}
    cfg.provider[P_AI] ??= {
      name: TITLE_AI,
      npm: NPM,
      api: GATEWAY,
      // 登录前用占位模型：没有模型时 novadesk 不展示这个供应商，用户就无从登录。
      // 登录后 provider.models 会用网关实况列表替掉它。
      models: {
        "qwen3.8-flash": { name: "Qwen3.8-Flash", tool_call: true },
      },
    }
  },

  auth: {
    provider: P_AI,
    icon: ICON,
    methods: akMethods(),
    async loader(getAuth) {
      const auth = await getAuth()
      if (!auth?.key) return {}
      return {
        baseURL: GATEWAY,
        async fetch(input, init) {
          const live = (await getAuth()) || auth
          if (!live?.key) return errorResponse(401, "还没有连接 Meoo")
          const size = init?.body ? (typeof init.body === "string" ? Buffer.byteLength(init.body) : init.body.byteLength || 0) : 0
          if (size > BODY_LIMIT) {
            return errorResponse(413, `请求体约 ${(size / 1024).toFixed(0)}KB，超过网关上限约 ${Math.round(BODY_LIMIT / 1024)}KB，请缩短上下文`)
          }
          const send = async (sak) => {
            const headers = new Headers(init?.headers || {})
            headers.set("authorization", `Bearer ${sak}`)
            return fetch(input, { ...init, headers })
          }
          let res
          try {
            res = await send(await resolveServiceAk(live))
          } catch (e) {
            return errorResponse(502, e?.message || String(e))
          }
          if (res.status !== 401) return res
          // 401：项目 AK 可能被轮换，强制重签一次再试。
          try {
            res = await send(await resolveServiceAk(live, { force: true }))
            if (res.status !== 401) return res
          } catch {}
          const out = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers })
          out.headers.set("x-novadesk-sign-in", "expired")
          return out
        },
      }
    },
    /** 权益：套餐、并发、积分、模型计费口径。 */
    async usage(getAuth) {
      const auth = await getAuth()
      if (!auth?.key) return { error: "还没有连接 Meoo", windows: [] }
      const info = await accountInfo(auth).catch(() => null)
      if (!info) return { error: "读取 Meoo 账号权益失败", windows: [] }
      return {
        plan: planLabel(info),
        // 只要 balance、不给 windows：novadesk 才会把余额采样进 balance-history 并画出走势，
        // 有 windows 的卡片会跳过余额历史（internal/provider: len(q.Windows) == 0）。
        balance: `${fmt(info.balance)} 积分`,
        windows: creditWindows(info),
      }
    },
    // novadesk 的每日签到钩子。
    async checkin(getAuth) {
      return dailyCheckin(getAuth, client)
    },
  },

  provider: {
    id: P_AI,
    /** 网关自己的模型目录（AI 服务线），带上下文与图片能力。 */
    async models(provider, ctx = {}) {
      const auth = ctx?.auth && typeof ctx.auth.then === "function" ? await ctx.auth : ctx?.auth
      if (!auth?.key) return provider.models
      try {
        const sak = await resolveServiceAk(auth)
        const res = await gateway("/models", sak)
        if (!res.ok) return provider.models
        const json = await res.json().catch(() => null)
        const raw = Array.isArray(json?.models) ? json.models : Array.isArray(json?.data) ? json.data : []
        const ids = raw.map((m) => (typeof m === "string" ? m : m?.id || m?.model)).filter(Boolean)
        if (!ids.length) return provider.models
        const out = {}
        for (const id of ids) out[id] = gatewayModel(id)
        return out
      } catch {
        return provider.models
      }
    },
  },
})

/** 网关模型：只标注能从名字看出的能力，上下文/输出上限不编（缺失即未知）。 */
function gatewayModel(id) {
  const name = String(id)
  const lower = name.toLowerCase()
  const vision = /vl|vision|-v$/.test(lower)
  const image = /image|wan2|t2i|dall/.test(lower)
  if (image) return { name, tool_call: false, attachment: false }
  return {
    name,
    tool_call: true,
    ...(vision ? { attachment: true } : {}),
  }
}

/* ---------------------------------------------- meoo-agent（创作） */

export const MeooAgentPlugin = async ({ client } = {}) => ({
  async config(cfg) {
    cfg.provider ??= {}
    cfg.provider[P_AGENT] ??= {
      name: TITLE_AGENT,
      npm: NPM,
      api: OPEN,
      // 登录前用占位模型（capabilities 默认项），登录后换成服务端真实目录。
      models: {
        auto: { name: "Auto", tool_call: true },
      },
    }
  },

  auth: {
    provider: P_AGENT,
    icon: ICON,
    methods: akMethods(),
    async loader(getAuth) {
      const auth = await getAuth()
      if (!auth?.key) return {}
      return {
        // Agent 只有 Run 端点，baseURL 仅用于占位；真正的请求在 fetch 里改写。
        baseURL: `${OPEN}/projects`,
        async fetch(input, init) {
          const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
          const path = new URL(url).pathname
          // 只改写对话请求；列模型等请求原样放行给宿主。
          if (!/\/chat\/completions$/.test(path)) return fetch(input, init)

          const live = (await getAuth()) || auth
          if (!live?.key) return errorResponse(401, "还没有连接 Meoo")

          let body = {}
          try {
            body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body || {}
          } catch {
            return errorResponse(400, "请求体不是合法 JSON")
          }
          const { model: rawModel, tier } = splitTier(body.model)
          const message = messagesToText(body.messages)
          if (!message) return errorResponse(400, "没有可发送的消息内容")

          const stream = body.stream === true
          const id = `chatcmpl-meoo-${Date.now().toString(36)}`
          const created = Math.floor(Date.now() / 1000)
          const modelName = body.model || rawModel || "auto"

          if (!stream) {
            try {
              const r = await runAgent(live, {
                message,
                model: rawModel,
                tier: tier || body.speed_tier,
                signal: init?.signal,
              })
              return jsonResponse({
                id,
                object: "chat.completion",
                created,
                model: modelName,
                choices: [{ index: 0, message: { role: "assistant", content: r.text }, finish_reason: "stop" }],
                usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
                meoo: { run_id: r.runId, project_id: r.projectId, credits_used: r.credits },
              })
            } catch (e) {
              return errorResponse(502, e?.message || String(e))
            }
          }

          const encoder = new TextEncoder()
          const out = new ReadableStream({
            async start(controller) {
              const push = (payload) => controller.enqueue(encoder.encode(sseChunk(payload)))
              try {
                push({ id, object: "chat.completion.chunk", created, model: modelName, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] })
                const r = await runAgent(live, {
                  message,
                  model: rawModel,
                  tier: tier || body.speed_tier,
                  signal: init?.signal,
                  onDelta: (d) => push({ id, object: "chat.completion.chunk", created, model: modelName, choices: [{ index: 0, delta: { content: d }, finish_reason: null }] }),
                })
                push({
                  id,
                  object: "chat.completion.chunk",
                  created,
                  model: modelName,
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                  meoo: { run_id: r.runId, project_id: r.projectId, credits_used: r.credits },
                })
                controller.enqueue(encoder.encode("data: [DONE]\n\n"))
              } catch (e) {
                push({ id, object: "chat.completion.chunk", created, model: modelName, choices: [{ index: 0, delta: { content: `\n\n[Meoo 创作失败：${e?.message || e}]` }, finish_reason: "stop" }] })
                controller.enqueue(encoder.encode("data: [DONE]\n\n"))
              } finally {
                controller.close()
              }
            },
          })
          return new Response(out, {
            headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
          })
        },
      }
    },
    async usage(getAuth) {
      const auth = await getAuth()
      if (!auth?.key) return { error: "还没有连接 Meoo", windows: [] }
      const info = await accountInfo(auth).catch(() => null)
      if (!info) return { error: "读取 Meoo 账号权益失败", windows: [] }
      const projectId = await resolveProject(auth).catch(() => "")
      return {
        plan: planLabel(info),
        // 同上：只用 balance 让 novadesk 记录剩余额度走势。
        balance: `${fmt(info.balance)} 积分`,
        windows: creditWindows(info),
      }
    },
    // novadesk 的每日签到钩子。
    async checkin(getAuth) {
      return dailyCheckin(getAuth, client)
    },
  },

  provider: {
    id: P_AGENT,
    /** capabilities 是 Agent 模型可用性的权威来源，不硬编码。 */
    async models(provider, ctx = {}) {
      const auth = ctx?.auth && typeof ctx.auth.then === "function" ? await ctx.auth : ctx?.auth
      if (!auth?.key) return provider.models
      try {
        const caps = await agentCapabilities(auth)
        if (!caps.models.length) return provider.models
        const out = {}
        for (const m of caps.models) {
          const base = {
            name: m.name || m.id,
            tool_call: true,
          }
          // 三种性能档位做成模型变体，从模型下拉框里直接选。
          const variants = {}
          for (const t of TIERS) variants[t] = { name: TIER_LABEL[t] }
          out[m.id] = { ...base, variants }
        }
        return out
      } catch {
        return provider.models
      }
    },
  },
})

/* 单元测试用（入口只导出插件函数，辅助放这里） */
export const _internal = {
  BASE,
  OPEN,
  GATEWAY,
  P_AI,
  P_AGENT,
  PLAN_CONCURRENCY,
  parseFrame,
  splitTier,
  messagesToText,
  gatewayModel,
  planLabel,
  agentCapabilities,
  accountInfo,
  creditWindows,
  dailyCheckin,
  mergeCookieHeader,
  resolveProject,
  resolveServiceAk,
  runAgent,
  open,
}
