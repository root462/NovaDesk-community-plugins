import test from "node:test"
import assert from "node:assert/strict"
import { _internal } from "./index.mjs"

const { createPlugin, normalizeKey, normalizeBase, parseCostUsage, protocolOf, npmOf } = _internal

test("normalizeKey trims whitespace and optional Bearer prefix", () => {
  assert.equal(normalizeKey("  ak-abc123  "), "ak-abc123")
  assert.equal(normalizeKey("Bearer ak-abc123"), "ak-abc123")
  assert.equal(normalizeKey("bearer   ak-abc123\n"), "ak-abc123")
  assert.equal(normalizeKey(""), "")
})

test("normalizeBase handles host, bare origin, and /v1", () => {
  assert.equal(normalizeBase(""), "https://co.air-outer.com/v1")
  assert.equal(normalizeBase("co.air-outer.com"), "https://co.air-outer.com/v1")
  assert.equal(normalizeBase("https://co.air-outer.com/"), "https://co.air-outer.com/v1")
  assert.equal(normalizeBase("https://co.air-outer.com/v1/"), "https://co.air-outer.com/v1")
})

test("protocol selection maps to expected AI SDK package", () => {
  assert.equal(protocolOf("openai"), "openai")
  assert.equal(npmOf("openai"), "@ai-sdk/openai-compatible")
  assert.equal(npmOf("anthropic"), "@ai-sdk/anthropic")
  assert.equal(npmOf("responses"), "@ai-sdk/openai")
  assert.equal(npmOf("unknown"), "@ai-sdk/openai-compatible")
})

test("parseCostUsage parses real StepThesis CNY response", () => {
  const sample = {
    code: 200,
    msg: "success",
    data: {
      usage_summary: {
        used: 12.34,
        total: 1000,
        unlimited: false,
        cost_currency: "CNY",
        total_calls: 42,
        total_tokens: 158000,
      },
      budget_pool_usages: [
        {
          pool_name: "StepThesis",
          binding_enabled: true,
          total_quota: 1000,
          binding_quota_limit: 1000,
          binding_unlimited: false,
          remaining_quota: 987.66,
          used: 12.34,
          cost_currency: "CNY",
        },
      ],
    },
  }
  const u = parseCostUsage(sample)
  assert.equal(u.plan, "StepThesis")
  assert.equal(u.balance, "¥987.66")
  assert.equal(u.windows.length, 2)
  assert.equal(u.windows[0].name, "StepThesis")
  assert.ok(Math.abs(u.windows[0].used - 1.234) < 1e-6)
  assert.equal(u.windows[0].amount, 12.34)
  assert.equal(u.windows[0].limit, 1000)
  assert.equal(u.windows[0].unit, "CNY")
  assert.equal(u.windows[0].display, "剩 ¥987.66 / 共 ¥1,000")
  assert.equal(u.windows[1].aside, true)
  assert.match(u.windows[1].display, /42 次/)
  assert.match(u.windows[1].display, /15\.8 万 tokens/)
})

test("parseCostUsage handles unlimited and auth errors", () => {
  const unlimited = parseCostUsage({
    code: 200,
    data: {
      usage_summary: { used: 25.5, unlimited: true, cost_currency: "CNY", total_calls: 0, total_tokens: 0 },
    },
  })
  assert.equal(unlimited.balance, "不限额")
  assert.equal(unlimited.windows[0].aside, true)

  const expired = parseCostUsage({ code: 401, msg: "invalid key" })
  assert.equal(expired.signIn, "expired")
  assert.equal(expired.windows.length, 0)
})

test("plugin config, loader, models, and usage work end-to-end with mocked fetch", async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, auth: init.headers.authorization })
    if (url.endsWith("/v1/models")) {
      return new Response(
        JSON.stringify({
          data: [{ id: "step-5", object: "model" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    if (url.endsWith("/desk/v2/open/cost")) {
      return new Response(
        JSON.stringify({
          code: 200,
          msg: "success",
          data: {
            usage_summary: { used: 0, total: 1000, unlimited: false, cost_currency: "CNY", total_calls: 0, total_tokens: 0 },
            budget_pool_usages: [
              {
                pool_name: "StepThesis",
                binding_enabled: true,
                total_quota: 1000,
                remaining_quota: 1000,
                used: 0,
                cost_currency: "CNY",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    return new Response("not found", { status: 404 })
  }

  const plugin = createPlugin({ fetchImpl: fakeFetch, options: { protocol: "anthropic" } })
  const cfg = {}
  await plugin.config(cfg)
  assert.equal(cfg.provider.stepthesis.npm, "@ai-sdk/anthropic")
  assert.equal(cfg.provider.stepthesis.models["step-5"].limit.context, 1_000_000)

  const loaded = await plugin.auth.loader(async () => ({ type: "api", key: "Bearer ak-test" }))
  assert.deepEqual(loaded, { baseURL: "https://co.air-outer.com/v1", apiKey: "ak-test" })

  const models = await plugin.provider.models(cfg.provider.stepthesis, { auth: { type: "api", key: "ak-test" } })
  assert.equal(models["step-5"].provider.npm, "@ai-sdk/anthropic")
  assert.equal(models["step-5"].limit.output, 64_000)
  assert.deepEqual(Object.keys(models["step-5"].variants), ["low", "medium", "high", "xhigh", "max"])

  const usage = await plugin.auth.usage(async () => ({ type: "api", key: "ak-test" }))
  assert.equal(usage.plan, "StepThesis")
  assert.equal(usage.balance, "¥1,000")
  assert.equal(usage.windows[0].used, 0)
  assert.equal(calls.length, 2)
})
