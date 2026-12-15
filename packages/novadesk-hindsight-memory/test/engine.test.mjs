import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Engine } from "../lib/engine.mjs"

const INITIAL_ENV = {
  HINDSIGHT_API_LLM_PROVIDER: "openai",
  HINDSIGHT_API_LLM_BASE_URL: "https://relay.example/v1",
  HINDSIGHT_API_LLM_MODEL: "grok-4.6",
  HINDSIGHT_API_LLM_API_KEY: "sk-old",
  HINDSIGHT_API_LLM_TIMEOUT: "600",
  HINDSIGHT_API_EMBEDDINGS_OPENAI_MODEL: "BAAI/bge-m3",
}

const BRIDGE = {
  schema: 1,
  model: "workbuddy/deepseek-v4.1-flash",
  gateway: { url: "http://127.0.0.1:3425/v1", key: "mk-1" },
}

function harness(initialEnv = INITIAL_ENV) {
  const root = mkdtempSync(join(tmpdir(), "hindsight-memory-"))
  let envObj = { ...initialEnv }
  const applies = []
  const logs = []
  const deps = {
    inspect: async () => ({ Config: { Env: Object.entries(envObj).map(([k, v]) => `${k}=${v}`) } }),
    apply: async ({ envMap }) => {
      applies.push(envMap)
      envObj = { ...envMap }
      return { ok: true, backupName: "hindsight-bak-test", health: { apiVersion: "1.2.0" } }
    },
  }
  const engine = new Engine({
    bridgePath: join(root, "bridge.json"),
    statePath: join(root, "state.json"),
    backupDir: root,
    deps,
    log: (level, message) => logs.push(`${level}: ${message}`),
    pollMs: 1e9,
  })
  return {
    root,
    engine,
    applies,
    logs,
    env: () => envObj,
    writeBridge: (value) => writeFileSync(join(root, "bridge.json"), JSON.stringify(value)),
    clearBridge: () => rmSync(join(root, "bridge.json"), { force: true }),
    state: () => JSON.parse(readFileSync(join(root, "state.json"), "utf8")),
  }
}

describe("Engine 同步", () => {
  test("文件稳定一轮后才应用；应用后 env 全指向 novadesk，其它变量原样保留", async () => {
    const h = harness()
    h.writeBridge(BRIDGE)

    await h.engine.tick() // 第一次读到，等稳定
    expect(h.applies.length).toBe(0)

    await h.engine.tick()
    expect(h.applies.length).toBe(1)
    const env = h.env()
    expect(env.HINDSIGHT_API_LLM_MODEL).toBe("workbuddy/deepseek-v4.1-flash")
    expect(env.HINDSIGHT_API_LLM_BASE_URL).toBe("http://host.docker.internal:3425/v1")
    expect(env.HINDSIGHT_API_LLM_API_KEY).toBe("mk-1")
    expect(env.HINDSIGHT_API_REFLECT_LLM_MODEL).toBe("workbuddy/deepseek-v4.1-flash")
    expect(env.HINDSIGHT_API_LLM_TIMEOUT).toBe("600")
    expect(env.HINDSIGHT_API_EMBEDDINGS_OPENAI_MODEL).toBe("BAAI/bge-m3")

    await h.engine.tick()
    expect(h.applies.length).toBe(1) // 已经同步，不再重建
    expect(h.state().applied.model).toBe("workbuddy/deepseek-v4.1-flash")
    expect(h.state().applied.previous.HINDSIGHT_API_LLM_MODEL).toBe("grok-4.6")
    h.root && rmSync(h.root, { recursive: true, force: true })
  })

  test("断开（bridge 没了）恢复原 env，包括删掉新加的键", async () => {
    const h = harness()
    h.writeBridge(BRIDGE)
    await h.engine.tick()
    await h.engine.tick()
    expect(h.applies.length).toBe(1)

    h.clearBridge()
    await h.engine.tick() // 等稳定
    await h.engine.tick()
    expect(h.applies.length).toBe(2)
    expect(h.env().HINDSIGHT_API_LLM_MODEL).toBe("grok-4.6")
    expect(h.env().HINDSIGHT_API_REFLECT_LLM_MODEL).toBeUndefined()
    expect(h.state().applied).toBeNull()
    rmSync(h.root, { recursive: true, force: true })
  })

  test("容器 env 已经是 novadesk 的时候不重建容器", async () => {
    const already = {
      ...INITIAL_ENV,
      HINDSIGHT_API_LLM_PROVIDER: "openai",
      HINDSIGHT_API_LLM_BASE_URL: "http://host.docker.internal:3425/v1",
      HINDSIGHT_API_LLM_MODEL: "workbuddy/deepseek-v4.1-flash",
      HINDSIGHT_API_LLM_API_KEY: "mk-1",
      HINDSIGHT_API_REFLECT_LLM_PROVIDER: "openai",
      HINDSIGHT_API_REFLECT_LLM_BASE_URL: "http://host.docker.internal:3425/v1",
      HINDSIGHT_API_REFLECT_LLM_MODEL: "workbuddy/deepseek-v4.1-flash",
      HINDSIGHT_API_REFLECT_LLM_API_KEY: "mk-1",
      HINDSIGHT_API_RETAIN_LLM_PROVIDER: "openai",
      HINDSIGHT_API_RETAIN_LLM_BASE_URL: "http://host.docker.internal:3425/v1",
      HINDSIGHT_API_RETAIN_LLM_MODEL: "workbuddy/deepseek-v4.1-flash",
      HINDSIGHT_API_RETAIN_LLM_API_KEY: "mk-1",
      HINDSIGHT_API_CONSOLIDATION_LLM_PROVIDER: "openai",
      HINDSIGHT_API_CONSOLIDATION_LLM_BASE_URL: "http://host.docker.internal:3425/v1",
      HINDSIGHT_API_CONSOLIDATION_LLM_MODEL: "workbuddy/deepseek-v4.1-flash",
      HINDSIGHT_API_CONSOLIDATION_LLM_API_KEY: "mk-1",
      HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_PROVIDER: "openai",
      HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_BASE_URL: "http://host.docker.internal:3425/v1",
      HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_MODEL: "workbuddy/deepseek-v4.1-flash",
      HINDSIGHT_API_MENTAL_MODEL_REFRESH_LLM_API_KEY: "mk-1",
    }
    const h = harness(already)
    h.writeBridge(BRIDGE)
    await h.engine.tick()
    await h.engine.tick()
    expect(h.applies.length).toBe(0)
    expect(h.state().applied.changed).toBe(false)
    rmSync(h.root, { recursive: true, force: true })
  })

  test("重建失败时记录错误，不把状态标成已同步", async () => {
    const root = mkdtempSync(join(tmpdir(), "hindsight-memory-"))
    const engine = new Engine({
      bridgePath: join(root, "bridge.json"),
      statePath: join(root, "state.json"),
      backupDir: root,
      deps: {
        inspect: async () => ({ Config: { Env: ["HINDSIGHT_API_LLM_MODEL=grok-4.6"] } }),
        apply: async () => ({ ok: false, error: "docker run failed" }),
      },
      log: () => {},
      pollMs: 1e9,
    })
    writeFileSync(
      join(root, "bridge.json"),
      JSON.stringify({ schema: 1, model: "a/b", gateway: { url: "http://127.0.0.1:3425/v1", key: "k" } }),
    )
    await engine.tick()
    await engine.tick()
    const state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"))
    expect(state.applied).toBeNull()
    expect(state.lastError).toContain("docker run failed")
    rmSync(root, { recursive: true, force: true })
  })
})

describe("日志里的密钥", () => {
  test("dry-run 打印差异时把 API key 打码", async () => {
    const root = mkdtempSync(join(tmpdir(), "hindsight-memory-"))
    const logs = []
    const engine = new Engine({
      bridgePath: join(root, "bridge.json"),
      statePath: join(root, "state.json"),
      backupDir: root,
      dryRun: true,
      deps: { inspect: async () => ({ Config: { Env: ["HINDSIGHT_API_LLM_MODEL=grok-4.6", "HINDSIGHT_API_LLM_API_KEY=sk-old-secret"] } }) },
      log: (level, message) => logs.push(`${level}: ${message}`),
      pollMs: 1e9,
    })
    writeFileSync(
      join(root, "bridge.json"),
      JSON.stringify({ schema: 1, model: "a/b", gateway: { url: "http://127.0.0.1:3425/v1", key: "mk-secret" } }),
    )
    await engine.tick()
    await engine.tick()
    const joined = logs.join("\n")
    expect(joined).toContain("HINDSIGHT_API_LLM_MODEL")
    expect(joined).toContain("[dry-run]")
    expect(joined).not.toContain("sk-old-secret")
    expect(joined).not.toContain("mk-secret")
    rmSync(root, { recursive: true, force: true })
  })
})
