import { describe, expect, test } from "bun:test"
import {
  capturePrevious,
  desiredEnv,
  diffEnv,
  envToObject,
  LLM_ROLE_IDS,
  mergeEnv,
  restorePlan,
} from "../lib/roles.mjs"

const GW = "http://host.docker.internal:3425/v1"
const KEY = "mk-1"

describe("desiredEnv", () => {
  test("默认把选的模型写到 5 个对话角色，全都指向 novadesk 网关", () => {
    const { sets } = desiredEnv({ model: "workbuddy/deepseek-v4.1-flash", gatewayUrl: GW, gatewayKey: KEY })
    expect(Object.keys(sets).length).toBe(LLM_ROLE_IDS.length * 4)
    expect(sets.HINDSIGHT_API_LLM_PROVIDER).toBe("openai")
    expect(sets.HINDSIGHT_API_LLM_BASE_URL).toBe(GW)
    expect(sets.HINDSIGHT_API_LLM_MODEL).toBe("workbuddy/deepseek-v4.1-flash")
    expect(sets.HINDSIGHT_API_LLM_API_KEY).toBe(KEY)
    expect(sets.HINDSIGHT_API_REFLECT_LLM_MODEL).toBe("workbuddy/deepseek-v4.1-flash")
    expect(sets.HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_BASE_URL).toBe(GW)
    expect(sets.HINDSIGHT_API_EMBEDDINGS_OPENAI_MODEL).toBeUndefined()
  })

  test("插件选项可以给单个角色换模型", () => {
    const { sets } = desiredEnv({
      model: "workbuddy/deepseek-v4.1-flash",
      gatewayUrl: GW,
      gatewayKey: KEY,
      options: { roles: { reflect: "deepseek/deepseek-chat", consolidation: "group/develop" } },
    })
    expect(sets.HINDSIGHT_API_REFLECT_LLM_MODEL).toBe("deepseek/deepseek-chat")
    expect(sets.HINDSIGHT_API_CONSOLIDATION_LLM_MODEL).toBe("group/develop")
    expect(sets.HINDSIGHT_API_RETAIN_LLM_MODEL).toBe("workbuddy/deepseek-v4.1-flash")
  })

  test("嵌入 / 重排只在插件选项里明确给了才动", () => {
    const { sets } = desiredEnv({
      model: "a/b",
      gatewayUrl: GW,
      gatewayKey: KEY,
      options: {
        embeddings: { base: "https://api.siliconflow.cn/v1", model: "BAAI/bge-m3", key: "sk-e" },
        reranker: { base: "https://api.siliconflow.cn/v1", model: "BAAI/bge-reranker-v2-m3" },
      },
    })
    expect(sets.HINDSIGHT_API_EMBEDDINGS_PROVIDER).toBe("openai")
    expect(sets.HINDSIGHT_API_EMBEDDINGS_OPENAI_MODEL).toBe("BAAI/bge-m3")
    expect(sets.HINDSIGHT_API_RERANKER_PROVIDER).toBe("siliconflow")
    expect(sets.HINDSIGHT_API_RERANKER_SILICONFLOW_MODEL).toBe("BAAI/bge-reranker-v2-m3")
  })

  test("缺模型或网关时不出方案", () => {
    expect(desiredEnv({ model: "", gatewayUrl: GW, gatewayKey: KEY }).sets).toEqual({})
    expect(desiredEnv({ model: "a/b", gatewayUrl: "", gatewayKey: KEY }).sets).toEqual({})
  })
})

describe("diff / merge / restore", () => {
  const current = envToObject([
    "HINDSIGHT_API_LLM_PROVIDER=openai",
    "HINDSIGHT_API_LLM_BASE_URL=https://relay.example/v1",
    "HINDSIGHT_API_LLM_MODEL=grok-4.6",
    "HINDSIGHT_API_LLM_API_KEY=sk-old",
    "HINDSIGHT_API_LLM_TIMEOUT=600",
  ])
  const { sets } = desiredEnv({ model: "a/b", gatewayUrl: GW, gatewayKey: KEY })

  test("只列出真正变化的键", () => {
    const changes = diffEnv(current, sets)
    const keys = changes.map((c) => c.key)
    expect(keys).toContain("HINDSIGHT_API_LLM_MODEL")
    expect(keys).toContain("HINDSIGHT_API_LLM_BASE_URL")
    expect(keys).toContain("HINDSIGHT_API_REFLECT_LLM_MODEL")
    expect(keys).not.toContain("HINDSIGHT_API_LLM_TIMEOUT")
  })

  test("合并后其它 env 原样保留", () => {
    const next = mergeEnv(current, sets)
    expect(next.HINDSIGHT_API_LLM_TIMEOUT).toBe("600")
    expect(next.HINDSIGHT_API_LLM_MODEL).toBe("a/b")
  })

  test("原值快照能区分「原本就有」和「原本没有」", () => {
    const previous = capturePrevious(current, sets)
    expect(previous.HINDSIGHT_API_LLM_MODEL).toBe("grok-4.6")
    expect(previous.HINDSIGHT_API_REFLECT_LLM_MODEL).toBeNull()
  })

  test("断开时原有键写回、新加的键删掉", () => {
    const previous = capturePrevious(current, sets)
    const applied = mergeEnv(current, sets)
    const { sets: back, deletions } = restorePlan(applied, previous)
    expect(back.HINDSIGHT_API_LLM_MODEL).toBe("grok-4.6")
    expect(back.HINDSIGHT_API_LLM_BASE_URL).toBe("https://relay.example/v1")
    expect(deletions).toContain("HINDSIGHT_API_REFLECT_LLM_MODEL")
    const restored = mergeEnv(applied, back, deletions)
    expect(restored).toEqual(current)
  })
})
