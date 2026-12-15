import { expect, test } from "bun:test"
import { agent, connect } from "./wave.agent.js"

test("says where Wave keeps its model", () => {
  expect(agent).toMatchObject({
    id: "wave",
    config: "~/.config/waveterm/waveai.json",
    model: "novadesk.ai:model",
    prefix: "",
  })
})

test("shows Wave's own icon, as the package gives it", async () => {
  const pkg = await Bun.file(new URL("./package.json", import.meta.url)).json()
  expect(agent.icon).toBe("https://github.com/wavetermdev.png")
  expect(pkg.novadesk.icon).toBe(agent.icon)
})

test("writes the whole novadesk mode, and nothing else", () => {
  const out = connect({
    gateway: { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-wave" },
    model: { id: "v2ex/glm-5.3-flash", name: "GLM-5.3-Flash", images: false },
    models: [],
    agent: { id: "wave", config: "/Users/u/.config/waveterm/waveai.json" },
  })
  // a single "novadesk" object, so switching off removes the mode entirely
  expect(Object.keys(out)).toEqual(["novadesk"])
  expect(out.novadesk).toEqual({
    "display:name": "NovaDesk · GLM-5.3-Flash",
    "display:order": 1,
    "display:icon": "crow",
    "ai:model": "v2ex/glm-5.3-flash",
    "ai:endpoint": "http://127.0.0.1:3425/v1/chat/completions",
    "ai:apitype": "openai-chat",
    "ai:apitoken": "novadesk-wave",
    "ai:capabilities": ["tools"],
  })
})

test("declares images and a thinking level when the model offers them", () => {
  const out = connect({
    gateway: { v1: "http://127.0.0.1:3425/v1", key: "novadesk-wave" },
    model: { id: "zhipu/glm-5.3-flash", images: true, efforts: ["low", "medium", "high"] },
  })
  expect(out.novadesk["ai:capabilities"]).toEqual(["tools", "images"])
  expect(out.novadesk["ai:thinkinglevel"]).toBe("medium")
})

test("tolerates being called without a model", () => {
  const out = connect({ gateway: { v1: "http://127.0.0.1:3425/v1", key: "novadesk-wave" } })
  expect(out.novadesk["display:name"]).toBe("NovaDesk")
  expect(out.novadesk["ai:endpoint"]).toBe("http://127.0.0.1:3425/v1/chat/completions")
  expect(out.novadesk["ai:thinkinglevel"]).toBeUndefined()
})
