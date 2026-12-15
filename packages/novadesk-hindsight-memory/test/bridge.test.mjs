import { describe, expect, test } from "bun:test"
import { containerGatewayUrl, parseBridge, validateBridge } from "../lib/bridge.mjs"

describe("parseBridge", () => {
  test("读 novadesk 写的嵌套形态", () => {
    const bridge = parseBridge({
      schema: 1,
      model: "workbuddy/deepseek-v4.1-flash",
      gateway: { url: "http://127.0.0.1:3425/v1", key: "mk-1" },
    })
    expect(bridge).toMatchObject({
      schema: 1,
      model: "workbuddy/deepseek-v4.1-flash",
      gatewayUrl: "http://127.0.0.1:3425/v1",
      gatewayKey: "mk-1",
    })
  })

  test("兼容点号键与 models 列表", () => {
    const bridge = parseBridge({
      schema: 1,
      "gateway.url": "http://127.0.0.1:3425/v1/",
      "gateway.key": "mk-2",
      models: [{ id: "deepseek/deepseek-chat", name: "DeepSeek" }],
    })
    expect(bridge.model).toBe("deepseek/deepseek-chat")
    expect(bridge.gatewayUrl).toBe("http://127.0.0.1:3425/v1")
    expect(bridge.gatewayKey).toBe("mk-2")
  })

  test("空文件 / 非对象 → null", () => {
    expect(parseBridge(null)).toBeNull()
    expect(parseBridge([])).toBeNull()
    expect(parseBridge("x")).toBeNull()
  })
})

describe("validateBridge", () => {
  test("缺模型、缺网关、非法协议都要拒绝", () => {
    expect(validateBridge(null)).toBeTruthy()
    expect(validateBridge({ model: "", gatewayUrl: "http://x", gatewayKey: "k" })).toContain("选模型")
    expect(validateBridge({ model: "a/b", gatewayUrl: "", gatewayKey: "k" })).toContain("网关地址")
    expect(validateBridge({ model: "a/b", gatewayUrl: "ftp://x", gatewayKey: "k" })).toContain("http")
    expect(validateBridge({ model: "a/b", gatewayUrl: "http://x", gatewayKey: "" })).toContain("密钥")
  })

  test("完整选择可以通过", () => {
    expect(validateBridge({ schema: 1, model: "a/b", gatewayUrl: "http://127.0.0.1:3425/v1", gatewayKey: "k" })).toBeNull()
  })
})

describe("containerGatewayUrl", () => {
  test("本机地址换成容器可达的 host.docker.internal", () => {
    expect(containerGatewayUrl("http://127.0.0.1:3425/v1")).toBe("http://host.docker.internal:3425/v1")
    expect(containerGatewayUrl("http://localhost:3425/v1/")).toBe("http://host.docker.internal:3425/v1")
  })

  test("已经是可达地址就原样保留", () => {
    expect(containerGatewayUrl("https://gw.example.com/v1")).toBe("https://gw.example.com/v1")
  })

  test("写坏的地址返回空", () => {
    expect(containerGatewayUrl("不是地址")).toBe("")
    expect(containerGatewayUrl("")).toBe("")
  })
})
