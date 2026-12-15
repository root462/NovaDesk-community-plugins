import assert from "node:assert/strict"
import test from "node:test"

import { agent, connect, modelEntry } from "../vela.agent.js"

const gateway = { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-vela-key" }

test("one provider, every model, Vela's response shape", () => {
  const { providers } = connect({
    gateway,
    model: { id: "codex/gpt-6.2-sol", name: "GPT-6.2-Sol", context: 500000, output: 128000, images: true, efforts: ["low", "medium", "high", "xhigh", "max", "ultra"] },
    models: [
      { id: "codex/gpt-6.2-sol", name: "GPT-6.2-Sol", context: 500000, output: 128000, images: true, efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000001" } },
      { id: "deepseek/deepseek-flash", name: "DeepSeek-V4.1-Flash", context: 1000000, output: 128000, images: false, efforts: ["none", "low", "high", "max"] },
    ],
  })
  const p = providers.novadesk
  assert.equal(p.api, "openai-responses")
  assert.equal(p.baseUrl, "http://127.0.0.1:3425/v1")
  assert.equal(p.apiKey, "novadesk-vela-key")
  assert.deepEqual(p.compat, { store: false })
  assert.deepEqual(p.models.map((m) => m.id), ["codex/gpt-6.2-sol", "deepseek/deepseek-flash"])

  const sol = p.models[0]
  assert.equal(sol.name, "GPT-6.2-Sol")
  assert.equal(sol.contextWindow, 500000)
  assert.equal(sol.maxTokens, 128000)
  assert.deepEqual(sol.input, ["text", "image"])
  assert.equal(sol.reasoning, true)
  assert.deepEqual(sol.thinkingLevelMap, { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" })
  assert.deepEqual(sol.cost, { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 0 })

  const flash = p.models[1]
  assert.equal(flash.reasoning, true)
  assert.equal(flash.thinkingLevelMap.off, "none")
  assert.deepEqual(flash.input, ["text"])
  assert.equal(flash.cost, undefined)
})

test("the wired model is listed even when novadesk hides it from the picker", () => {
  const { providers } = connect({
    gateway,
    model: { id: "codex/gpt-6.2-sol", name: "GPT-6.2-Sol", context: 500000, output: 128000, images: true, efforts: [] },
    models: [],
  })
  assert.deepEqual(providers.novadesk.models.map((m) => m.id), ["codex/gpt-6.2-sol"])
})

test("novadesk's thinking picker uses Vela's saved default", () => {
  const field = agent.settings.find((setting) => setting.key === "thinking")
  assert.equal(agent.config, "~/.vela/config.json")
  assert.equal(field.path, "thinkingLevel")
  assert.equal(field.type, "choice")
  assert.equal(field.default, "medium")
  assert.deepEqual(field.options.map((option) => option.value), ["off", "minimal", "low", "medium", "high", "xhigh", "max"])
  assert.ok(!agent.effort)
})

test("Vela appears in novadesk's Library with the files it reads", () => {
  assert.equal(agent.library.instructions, "~/.vela/AGENTS.md")
  assert.equal(agent.library.skills, "~/.vela/skills")
  // Vela's servers live in config.json, so the MCP file is that file, in
  // the mcpServers shape Vela reads and novadesk writes as Claude's
  assert.equal(agent.library.mcp, "~/.vela/config.json")
  assert.equal(agent.library.mcpFormat, "claude")
})

test("the MCP file is one of the formats novadesk can write for a plugin", () => {
  // agentplug.MCPFormats in novadesk; a format outside it keeps the plugin
  // from loading at all, so the name has to be one novadesk knows
  const formats = [
    "alma", "antigravity", "claude", "cline", "codex", "commandcode", "copilot",
    "crush", "cursor", "devin", "freehand", "gemini", "goose", "grok", "hermes", "kimi",
    "omp", "opencode", "zed",
  ]
  assert.ok(formats.includes(agent.library.mcpFormat))
  // the shape Vela parses: {mcpServers: {name: {command, args, env} | {url, headers}}}
  assert.match(agent.library.mcp, /\.json$/)
})

test("a model that does not reason has no thinking map", () => {
  const entry = modelEntry({ id: "x/y", name: "Y", context: 0, output: 0, images: false, efforts: [] })
  assert.equal(entry.reasoning, false)
  assert.equal(entry.thinkingLevelMap, undefined)
  assert.equal(entry.contextWindow, undefined)
  assert.equal(entry.maxTokens, undefined)
})
