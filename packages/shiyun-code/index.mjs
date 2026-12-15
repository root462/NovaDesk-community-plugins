// 时云 Code: Cookie panel session → existing API key → OpenAI Chat Completions.
const PROVIDER = "shiyuncode"
const PANEL_SITE = "https://wb.vurio.ai"
const GATEWAY_BASE = "https://api.nuoda.vip/v1"
const ICON_DATA_URI = "data:image/png;base64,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"
const str = value => typeof value === "string" ? value.trim() : ""
const finite = value => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null

// Accept only HTTPS gateway URLs. Panel cookies never accompany gateway requests.
function baseUrl(raw) {
  const url = new URL(str(raw) || GATEWAY_BASE)
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("面板返回了无效的 HTTPS 网关地址")
  }
  return url.href.replace(/\/+$/, "")
}

function cookieFromInput(raw) {
  let text = str(raw)
  if (text.startsWith("{")) {
    try {
      const value = JSON.parse(text)
      text = str(value.cookie) || str(value.Cookie)
    } catch { return "" }
  }
  text = text.replace(/^cookie:\s*/i, "")
  if (!text || /[\r\n]/.test(text)) return ""
  const pairs = text.split(";").map(piece => piece.trim()).filter(Boolean)
  if (!pairs.length || pairs.some(piece => !/^[!#$%&'*+.^_`|~\w-]+=[\x21-\x3A\x3C-\x7E]*$/.test(piece))) return ""
  return pairs.join("; ")
}
const cookieOf = auth => cookieFromInput(auth?.refresh) || cookieFromInput(auth?.metadata?.cookie)
const keyOf = auth => str(auth?.key) || str(auth?.access)

// Apply Set-Cookie rotation/deletion while preserving the other session cookies.
function mergeResponseCookies(cookie, headers) {
  const jar = new Map(cookie.split(/;\s*/).filter(Boolean).map(pair => {
    const i = pair.indexOf("=")
    return [pair.slice(0, i), pair.slice(i + 1)]
  }))
  const lines = headers.getSetCookie?.() ?? (headers.get("set-cookie")?.split(/,(?=\s*[^;,=\s]+=)/) || [])
  for (const line of lines) {
    const [pair, ...attrs] = line.split(";")
    const i = pair.indexOf("=")
    if (i < 1) continue
    const name = pair.slice(0, i).trim()
    const value = pair.slice(i + 1).trim()
    const expired = attrs.some(attr => {
      const [k, ...v] = attr.trim().split("=")
      return k.toLowerCase() === "max-age" && Number(v.join("=")) <= 0 ||
        k.toLowerCase() === "expires" && Date.parse(v.join("=")) <= Date.now()
    })
    if (!value || expired) jar.delete(name)
    else jar.set(name, value)
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ")
}

async function panelRequest(path, { cookie = "", signal } = {}) {
  signal?.throwIfAborted()
  const res = await fetch(`${PANEL_SITE}${path}`, {
    headers: { accept: "application/json", ...(cookie ? { cookie } : {}) },
    redirect: "error",
    signal: signal ?? AbortSignal.timeout(15_000),
  })
  let data
  try { data = await res.json() } catch { data = null }
  // Do not echo server bodies, which may contain credentials or HTML.
  return {
    ok: res.ok && data?.ok !== false && data !== null,
    status: res.status,
    data,
    cookie: mergeResponseCookies(cookie, res.headers),
  }
}
const validProfile = data => data?.profile && str(data.profile.uuid)
const expiredError = () => Object.assign(new Error("时云 Code 网页 Cookie 已过期，请重新登录"), { signIn: "expired", status: 401 })

async function readAccount(cookie, signal) {
  const me = await panelRequest("/api/user/profile", { cookie, signal })
  if (me.status === 401) throw expiredError()
  if (!me.ok || !validProfile(me.data)) throw new Error(`读取账号失败（HTTP ${me.status}），请核对网页 Cookie`)
  const token = await panelRequest("/api/user/token-key", { cookie: me.cookie, signal })
  if (token.status === 401) throw expiredError()
  if (!token.ok || !str(token.data?.key)) throw new Error(`读取现有 API Key 失败（HTTP ${token.status}）`)
  signal?.throwIfAborted()
  const profile = me.data.profile
  return {
    access: str(token.data.key), refresh: token.cookie, expires: 0,
    accountId: profile.uuid, uid: profile.uuid,
    name: str(profile.nickname) || str(profile.username) || `时云 ${profile.uuid.slice(0, 8)}`,
    metadata: {
      baseUrl: baseUrl(token.data.api_base_url || profile.api_base_url),
      balance: finite(profile.balance), pricePerPoint: finite(profile.price_per_point),
    },
  }
}

function modelEntry(id, row = {}) {
  return {
    id, name: str(row.name) || id,
    limit: { context: finite(row.max_input) || 200000, output: finite(row.max_output) || 32000 },
    tool_call: row.supports_tool !== false,
    reasoning: row.supports_reasoning === true,
    modalities: { input: row.images === true ? ["text", "image"] : ["text"], output: ["text"] },
    // Panel prices are in CNY; NovaDesk's model cost fields are USD, so omit them.
  }
}
const SEEDS = {
  "deepseek-v4.1-flash": { max_input: 1048576, max_output: 393216, supports_tool: true, supports_reasoning: true, images: true },
}

export const ShiyuncodePlugin = async (input) => {
  async function persistCookie(auth, cookie) {
    if (cookie === cookieOf(auth)) return
    const metadata = { ...(auth.metadata ?? {}) }
    delete metadata.cookie
    await input?.client?.auth?.set?.({ path: { id: PROVIDER }, body: { ...auth, refresh: cookie, metadata } })
  }
  function cookieFlow(url, signal) {
    return {
      url, ...(url ? {} : { opened: true }), method: "code",
      instructions: "在 wb.vurio.ai 登录后，打开开发者工具 → Network → 刷新页面 → 选择 /api/user/profile → Request Headers → Cookie，复制整段 name=value; name2=value2 粘贴到此处。不要复制 Set-Cookie。",
      callback: async (code, meta, argSignal) => {
        const inner = argSignal ?? meta?.signal ?? signal
        inner?.throwIfAborted()
        const cookie = cookieFromInput(code)
        if (!cookie) return { type: "failed", error: "没有识别到 Cookie，请粘贴单行 name=value 形式的整段 Cookie。" }
        try { return { type: "success", ...await readAccount(cookie, inner) } }
        catch (error) {
          inner?.throwIfAborted()
          return { type: "failed", error: error?.signIn ? error.message : "读取时云 Code 账号或 API Key 失败，请核对 Cookie 并稍后重试。" }
        }
      },
    }
  }
  return {
    config: async cfg => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: "时云 Code", npm: "@ai-sdk/openai-compatible", api: GATEWAY_BASE,
        models: Object.fromEntries(Object.entries(SEEDS).map(([id, row]) => [id, modelEntry(id, row)])),
      }
    },
    auth: {
      provider: PROVIDER, icon: ICON_DATA_URI, maxConcurrency: 4,
      methods: [
        { type: "oauth", label: "时云 Code 浏览器 Cookie 登录", authorize: async (_inputs, ctx) => cookieFlow(PANEL_SITE, ctx?.signal) },
        { type: "oauth", label: "时云 Code 粘贴 Cookie", authorize: async (_inputs, ctx) => cookieFlow("", ctx?.signal) },
      ],
      async loader(getAuth) {
        let auth = await getAuth()
        if (!keyOf(auth) && cookieOf(auth)) {
          const next = await readAccount(cookieOf(auth))
          auth = { ...auth, ...next, metadata: { ...auth.metadata, ...next.metadata } }
          await input?.client?.auth?.set?.({ path: { id: PROVIDER }, body: auth })
        }
        const key = keyOf(auth)
        return {
          apiKey: key, baseURL: baseUrl(auth?.metadata?.baseUrl),
          async fetch(reqInput, init = {}) {
            if (!key) throw expiredError()
            return fetch(reqInput, init)
          },
        }
      },
      async refresh(auth) {
        const cookie = cookieOf(auth)
        if (!cookie) throw expiredError()
        const next = await readAccount(cookie)
        return { ...auth, ...next, metadata: { ...auth.metadata, ...next.metadata } }
      },
      async usage(getAuth) {
        const auth = await getAuth()
        const cookie = cookieOf(auth)
        if (!cookie) return { signIn: "expired", error: "缺少网页 Cookie，请重新登录", windows: [] }
        try {
          const res = await panelRequest("/api/user/profile", { cookie, signal: AbortSignal.timeout(8000) })
          if (res.status === 401) return { signIn: "expired", error: "网页 Cookie 已过期，请重新登录", windows: [] }
          if (!res.ok || !validProfile(res.data)) return { error: `读取余额失败（HTTP ${res.status}）`, windows: [] }
          await persistCookie(auth, res.cookie)
          const p = res.data.profile
          const windows = []
          const balance = finite(p.balance), price = finite(p.price_per_point)
          if (balance !== null) windows.push({ name: "积分余额", display: `${balance.toLocaleString("zh-CN")} 积分${price !== null ? ` · 约 ¥${(balance * price).toFixed(2)}` : ""}` })
          const recent = await panelRequest("/api/user/usage?page=1&size=50", { cookie: res.cookie, signal: AbortSignal.timeout(8000) }).catch(() => null)
          if (recent?.ok) {
            await persistCookie({ ...auth, refresh: res.cookie }, recent.cookie)
            const rows = Array.isArray(recent.data.items) ? recent.data.items : []
            if (finite(recent.data.total) !== null) windows.push({ name: "累计请求", display: `${recent.data.total} 次` })
            if (rows.length) windows.push({ name: `最近 ${rows.length} 次`, display: `${rows.reduce((n, r) => n + (finite(r.points) ?? 0), 0).toLocaleString("zh-CN")} 积分` })
          } else windows.push({ name: "最近用量", display: "暂时无法读取", aside: true })
          return { plan: p.prepaid ? "预付积分" : "时云 Code", windows }
        } catch { return { error: "读取时云 Code 用量失败，请稍后重试", windows: [] } }
      },
    },
    provider: {
      id: PROVIDER,
      async models(provider, { auth, signal } = {}) {
        try {
          // Public panel catalog carries the actual context/output/tool/image capabilities.
          const catalog = await panelRequest("/api/public/models", { signal })
          const rows = catalog.ok && Array.isArray(catalog.data.models) ? catalog.data.models : []
          const entries = rows.filter(row => str(row.model_id)).map(row => [str(row.model_id), modelEntry(str(row.model_id), row)])
          if (entries.length) return Object.fromEntries(entries)
        } catch { if (signal?.aborted) throw signal.reason }
        if (keyOf(auth)) {
          try {
            const res = await fetch(`${baseUrl(auth.metadata?.baseUrl)}/models`, {
              headers: { authorization: `Bearer ${keyOf(auth)}`, accept: "application/json" },
              redirect: "error", signal: signal ?? AbortSignal.timeout(10000),
            })
            const data = res.ok ? await res.json() : null
            const rows = Array.isArray(data?.data) ? data.data : []
            const entries = rows.filter(row => str(row.id)).map(row => [str(row.id), modelEntry(str(row.id))])
            if (entries.length) return Object.fromEntries(entries)
          } catch { if (signal?.aborted) throw signal.reason }
        }
        return provider.models
      },
    },
  }
}
export const _internal = { PROVIDER, PANEL_SITE, GATEWAY_BASE, cookieFromInput, mergeResponseCookies, modelEntry, baseUrl }
