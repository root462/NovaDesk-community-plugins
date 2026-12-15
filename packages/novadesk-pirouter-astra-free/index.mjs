const PROVIDER = "pirouter-astra-free";
const BASE = "https://api.pirouter.ai/v1";
const ORIGIN = new URL(BASE).origin;
const MODEL = "openai/gpt-6.2-astra-free";
const ENDS = Date.parse("2026-12-15T16:00:00.000Z");
const MODELS = new Set([
  MODEL, "openai/gpt-6.2-astra:free", "gpt-6.2-astra:free", "gpt-6.2-astra-free",
]);
const PATHS = new Set(["/v1/chat/completions", "/v1/responses", "/v1/messages"]);
const SDK = "@ai-sdk/openai-compatible";

function catalogModel() {
  return {
    id: MODEL,
    name: "GPT-6.2 Astra (Free until 2026-12-15 HKT)",
    providerID: PROVIDER,
    api: { id: MODEL, url: BASE, npm: SDK },
    limit: { context: 128000, output: 16384 },
    reasoning: true,
    tool_call: true,
    // Text is the surface this package documents and exercises.
    modalities: { input: ["text"], output: ["text"] },
    cost: { input: 0, output: 0 },
  };
}

function error(message, status) {
  return Object.assign(new Error(message), { status });
}

export const PiRouterFreeAstra = async (_input, adapters = {}) => {
  const now = typeof adapters.now === "function" ? adapters.now : Date.now;
  const upstream = typeof adapters.fetchImpl === "function" ? adapters.fetchImpl : globalThis.fetch;
  const active = () => now() < ENDS;
  const checkWindow = () => {
    if (!active()) {
      throw error("PiRouter Astra free trial ended. This plugin will not send a paid request.", 402);
    }
  };
  const models = () => active() ? { [MODEL]: catalogModel() } : {};

  return {
    async config(cfg) {
      cfg.provider ??= {};
      cfg.provider[PROVIDER] ??= {
        name: "PiRouter · Astra Free only",
        website: "https://pirouter.ai/zh",
        npm: SDK,
        api: BASE,
        models: models(),
      };
    },
    provider: {
      id: PROVIDER,
      async models() { return models(); },
    },
    auth: {
      provider: PROVIDER,
      methods: [{ type: "api", label: "PiRouter API key (create on pirouter.ai)" }],
      async loader(getAuth) {
        return {
          baseURL: BASE,
          async fetch(input, init) {
            checkWindow();
            const req = new Request(input, init);
            const url = new URL(req.url);
            if (url.origin !== ORIGIN || url.username || url.password || url.search ||
                !PATHS.has(url.pathname) || req.method !== "POST") {
              throw error("Only official PiRouter generation endpoints are allowed.", 400);
            }

            let payload;
            try { payload = await req.json(); } catch {
              throw error("Expected a JSON generation request.", 400);
            }
            if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
                typeof payload.model !== "string" || !MODELS.has(payload.model)) {
              throw error("This plugin only sends GPT-6.2 Astra Free. No paid fallback is allowed.", 400);
            }

            const auth = await getAuth();
            const key = auth?.type === "api" && typeof auth.key === "string" ? auth.key.trim() : "";
            if (!key || /[\r\n]/.test(key)) {
              throw error("Add a valid PiRouter API key using the NovaDesk sign-in dialog.", 401);
            }
            checkWindow();
            payload.model = MODEL;
            const headers = new Headers({ "content-type": "application/json" });
            const accept = req.headers.get("accept");
            if (accept) headers.set("accept", accept);
            if (url.pathname === "/v1/messages") {
              headers.set("x-api-key", key);
              headers.set("anthropic-version", "2023-06-01");
            } else {
              headers.set("authorization", "Bearer " + key);
            }
            return upstream(ORIGIN + url.pathname, {
              method: "POST", headers, body: JSON.stringify(payload),
              signal: req.signal, redirect: "error",
            });
          },
        };
      },
    },
  };
};
