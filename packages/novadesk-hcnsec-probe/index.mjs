// hcnsec.cn（幻城网安，New API 中转）模型检测器插件。
//
// 和中转站自己的 /v1/models 不同：那一份只是"站点声称有哪些模型"，
// 里面混着 404 不存在的、没渠道的、慢到不可用的、答错题的。
// 这个插件在列模型这一步逐个打一枪（见 probe.mjs），只有答案全对的才进
// novadesk 的模型列表，agent 就不会挑到一个假模型。
//
// 一个文件夹只管一个站点：模型列表按 provider 隔离，多个站点塞一个插件会串台。
//
// 探测结论按 "baseURL + key 指纹" 缓存在 ~/.novadesk/probe/<provider id>.json，
// 6 小时内不重测；缓存过期时先返回旧结论、后台刷新，不阻塞界面。

import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import { config as CFG } from "./config.mjs"
import { isRetryable, probeMany } from "./probe.mjs"

const TAG = `[${CFG.provider.id}]`

function authKeyOf(auth) {
  if (!auth) return ""
  if (typeof auth.key === "string" && auth.key.trim()) {
    return auth.key.trim().replace(/^Bearer\s+/i, "")
  }
  const first = auth.methods?.[0]
  if (first && typeof first.key === "string" && first.key.trim()) {
    return first.key.trim()
  }
  return ""
}

function fingerprint(key) {
  return createHash("sha256").update(key).digest("hex").slice(0, 16)
}

function cacheFile() {
  if (CFG.cache.file) return CFG.cache.file
  return join(homedir(), ".novadesk", "probe", `${CFG.provider.id}.json`)
}

async function readCache(fp, { file = cacheFile() } = {}) {
  try {
    const raw = JSON.parse(await readFile(file, "utf8"))
    if (!raw || typeof raw !== "object") return null
    if (raw.baseURL !== CFG.provider.baseURL) return null
    if (raw.keyFingerprint !== fp) return null
    if (!raw.models || typeof raw.models !== "object") return null
    if (!Array.isArray(raw.listing)) return null
    return raw
  } catch {
    return null
  }
}

async function writeCache(data, { file = cacheFile() } = {}) {
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(data, null, 1), "utf8")
  } catch (err) {
    console.warn(`${TAG} 缓存写入失败（不影响本次结果）: ${err?.message ?? err}`)
  }
}

async function fetchModelIds({ baseURL, key, timeoutMs, fetchImpl = fetch }) {
  const url = baseURL.replace(/\/+$/, "") + "/models"
  const res = await fetchImpl(url, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`/models 返回 HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
  const data = await res.json()
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []
  return rows
    .map((r) => (typeof r === "string" ? r : r?.id))
    .filter((id) => typeof id === "string" && id.trim())
}

function modelEntry(id) {
  return {
    name: id,
    limit: { ...CFG.limits },
    tool_call: true,
    attachment: false,
    modalities: { input: ["text"], output: ["text"] },
    cost: { input: 0, output: 0 },
    status: "active",
  }
}

/**
 * 把探测结论变成 novadesk 的模型表。
 * ok 必列；dumb 看 includeDumb；fake/dead 一律不列；pinned 无视结论。
 */
function buildList(listing, verdicts, providerModels = {}) {
  // 防御：novadesk 会把入口文件导出的每个函数都当插件调用一次，
  // 参数不是我们期望的形状时不能炸（见文件末尾的 _internal 说明）。
  const list = Array.isArray(listing) ? listing : []
  const vers = verdicts && typeof verdicts === "object" ? verdicts : {}
  const ids = new Set(list)
  for (const id of CFG.pinnedModels) ids.add(id)

  const out = {}
  for (const id of ids) {
    if (CFG.excludedModels.includes(id)) continue
    const v = vers[id]
    const pinned = CFG.pinnedModels.includes(id)
    const keep =
      pinned ||
      (v && v.verdict === "ok") ||
      (v && v.verdict === "dumb" && CFG.probe.includeDumb)
    if (keep) out[id] = modelEntry(id)
  }
  const base = providerModels && typeof providerModels === "object" ? providerModels : {}
  return { ...base, ...out }
}

/**
 * 一条结论的有效期。
 * - 路由组（repeat > 1）其后端随时会换，按 unstableTtlMs 短周期重测；
 * - dead 里 404/400/401 是确定性失败，按 ttlMs；超时/5xx 是临时性的，按 deadTtlMs；
 * - 其余按 ttlMs。
 */
function ttlOf(v, id = "") {
  if (!v) return 0
  if (id && (CFG.probe.repeatModels?.[id] ?? 1) > 1) return CFG.cache.unstableTtlMs
  if (v.verdict !== "dead") return CFG.cache.ttlMs
  const deterministic = Boolean(v.status) && v.status !== 429 && v.status < 500
  return deterministic ? CFG.cache.ttlMs : CFG.cache.deadTtlMs
}

async function refresh({ key, timeoutMs, fetchImpl, log }) {
  const baseURL = CFG.provider.baseURL
  const listing = await fetchModelIds({ baseURL, key, timeoutMs, fetchImpl })
  const candidates = listing.filter((id) => !CFG.excludedModels.includes(id))
  if (!candidates.length) throw new Error("/models 没有可测的模型")

  const prev = await readCache(fingerprint(key))
  const models = { ...(prev?.models ?? {}) }
  const now = Date.now()

  // 已有新鲜结论的模型不再重测。一轮测不完时下次接着测，增量而非全量重打
  const isStale = (id) => {
    const v = models[id]
    return !v || now - (v.at ?? 0) > ttlOf(v, id)
  }
  const probeIds = candidates.filter(isStale)
  const cacheBase = { baseURL, keyFingerprint: fingerprint(key), listing }
  if (!probeIds.length) return { ...cacheBase, at: prev?.at ?? now, models }

  const deadline = Date.now() + CFG.probe.budgetMs
  let saveChain = Promise.resolve()
  const record = (id, v) => {
    models[id] = { ...v, at: Date.now() }
    // 边测边存：预算耗尽或宿主被杀，已完成的结论也不丢
    saveChain = saveChain
      .then(() => writeCache({ ...cacheBase, at: Date.now(), models }))
      .catch(() => {})
  }

  const fresh = await probeMany(probeIds, {
    baseURL,
    key,
    timeoutMs,
    maxTokens: CFG.probe.maxTokens,
    concurrency: CFG.probe.concurrency,
    deadline,
    fetchImpl,
    onResult: record,
    // 路由组（auto）多测几遍，任一次撞上假货就整条判死
    repeat: (id) => CFG.probe.repeatModels?.[id] ?? CFG.probe.repeat ?? 1,
    anyFakeFails: CFG.probe.anyFakeFails !== false,
  })
  let overBudget = Boolean(fresh.__overBudget)
  delete fresh.__overBudget

  // 这个站的耗时抖动来自排队，同一个模型能 2.4s 也能 53s。
  // 所以超时/5xx 的补测一次（串行，不再抢并发），404/400 这种确定性失败不补。
  const retryIds = CFG.probe.retryOnce
    ? Object.entries(fresh).filter(([, v]) => isRetryable(v)).map(([id]) => id)
    : []
  if (retryIds.length) {
    log(`补测 ${retryIds.length} 个超时/5xx 模型：${retryIds.join(", ")}`)
    const again = await probeMany(retryIds, {
      baseURL,
      key,
      timeoutMs,
      maxTokens: CFG.probe.maxTokens,
      concurrency: 1,
      deadline,
      fetchImpl,
      onResult: record,
    })
    overBudget = overBudget || Boolean(again.__overBudget)
    delete again.__overBudget
    for (const [id, v] of Object.entries(again)) fresh[id] = v
  }
  await saveChain

  // 本轮没测到的模型保持"无结论"：不列、也不缓存成 dead，下次接着测
  const counts = { ok: 0, dumb: 0, fake: 0, dead: 0, unknown: 0 }
  for (const id of listing) {
    const v = models[id]
    if (v && counts[v.verdict] !== undefined) counts[v.verdict] += 1
    else counts.unknown += 1
  }
  log(
    `探测 ${listing.length} 个：ok ${counts.ok} / dumb ${counts.dumb} / fake ${counts.fake} / dead ${counts.dead}` +
      (counts.unknown ? ` / 未测 ${counts.unknown}` : "") +
      (overBudget ? `（超出 ${CFG.probe.budgetMs}ms 预算，下次接着测）` : ""),
  )
  for (const id of listing) {
    const v = models[id]
    if (v && v.verdict !== "ok") log(`  ${v.verdict.padEnd(4)} ${id} — ${v.detail}`)
  }

  const okCount = listing.filter((id) => models[id]?.verdict === "ok").length
  const tried = Object.keys(fresh).length
  if (!okCount && !CFG.pinnedModels.length && !overBudget && tried > 0) {
    // 一个都没过：多半是 key 没渠道或站点整体故障，交给 novadesk 保留原列表
    throw new Error(`试了 ${tried} 个模型全部没通过，保留原列表（可调高 timeoutMs 或开 includeDumb）`)
  }

  const data = { ...cacheBase, at: Date.now(), models }
  await writeCache(data)
  return data
}

const HcnsecProbePlugin = async (_input = {}, options = {}) => {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? CFG.probe.timeoutMs
  const log = options.log ?? ((m) => console.log(`${TAG} ${m}`))

  const inflight = new Map()

  return {
    async config(cfg) {
      cfg.provider ??= {}
      cfg.provider[CFG.provider.id] ??= {
        name: CFG.provider.name,
        npm: CFG.provider.npm,
        api: CFG.provider.baseURL,
        models: {},
      }
    },

    auth: {
      provider: CFG.provider.id,
      // 探测本身就在烧这个 key，别让站点因为并发被限流
      maxConcurrency: 3,
      methods: [
        {
          type: "api",
          label: "API Key（站点「令牌」页创建的 sk-…）",
          prompts: [
            {
              type: "password",
              key: "key",
              message: "API Key",
              placeholder: "sk-...",
              validate: (v) => {
                const s = String(v ?? "").trim()
                if (!s) return "API Key 不能为空"
                if (!/^sk-/i.test(s)) return "通常以 sk- 开头"
                return undefined
              },
            },
          ],
          async authorize(input, inputs) {
            const obj =
              input && typeof input === "object" && !Array.isArray(input)
                ? input
                : inputs && typeof inputs === "object"
                  ? inputs
                  : {}
            const key = (
              (typeof input === "string" && input.trim()) ||
              obj.key ||
              obj.apiKey ||
              obj.token ||
              ""
            )
              .trim()
              .replace(/^Bearer\s+/i, "")
            if (!key) return { type: "failed", error: "API Key 不能为空" }
            return { type: "success", key }
          },
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        const key = authKeyOf(auth)
        if (!key) return {}
        const base = CFG.provider.baseURL.replace(/\/+$/, "")
        return {
          baseURL: base,
          apiKey: key,
          async fetch(input, init) {
            const req = new Request(input, init)
            let target = req.url
            if (!target.startsWith(base)) {
              const url = new URL(req.url)
              const path = url.pathname.replace(/^\/v1(?=\/|$)/, "")
              const tail = path.split("/").filter(Boolean).slice(-2).join("/")
              target = tail ? `${base}/${tail}${url.search}` : `${base}${url.search}`
            }
            const headers = new Headers(req.headers)
            headers.set("authorization", `Bearer ${key}`)
            const body = init?.body ?? (req.body ? await req.text() : undefined)
            return fetchImpl(target, {
              method: req.method,
              headers,
              body,
              signal: init?.signal ?? req.signal,
              redirect: "error",
            })
          },
        }
      },
    },

    provider: {
      id: CFG.provider.id,
      async models(provider, { auth } = {}) {
        const key = authKeyOf(auth)
        if (!key) return provider.models

        const fp = fingerprint(key)
        const cache = await readCache(fp)
        const now = Date.now()
        // "全新鲜"= 列表里每个模型都有未过期的结论。一轮没测完时这里为 false，
        // 下次调用会接着补测剩余模型。
        const allFresh =
          cache &&
          cache.listing.every((id) => {
            if (CFG.excludedModels.includes(id)) return true
            const v = cache.models[id]
            return Boolean(v) && now - (v.at ?? 0) <= ttlOf(v, id)
          })

        if (allFresh) {
          log(`用缓存（${Math.round((now - cache.at) / 60000)} 分钟前，全部有效）`)
          return buildList(cache.listing, cache.models, provider.models)
        }

        if (cache) {
          // 已有部分结论：先返回它，剩余的在后台补测，界面不等探测
          if (!inflight.has(fp)) {
            inflight.set(
              fp,
              refresh({ key, timeoutMs, fetchImpl, log })
                .catch((err) => log(`后台补测失败，继续用已有结论: ${err?.message ?? err}`))
                .finally(() => inflight.delete(fp)),
            )
          }
          log("结论不全或已过期，先返回已有结果并在后台补测")
          return buildList(cache.listing, cache.models, provider.models)
        }

        try {
          const data = await refresh({ key, timeoutMs, fetchImpl, log })
          return buildList(data.listing, data.models, provider.models)
        } catch (err) {
          // 钩子抛异常或返回异常列表都会让 novadesk 回退到原有列表，
          // 这里主动返回原列表，行为更可预期。
          log(`探测失败，保留原列表: ${err?.message ?? err}`)
          return provider.models
        }
      },
    },
  }
}

// 只给本地测试和 scripts 用。**不能写成具名导出**：novadesk 会把入口文件导出的
// 每一个函数都当插件调用一次（参数是插件输入，不是我们的形参），
// 具名导出 buildList 会被当插件调用成 buildList({}, {})，直接让插件加载失败。
// 插件说明里的原话是"测试需要的东西放在一个对象上，社区插件的做法是 export const _internal"。
export const _internal = { authKeyOf, readCache, fetchModelIds, modelEntry, ttlOf, buildList }

export default HcnsecProbePlugin
