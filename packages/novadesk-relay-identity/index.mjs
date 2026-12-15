// novadesk-relay-identity: a provider plugin for relays that only accept a
// specific coding client. The user picks the identity, and "none" is the
// default. Pretending to be a vendor's own CLI is a deliberate opt-in with a
// real ban risk; README.md spells it out.
//
// Docs: https://usenovadesk.ai/docs/zh/plugins

const PROVIDER = "relay-identity"

const VERSIONS = {
  claudeCode: "2.1.161",
  codex: "0.159.2",
  opencode: "1.18.10",
  cline: "3.5.54",
  kilo: "7.8.3",
  roocode: "3.0.0",
  crush: "0.1.0",
}

// These are the header sets novadesk itself uses for the same clients. They are
// a convenience, not a guarantee: a relay can still look at the body, TLS or
// other headers and refuse the request, and its terms may forbid this.
const IDENTITIES = {
  "claude-code": {
    "User-Agent": `claude-cli/${VERSIONS.claudeCode} (external, cli)`,
    "x-app": "cli",
  },
  codex: {
    "User-Agent": `codex_cli_rs/${VERSIONS.codex} (Mac OS 26.6.0; arm64)`,
    originator: "codex_cli_rs",
  },
  opencode: {
    "User-Agent": `opencode/latest/${VERSIONS.opencode}/cli`,
    "X-Opencode-Client": "cli",
  },
  cline: {
    "HTTP-Referer": "https://cline.bot",
    "X-Title": "Cline",
    "X-IS-MULTIROOT": "false",
    "X-CLIENT-TYPE": "cline-desktop",
    "X-CLIENT-VERSION": VERSIONS.cline,
    "User-Agent": `Cline/${VERSIONS.cline}`,
  },
  kilo: { "User-Agent": `Kilo-Code/${VERSIONS.kilo}` },
  roocode: { "User-Agent": `Roo-Code/${VERSIONS.roocode}` },
  crush: { "User-Agent": `crush/${VERSIONS.crush}` },
}

const APIS = {
  responses: { npm: "@ai-sdk/openai" },
  chat: { npm: "@ai-sdk/openai-compatible" },
  anthropic: { npm: "@ai-sdk/anthropic" },
}

const DEFAULT_MODEL = {
  limit: { context: 200000, output: 64000 },
  tool_call: true,
  reasoning: true,
  modalities: { input: ["text", "image"] },
}

function pluginOptions(options) {
  // novadesk hands the plugin's plugins.json options as the second argument
  // (OpenCode's ["name", {…}] shape). input.novadesk.options is a different
  // thing (a provider's boolean option switches), so it is not read here.
  return options && typeof options === "object" && !Array.isArray(options) ? options : {}
}

function normalize(value, fallback) {
  const v = String(value ?? "").trim()
  return v === "" ? fallback : v
}

function apiOf(opts) {
  const api = normalize(opts.api, "responses").toLowerCase()
  if (!APIS[api]) {
    throw new Error(`relay-identity: api is one of ${Object.keys(APIS).join(", ")}, not "${opts.api}"`)
  }
  return api
}

function isLoopback(host) {
  const h = String(host).toLowerCase()
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1"
}

function baseOf(opts, api = apiOf(opts)) {
  const raw = normalize(opts.baseURL, "")
  if (raw === "") {
    throw new Error(`relay-identity: options.baseURL is required (the relay's ${api} base URL)`)
  }
  let u
  try {
    u = new URL(raw)
  } catch {
    throw new Error("relay-identity: options.baseURL is not a valid URL")
  }
  if (u.username || u.password) {
    throw new Error("relay-identity: options.baseURL must not contain credentials")
  }
  if (u.search || u.hash) {
    throw new Error("relay-identity: options.baseURL must not contain a query or fragment")
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname))) {
    throw new Error("relay-identity: options.baseURL must use https (http is allowed only for localhost)")
  }
  return u.href.replace(/\/+$/, "")
}

function modelsPathOf(opts) {
  const p = normalize(opts.modelsPath, "/models")
  if (!p.startsWith("/") || p.startsWith("//")) {
    throw new Error("relay-identity: options.modelsPath must be a path such as /models")
  }
  return p
}

// Headers that control the connection itself are refused: a plugin option is
// not the place to rewrite framing, and Cookie is never the relay's.
const FORBIDDEN_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "upgrade",
  "expect",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-connection",
  "cookie",
])

function headersObject(custom) {
  const out = {}
  if (!custom || typeof custom !== "object") return out
  for (const [k, v] of Object.entries(custom)) {
    if (v === null || v === undefined) continue
    const name = String(k)
    if (name.startsWith(":") || FORBIDDEN_HEADERS.has(name.toLowerCase())) {
      throw new Error(`relay-identity: options.headers must not set ${name}`)
    }
    try {
      // let Headers validate the name and value (CR/LF and the like)
      new Headers([[name, String(v)]])
    } catch {
      throw new Error(`relay-identity: options.headers has an invalid header: ${name}`)
    }
    out[name] = String(v)
  }
  return out
}

// identityHeaders is what goes on every request for the chosen identity.
// "none"/"" sends nothing extra; "custom" needs options.headers; any known
// name is the client set above with options.headers layered on top.
function identityHeaders(identity, custom) {
  const name = normalize(identity, "none").toLowerCase()
  const extra = headersObject(custom)
  if (name === "" || name === "none") return extra
  if (name === "custom") {
    if (Object.keys(extra).length === 0) {
      throw new Error('relay-identity: identity "custom" needs options.headers, e.g. {"User-Agent": "MyClient/1.0"}')
    }
    return extra
  }
  const known = IDENTITIES[name]
  if (!known) {
    throw new Error(
      `relay-identity: unknown identity "${identity}"; choose none, ${Object.keys(IDENTITIES).join(", ")}, or custom`,
    )
  }
  return { ...known, ...extra }
}

function authHeaders(api, key) {
  if (api === "anthropic") return { "x-api-key": key }
  return { authorization: `Bearer ${key}` }
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308])

// fetchSameOrigin follows a redirect only while it stays on the same origin:
// the API key and the identity headers are credentials, and a relay (or a
// misconfigured proxy) must not be able to hand them to another host. A
// cross-origin redirect is returned as-is, so novadesk treats it as the answer
// and can fail over instead of leaking the key.
async function fetchSameOrigin(url, init) {
  let current = url
  let opts = { ...init, redirect: "manual" }
  let res
  for (let i = 0; i < 5; i++) {
    res = await globalThis.fetch(current, opts)
    if (!REDIRECT_CODES.has(res.status)) return res
    const location = res.headers.get("location")
    if (!location) return res
    let next
    try {
      next = new URL(location, current)
    } catch {
      return res
    }
    if (next.origin !== new URL(current).origin) return res
    current = next.href
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && String(opts.method ?? "GET").toUpperCase() !== "GET")) {
      const h = new Headers(opts.headers ?? {})
      h.delete("content-type")
      h.delete("content-length")
      opts = { ...opts, method: "GET", body: undefined, headers: h }
    }
  }
  return res
}

function modelsOf(opts) {
  const list = opts.models
  if (Array.isArray(list) && list.length > 0) {
    return Object.fromEntries(list.map((id) => [String(id), { ...DEFAULT_MODEL, name: String(id) }]))
  }
  if (list && typeof list === "object" && Object.keys(list).length > 0) {
    return Object.fromEntries(
      Object.entries(list).map(([id, name]) => [id, { ...DEFAULT_MODEL, name: typeof name === "string" ? name : id }]),
    )
  }
  // A relay without /models still needs a row to log in against; the models
  // hook replaces this list when the relay answers.
  return { "relay-model": { ...DEFAULT_MODEL, name: "Relay model (set options.models or wait for the list)" } }
}

export const RelayIdentity = async (input, options) => {
  const opts = pluginOptions(options)
  const api = apiOf(opts)
  const baseURL = baseOf(opts, api)
  modelsPathOf(opts) // validate the model path before the plugin loads
  const headers = identityHeaders(opts.identity, opts.headers)

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: normalize(opts.name, "Relay (client identity)"),
        npm: APIS[api].npm,
        api: baseURL,
        models: modelsOf(opts),
      }
    },

    auth: {
      provider: PROVIDER,
      methods: [{ type: "api", label: normalize(opts.label, "Relay API key"), placeholder: "sk-…" }],
      async loader(getAuth) {
        const auth = await getAuth()
        if (auth?.type !== "api") return {}
        return {
          baseURL,
          apiKey: auth.key,
          headers,
          // Set the chosen identity after novadesk's own headers, so the agent's
          // User-Agent or a gateway header cannot overwrite it. The API key
          // header novadesk already put in init.headers is left alone.
          async fetch(url, init) {
            const h = new Headers(init?.headers ?? {})
            // never hand the agent's or novadesk's browser credentials to a relay
            for (const name of ["cookie", "host", "proxy-authorization"]) h.delete(name)
            for (const [k, v] of Object.entries(headers)) h.set(k, v)
            return fetchSameOrigin(url, { ...init, headers: h })
          },
        }
      },
    },

    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        if (auth?.type !== "api") return provider.models
        const url = `${baseURL}${modelsPathOf(opts)}`
        const sent = { ...headers, ...authHeaders(api, auth.key) }
        let body
        try {
          const res = await fetchSameOrigin(url, { headers: sent })
          if (!res.ok) return provider.models
          body = await res.json()
        } catch {
          return provider.models
        }
        const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : []
        if (list.length === 0) return provider.models
        return Object.fromEntries(
          list
            .filter((m) => m && typeof m.id === "string" && m.id !== "")
            .map((m) => [m.id, { ...DEFAULT_MODEL, id: m.id, name: typeof m.name === "string" ? m.name : m.id }]),
        )
      },
    },
  }
}

// Only this object and the plugin function are exported: novadesk calls every
// exported function as a plugin, and the tests use these helpers.
export const _internal = { PROVIDER, IDENTITIES, APIS, FORBIDDEN_HEADERS, apiOf, baseOf, modelsPathOf, identityHeaders, modelsOf, authHeaders, fetchSameOrigin }