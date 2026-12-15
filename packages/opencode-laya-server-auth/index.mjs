// A novadesk (and OpenCode) provider plugin for a self-hosted Laya Server.
// Laya answers structured questions, not conversations, so the plugin
// serves novadesk's decision API — TypeSafe's System One — and leaves the
// provider without a chat model: novadesk's routing groups ask it which
// intent a turn is (Settings › Routing › Intent told by), and any client
// may post /v1/systemone through it.
import { enabledModels, layaBody, modelEntry, normalizeURL, refusal, systemOneAnswer } from "./lib/systemone.mjs"

const PROVIDER = "laya-server"
const DEFAULT_URL = "http://127.0.0.1:8080"
const KEY = /^laya_[A-Za-z0-9_-]{28,}$/

// reach asks the server whether it is there and whether its model files
// are: the two answers a sign-in can be checked with, neither of which
// spends a model run.
async function reach(url) {
  const ask = async (path) => {
    try {
      return await fetch(url + path, { signal: AbortSignal.timeout(8000) })
    } catch (err) {
      return { ok: false, status: 0, failure: err?.message ?? String(err), json: async () => null, text: async () => "" }
    }
  }
  const live = await ask("/health/live")
  if (!live.ok) return `${url} did not answer${live.failure ? ` (${live.failure})` : ` (HTTP ${live.status})`}`
  const ready = await ask("/health/ready")
  if (ready.ok) return ""
  let said = ""
  try {
    said = (await ready.json())?.detail?.message ?? ""
  } catch {}
  return `${url} is up but not ready: ${said || `HTTP ${ready.status}`}`
}

export const LayaServerPlugin = async (input) => {
  const options = input?.novadesk?.options ?? input?.novadesk?.option ?? {}
  const models = Object.fromEntries(enabledModels(options).map((id) => [id, modelEntry(id)]))
  const fallbackURL = normalizeURL(options.url) || DEFAULT_URL

  return {
    // The provider exists before anyone signs in, so novadesk can offer it
    // (and its models) on the Plugins page: decide marks it as answering
    // System One rather than a chat, and every model decides, which keeps
    // them out of agents' chat lists and in the classifier's.
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= { name: "Laya Server", decide: true, models }
    },

    auth: {
      provider: PROVIDER,
      methods: [
        {
          type: "api",
          label: "Laya Server",
          // A self-hosted server has an address as well as a key, so the
          // method asks both itself (novadesk asks no key beside them) and
          // keeps the address in the account's metadata.
          prompts: [
            {
              type: "text",
              key: "url",
              message: "Laya Server URL",
              placeholder: DEFAULT_URL,
              validate: (value) => (normalizeURL(value) ? undefined : "An http:// or https:// address, such as http://192.168.1.20:8080"),
            },
            { type: "password", key: "key", message: "API key", placeholder: "laya_…" },
          ],
          async authorize(inputs) {
            const url = normalizeURL(inputs?.url) || fallbackURL
            const key = String(inputs?.key ?? "").trim()
            if (!KEY.test(key)) return { type: "failed", error: "A Laya Server key starts with laya_ — create one on the server's API Keys page" }
            const unmet = await reach(url)
            if (unmet) return { type: "failed", error: unmet }
            return { type: "success", key, metadata: { url } }
          },
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        if (auth?.type !== "api" || !auth.key) return {}
        const base = normalizeURL(auth.metadata?.url) || fallbackURL
        const key = auth.key
        return {
          // novadesk appends /systemone to this, through the fetch below.
          baseURL: base + "/v1",
          apiKey: key,
          async fetch(url, init) {
            const target = new URL(url)
            const headers = new Headers(init?.headers ?? {})
            headers.set("authorization", `Bearer ${key}`)
            if (!target.pathname.replace(/\/+$/, "").endsWith("/systemone")) {
              return new Response(refusal(`Laya Server answers decisions only: it serves /v1/systemone, not ${target.pathname}`), {
                status: 404,
                headers: { "content-type": "application/json" },
              })
            }
            let body
            try {
              body = layaBody(typeof init?.body === "string" ? init.body : new TextDecoder().decode(init?.body ?? ""))
            } catch (err) {
              return new Response(refusal(err?.message ?? "not a System One request"), {
                status: 400,
                headers: { "content-type": "application/json" },
              })
            }
            const sent = await fetch(target.toString(), { ...init, headers, body: JSON.stringify(body) })
            const text = await sent.text()
            // A failure is Laya's own answer, kept as it came.
            if (!sent.ok) return new Response(text, { status: sent.status, headers: { "content-type": "application/json" } })
            const answer = systemOneAnswer(text)
            if (!answer) return new Response(text, { status: sent.status, headers: { "content-type": "application/json" } })
            return new Response(JSON.stringify(answer), { status: sent.status, headers: { "content-type": "application/json" } })
          },
        }
      },
    },
  }
}

// novadesk and OpenCode load the plugin through this object; _internal is
// what the tests reach.
export default { id: PROVIDER, server: LayaServerPlugin }
export const _internal = { reach }
