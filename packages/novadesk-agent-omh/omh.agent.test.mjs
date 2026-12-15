import { expect, test } from "bun:test"
import { agent, connect } from "./omh.agent.mjs"
import { agent as posixAgent, connect as posixConnect } from "./posix/omh.agent.mjs"

const input = () => ({
  gateway: { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "gateway-key-1" },
  model: { id: "mistral/deepseek-v4-1-flash-1017", name: "DeepSeek V4.1 Flash 1017" },
  models: [
    { id: "mistral/deepseek-v4-1-flash-1017", name: "DeepSeek V4.1 Flash 1017" },
    { id: "codex/gpt-6.2-sol", name: "GPT-6.2-Sol" },
    { id: "mistral/deepseek-v4-1-flash-1017", name: "duplicate" },
  ],
})

test("is an agent plugin with a model picker, not a provider or a Library entry", () => {
  expect(agent.id).toBe("omh")
  expect(agent.name).toBe("OH-MY-HERMES")
  expect(agent.bin).toBe("omh")
  expect(agent.model).toBe("model.default")
  expect(agent.format).toBe("yaml")
  expect(agent.config).toBe("~/AppData/Local/hermes/config.yaml")
  expect(agent.aliases).toEqual(["oh-my-hermes", "omher"])
  expect(agent.notice).toContain("restart")
  expect(agent.library).toBeUndefined()
  expect(agent.launch).toBeUndefined()
  expect(agent.effort).toBeUndefined()
})

test("connect writes a provider entry and leaves the user's own model keys alone", () => {
  const out = connect(input())
  expect(out["model.provider"]).toBe("omh")
  expect(out).not.toHaveProperty("model.default")
  expect(out).not.toHaveProperty("model.base_url")
  expect(out).not.toHaveProperty("model.api_key")
  expect(out["providers.omh"]).toEqual({
    name: "NovaDesk",
    base_url: "http://127.0.0.1:3425/v1",
    api_key: "gateway-key-1",
    api_mode: "chat_completions",
    extra_headers: { "User-Agent": "hermes-agent" },
    models: ["mistral/deepseek-v4-1-flash-1017", "codex/gpt-6.2-sol"],
  })
})

test("the picked model is in the provider's list even when the catalog is not given", () => {
  const out = connect({ gateway: { v1: "http://127.0.0.1:3425/v1", key: "k" }, model: { id: "test/model" } })
  expect(out["providers.omh"].models).toEqual(["test/model"])
  expect(out["providers.omh"].base_url).toBe("http://127.0.0.1:3425/v1")
  expect(out["providers.omh"].api_key).toBe("k")
})

test("connect does not modify its input", () => {
  const given = input()
  const before = JSON.stringify(given)
  connect(given)
  expect(JSON.stringify(given)).toBe(before)
})

test("the keys connect returns are JSON values novadesk can write into YAML", () => {
  const out = connect(input())
  expect(JSON.parse(JSON.stringify(out))).toEqual(out)
  for (const key of Object.keys(out)) expect(key).toMatch(/^[A-Za-z0-9_.-]+$/)
})

test("the macOS and Linux copy differs only in the config path", () => {
  expect(posixAgent).toEqual({ ...agent, config: "~/.hermes/config.yaml", wsl: true })
  expect(posixConnect(input())).toEqual(connect(input()))
})
