import { describe, expect, it } from "vitest";
import { agent, connect, astraviaModel } from "../src/index.js";

const gateway = {
  url: "http://127.0.0.1:3425",
  v1: "http://127.0.0.1:3425/v1",
  key: "mk-astravia",
};

describe("Astravia model connection", () => {
  it("writes into Astravia's models.json as a switch, without a model key", () => {
    expect(agent.config).toBe("~/.astravia/agent/models.json");
    expect(agent.format).toBe("json");
    expect(agent).not.toHaveProperty("model");
  });

  it("writes the whole NovaDesk provider, marked as owned by NovaDesk", () => {
    const result = connect({ gateway, models: [{ id: "codex/gpt-6.1-sol", name: "GPT 6.1 Sol" }] });

    expect(Object.keys(result)).toEqual(["providers.novadesk"]);
    expect(result["providers.novadesk"]).toMatchObject({
      source: "novadesk",
      baseUrl: "http://127.0.0.1:3425/v1",
      apiKey: "mk-astravia",
      api: "openai-completions",
      headers: { "User-Agent": "Astravia" },
      models: [{ id: "codex/gpt-6.1-sol", name: "GPT 6.1 Sol", input: ["text"], reasoning: false }],
    });
  });

  it("maps efforts, images, limits and per-token prices to Astravia's model fields", () => {
    expect(
      astraviaModel({
        id: "claude/claude-opus-5-5",
        context: 200000,
        output: 400000,
        images: true,
        efforts: ["none", "low", "high", "max"],
        pricing: { prompt: "0.000005", completion: "0.000025", input_cache_read: "0.0000005" },
      }),
    ).toEqual({
      id: "claude/claude-opus-5-5",
      name: "claude/claude-opus-5-5",
      input: ["text", "image"],
      reasoning: true,
      reasoningLevels: ["low", "high", "max"],
      contextWindow: 200000,
      maxTokens: 200000,
      cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 0 },
    });
  });

  it("offers routing groups as models, without duplicating ids already listed", () => {
    const result = connect({
      gateway,
      models: [{ id: "auto/auto" }],
      decisionModels: [
        { id: "auto/auto", group: true },
        { id: "auto/glm-5.4", name: "GLM 5.4 group", group: true },
        { id: "deepseek/deepseek-v4", name: "Decision model" },
      ],
    });
    expect(result["providers.novadesk"].models.map((model) => model.id)).toEqual([
      "auto/auto",
      "auto/glm-5.4",
    ]);
  });

  it("survives the call NovaDesk makes while loading the plugin, which has no model list", () => {
    expect(() => connect({ gateway })).not.toThrow();
    expect(connect({ gateway })["providers.novadesk"].models).toEqual([]);
    expect(() => connect()).not.toThrow();
  });
});
