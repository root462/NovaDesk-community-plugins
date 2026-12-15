import { lstatSync, readFileSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join } from "node:path"

export const PROVIDER_ID = "junie"
export const DISPLAY_NAME = "Junie"

export const INGRAZZIO_BASE = "https://ingrazzio-cloud-prod.labs.jb.gg"

export const OAUTH = Object.freeze({
  tokenEndpoint: "https://oauth.account.jetbrains.com/oauth2/token",
  userinfoEndpoint: "https://oauth.account.jetbrains.com/api/rest/oauth2/userinfo",
  loginInitialUrl: "https://junie.jetbrains.com/cli-auth",
  clientId: "junie-cli",
  scopes: "offline_access openid jb-authn-service",
  callbackPortStart: 62345,
  callbackPortEnd: 62364,
  refreshLeadMs: 90_000,
})

export const DEFAULT_PROXY = false
export const DEFAULT_CLI_BUILD = "4231.3"
export const DEFAULT_CLI_MARKETING = "26.11.4"
export const DEFAULT_JUNIE_DATA_DIR = join(homedir(), ".local", "share", "junie")

const PROXY_ENV_KEYS = [
  "JUNIE_BRIDGE_PROXY",
  "JUNIE_REQUEST_PROXY",
  "JUNIE_PROXY",
  "NOVADESK_HTTPS_PROXY",
  "NOVADESK_https_proxy",
  "NOVADESK_HTTP_PROXY",
  "NOVADESK_http_proxy",
  "NOVADESK_ALL_PROXY",
  "NOVADESK_all_proxy",
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
]

const DISABLED_PROXY_VALUES = new Set(["off", "none", "direct", "false"])

function parseProxyToken(raw) {
  if (raw === false) return false
  if (typeof raw !== "string") return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (DISABLED_PROXY_VALUES.has(trimmed.toLowerCase())) return false
  return trimmed
}

export function resolveProxy(explicitProxy, env = process.env) {
  const direct = parseProxyToken(explicitProxy)
  if (direct !== undefined) return direct

  for (const key of PROXY_ENV_KEYS) {
    const val = parseProxyToken(env?.[key])
    if (val !== undefined) return val
  }
  return DEFAULT_PROXY
}

export function detectCliVersion(dataDir = DEFAULT_JUNIE_DATA_DIR) {
  let build = DEFAULT_CLI_BUILD
  const currentPath = join(dataDir, "current")

  try {
    const stat = lstatSync(currentPath)
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      const resolved = realpathSync(currentPath)
      const name = basename(resolved).trim()
      if (name && name !== "current") build = name
    } else if (stat.isFile()) {
      const text = readFileSync(currentPath, "utf8").trim()
      if (text) build = text
    }
  } catch {
    build = DEFAULT_CLI_BUILD
  }

  const marketing = DEFAULT_CLI_MARKETING
  return {
    build,
    marketing,
    grazieAgent: JSON.stringify({ name: "junie:cli", version: `${build}:${build}` }),
    userAgent: `junie-cli-batch:${marketing}`,
  }
}

let cachedCliVersion = null

export function getDefaultCliVersion() {
  if (!cachedCliVersion) cachedCliVersion = detectCliVersion()
  return cachedCliVersion
}

export function clearCliVersionCache() {
  cachedCliVersion = null
}
