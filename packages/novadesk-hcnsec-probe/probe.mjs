// 模型真伪探针。
//
// 一道答案绝对唯一的题，三路子项：
//   a 多位乘加      → 排除模板壳 / 降智
//   b ASCII 排序    → 字符级操作，难碰巧蒙对
//   c 进制转换      → 猜中率极低
// 三项同时蒙对概率约 1e-9。输出要求单个 JSON 对象（用 | 分隔会有空格差异）。
//
// 同时做两遍校验：解析 JSON 三键 + 原始文本是否包含三个期望串。
// 只对其中一项命中的，算 dumb（蠢），不是 dead（坏）。

export const EXPECT = { a: "3340", b: "37fq", c: "7e8" }

export const PROBE_PROMPT = [
  "只输出一个 JSON 对象，不要解释、不要代码块、不要任何多余文字。",
  "键固定为 a、b、c，值一律写成字符串。",
  "a：37×89+47 的结果。",
  "b：把 q7f3 里的字符按 ASCII 码升序排列。",
  "c：2024 的十六进制，小写，不带 0x。",
  "三项必须全部给出，不确定也要给出答案。",
].join("")

// 壳站/广告文案的特征词。命中够多且一个答案都没答对，判 fake。
const AD_WORDS = [
  "微信", "公众号", "qq群", "加群", "邀请码", "点击", "注册", "充值", "免费领",
  "官网", "http://", "https://", "www.", "扫码", "关注", "代理", "优惠", "返利",
  "客服", "联系", "群号", "电报", "telegram", "推广", "开卡", "套餐", "余额",
]

function stripFence(s) {
  return s
    .replace(/^\s*```[a-zA-Z]*\s*/, "")
    .replace(/\s*```\s*$/, "")
    .trim()
}

export function extractJSON(text) {
  if (!text) return null
  const cand = stripFence(String(text))
  const tries = [cand]
  const i = cand.indexOf("{")
  const j = cand.lastIndexOf("}")
  if (i !== -1 && j > i) tries.push(cand.slice(i, j + 1))
  for (const t of tries) {
    try {
      const v = JSON.parse(t)
      if (v && typeof v === "object" && !Array.isArray(v)) return v
    } catch {
      /* 下一个候选 */
    }
  }
  return null
}

function norm(v) {
  return String(v ?? "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/^0x/, "")
}

/**
 * @returns {{verdict: "ok"|"dumb"|"fake"|"dead", detail: string, hits: number}}
 */
export function judgeProbe(content, reasoning = "", finish = "") {
  const text = String(content ?? "").trim()
  if (!text) {
    if (String(reasoning ?? "").trim()) {
      return { verdict: "dead", detail: `只有推理无正文(finish=${finish || "-"})`, hits: 0 }
    }
    return { verdict: "dead", detail: `空回复(finish=${finish || "-"})`, hits: 0 }
  }

  const obj = extractJSON(text)
  let jsonAll = false
  if (obj) jsonAll = Object.entries(EXPECT).every(([k, v]) => norm(obj[k]) === v)

  const flat = text.toLowerCase().replace(/\s+/g, "")
  const textHits = Object.fromEntries(
    Object.entries(EXPECT).map(([k, v]) => [k, flat.includes(v)]),
  )
  const hits = Object.values(textHits).filter(Boolean).length
  const textAll = hits === Object.keys(EXPECT).length

  if (textAll) {
    return {
      verdict: "ok",
      detail: jsonAll ? "JSON三键全对" : "答案全对但未守JSON格式",
      hits,
    }
  }

  // 一道"只输出 JSON"的题，正常回答里不该出现链接和推广词。
  // 答不对又甩链接/广告词，就是壳。路由组（auto）里混着的假货典型就是秒回一段广告。
  const low = text.toLowerCase()
  const adHits = AD_WORDS.filter((w) => low.includes(w)).length
  const hasUrl = /https?:\/\/|www\./.test(low)
  const looksAd =
    (hasUrl && text.length > 12) ||
    (adHits >= 2 && text.length > 20) ||
    (adHits >= 3 && text.length > 60) ||
    text.length > 800 ||
    (low.split("http").length - 1 >= 2 && text.length > 200)
  if (looksAd) {
    const why = hasUrl ? "带链接" : `ad=${adHits}`
    return {
      verdict: "fake",
      detail: `疑似壳/广告(${why},len=${text.length},hits=${hits})`,
      hits,
    }
  }

  if (hits > 0) {
    const miss = Object.entries(textHits).filter(([, v]) => !v).map(([k]) => k)
    return { verdict: "dumb", detail: `答对${hits}/3，错在 ${miss.join(",")}`, hits }
  }
  return { verdict: "dumb", detail: `全错但有正文(len=${text.length})`, hits }
}

function pick(d, keys) {
  for (const k of keys) {
    const v = d?.[k]
    if (typeof v === "string" && v) return v
  }
  return ""
}

/**
 * 打一个模型。永不抛异常。
 * @returns {Promise<{id,verdict,detail,ms,status,raw,finish}>}
 */
export async function probeModel({
  baseURL,
  key,
  model,
  timeoutMs = 20000,
  maxTokens = 256,
  extraBody = {},
  fetchImpl = fetch,
}) {
  const url = baseURL.replace(/\/+$/, "") + "/chat/completions"
  const body = {
    model,
    messages: [{ role: "user", content: PROBE_PROMPT }],
    temperature: 0,
    max_tokens: maxTokens,
    stream: false,
    ...extraBody,
  }
  const t0 = Date.now()
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const ms = Date.now() - t0
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      return {
        id: model,
        verdict: "dead",
        detail: `HTTP ${res.status}: ${text.slice(0, 160).replace(/\s+/g, " ")}`,
        ms,
        status: res.status,
        raw: text.slice(0, 800),
        finish: "",
      }
    }
    const data = await res.json()
    const choice = data?.choices?.[0] ?? {}
    const msg = choice.message ?? {}
    let content = msg.content ?? ""
    if (Array.isArray(content)) {
      content = content.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("")
    }
    const reasoning = pick(msg, ["reasoning_content", "reasoning"]) || pick(data, ["reasoning_content"])
    const finish = String(choice.finish_reason ?? "")
    const judged = judgeProbe(content, reasoning, finish)
    return {
      id: model,
      verdict: judged.verdict,
      detail: judged.detail,
      ms,
      status: res.status,
      raw: String(content).slice(0, 800),
      finish,
    }
  } catch (err) {
    const ms = Date.now() - t0
    const name = err?.name ?? "Error"
    const timeout = name === "TimeoutError" || name === "AbortError"
    return {
      id: model,
      verdict: "dead",
      detail: timeout ? `超时 ${timeoutMs}ms` : `${name}: ${String(err?.message ?? err).slice(0, 120)}`,
      ms,
      status: 0,
      raw: "",
      finish: "",
    }
  }
}

/**
 * 合并同一模型的多次探测。
 * anyFakeFails：只要有一次判 fake 就整条判死——路由组（auto）每次可能落到
 * 不同后端，其中混着秒回广告的假货，测一遍很容易漏。
 * 否则取多数票，平票取更差的那个（宁缺毋滥）。
 */
export function combineRuns(runs, { anyFakeFails = true } = {}) {
  if (!runs.length) {
    return { verdict: "dead", detail: "无结果", ms: 0, status: 0, raw: "", finish: "", runs: 0 }
  }
  const total = runs.reduce((a, r) => a + (r.ms ?? 0), 0)
  const tally = {}
  for (const r of runs) tally[r.verdict] = (tally[r.verdict] ?? 0) + 1
  const summary = Object.entries(tally).map(([k, n]) => `${k}×${n}`).join(" ")

  if (anyFakeFails && tally.fake) {
    const first = runs.find((r) => r.verdict === "fake")
    return {
      ...first,
      verdict: "fake",
      detail: `多测 ${runs.length} 次有 ${tally.fake} 次假货 — ${first.detail}`,
      ms: total,
      runs: runs.length,
    }
  }

  const order = ["dead", "fake", "dumb", "ok"]
  let winner = runs[0]
  let best = -1
  for (const v of order) {
    const n = tally[v] ?? 0
    if (n > best) {
      best = n
      winner = runs.find((r) => r.verdict === v) ?? winner
    }
  }
  return {
    ...winner,
    detail:
      runs.length > 1
        ? `${winner.detail}（多测 ${runs.length} 次：${summary}）`
        : winner.detail,
    ms: total,
    runs: runs.length,
  }
}

/** 同一个模型连打 times 次，中途一旦撞上假货就停 */
export async function probeModelRepeated(opts, times = 1) {
  const n = Math.max(1, Math.floor(times) || 1)
  const runs = []
  for (let i = 0; i < n; i += 1) {
    const r = await probeModel(opts)
    runs.push(r)
    if (r.verdict === "fake") break
  }
  return combineRuns(runs, { anyFakeFails: opts.anyFakeFails })
}

/**
 * 值得补测的失败：超时、网络、5xx、429。
 * 404/400/401 是确定性失败（模型不存在 / key 无效），重试纯浪费。
 */
export function isRetryable(r) {
  if (!r || r.verdict !== "dead") return false
  if (r.status === 0) return true
  if (r.status === 429) return true
  return r.status >= 500
}

/**
 * 并发探测一批模型，受 deadline 约束（超预算的模型本轮不出结论）。
 * @returns {Promise<Record<string, object>>} id → 结果
 */
export async function probeMany(ids, opts) {
  const { concurrency = 4, budgetMs = 45000, deadline, onResult, repeat, ...rest } = opts
  const out = {}
  const queue = [...ids]
  const until = deadline ?? Date.now() + budgetMs
  let overBudget = false

  const worker = async () => {
    while (queue.length) {
      if (Date.now() > until) {
        overBudget = true
        return
      }
      const id = queue.shift()
      const times = typeof repeat === "function" ? repeat(id) : (repeat ?? 1)
      const r =
        times > 1
          ? await probeModelRepeated({ ...rest, model: id }, times)
          : await probeModel({ ...rest, model: id })
      out[id] = r
      // 边测边回调，调用方可以逐条落盘，预算耗尽也不丢已完成部分
      if (typeof onResult === "function") {
        try {
          onResult(id, r)
        } catch {
          /* 回调失败不影响探测 */
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(concurrency, ids.length)) }, worker),
  )
  if (overBudget) out.__overBudget = true
  return out
}
