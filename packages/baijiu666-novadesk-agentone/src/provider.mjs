export const PROVIDER = "agentone"
export const PROVIDER_NAME = "AgentOne"

export const ORIGIN = "https://www.agent-one.dev"
export const BASE = `${ORIGIN}/api/openai-compat/v1`
export const SDK = "@ai-sdk/openai-compatible"

export const CLIENT_ID = "agent-one-desktop"

export const DEVICE_CODE_PATH = "/api/auth/device/code"
export const DEVICE_TOKEN_PATH = "/api/auth/device/token"
export const SESSION_PATH = "/api/auth/get-session"
export const CUSTOMER_STATE_PATH = "/api/auth/customer/state"
export const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code"

export const REQUEST_TIMEOUT_MS = 20_000
export const DEVICE_TTL_MS = 1_800_000
export const DEVICE_INTERVAL_S = 5
export const VERIFICATION_URI = `${ORIGIN}/device`

export const MODEL_ID = "agent-one-auto"
export const CONTEXT_WINDOW = 100_000
export const MAX_OUTPUT_TOKENS = 32_000

export const ICON =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjQ1NiAxNTYgMjg4IDI4OCI+PHJlY3QgeD0iNDU2IiB5PSIxNTYiIHdpZHRoPSIyODgiIGhlaWdodD0iMjg4IiByeD0iNjQiIGZpbGw9IiMxMTE4MjciLz48cGF0aCBkPSJNIDQ4MCAxODAgTCA2NjAgMTgwIEwgNzIwIDI0MCBMIDcyMCA0MjAgTCA2NjAgNDIwIEwgNjAwIDM2MCBMIDU0MCAzNjAgTCA0ODAgNDIwIEwgNDgwIDE4MCBaIE0gNjAwIDM2MCBMIDY2MCAzNjAgTCA2NjAgMjQwIEwgNTQwIDI0MCBMIDU0MCAzMDAgTCA2MDAgMzAwIEwgNjAwIDM2MCBaIiBmaWxsPSIjZmZmZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiLz48L3N2Zz4="

export function modelEntry() {
  return {
    id: MODEL_ID,
    name: "AgentOne Auto",
    api: { id: MODEL_ID, url: BASE, npm: SDK },
    status: "active",
    default: true,
    limit: { context: CONTEXT_WINDOW, output: MAX_OUTPUT_TOKENS },
    tool_call: true,
    toolcall: true,
    attachment: true,
    reasoning: true,
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    capabilities: {
      temperature: true,
      reasoning: true,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true, pdf: true },
      output: { text: true },
    },
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
  }
}

export function modelsForConfig() {
  return { [MODEL_ID]: modelEntry() }
}

export function stripModelPrefix(model) {
  const raw = String(model ?? "").trim()
  return raw.startsWith(`${PROVIDER}/`) ? raw.slice(PROVIDER.length + 1) : raw
}

export function clientHeaders(version = "0.0.0") {
  return { "user-agent": `novadesk-agentone/${version}` }
}
