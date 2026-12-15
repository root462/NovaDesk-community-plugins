// Reading a base: which models it serves, and which endpoints answer.
//
// One pass over a base is a GET /models (the real read: it is what the
// model list comes from) and, when asked, a POST to each endpoint with a
// body that can't succeed — the answer tells whether the endpoint is
// there, not what a request costs. A scan is kept for ten minutes per
// base and key fingerprint, and asked once at a time.

import { PROBE_TIMEOUT, DEFAULT_TIMEOUT, fingerprint, errorOf, jsonOf, request } from "./http.mjs"

export const YES = "yes"
export const NO = "no"
export const UNKNOWN = "unknown"
export const TTL_MS = 10 * 60 * 1000

// ENDPOINTS are what a scan looks for. probe is the smallest body that
// reaches the endpoint's own validation, so a 400/422 says it is there.
export const ENDPOINTS = [
  { key: "models", label: "模型列表", method: "GET", path: "/models" },
  { key: "chat", label: "对话", method: "POST", path: "/chat/completions", probe: { messages: [{ role: "user", content: "ping" }], max_tokens: 1 } },
  { key: "responses", label: "Responses", method: "POST", path: "/responses", probe: { input: "ping", max_output_tokens: 1 } },
  { key: "embeddings", label: "向量", method: "POST", path: "/embeddings", probe: { input: "ping" } },
  { key: "rerank", label: "重排", method: "POST", path: "/rerank", probe: { query: "ping", documents: ["ping"] } },
  { key: "images", label: "图像", method: "POST", path: "/images/generations", probe: { prompt: "ping", n: 1 } },
  { key: "speech", label: "语音合成", method: "POST", path: "/audio/speech", probe: { input: "ping" } },
  { key: "transcriptions", label: "语音识别", method: "POST", path: "/audio/transcriptions", probe: { input: "ping" } },
  { key: "moderations", label: "内容审核", method: "POST", path: "/moderations", probe: { input: "ping" } },
]

const SYMBOL = { yes: "✓", no: "✗", unknown: "?" }

// stateOf reads an answer as "the endpoint is there". A request the
// endpoint itself refused (its validation, its rate limit, its key) is
// there; a path the service doesn't route is not.
export function stateOf(status) {
  if (status >= 200 && status < 300) return YES
  if ([400, 401, 403, 409, 413, 415, 422, 429].includes(status)) return YES
  if ([404, 405, 410, 501].includes(status)) return NO
  return UNKNOWN
}

// parseModels reads a model list however it comes: OpenAI's {data:[…]},
// a bare array, or another name for the list.
export function parseModels(json) {
  const list = Array.isArray(json)
    ? json
    : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.models)
        ? json.models
        : Array.isArray(json?.result)
          ? json.result
          : []
  const out = []
  const seen = new Set()
  for (const raw of list) {
    const model = readModel(raw)
    if (!model || seen.has(model.id)) continue
    seen.add(model.id)
    out.push(model)
  }
  return out
}

function firstNumber(raw, keys) {
  for (const key of keys) {
    const value = raw?.[key]
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value)
    if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim())
  }
  return 0
}

function readModel(raw) {
  if (typeof raw === "string") {
    const id = raw.trim()
    return id ? { id } : null
  }
  if (!raw || typeof raw !== "object") return null
  const id = String(raw.id ?? raw.model ?? raw.name ?? raw.slug ?? "").trim()
  if (!id) return null
  const modalities = [
    ...(Array.isArray(raw.modalities) ? raw.modalities : []),
    ...(Array.isArray(raw.input_modalities) ? raw.input_modalities : []),
    ...(Array.isArray(raw.architecture?.input_modalities) ? raw.architecture.input_modalities : []),
  ].map((m) => String(m).toLowerCase())
  return {
    id,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id,
    created: firstNumber(raw, ["created", "created_at"]),
    context: firstNumber(raw, ["context_length", "context_window", "max_context_length", "max_input_tokens", "input_token_limit"]),
    output: firstNumber(raw, ["max_output_tokens", "max_completion_tokens", "max_tokens", "output_token_limit"]),
    vision: raw.capabilities?.vision === true || modalities.includes("image") || raw.supports_vision === true,
    tools: raw.capabilities?.tools === true || raw.supports_tools === true || raw.tool_call === true,
    kind: typeof raw.type === "string" ? raw.type : typeof raw.task === "string" ? raw.task : "",
  }
}

// scanKey names one scan: a base and the key it was made with, so a key
// typed again doesn't read the last one's answer.
export function scanKey(baseURL, key) {
  return `${baseURL}\u0000${fingerprint(key)}`
}

const cache = new Map()
const inflight = new Map()

// clearScans forgets every scan (tests, and a base read afresh).
export function clearScans() {
  cache.clear()
  inflight.clear()
}

// scanBase reads a base, or gives the reading kept for it. deep adds the
// endpoint probes; a caller that gave up stops waiting, not the scan
// others may share.
export async function scanBase({ baseURL, key, signal, refresh = false, deep = true }) {
  const id = scanKey(baseURL, key)
  const kept = cache.get(id)
  if (!refresh && kept && Date.now() - kept.at < TTL_MS) return kept.record

  const running = inflight.get(id)
  if (running) return bounded(running, signal)

  const job = runScan({ baseURL, key, deep })
    .then((record) => {
      cache.set(id, { at: Date.now(), record })
      return record
    })
    .finally(() => inflight.delete(id))
  inflight.set(id, job)
  return bounded(job, signal)
}

function bounded(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("已取消"))
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new Error("已取消"))
    signal.addEventListener("abort", stop, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", stop)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener("abort", stop)
        reject(err)
      },
    )
  })
}

async function runScan({ baseURL, key, deep }) {
  const url = `${baseURL}/models`
  const res = await request(url, { method: "GET", key, timeout: DEFAULT_TIMEOUT })
  if (res.status < 200 || res.status >= 300) {
    if (res.status >= 300 && res.status < 400) {
      throw new Error("地址跳转到了登录页，请确认账户地址或 API Key")
    }
    throw errorOf(res.status, res.text, "读取模型列表")
  }
  const models = parseModels(jsonOf(res.text))

  const endpoints = { models: YES }
  for (const ep of ENDPOINTS) if (ep.key !== "models") endpoints[ep.key] = UNKNOWN
  if (deep) {
    const probes = ENDPOINTS.filter((ep) => ep.key !== "models")
    await mapLimit(probes, 3, async (ep) => {
      endpoints[ep.key] = await probeEndpoint(baseURL, ep, key)
    })
  }
  return { baseURL, at: Date.now(), models, endpoints, deep }
}

async function probeEndpoint(baseURL, endpoint, key) {
  try {
    const res = await request(`${baseURL}${endpoint.path}`, {
      method: endpoint.method,
      key,
      body: endpoint.probe,
      timeout: PROBE_TIMEOUT,
    })
    return stateOf(res.status)
  } catch {
    return UNKNOWN
  }
}

// mapLimit runs at most n of fn at once, keeping the order of results.
export async function mapLimit(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

// endpointsOf is "对话 ✓ · 向量 ✓ · 重排 ✗" over a reading.
export function endpointsOf(record, { skip = [] } = {}) {
  return ENDPOINTS.filter((ep) => ep.key !== "models" && !skip.includes(ep.key))
    .map((ep) => `${ep.label} ${SYMBOL[record.endpoints?.[ep.key]] ?? "?"}`)
    .join(" · ")
}

// scanMessage is what a scan says, one line, at most 300 characters (what
// novadesk shows for an action's answer).
export function scanMessage(record, account = "") {
  const head = account ? `${account}：` : ""
  const text = `${head}${record.models.length} 个模型 · ${endpointsOf(record)}`
  return [...text].slice(0, 300).join("")
}
