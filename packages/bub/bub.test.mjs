import { expect, test } from "bun:test"
import { agent, connect } from "./bub.agent.js"

const input = {
  gateway: { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-bub" },
  model: { id: "deepseek/deepseek-flash", name: "DeepSeek Flash" },
  models: [],
  agent: { id: "bub", config: "/home/u/.bub/config.yml" },
}

test("says where Bub keeps its model", () => {
  expect(agent).toMatchObject({ id: "bub", config: "~/.bub/config.yml", model: "model", prefix: "novadesk:" })
})

test("adds novadesk as a provider of Bub's own, with Bub's own key", () => {
  expect(connect(input)["providers.novadesk"]).toEqual({
    type: "openai",
    api_base: "http://127.0.0.1:3425/v1",
    api_key: "novadesk-bub",
  })
})

test("writes the provider whole, so putting it back never leaves one without a type", () => {
  const out = connect(input)
  expect(Object.keys(out)).toContain("providers.novadesk")
  expect(out["providers.novadesk"].type).toBe("openai")
})

test("names each field of the provider too, for novadesk to tell one changed by hand", () => {
  const out = connect(input)
  for (const [key, value] of Object.entries(out["providers.novadesk"])) expect(out[`providers.novadesk.${key}`]).toBe(value)
  expect(Object.keys(out)).toHaveLength(4)
})

test("leaves the model and the user's other providers to novadesk", () => {
  const keys = Object.keys(connect(input))
  expect(keys).not.toContain("model")
  expect(keys.every((k) => k === "providers.novadesk" || k.startsWith("providers.novadesk."))).toBe(true)
})

test("says in the notice and in both halves of the README which Bub it needs and how to update", async () => {
  const readme = await Bun.file(new URL("./README.md", import.meta.url)).text()
  const [en, zh] = readme.split("\n## 中文\n")
  expect(zh).toBeDefined()
  for (const text of [agent.notice, en, zh]) {
    expect(text).toContain("0.5.1")
    expect(text).toContain("uv tool install --reinstall bub")
  }
  for (const text of [en, zh]) expect(text).toContain("bubbuild/bub#343")
})

test("leads with the English README, the Chinese one below it", async () => {
  const readme = await Bun.file(new URL("./README.md", import.meta.url)).text()
  const [en, zh] = readme.split("\n## 中文\n")
  expect(en.replace("(中文说明在下面。)", "")).not.toMatch(/[\u4e00-\u9fff]/)
  expect(zh).toMatch(/[\u4e00-\u9fff]/)
})
