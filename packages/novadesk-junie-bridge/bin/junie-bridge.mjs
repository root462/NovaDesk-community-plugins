#!/usr/bin/env node
import { getDefaultCliVersion, resolveProxy } from "../lib/config.mjs"
import { createTokenManager } from "../lib/auth.mjs"
import { discoverModels } from "../lib/models.mjs"
import { fetchAuthStatus } from "../lib/usage.mjs"
import { startGatewayServer } from "../server.mjs"

function parseArgs(argv) {
  const opts = {
    host: process.env.HOST || "127.0.0.1",
    port: process.env.PORT != null ? Number(process.env.PORT) : 4141,
    proxy: undefined,
    key: process.env.JUNIE_BRIDGE_KEY || "",
    status: false,
    models: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--help" || arg === "-h") {
      opts.help = true
    } else if (arg === "--status") {
      opts.status = true
    } else if (arg === "--models") {
      opts.models = true
    } else if (arg === "--port" && i + 1 < argv.length) {
      opts.port = Number(argv[++i])
    } else if (arg.startsWith("--port=")) {
      opts.port = Number(arg.slice("--port=".length))
    } else if (arg === "--host" && i + 1 < argv.length) {
      opts.host = argv[++i]
    } else if (arg.startsWith("--host=")) {
      opts.host = arg.slice("--host=".length)
    } else if (arg === "--proxy" && i + 1 < argv.length) {
      opts.proxy = argv[++i]
    } else if (arg.startsWith("--proxy=")) {
      opts.proxy = arg.slice("--proxy=".length)
    } else if (arg === "--key" && i + 1 < argv.length) {
      opts.key = argv[++i]
    } else if (arg.startsWith("--key=")) {
      opts.key = arg.slice("--key=".length)
    }
  }

  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Invalid port: ${opts.port}`)
  }
  return opts
}

function printHelp() {
  console.log(`junie-bridge: JetBrains Junie 本地多协议网关（支持免费版与付费版）

用法:
  junie-bridge [选项]

选项:
  --host <host>        监听地址（默认 127.0.0.1，环境变量 HOST）
  --port <port>        监听端口（默认 4141，环境变量 PORT）
  --proxy <url|off>    上游代理（默认读取 JUNIE_BRIDGE_PROXY / HTTPS_PROXY 等环境变量，未配置时直连）
  --key <secret>       可选网关访问密钥（环境变量 JUNIE_BRIDGE_KEY）
  --status             查询当前 JetBrains 订阅档位与剩余 credits 后退出
  --models             拉取 4 大厂商动态模型清单 + junie-lite 后退出
  -h, --help           显示此帮助`)
}

async function withRetry(tokenManager, fn) {
  const token = await tokenManager.getToken()
  try {
    return await fn(token)
  } catch (err) {
    if (err?.status === 401) {
      const fresh = await tokenManager.getToken({ forceRefresh: true })
      return fn(fresh)
    }
    throw err
  }
}

async function run() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    return
  }

  const effectiveProxy = resolveProxy(opts.proxy)
  const cliVersion = getDefaultCliVersion()

  if (opts.status) {
    const tm = createTokenManager({ proxy: effectiveProxy })
    const status = await withRetry(tm, (token) =>
      fetchAuthStatus(token, { proxy: effectiveProxy, cliVersion }),
    )
    const acct = tm.getAccountInfo()
    console.log(`Account : ${status.username || acct.accountId || "(unknown)"}`)
    console.log(`License : ${status.fullName} (${status.licenseType}) [${status.active ? "ACTIVE" : "INACTIVE"}]`)
    console.log(`Balance : ${status.balanceDisplay || "N/A"}`)
    console.log(`Proxy   : ${effectiveProxy || "direct"}`)
    console.log(`CLI Ver : ${cliVersion.build} (batch ${cliVersion.marketing})`)
    return
  }

  if (opts.models) {
    const tm = createTokenManager({ proxy: effectiveProxy })
    const list = await withRetry(tm, (token) =>
      discoverModels(token, {
        proxy: effectiveProxy,
        cliVersion,
        includeFree: true,
        force: true,
        throwOnAllAuthErrors: true,
      }),
    )
    const byVendor = new Map()
    for (const m of list) {
      const group = byVendor.get(m.vendor) ?? []
      group.push(m)
      byVendor.set(m.vendor, group)
    }
    for (const [vendor, items] of byVendor.entries()) {
      console.log(`\n[${vendor}] (${items.length})`)
      for (const m of items) {
        const tag = m.free ? " [FREE]" : ""
        console.log(`  - ${m.id}${tag}`)
      }
    }
    console.log(`\nTotal: ${list.length} models`)
    return
  }

  const instance = await startGatewayServer({
    host: opts.host,
    port: opts.port,
    proxy: effectiveProxy,
    apiKey: opts.key,
    cliVersion,
  })

  console.log(`junie-bridge listening on ${instance.baseUrl}`)
  console.log(`  OpenAI Base URL   : ${instance.baseUrl}/v1`)
  console.log(`  Anthropic Base URL: ${instance.baseUrl}`)
  console.log(`  Gemini Base URL   : ${instance.baseUrl}/v1beta`)
  console.log(`  Status / Health   : ${instance.baseUrl}/status  |  ${instance.baseUrl}/health`)
  console.log(`  Upstream Proxy    : ${effectiveProxy || "direct"}`)
  console.log(`  Gateway Key Auth  : ${opts.key ? "enabled" : "disabled"}`)

  const shutdown = async () => {
    await instance.close()
    process.exit(0)
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

run().catch((err) => {
  const safeMsg = String(err?.message ?? err)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
  console.error(`junie-bridge error: ${safeMsg}`)
  process.exit(1)
})
