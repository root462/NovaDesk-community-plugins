import { PATHS } from "./config.mjs"
import { CATALOG } from "./catalog.mjs"
import { request, responseData, sanitizeText, ticketOf } from "./http.mjs"

const OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible"
const EMBEDDING_TYPE = "TextEmbedding"
const PAGE = Object.freeze({ current: 1, pageSize: 100 })

export const FELL_BACK = Symbol.for("novadesk.fellBack")
export const FELL_BACK_WHY = Symbol.for("novadesk.fellBackWhy")

const STATIC_CATALOG = Object.fromEntries(
  Object.entries(CATALOG).map(([id, entry]) => [id, Object.freeze(entry)]),
)

let liveCatalog = null

function positiveInteger(value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : 0
}

function isEmbeddingOnly(types) {
  return types.length > 0 && types.every((type) => type === EMBEDDING_TYPE)
}

function modelEntry(row) {
  const apiId = String(row?.id ?? "").trim()
  if (!apiId) return null
  const types = Array.isArray(row?.types) ? row.types.map(String) : []
  if (isEmbeddingOnly(types)) return null
  const name = String(row?.name ?? "").trim()
  const model = String(row?.model ?? "").trim() || name || apiId
  const context = positiveInteger(row?.maxContextTokens)
  const output = positiveInteger(row?.maxTokens)
  const entry = {
    name: name || model,
    api: { id: apiId, npm: OPENAI_COMPATIBLE },
    capabilities: {
      reasoning: Number(row?.isReasonModel) === 1 || types.includes("Reasoning"),
      toolcall: false,
      input: { text: true, image: types.includes("Image"), video: types.includes("Video") },
      output: { text: true },
    },
  }
  if (context > 0 && output > 0) entry.limit = { context, output }
  const rate = Number(row?.cost)
  if (Number.isFinite(rate) && rate > 0) entry.rate = rate
  return { model, entry }
}

function byName(left, right) {
  if (left.entry.name === right.entry.name) return 0
  return left.entry.name < right.entry.name ? -1 : 1
}

function buildCatalog(rows) {
  const list = Array.isArray(rows) ? rows : Array.isArray(rows?.records) ? rows.records : []
  const described = list.map(modelEntry).filter(Boolean).sort(byName)
  const used = new Map()
  const models = {}
  for (const { model, entry } of described) {
    const seen = used.get(model) ?? 0
    used.set(model, seen + 1)
    const id = seen === 0 ? model : `${model}-${entry.api.id}`
    models[id] = { id, ...entry }
  }
  return models
}

function copyOf(models) {
  const copy = {}
  for (const [id, entry] of Object.entries(models)) copy[id] = structuredClone(entry)
  return copy
}

function sourceText() {
  return liveCatalog ? "上次实时目录" : "内置目录快照"
}

function withFallback(reason) {
  const models = copyOf(liveCatalog ?? STATIC_CATALOG)
  models[FELL_BACK] = true
  models[FELL_BACK_WHY] = `${reason}，使用${sourceText()}`
  return models
}

export async function listModels({ auth, signal } = {}) {
  if (!ticketOf(auth)) return withFallback("本次请求没有账号")
  try {
    const rows = await responseData(await request({ auth, path: PATHS.modelList, method: "POST", body: PAGE, signal }))
    const models = buildCatalog(rows)
    if (Object.keys(models).length === 0) return withFallback("实时模型目录为空")
    liveCatalog = models
    return copyOf(models)
  } catch (error) {
    if (error?.name === "AbortError") throw error
    return withFallback(`实时模型目录拉取失败（${sanitizeText(error?.message ?? error, 120)}）`)
  }
}

export const _internal = {
  clearCache() {
    liveCatalog = null
  },
}
