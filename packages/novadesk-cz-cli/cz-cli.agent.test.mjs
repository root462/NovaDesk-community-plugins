import { expect, test } from "bun:test"
import { agent, connect } from "./cz-cli.agent.js"

const gateway = { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-cz-cli" }

test("says where cz-cli keeps its providers and its model", () => {
  expect(agent).toMatchObject({
    id: "cz-cli",
    bin: "cz-cli",
    config: "~/.clickzetta/llm.json",
    format: "json",
    model: "model",
    prefix: "novadesk/",
    effort: true,
  })
})

test("the package's novadesk.agent names this module", async () => {
  const pkg = await Bun.file(new URL("./package.json", import.meta.url)).json()
  expect(pkg.novadesk.agent).toBe("./cz-cli.agent.js")
  expect(pkg.name).toBe("novadesk-cz-cli")
  expect(pkg.type).toBe("module")
})

test("points cz-cli's novadesk provider at the gateway, with its own key", () => {
  const out = connect({ gateway, models: [] })
  expect(out).toEqual({
    "provider.novadesk": {
      name: "novadesk",
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL: "http://127.0.0.1:3425/v1", apiKey: "novadesk-cz-cli" },
      models: {},
    },
  })
})

test("lists every model under the id cz-cli asks for", () => {
  const out = connect({
    gateway,
    models: [
      { id: "deepseek/deepseek-chat", name: "DeepSeek Chat", context: 128000, output: 8192, images: false, efforts: ["low", "high"] },
      { id: "group/fast", name: "Fast", context: 0, output: 0, images: true, efforts: [] },
      { id: "openai/gpt-5", name: "", context: 400000, output: 0, images: false, efforts: [] },
    ],
  })
  expect(Object.keys(out["provider.novadesk"].models)).toEqual([
    "deepseek/deepseek-chat",
    "group/fast",
    "openai/gpt-5",
  ])
  expect(out["provider.novadesk"].models["deepseek/deepseek-chat"]).toEqual({
    name: "DeepSeek Chat",
    tool_call: true,
    reasoning: true,
    attachment: false,
    modalities: { input: ["text"], output: ["text"] },
    limit: { context: 128000, output: 8192 },
  })
})

test("a model that sees images says so, and one with no name goes by its id", () => {
  const out = connect({
    gateway,
    models: [{ id: "claude/opus", name: "", context: 200000, output: 64000, images: true, efforts: [] }],
  })
  expect(out["provider.novadesk"].models["claude/opus"]).toMatchObject({
    name: "claude/opus",
    reasoning: false,
    attachment: true,
    modalities: { input: ["text", "image"], output: ["text"] },
  })
})

// cz-cli's ConfigProviderV1.Model has limit {context, output} with both
// required whenever it is there: one half known is no limit at all.
test("leaves the limit out unless both sizes are known", () => {
  const out = connect({
    gateway,
    models: [
      { id: "a/half", context: 128000, output: 0, efforts: [] },
      { id: "b/none", context: 0, output: 0, efforts: [] },
    ],
  })
  expect(out["provider.novadesk"].models["a/half"].limit).toBeUndefined()
  expect(out["provider.novadesk"].models["b/none"].limit).toBeUndefined()
})

// novadesk's catalog marks thinking by the reasoning levels a model offers, the
// only thing it sends that cz-cli's own `reasoning` flag can come from.
test("says a model thinks when novadesk lists levels for it", () => {
  const out = connect({
    gateway,
    models: [
      { id: "thinker", efforts: ["minimal", "medium"] },
      { id: "plain", efforts: [] },
    ],
  })
  expect(out["provider.novadesk"].models.thinker.reasoning).toBe(true)
  expect(out["provider.novadesk"].models.plain.reasoning).toBe(false)
})

// cz-cli keys models by id: a catalog entry without one is no entry at all.
test("skips a model with no id", () => {
  const out = connect({
    gateway,
    models: [{ id: "kept", efforts: [] }, { name: "nameless", efforts: [] }],
  })
  expect(Object.keys(out["provider.novadesk"].models)).toEqual(["kept"])
})

// NovaDesk takes an agent's icon as a data:image URI or an https URL; this one
// is the 云栖 symbol inlined, with its <title> left out.
test("gives the agent an inline SVG icon without a title", () => {
  expect(agent.icon.startsWith("data:image/svg+xml;base64,")).toBe(true)
  const svg = Buffer.from(agent.icon.split(",", 2)[1], "base64").toString("utf8")
  expect(svg).toContain("<svg")
  expect(svg).not.toContain("<title")
})
