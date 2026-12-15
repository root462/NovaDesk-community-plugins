// 知乎搜索 · novadesk 搜索插件
// 提供两个搜索入口：
//   zhihu         知乎站内搜索（问题、回答、文章）
//   zhihu-global  知乎全网搜索（全网内容）
// 登录：Access Secret 只在提供商页登录一次（知乎账号），两个搜索入口共用；
//       剩余额度显示在提供商页的知乎账号卡片上（`novadesk quota` 也能查）。
// 安装：novadesk plugin add github:baiz329/novadesk-zhihu-search

const BASE = "https://developer.zhihu.com/api/v1/content"
const QUOTA_URL = "https://developer.zhihu.com/api/v1/quota"

// 知乎的请求头：每次请求都要带 Bearer 和秒级时间戳。
function zhihuHeaders(key) {
  return {
    authorization: `Bearer ${key}`,
    "x-request-timestamp": String(Math.floor(Date.now() / 1000)),
    "content-type": "application/json",
  }
}

// 知乎把错误码放在返回 JSON 的 Code 里（HTTP 状态常常仍是 200），
// 要转成 HTTP 状态，novadesk 才知道是密钥被拒还是普通失败：
//   30001 频率限制 → 429（密钥休息一会儿）
//   20001 鉴权失败 → 401（密钥不对）
//   其他 → 400（普通失败，换下一个搜索源）
function zhihuError(code, message) {
  const status = code === 30001 ? 429 : code === 20001 ? 401 : 400
  return Object.assign(new Error(message || `知乎返回错误 ${code}`), { status })
}

// 读知乎的官方额度：GET /api/v1/quota，查本身不消耗额度。
// 返回 [{ APIID, APIName, TotalQuota, TotalUsed, RemainingQuota }]。
async function readQuota(key) {
  const r = await fetch(`${QUOTA_URL}?APIIDs=zhihu_search,global_search`, {
    headers: zhihuHeaders(key),
  })
  if (!r.ok) throw Object.assign(new Error(`知乎额度查询失败（HTTP ${r.status}）`), { status: r.status })
  const j = await r.json()
  if (j.Code !== 0) throw zhihuError(j.Code, j.Message)
  return j.Data ?? []
}

// 额度每天按北京时间自然日重置：下一个北京时间 0 点。
function nextBeijingMidnightISO(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now)
  const val = (t) => +parts.find((p) => p.type === t).value
  return new Date(Date.UTC(val("year"), val("month") - 1, val("day") + 1) - 8 * 3600 * 1000).toISOString()
}

function accountKeyOf(auth) {
  if (!auth) return null
  if (typeof auth === "string") return auth
  return auth.key ?? auth.access ?? null
}

function quotaErrorText(e) {
  if (e?.status === 401 || e?.status === 403) return "Access Secret 不对或已过期，请重新登录知乎账号"
  if (e?.status === 429) return "知乎限流，请稍后再试"
  return e?.message || "查询额度失败"
}

async function searchZhihu(endpoint, maxCount, { query, count, key }, ctx) {
  const n = Math.max(1, Math.min(count || 10, maxCount))
  const url = `${BASE}/${endpoint}?Query=${encodeURIComponent(query)}&Count=${n}`
  const r = await fetch(url, {
    headers: zhihuHeaders(key),
    signal: ctx.abort,
  })
  if (!r.ok) throw Object.assign(new Error(await r.text()), { status: r.status })
  const j = await r.json()
  if (j.Code !== 0) throw zhihuError(j.Code, j.Message)
  return (j.Data?.Items ?? []).map((x) => ({
    title: x.Title,
    url: x.Url,
    text: x.ContentText,
  }))
}

// 搜索用的密钥：优先用搜索入口自带的 key（旧版填过的），
// 没有就读当前知乎账号的登录信息（ctx.getAuth）。
async function searchKey(args, ctx) {
  if (args?.key) return args.key
  if (typeof ctx?.getAuth !== "function") return null
  return accountKeyOf(await ctx.getAuth())
}

export const ZhihuSearch = async () => ({
  auth: {
    provider: "zhihu",
    methods: [
      {
        type: "api",
        label: "知乎 Access Secret",
        placeholder: "在 developer.zhihu.com 个人中心新建的 Access Secret",
      },
    ],
    // 这个提供商只给搜索用，不提供模型：loader 只是占位，不发请求。
    loader: async () => ({ baseURL: "https://developer.zhihu.com", fetch }),
    // 额度显示：novadesk 会把结果放在提供商页的知乎账号卡片上，
    // `novadesk quota` 和网关的 /v1/novadesk/quotas 也能查到。
    async usage(getAuth) {
      let key = null
      try {
        key = accountKeyOf(await getAuth())
      } catch {
        key = null
      }
      if (!key) return { error: "未登录知乎账号" }
      let items
      try {
        items = await readQuota(key)
      } catch (e) {
        return { error: quotaErrorText(e) }
      }
      const resetsAt = nextBeijingMidnightISO()
      const windows = items
        .filter((x) => x.APIID === "zhihu_search" || x.APIID === "global_search")
        .map((x) => {
          const name = x.APIID === "zhihu_search" ? "知乎搜索" : "全网搜索"
          // TotalQuota 特别大时就是不限量，别把天文数字显示出来。
          if (typeof x.TotalQuota !== "number" || x.TotalQuota >= 1e15) {
            return { name, display: `已用 ${x.TotalUsed ?? 0} 次 · 不限量`, resetsAt, span: 86400 }
          }
          return {
            name,
            amount: x.TotalUsed ?? 0,
            limit: x.TotalQuota,
            unit: "次",
            display: `${x.TotalUsed ?? 0} / ${x.TotalQuota} 次`,
            resetsAt,
            span: 86400,
          }
        })
      if (windows.length === 0) return { error: "知乎没有返回额度" }
      return { windows }
    },
  },
  search: {
    zhihu: {
      name: "知乎搜索",
      auth: "zhihu",
      async execute(args, ctx) {
        const key = await searchKey(args, ctx)
        if (!key) throw Object.assign(new Error("未登录知乎账号，请先在提供商页登录"), { status: 401 })
        return searchZhihu("zhihu_search", 10, { ...args, key }, ctx)
      },
    },
    "zhihu-global": {
      name: "知乎全网搜索",
      auth: "zhihu",
      async execute(args, ctx) {
        const key = await searchKey(args, ctx)
        if (!key) throw Object.assign(new Error("未登录知乎账号，请先在提供商页登录"), { status: 401 })
        return searchZhihu("global_search", 20, { ...args, key }, ctx)
      },
    },
  },
})
