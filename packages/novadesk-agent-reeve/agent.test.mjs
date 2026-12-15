import { describe, expect, it } from "bun:test"
import { agent, connect, own } from "./agent.js"

describe("novadesk-agent-reeve", () => {
  it("exports valid NovaDesk agent metadata", async () => {
    const pkg = await Bun.file(new URL("./package.json", import.meta.url)).json()
    const expectedIcon = "https://raw.githubusercontent.com/MokitaStark/reeve-releases/main/assets/logo/reeve-mark-512.png"
    expect(agent.id).toBe("reeve")
    expect(agent.name).toBe("Reeve")
    expect(agent.config).toBe("~/.config/reeve/models.json")
    expect(agent.format).toBe("json")
    expect(agent.model).toBe("defaultModel")
    expect(agent.merge).toEqual(["models"])
    expect(agent.ua).toContain("reeve")
    expect(agent.icon).toBe(expectedIcon)
    expect(pkg.novadesk.icon).toBe(expectedIcon)
  })

  it("extracts Reeve own models from local models.json", () => {
    const list = own({
      config: {
        models: {
          "local-1": { id: "local-1", model: "gpt-4.1-mini", vendor: "openai", source: "reeve" },
          "novadesk-1": { id: "novadesk-1", name: "Claude" },
        },
      },
    })
    expect(list).toEqual([{ value: "local-1", model: "gpt-4.1-mini", direct: "openai" }])
  })

  it("maps gateway credentials, models, limits, and pricing (including cache) in connect()", () => {
    const result = connect({
      gateway: {
        url: "http://127.0.0.1:3425",
        v1: "http://127.0.0.1:3425/v1",
        key: "novadesk-agent-reeve-secret",
      },
      models: [
        {
          id: "anthropic/claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          context: 200000,
          output: 16384,
          pricing: {
            prompt: "0.000003",
            completion: "0.000015",
            input_cache_read: "0.0000003",
            input_cache_write: "0.00000375",
          },
        },
        {
          id: "google/gemini-2.5-pro",
          context: 1000000,
          output: 500000, // 满足最新版 Reeve 1,000,000 输出上限，不截断
        },
        {
          id: "default/fallback-limits",
        },
        {
          id: "openai/gpt-5",
          context: 4000,
          output: 8000, // 超过 contextWindow，应自动收敛
        },
        {
          id: "__proto__",
        },
        {
          id: "constructor",
        },
        {
          id: "",
        },
      ],
    })

    expect(result.gateway).toEqual({
      baseUrl: "http://127.0.0.1:3425/v1",
      apiKey: "novadesk-agent-reeve-secret",
    })
    expect("gateway.baseUrl" in result).toBe(false)
    expect("gateway.apiKey" in result).toBe(false)
    expect(Object.keys(result.models)).toEqual([
      "anthropic/claude-sonnet-4-6",
      "google/gemini-2.5-pro",
      "default/fallback-limits",
      "openai/gpt-5",
    ])

    expect(result.models["anthropic/claude-sonnet-4-6"]).toEqual({
      id: "anthropic/claude-sonnet-4-6",
      name: "Claude Sonnet 4.6",
      provider: "openai-compatible",
      contextWindow: 200000,
      maxOutputTokens: 16384,
      inputPrice: 3,
      outputPrice: 15,
      cacheReadPrice: 0.3,
      cacheWritePrice: 3.75,
    })

    expect(result.models["google/gemini-2.5-pro"]).toEqual({
      id: "google/gemini-2.5-pro",
      name: "google/gemini-2.5-pro",
      provider: "openai-compatible",
      contextWindow: 1000000,
      maxOutputTokens: 500000,
    })

    expect(result.models["default/fallback-limits"]).toEqual({
      id: "default/fallback-limits",
      name: "default/fallback-limits",
      provider: "openai-compatible",
      contextWindow: 256000,
      maxOutputTokens: 128000,
    })

    expect(result.models["openai/gpt-5"]).toEqual({
      id: "openai/gpt-5",
      name: "openai/gpt-5",
      provider: "openai-compatible",
      contextWindow: 4000,
      maxOutputTokens: 2000,
    })
  })

  it("rejects invalid gateway.v1 URLs", () => {
    expect(() => connect({ gateway: { v1: "not-a-url", key: "k" } })).toThrow()
    expect(() => connect({ gateway: { v1: "ftp://127.0.0.1:3425/v1", key: "k" } })).toThrow()
  })
})
