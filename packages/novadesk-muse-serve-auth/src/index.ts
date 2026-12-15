/**
 * novadesk-muse-serve-auth — entry point.
 *
 * Clean-room skeleton written from the NovaDesk plugin docs
 * (usenovadesk.ai/docs/plugins) and the skeleton spec. No code from
 * sonvivu/novadesk-muse-auth is copied.
 *
 * This module exports exactly one plugin function (`MuseAuthPlugin`),
 * the default `{ id, server }` shape NovaDesk also accepts, and
 * `export const _internal` for tests. No helper function is exported
 * from this entry — helpers live in their own modules.
 *
 * Hook note: NovaDesk defines `config`, `auth` (methods / loader /
 * usage / refresh / checkin), `provider.models`, and `chat.headers`.
 * There is NO `auth.load` hook — the skeleton spec's "auth.load" is an
 * internal stored-auth loader (src/auth/load.ts), not a hook.
 *
 * Status: skeleton / draft. Serve mode (default) is wired end to end
 * as far as a skeleton can be: it validates a user-supplied loopback
 * `muse serve` endpoint and points the loader at it. Device-code,
 * cli-import, and direct-mode minting are NOT wired to a live Meta
 * endpoint in this skeleton — their authorize methods validate config
 * and fail with a clear message until the mint request shape is
 * verified against the Muse CLI / CLIProxyAPI docs. No login or live
 * API call is attempted by this file on import.
 */

import catalogData from "./models/models.json";
import { createRestrictedFetch, META_RESPONSES_URL } from "./fetch.ts";
import { authorizeServe, SERVE_MODE_PLACEHOLDER_KEY } from "./auth/serve-mode.ts";
import { buildDeviceCodeRequest } from "./auth/device-code.ts";
import { parseDcaToken } from "./auth/cli-import.ts";
import { requireDirectModeConsent, validateDirectModeConfig, DIRECT_MODE_TOS_WARNING } from "./auth/direct-mode.ts";
import { refreshAccount } from "./auth/refresh.ts";
import { buildUsage } from "./usage/usage.ts";
import { MUSE_SESSION_HEADER, resolveSessionId } from "./session/session-id.ts";
import { visibleModels } from "./router/codex.ts";
import { validateCatalog } from "./models/sync.ts";
import { classifyError } from "./usage/errors.ts";
import { mergeSubscriptionUsageEvent, isUsageWarning } from "./usage/usage.ts";
import { routeForTask } from "./router/codex.ts";
import { isValidDcaToken } from "./auth/cli-import.ts";
import { loadStoredAccounts, firstUsableAccount } from "./auth/load.ts";
import type { ModelCatalog, PluginConfig, StoredAuth, UsageSnapshot } from "./types.ts";

const catalog = catalogData as unknown as ModelCatalog;

/** Plugin config comes from `novadesk plugin options` — never from committed defaults. */
function getPluginConfig(input: any, options: any): PluginConfig {
  return {
    ...(input?.novadesk?.options ?? {}),
    ...(options?.muse ?? options ?? {}),
  } as PluginConfig;
}

function toStoredAuth(getAuth: any): StoredAuth {
  if (typeof getAuth === "function") return (getAuth() ?? {}) as StoredAuth;
  return (getAuth ?? {}) as StoredAuth;
}

function toModelShape(model: ModelCatalog["models"][number]): Record<string, unknown> {
  return {
    id: model.id,
    name: model.name,
    api: { id: "muse", url: META_RESPONSES_URL, npm: "@ai-sdk/openai" },
    limit: { context: model.limit.context, output: model.limit.output },
    capabilities: model.capabilities,
    cost: model.cost,
    variants: model.variants,
    release_date: model.release_date,
    status: model.status,
  };
}

export const MuseAuthPlugin = async (input: any, options?: any) => {
  const config = getPluginConfig(input, options);
  const showHidden = config.showContributorModels === true;

  return {
    config: async (cfg: any) => {
      cfg.provider ??= {};
      cfg.provider["muse"] ??= {
        name: "Muse (Meta)",
        npm: "@ai-sdk/openai",
        api: META_RESPONSES_URL,
        searches: true,
      };
    },

    auth: {
      provider: "muse",
      refreshLead: 5 * 60 * 1000,
      methods: [
        {
          type: "oauth",
          label: "Use official Muse CLI (muse serve) — recommended",
          authorize: async () => {
            try {
              const result = authorizeServe(config);
              return { type: "success", key: result.key, metadata: result.metadata };
            } catch (error) {
              return { type: "failed", error: error instanceof Error ? error.message : String(error) };
            }
          },
        },
        {
          type: "oauth",
          label: "Sign in with Meta (device code)",
          authorize: async () => {
            try {
              buildDeviceCodeRequest(config);
            } catch (error) {
              return { type: "failed", error: error instanceof Error ? error.message : String(error) };
            }
            return {
              type: "failed",
              error:
                "Device-code minting is not wired in this skeleton: configure deviceCodeUrl, tokenUrl, clientId and mintUrl via `novadesk plugin options`, then verify the mint request shape against the Muse CLI / CLIProxyAPI docs before enabling it.",
            };
          },
        },
        {
          type: "api",
          label: "Import a CLIProxyAPI DCA token",
          placeholder: "dca:…",
          prompts: [{ type: "password", id: "dcaToken", label: "DCA token (dca:…)" }],
          authorize: async (inputs: any) => {
            try {
              parseDcaToken(String(inputs?.dcaToken ?? ""));
            } catch (error) {
              return { type: "failed", error: error instanceof Error ? error.message : String(error) };
            }
            return {
              type: "failed",
              error:
                "Import validation passed, but minting is not wired in this skeleton: configure mintUrl via `novadesk plugin options` and verify the mint request shape before enabling it.",
            };
          },
        },
        {
          type: "oauth",
          label: `Sign in directly (advanced — ${DIRECT_MODE_TOS_WARNING})`,
          authorize: async (inputs: any) => {
            try {
              requireDirectModeConsent(inputs);
              validateDirectModeConfig(config);
            } catch (error) {
              return { type: "failed", error: error instanceof Error ? error.message : String(error) };
            }
            return {
              type: "failed",
              error:
                "Direct mode is not wired in this skeleton: consent and config were accepted, but minting needs a verified mint request shape. Prefer serve mode.",
            };
          },
        },
      ],

      loader: async (getAuth: any) => {
        const auth = toStoredAuth(getAuth);
        const mode = (auth.metadata?.mode as string | undefined) ?? "serve";
        if (mode === "serve") {
          const serveBaseURL =
            (typeof auth.metadata?.serveBaseURL === "string" ? (auth.metadata.serveBaseURL as string) : undefined) ??
            config.serveBaseURL;
          if (!serveBaseURL) {
            throw new Error("muse plugin: serve mode needs serveBaseURL — set it via `novadesk plugin options novadesk-muse-serve-auth '{\"serveBaseURL\": \"http://127.0.0.1:<port>\"}'` after verifying the official `muse serve` endpoint.");
          }
          return {
            baseURL: serveBaseURL,
            fetch: createRestrictedFetch({ getToken: () => undefined, serveBaseURL }),
            headers: {},
          };
        }
        const token = auth.key ?? auth.access;
        return {
          baseURL: META_RESPONSES_URL,
          apiKey: token,
          fetch: createRestrictedFetch({ getToken: () => token }),
          headers: {},
        };
      },

      usage: async (getAuth: any) => {
        const auth = toStoredAuth(getAuth);
        const snapshot = auth.metadata?.usageSnapshot as UsageSnapshot | undefined;
        return buildUsage(snapshot);
      },

      refresh: async (getAuth: any) => {
        const auth = toStoredAuth(getAuth);
        // No mint function is injected in this skeleton, so refresh
        // returns undefined ("nothing to renew") unless serve mode —
        // which also returns undefined. Wiring a real minter is a
        // follow-up after the mint request shape is verified.
        return refreshAccount(auth, config, undefined);
      },
    },

    provider: {
      id: "muse",
      models: async (_provider: any, { auth }: any) => {
        void auth;
        const validation = validateCatalog(catalog);
        if (!validation.ok) {
          // Keep the last good list instead of failing the picker.
          const list: Record<string, unknown>[] = visibleModels(catalog).map(toModelShape);
          (list as any)[Symbol.for("novadesk.fellBack")] = true;
          return list;
        }
        const models = showHidden ? catalog.models : visibleModels(catalog);
        return models.map(toModelShape);
      },
    },

    "chat.headers": async (input: any, output: any) => {
      output.headers[MUSE_SESSION_HEADER] = resolveSessionId(input?.sessionID);
    },
  };
};

export default { id: "muse", server: MuseAuthPlugin };

/** Test internals only. NovaDesk ignores `_internal`; do not import it in production code. */
export const _internal = {
  catalog,
  META_RESPONSES_URL,
  SERVE_MODE_PLACEHOLDER_KEY,
  createRestrictedFetch,
  classifyError,
  buildUsage,
  mergeSubscriptionUsageEvent,
  isUsageWarning,
  routeForTask,
  resolveSessionId,
  validateCatalog,
  isValidDcaToken,
  loadStoredAccounts,
  firstUsableAccount,
};
