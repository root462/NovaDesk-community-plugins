// Read-only NovaDesk Overview usage plugin for Google Antigravity (`agy`).
// Never writes to stdout (stdout is NovaDesk plugin-host's JSON-RPC channel).
// Exports only ONE plugin function because NovaDesk invokes every exported function as a plugin.

import { COMPLIANCE, TERMS_REFERENCES } from "./compliance.mjs";
import { createUsageFetcher, defaultCachePath } from "./usage.mjs";

export const AgyUsagePlugin = async () => {
  const fetcher = createUsageFetcher({ cachePath: defaultCachePath() });

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      cfg.provider[COMPLIANCE.providerId] ??= {
        name: COMPLIANCE.providerName,
        npm: "@ai-sdk/openai-compatible",
        api: "https://antigravity.google",
        models: { ...COMPLIANCE.emptyModels },
      };
    },

    auth: {
      provider: COMPLIANCE.providerId,
      methods: [
        {
          type: "oauth",
          label: "连接本机 agy CLI（仅只读查询用量）",
          async authorize() {
            return {
              url: TERMS_REFERENCES.antigravityAdditionalTerms,
              opened: true,
              instructions:
                "仅通过本机官方 `agy usage --json` 只读读取用量，不读取任何凭据，不提供模型代理。",
              method: "auto",
              async callback() {
                const result = await fetcher.getUsage();
                if (result.error && !result.windows.length) {
                  return { type: "failed", error: result.error };
                }
                return {
                  type: "success",
                  key: COMPLIANCE.localSentinelKey,
                };
              },
            };
          },
        },
      ],

      // Strictly read-only: never return credentials or upstream proxy endpoints.
      async loader() {
        return { ...COMPLIANCE.emptyLoaderConfig };
      },

      async usage(getAuth) {
        const auth = await getAuth();
        if (!auth) {
          return { windows: [], error: "尚未连接本机 agy CLI" };
        }
        return fetcher.getUsage();
      },
    },

    provider: {
      id: COMPLIANCE.providerId,
      // Never expose models for routing or inference.
      async models() {
        return { ...COMPLIANCE.emptyModels };
      },
    },
  };
};

// Non-function export for unit tests and compliance auditing.
export const _internal = Object.freeze({
  COMPLIANCE,
  TERMS_REFERENCES,
});
