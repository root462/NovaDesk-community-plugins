// hindsight 7 个模型角色 ↔ 容器环境变量，以及「novadesk 模型选择 → env」的换算。
// env 名逐条来自镜像里的 hindsight_api/config.py（0.1.3717 / API 1.2.0）。
//
// 这些变量只在容器启动时读，没有运行时重载，所以同步 = 用新 env 重建容器。

export const ROLES = [
  {
    id: "llm",
    label: "默认 LLM",
    kind: "llm",
    env: {
      provider: "HINDSIGHT_API_LLM_PROVIDER",
      base: "HINDSIGHT_API_LLM_BASE_URL",
      model: "HINDSIGHT_API_LLM_MODEL",
      key: "HINDSIGHT_API_LLM_API_KEY",
    },
  },
  {
    id: "retain",
    label: "抽取 retain",
    kind: "llm",
    env: {
      provider: "HINDSIGHT_API_RETAIN_LLM_PROVIDER",
      base: "HINDSIGHT_API_RETAIN_LLM_BASE_URL",
      model: "HINDSIGHT_API_RETAIN_LLM_MODEL",
      key: "HINDSIGHT_API_RETAIN_LLM_API_KEY",
    },
  },
  {
    id: "reflect",
    label: "反思 reflect",
    kind: "llm",
    env: {
      provider: "HINDSIGHT_API_REFLECT_LLM_PROVIDER",
      base: "HINDSIGHT_API_REFLECT_LLM_BASE_URL",
      model: "HINDSIGHT_API_REFLECT_LLM_MODEL",
      key: "HINDSIGHT_API_REFLECT_LLM_API_KEY",
    },
  },
  {
    id: "consolidation",
    label: "归并 consolidation",
    kind: "llm",
    env: {
      provider: "HINDSIGHT_API_CONSOLIDATION_LLM_PROVIDER",
      base: "HINDSIGHT_API_CONSOLIDATION_LLM_BASE_URL",
      model: "HINDSIGHT_API_CONSOLIDATION_LLM_MODEL",
      key: "HINDSIGHT_API_CONSOLIDATION_LLM_API_KEY",
    },
  },
  {
    id: "mental_model_refresh",
    label: "知识页刷新",
    kind: "llm",
    env: {
      provider: "HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_PROVIDER",
      base: "HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_BASE_URL",
      model: "HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_MODEL",
      key: "HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_API_KEY",
    },
  },
  {
    id: "embeddings",
    label: "嵌入 embeddings",
    kind: "embedding",
    env: {
      provider: "HINDSIGHT_API_EMBEDDINGS_PROVIDER",
      base: "HINDSIGHT_API_EMBEDDINGS_OPENAI_BASE_URL",
      model: "HINDSIGHT_API_EMBEDDINGS_OPENAI_MODEL",
      key: "HINDSIGHT_API_EMBEDDINGS_OPENAI_API_KEY",
    },
    providerValue: "openai",
  },
  {
    id: "reranker",
    label: "重排 reranker",
    kind: "rerank",
    env: {
      provider: "HINDSIGHT_API_RERANKER_PROVIDER",
      base: "HINDSIGHT_API_RERANKER_SILICONFLOW_BASE_URL",
      model: "HINDSIGHT_API_RERANKER_SILICONFLOW_MODEL",
      key: "HINDSIGHT_API_RERANKER_SILICONFLOW_API_KEY",
    },
    providerValue: "siliconflow",
  },
]

export const LLM_ROLE_IDS = ROLES.filter((r) => r.kind === "llm").map((r) => r.id)

export const ROLE_BY_ID = new Map(ROLES.map((r) => [r.id, r]))

export function envToObject(envList = []) {
  const map = {}
  for (const line of envList) {
    const at = String(line).indexOf("=")
    if (at <= 0) continue
    map[String(line).slice(0, at)] = String(line).slice(at + 1)
  }
  return map
}

/**
 * novadesk 的模型选择 → hindsight 要写的 env。
 * @param {object} input
 * @param {string} input.model      Agents 页选中的 novadesk 模型（provider/model）
 * @param {string} input.gatewayUrl 容器里能访问的 novadesk 网关地址（.../v1）
 * @param {string} input.gatewayKey 这个 Agent 自己的网关 key
 * @param {object} input.options    插件选项（roles / embeddings / reranker 覆盖）
 */
export function desiredEnv({ model = "", gatewayUrl = "", gatewayKey = "", options = {} } = {}) {
  const sets = {}
  const notes = []
  if (!model) return { sets, notes: ["没有 novadesk 模型"] }
  if (!gatewayUrl) return { sets, notes: ["没有 novadesk 网关地址"] }

  const roles = options?.roles && typeof options.roles === "object" ? options.roles : {}
  for (const roleId of LLM_ROLE_IDS) {
    const role = ROLE_BY_ID.get(roleId)
    const chosen = typeof roles[roleId] === "string" && roles[roleId].trim() ? roles[roleId].trim() : model
    sets[role.env.provider] = "openai"
    sets[role.env.base] = gatewayUrl
    sets[role.env.model] = chosen
    sets[role.env.key] = gatewayKey
  }
  for (const roleId of Object.keys(roles)) {
    if (!ROLE_BY_ID.has(roleId)) notes.push(`插件选项里忽略未知角色：${roleId}`)
  }

  // 嵌入 / 重排 novadesk 不暴露对应模型，默认不动；要改就在插件选项里写明端点。
  const vectorRoles = [
    ["embeddings", options?.embeddings],
    ["reranker", options?.reranker],
  ]
  for (const [roleId, override] of vectorRoles) {
    if (!override || typeof override !== "object") continue
    const role = ROLE_BY_ID.get(roleId)
    if (override.base) sets[role.env.base] = String(override.base).trim()
    if (override.model) sets[role.env.model] = String(override.model).trim()
    if (override.key) sets[role.env.key] = String(override.key)
    if (override.provider) sets[role.env.provider] = String(override.provider)
    else sets[role.env.provider] = role.providerValue
  }
  return { sets, notes }
}

/** 日志里不出现明文密钥。 */
export function maskValue(key, value) {
  if (value === null || value === undefined) return value
  return /API_KEY$/.test(key) ? (String(value) === "" ? "" : "***") : value
}

/** 当前 env 与目标 env 的差异（只比较目标里出现的键）。 */
export function diffEnv(currentEnv, sets) {
  const changes = []
  for (const [key, value] of Object.entries(sets)) {
    const from = currentEnv[key]
    if (from === value) continue
    changes.push({ key, from: from ?? null, to: value })
  }
  return changes
}

/** 合并出完整 env（删除用 undefined 表示）。 */
export function mergeEnv(currentEnv, sets, deletions = []) {
  const next = { ...currentEnv }
  for (const [key, value] of Object.entries(sets)) next[key] = value
  for (const key of deletions) delete next[key]
  return next
}

/** 应用前记下"原值"，断开时用它恢复；原本不存在的键记 null。 */
export function capturePrevious(currentEnv, sets) {
  const previous = {}
  for (const key of Object.keys(sets)) {
    previous[key] = currentEnv[key] ?? null
  }
  return previous
}

/** 断开时：把 previous 里 null 的键删掉，其它写回。 */
export function restorePlan(currentEnv, previous) {
  const sets = {}
  const deletions = []
  for (const [key, value] of Object.entries(previous || {})) {
    if (value === null) {
      if (key in currentEnv) deletions.push(key)
    } else {
      sets[key] = value
    }
  }
  return { sets, deletions }
}
