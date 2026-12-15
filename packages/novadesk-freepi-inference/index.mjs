// novadesk-freepi-inference — FreePi Inference (inference.freepi.ai) provider
// plugin for novadesk. The official OpenAI-compatible API behind a dashboard
// API key (freepi.ai/dashboard/api → Get a key); no OAuth, no ad reporting —
// the key is the whole gate. Derived from novadesk-freepi (api.freepi.ai), kept
// deliberately simpler: the API surface today is /v1/models + /v1/chat/completions.
// The only exports are the plugin and _internal (for tests); novadesk calls every
// exported function as a plugin, so helpers must stay in lib/.

import { BASE, authHeaders, getJson, isValidKeyShape } from "./lib/upstream.mjs"
import { DEFAULT_LIMIT, FALLBACK_MODEL_IDS, MODEL_CAPS, MODEL_NAMES, parseModelsList } from "./lib/catalog.mjs"
import { withUpstreamRetries } from "./lib/retry.mjs"

const PROVIDER = "freepi-inference"

// novadesk reads the top-level reasoning/attachment/modalities fields of a model
// entry (a capabilities object alone is ignored), so both shapes are emitted.
// variants drive the reasoning-strength picker via reasoning_effort, which the
// sibling CLI backend honours on effort-capable models. cost 0: the Inference
// API is free with a key; if freepi starts metering it, the server will say so.
const capsFields = (id) => {
  const caps = MODEL_CAPS[id] ?? { reasoning: false, effort: false, image: false }
  return {
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    reasoning: caps.reasoning,
    attachment: caps.image,
    modalities: { input: caps.image ? ["text", "image"] : ["text"], output: ["text"] },
    capabilities: {
      reasoning: caps.reasoning,
      toolcall: true,
      attachment: caps.image,
      input: { text: true, ...(caps.image ? { image: true } : {}) },
    },
    ...(caps.effort
      ? {
          variants: {
            low: { reasoningEffort: "low" },
            medium: { reasoningEffort: "medium" },
            high: { reasoningEffort: "high" },
          },
        }
      : {}),
  }
}

function modelMeta(id) {
  return {
    id,
    name: MODEL_NAMES[id] || id,
    limit: DEFAULT_LIMIT,
    tool_call: true,
    ...capsFields(id),
  }
}

function staticModels() {
  return Object.fromEntries(FALLBACK_MODEL_IDS.map((id) => [id, modelMeta(id)]))
}

// GET /v1/models is public; a 401 there means the key is bad — surface it once
// as a usage error instead of failing the model list.
async function fetchModels(key, { fetchImpl = fetch, signal } = {}) {
  return getJson(`${BASE}/v1/models`, authHeaders(key), { fetchImpl, signal })
}

export const FreePiInferencePlugin = async (input) => {
  const opts = () => input?.novadesk?.options ?? input?.novadesk?.option ?? {}
  // options.direct: bypass novadesk's proxy chain (default is to ride it).
  const doFetch = opts().direct ? (url, init) => fetch(url, { ...init, proxy: false }) : fetch

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: "FreePi Inference",
        npm: "@ai-sdk/openai-compatible", // chat completions, passed through verbatim
        api: `${BASE}/v1`,
        models: staticModels(),
      }
    },

    auth: {
      provider: PROVIDER,
      methods: [
        {
          type: "api",
          label: "FreePi API Key",
          instructions:
            "前往 https://freepi.ai/dashboard/api 用 GitHub 登录并 Get a key，把领到的 key 粘贴到这里",
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        const key = auth?.type === "api" ? auth.key : auth?.access ?? null
        return {
          baseURL: `${BASE}/v1`,
          async fetch(req, init) {
            const headers = new Headers(init?.headers)
            for (const [k, v] of Object.entries(authHeaders(key))) {
              if (k === "content-type" && headers.has(k)) continue // keep the caller's
              headers.set(k, v)
            }
            // Retry what recovers by itself (transport hiccup, transient 429/5xx);
            // novadesk still sees genuine errors for its own failover.
            return withUpstreamRetries(() => doFetch(req, { ...init, headers }))
          },
        }
      },

      async usage(getAuth) {
        const auth = await getAuth()
        const key = auth?.type === "api" ? auth.key : auth?.access ?? null
        const windows = []
        if (!isValidKeyShape(key)) return { plan: "Free", error: "未配置 API key，请重新登录", windows }
        try {
          // No usage endpoint exists yet (probed 2026-12-10 — /usage, /v1/usage
          // and /v1/me are all 404). /v1/models doubles as a key health check:
          // 200 = key alive, 401 = key rejected.
          const r = await fetchModels(key, { fetchImpl: doFetch })
          if (r.status === 401) return { plan: "Free", error: "API key 无效或已被吊销，请重新登录", windows }
          if (r.status === 200) {
            const list = parseModelsList(r.body)
            windows.push({
              name: "可用模型",
              display: `${list.length} 个（${list.map((m) => m.name).join("、")}）`,
              aside: true,
            })
          }
        } catch {}
        return { plan: "Free", windows }
      },
    },

    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const key = auth?.type === "api" ? auth.key : auth?.access ?? null
        let r
        try {
          r = await fetchModels(key)
        } catch {
          return provider.models
        }
        if (r.status !== 200 || !r.body) return provider.models
        const list = parseModelsList(r.body)
        if (!list.length) return provider.models
        const base = provider.models?.[FALLBACK_MODEL_IDS[0]] ?? Object.values(provider.models ?? {})[0]
        const out = {}
        for (const m of list) {
          out[m.id] = base
            ? {
                ...base,
                id: m.id,
                name: m.name,
                limit: DEFAULT_LIMIT,
                ...capsFields(m.id), // per-model caps, not the base model's
                // novadesk-built models carry api.id from the entry we spread; re-point it
                ...(base.api ? { api: { ...base.api, id: m.id } } : {}),
              }
            : modelMeta(m.id)
        }
        return out
      },
    },
  }
}

export const _internal = { staticModels, modelMeta, capsFields, fetchModels }
