// NunLoc（nun.loc.cc）中转站 · NovaDesk 提供商插件
//
// 登录方式：
//   1. 浏览器登录（在系统默认浏览器打开，再粘贴网页 Cookie）
//   2. 粘贴网页 Cookie
//   3. API Key（仅接口调用）
//
// 面板：https://nun.loc.cc（Cookie 会话）
// 网关：https://api.nun.loc.cc/<账号路径>/v1（OpenAI 兼容，地址由 /api/me 的 site.base_url 给出）

const PROVIDER = "nunloc"
const PANEL_SITE = "https://nun.loc.cc"
const GATEWAY_FALLBACK = "https://api.nun.loc.cc"
const SEED_MODEL_ID = "Apex Atlas"

const ICON_DATA_URI =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+CiAgPGNpcmNsZSBjeD0iMzIiIGN5PSIzMiIgcj0iMjkiIGZpbGw9IiNmN2M5NDgiIHN0cm9rZT0iI2JkN2YwZSIgc3Ryb2tlLXdpZHRoPSIyLjUiLz4KICA8Y2lyY2xlIGN4PSIzMiIgY3k9IjMyIiByPSIyMS41IiBmaWxsPSIjZmZkOTY4IiBzdHJva2U9IiNkZGEwMTciIHN0cm9rZS13aWR0aD0iMS44Ii8+CiAgPGVsbGlwc2UgY3g9IjIzIiBjeT0iMTkiIHJ4PSI3LjUiIHJ5PSI0IiBmaWxsPSIjZmZmM2M0IiBvcGFjaXR5PSIuOSIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDIzIDE5KSIvPgogIDxwYXRoIGQ9Ik0zMiAyMS41bDMuMSA2LjYgNy4yIDEtNS4yIDUuMSAxLjIgNy4yTDMyIDM3LjlsLTYuMyAzLjUgMS4yLTcuMi01LjItNS4xIDcuMi0xeiIgZmlsbD0iI2U4YTgxMiIvPgo8L3N2Zz4K"

const str = (value) => (typeof value === "string" ? value.trim() : "")

function normalizeUrl(raw, fallback) {
  const text = str(raw) || fallback
  return text.replace(/\/+$/, "")
}

function numberOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function apiKeyOf(auth) {
  return str(auth?.key) || str(auth?.access) || str(auth?.metadata?.apiKey)
}

function cookieOf(auth) {
  const direct = str(auth?.metadata?.cookie)
  if (direct) return direct
  const refresh = str(auth?.refresh)
  return refresh.includes("=") ? refresh : ""
}

function baseUrlOf(auth) {
  return normalizeUrl(auth?.metadata?.baseUrl, GATEWAY_FALLBACK)
}

function cookieFromInput(raw) {
  let text = str(raw)
  if (!text) return ""
  text = text.replace(/^cookie:\s*/i, "")
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text)
      text = str(parsed.cookie) || str(parsed.Cookie) || str(parsed.session)
    } catch {
      return ""
    }
  }
  const pairs = text
    .split(/;\s*/)
    .map((piece) => piece.trim())
    .filter((piece) => /^[^=;\s]+=.+/.test(piece))
  return pairs.join("; ")
}

function mergeCookies(...values) {
  const map = new Map()
  for (const value of values) {
    for (const piece of str(value).split(/;\s*/)) {
      const index = piece.indexOf("=")
      if (index <= 0) continue
      map.set(piece.slice(0, index).trim(), piece.slice(index + 1).trim())
    }
  }
  return [...map].map(([name, value]) => `${name}=${value}`).join("; ")
}

function cookiesFromResponse(res) {
  const headers = res?.headers
  const list =
    typeof headers?.getSetCookie === "function"
      ? headers.getSetCookie()
      : headers?.get?.("set-cookie")
        ? [headers.get("set-cookie")]
        : []
  const pairs = []
  for (const line of list || []) {
    const text = String(line)
    const first = text.split(";")[0].trim()
    const index = first.indexOf("=")
    if (index <= 0) continue
    const name = first.slice(0, index).trim()
    const value = first.slice(index + 1).trim()
    if (!name || !value) continue
    if (/max-age=0/i.test(text)) continue
    pairs.push(`${name}=${value}`)
  }
  return pairs.join("; ")
}

function normalizeMe(data) {
  const me = data && typeof data === "object" ? data : {}
  const user = me.user && typeof me.user === "object" ? me.user : {}
  const key = me.key && typeof me.key === "object" ? me.key : {}
  const site = me.site && typeof me.site === "object" ? me.site : {}
  return {
    user: {
      name: str(user.name),
      created: Number(user.created) || 0,
    },
    key: {
      value: str(key.value),
      hint: str(key.hint),
      valid: key.valid !== false,
    },
    baseUrl: normalizeUrl(site.base_url, GATEWAY_FALLBACK),
    modelsUrl: str(site.models_url),
    chatUrl: str(site.chat_url),
    panelUrl: str(site.panel_url),
    models: Array.isArray(me.models) ? me.models.map((item) => str(item)).filter(Boolean) : [],
    balance: numberOrNull(me.balance?.value),
    used: numberOrNull(me.used?.value),
    requests: Number(me.requests?.total) || 0,
  }
}

async function panelRequest(
  path,
  { method = "GET", body, cookie = "", signal, fetchImpl = fetch } = {},
) {
  const headers = { accept: "application/json", "accept-language": "zh-CN" }
  if (cookie) headers.cookie = cookie
  if (body !== undefined) headers["content-type"] = "application/json"
  const res = await fetchImpl(`${PANEL_SITE}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: signal ?? AbortSignal.timeout(15_000),
  })
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { error: text.slice(0, 200) }
  }
  return {
    status: res.status,
    ok: res.ok,
    data,
    error: res.ok ? "" : str(data?.error) || `HTTP ${res.status}`,
    setCookies: cookiesFromResponse(res),
  }
}

function modelEntry(id, row = {}) {
  const name = str(row.name) || id
  return {
    id,
    name,
    limit: {
      context: Number(row.context_window ?? row.context_length) || 200000,
      output: Number(row.max_output_tokens ?? row.max_tokens) || 32000,
    },
    tool_call: true,
    reasoning: false,
    modalities: { input: ["text"], output: ["text"] },
  }
}

export const NunLocPlugin = async (input) => {
  async function persistAuth(auth, updates) {
    const metadata = { ...(auth?.metadata ?? {}), ...(updates.metadata ?? {}) }
    const next = {
      ...auth,
      ...(updates.access ? { access: updates.access } : {}),
      ...(updates.refresh ? { refresh: updates.refresh } : {}),
      ...(updates.key ? { key: updates.key } : {}),
      metadata,
    }
    try {
      await input?.client?.auth?.set?.({ path: { id: PROVIDER }, body: next })
    } catch {}
    return next
  }

  async function ensureKey(me, cookie, signal) {
    let current = normalizeMe(me)
    if (current.key.value) return { ok: true, me: current }
    const created = await panelRequest("/api/key/create", {
      method: "POST",
      body: {},
      cookie,
      signal,
    })
    if (!created.ok) return { ok: false, error: created.error }
    current = normalizeMe(created.data)
    return current.key.value
      ? { ok: true, me: current }
      : { ok: false, error: "面板没有返回可用的 API Key" }
  }

  async function finishSignIn({ me, cookie, signal }) {
    const ensured = await ensureKey(me, cookie, signal)
    if (!ensured.ok) {
      return { type: "failed", error: `登录成功，但创建 API Key 失败：${ensured.error}` }
    }
    const current = ensured.me
    return {
      type: "success",
      access: current.key.value,
      refresh: cookie,
      expires: 0,
      ...(current.user.name ? { uid: current.user.name } : {}),
      name: current.user.name || "NunLoc",
      accountId: current.user.name || "nunloc",
      metadata: {
        cookie,
        baseUrl: current.baseUrl,
        panelUrl: current.panelUrl,
        userName: current.user.name,
        models: current.models,
        balance: current.balance,
        used: current.used,
      },
    }
  }

  function cookieCodeFlow({ url, instructions, signal }) {
    return {
      url,
      ...(url ? {} : { opened: true }),
      instructions,
      method: "code",
      callback: async (code, meta, argSignal) => {
        const innerSignal = argSignal || meta?.signal || signal
        const cookie = cookieFromInput(code)
        if (!cookie) {
          return {
            type: "failed",
            error: "没有识别到 Cookie，请粘贴 name=value 形式的整段 Cookie。",
          }
        }
        const res = await panelRequest("/api/me", { cookie, signal: innerSignal })
        if (!res.ok || !res.data?.user) {
          return { type: "failed", error: `Cookie 无效或已过期：${res.error || "未登录"}` }
        }
        return await finishSignIn({
          me: res.data,
          cookie: mergeCookies(cookie, res.setCookies),
          signal: innerSignal,
        })
      },
    }
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: "NunLoc 中转站",
        npm: "@ai-sdk/openai-compatible",
        api: GATEWAY_FALLBACK,
        models: {
          [SEED_MODEL_ID]: {
            ...modelEntry(SEED_MODEL_ID, { name: "Apex Atlas" }),
          },
        },
      }
    },

    auth: {
      provider: PROVIDER,
      icon: ICON_DATA_URI,

      methods: [
        {
          type: "oauth",
          label: "NunLoc 浏览器登录（NodeLoc / FreeDNS）",
          authorize: async (_inputs, ctx) =>
            cookieCodeFlow({
              url: PANEL_SITE,
              instructions:
                "已在默认浏览器打开 NunLoc 面板。登录后按 F12 → Network → 任意 nun.loc.cc 请求 → Request Headers → Cookie，复制整段粘贴到下面。",
              signal: ctx?.signal,
            }),
        },

        {
          type: "oauth",
          label: "NunLoc 网页 Cookie 登录",
          authorize: async (_inputs, ctx) =>
            cookieCodeFlow({
              url: "",
              instructions:
                "在浏览器中登录 nun.loc.cc 后，开发者工具 → Network → 任意 nun.loc.cc 请求 → Request Headers → Cookie，复制整段粘贴到这里。",
              signal: ctx?.signal,
            }),
        },

        {
          type: "api",
          label: "NunLoc API Key（仅调用，无法查询余额）",
          placeholder: "om-... 或 {key,baseUrl}",
          authorize: async (inputs, ctx) => {
            const raw = str(inputs?.key)
            if (!raw) return { type: "failed", error: "请输入 NunLoc API Key" }
            let key = raw
            let baseUrl = GATEWAY_FALLBACK
            if (raw.startsWith("{")) {
              try {
                const parsed = JSON.parse(raw)
                key = str(parsed.key) || str(parsed.apiKey)
                baseUrl = normalizeUrl(parsed.baseUrl || parsed.base_url, GATEWAY_FALLBACK)
              } catch {
                return { type: "failed", error: "JSON 格式不正确" }
              }
            }
            if (!key) return { type: "failed", error: "请输入 NunLoc API Key" }
            try {
              const res = await fetch(`${baseUrl}/models`, {
                headers: { authorization: `Bearer ${key}`, accept: "application/json" },
                signal: ctx?.signal ?? AbortSignal.timeout(10_000),
              })
              if (res.status === 401 || res.status === 403) {
                return { type: "failed", error: "NunLoc 拒绝了该 API Key，请核对后重试。" }
              }
            } catch {}
            return { type: "success", key, metadata: { baseUrl } }
          },
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        let key = apiKeyOf(auth)
        let baseUrl = baseUrlOf(auth)
        const cookie = cookieOf(auth)
        if (!key && cookie) {
          const res = await panelRequest("/api/me", { cookie }).catch(() => null)
          if (res?.ok && res.data?.user) {
            const ensured = await ensureKey(res.data, mergeCookies(cookie, res.setCookies))
            if (ensured.ok) {
              key = ensured.me.key.value
              baseUrl = ensured.me.baseUrl
              await persistAuth(auth, {
                access: key,
                refresh: mergeCookies(cookie, res.setCookies),
                metadata: { cookie: mergeCookies(cookie, res.setCookies), baseUrl },
              })
            }
          }
        }
        return {
          apiKey: key,
          baseURL: baseUrl,
          async fetch(reqInput, init = {}) {
            if (!key) {
              throw Object.assign(
                new Error("NunLoc 账号尚未配置 API Key，请重新登录或在面板创建 Key。"),
                { status: 401 },
              )
            }
            return fetch(reqInput, init)
          },
        }
      },

      async refresh(auth) {
        const cookie = cookieOf(auth)
        if (!cookie) return null
        const res = await panelRequest("/api/me", { cookie })
        if (res.status === 401) {
          throw Object.assign(new Error("NunLoc 网页会话已过期，请重新登录"), {
            signIn: "expired",
          })
        }
        if (!res.ok || !res.data?.user) return null
        const nextCookie = mergeCookies(cookie, res.setCookies)
        const ensured = await ensureKey(res.data, nextCookie)
        if (!ensured.ok) throw new Error(`读取 NunLoc API Key 失败：${ensured.error}`)
        return {
          access: ensured.me.key.value,
          refresh: nextCookie,
          expires: 0,
          metadata: {
            ...(auth?.metadata ?? {}),
            cookie: nextCookie,
            baseUrl: ensured.me.baseUrl,
            balance: ensured.me.balance,
            used: ensured.me.used,
          },
        }
      },

      async usage(getAuth) {
        const auth = await getAuth()
        if (!auth) return { signIn: "expired", error: "账号未登录", windows: [] }
        const cookie = cookieOf(auth)
        if (!cookie) {
          if (apiKeyOf(auth)) {
            return {
              plan: "API Key",
              windows: [
                {
                  name: "网页会话",
                  display: "仅 API Key 模式（无法查询余额与用量）",
                  aside: true,
                },
              ],
            }
          }
          return { signIn: "expired", error: "缺少登录凭据", windows: [] }
        }
        const res = await panelRequest("/api/me", {
          cookie,
          signal: AbortSignal.timeout(8000),
        }).catch((error) => ({ ok: false, status: 0, error: String(error?.message ?? error), data: null }))
        if (res.status === 401) {
          return { signIn: "expired", error: "NunLoc 网页会话已过期，请重新登录", windows: [] }
        }
        if (!res.ok || !res.data?.user) {
          return { error: `读取 NunLoc 面板失败：${res.error}`, windows: [] }
        }
        const me = normalizeMe(res.data)
        const windows = []
        if (me.balance !== null) windows.push({ name: "余额", display: `${me.balance} 余额` })
        if (me.used !== null) windows.push({ name: "已用", display: `${me.used} 余额` })
        windows.push({ name: "请求", display: `${me.requests} 次` })
        return { plan: me.user.name || "NunLoc", windows }
      },
    },

    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const key = apiKeyOf(auth)
        if (!key) return provider.models
        const baseUrl = baseUrlOf(auth)
        try {
          const res = await fetch(`${baseUrl}/models`, {
            headers: { authorization: `Bearer ${key}`, accept: "application/json" },
            signal: AbortSignal.timeout(10_000),
          })
          if (!res.ok) return provider.models
          const data = await res.json()
          const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []
          const entries = rows
            .map((row) => [str(row?.id), modelEntry(str(row?.id), row)])
            .filter(([id]) => id)
          return entries.length ? Object.fromEntries(entries) : provider.models
        } catch {
          return provider.models
        }
      },
    },
  }
}

export const _internal = {
  PROVIDER,
  PANEL_SITE,
  GATEWAY_FALLBACK,
  cookieFromInput,
  mergeCookies,
  cookiesFromResponse,
  normalizeMe,
  panelRequest,
  modelEntry,
}
