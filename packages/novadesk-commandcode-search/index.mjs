import { runSearch } from "./src/cli.mjs";
import { MODEL, responseFor, readSearch } from "./src/protocol.mjs";
import { boundedText } from "./src/body.mjs";

const PROVIDER = "commandcode-search";
const BASE_URL = "https://commandcode-search.invalid/v1";

export const CommandCodeSearchPlugin = async (_input, options = {}) => ({
  config: async (config) => {
    config.provider ??= {};
    config.provider[PROVIDER] ??= {
      name: "CommandCode DeepSeek Search",
      npm: "@ai-sdk/anthropic",
      api: BASE_URL,
      searches: true,
      models: {
        [MODEL]: {
          name: "DeepSeek V4.1 Flash Search",
          tool_call: true,
          limit: { context: 1000000, output: 4096 },
        },
      },
    };
  },
  auth: {
    provider: PROVIDER,
    methods: [{ type: "api", label: "CommandCode plan API key" }],
    async loader(getAuth) {
      return {
        baseURL: BASE_URL,
        async fetch(input, init = {}) {
          let key;
          try {
            const request = new Request(input, init);
            if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/messages")
              return failure(400, "Only POST /v1/messages search requests are supported");
            if (request.signal.aborted) throw new DOMException("Search cancelled", "AbortError");
            let body, search;
            try {
              const raw = await boundedText(request, 65536, request.signal);
              body = JSON.parse(raw);
              search = readSearch(body);
            } catch (error) {
              if (error.name === "AbortError") throw error;
              return failure(400, error.message);
            }
            const auth = await getAuth();
            if (auth?.type !== "api" || !auth.key)
              return failure(401, "Sign in to commandcode-search first");
            key = auth.key;
            const result = await runSearch(search, key, options, request.signal);
            return responseFor(result, body.stream === true);
          } catch (error) {
            if (error.name === "AbortError") throw error;
            return failure(502, key ? error.message.replaceAll(key, "[redacted]") : error.message);
          }
        },
      };
    },
  },
});

function failure(status, message) {
  return Response.json({ type: "error", error: { type: "api_error", message } }, { status });
}
