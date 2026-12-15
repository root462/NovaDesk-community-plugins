// NovaDesk / OpenCode tools & provider auth plugin for UPdream (www.updream.cn) video generation.
// Exposes tools as updream_<tool> via NovaDesk's MCP server (/mcp/novadesk/tools) and registers
// UPdream multi-account sign-in & OpenAI-compatible video models on NovaDesk's Models -> Providers page.
import {
  DEFAULT_BASE_URL,
  UPdreamApiError,
  UPdreamClient,
  decodeJwtExp,
  decodeJwtPayload,
  defaultTokenFilePath,
  isJwtExpiringSoon,
  redactSecrets,
  unwrapResponseData,
} from "./src/client.mjs";
import { NovaDeskAccountPool } from "./src/novadesk-auth.mjs";
import {
  ALL_VIDEO_MODELS,
  LEGACY_VIDEO_MODEL_IDS,
  NON_SEEDANCE_MODEL_IDS,
  NON_SEEDANCE_MODELS,
  POST_PROCESS_VIDEO_MODEL_IDS,
  SEEDANCE_MODEL_IDS,
  SEEDANCE_MODELS,
  SUPPORTED_VIDEO_MODEL_IDS,
  VIDEO_MODELS_BY_ID,
  WAN_SIZE_MAP,
  getWanSize,
  inferGenerateType,
  normalizeImageReferenceUrl,
  normalizeVideoModelId,
  resolveAndValidateVideoParams,
} from "./src/models.mjs";
import {
  ACTIVE_IMAGE_MODEL_IDS,
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODEL_ALIASES,
  IMAGE_MODELS,
  IMAGE_MODELS_BY_ID,
  IMAGE_RATIO_DIMENSIONS,
  SUPPORTED_IMAGE_MODEL_IDS,
  findImageModel,
  normalizeImageModelId,
  resolveAndValidateImageParams,
  resolveImageDimensions,
} from "./src/image-models.mjs";
import {
  MAX_UPLOAD_BYTES,
  createImageHelper,
  createTools,
  extractTaskError,
  getTaskHelper,
  redactPiiText,
  sanitizeAccountUser,
  uploadImageHelper,
  waitTaskHelper,
} from "./src/tools.mjs";
import {
  buildUPdreamModelsConfig,
  createUPdreamOpenAIFetch,
  mapUPdreamErrorToOpenAI,
  mapUPdreamImageRequestArgs,
  mapUPdreamRequestArgs,
  parseOpenAISizeToImageParams,
  parseOpenAISizeToVendor,
} from "./src/openai-video.mjs";

function deriveUpdreamAccountId(accessToken, customLabel) {
  if (typeof customLabel === "string" && customLabel.trim()) {
    return customLabel.trim();
  }
  const payload = decodeJwtPayload(accessToken);
  const sub = payload?.sub ?? payload?.user_id ?? payload?.uid;
  return sub ? `uid-${sub}` : "";
}

function createUpdreamSlotClient(baseOptions, entry, persistToNovaDeskAuth) {
  let currentSaved = { ...(entry.saved || {}) };
  const client = new UPdreamClient({
    ...baseOptions,
    // UI slots never read or write ~/.config/novadesk/updream-tokens.json
    tokenFile: "",
    accessToken: currentSaved.access || currentSaved.key || "",
    refreshToken: currentSaved.refresh || "",
    cookie: currentSaved.cookie ?? baseOptions.cookie ?? "",
    projectId: currentSaved.project_id ?? baseOptions.projectId ?? "",
  });

  // When tool execution triggers proactive/401 token refresh or creates project_id, persist back to the slot
  const origPersist = client.persistState.bind(client);
  client.persistState = (patch = {}) => {
    origPersist(patch);
    const expSec = decodeJwtExp(client.accessToken);
    currentSaved = {
      ...currentSaved,
      type: "oauth",
      access: client.accessToken,
      refresh: client.refreshToken,
      expires: expSec ? expSec * 1000 : Date.now() + 3600_000,
      ...(client.persistedProjectId !== undefined && client.persistedProjectId !== ""
        ? { project_id: client.persistedProjectId }
        : {}),
    };
    Promise.resolve(persistToNovaDeskAuth(currentSaved)).catch(() => {});
    return true;
  };
  return client;
}

export const UPdreamPlugin = async (_input, options = {}) => {
  let fallbackClient = null;
  const pool = new NovaDeskAccountPool({
    providerId: "updream",
    dataDir: _input?.directory || "",
    clientAuth: _input?.client?.auth,
    buildClient: (entry, persist) => createUpdreamSlotClient(options, entry, persist),
    buildFallbackClient: () => (fallbackClient ??= new UPdreamClient(options)),
  });

  return {
    async config(cfg) {
      cfg.provider ??= {};
      const was = cfg.provider.updream ?? {};
      const base = String(options?.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
      cfg.provider.updream = {
        npm: "@ai-sdk/openai-compatible",
        api: base,
        ...was,
        name: "UPdream",
        models: {
          ...buildUPdreamModelsConfig(),
          ...(was.models ?? {}),
        },
      };
    },

    auth: {
      provider: "updream",
      async loader(getAuth, _provider) {
        const initial = await getAuth();
        if (!initial?.access && !initial?.refresh && !initial?.cookie) {
          return {};
        }
        const base = String(options?.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
        let cachedSig = "";
        let cachedClient = null;
        const getClient = async () => {
          const latest = await getAuth();
          if (!latest?.access && !latest?.refresh && !latest?.cookie) {
            throw new Error("UPdream credentials are missing or signed out.");
          }
          const sig = JSON.stringify([
            latest?.access || "",
            latest?.refresh || "",
            latest?.cookie || "",
            latest?.project_id || "",
          ]);
          if (cachedClient && sig === cachedSig) {
            return cachedClient;
          }
          cachedSig = sig;
          cachedClient = createUpdreamSlotClient(options, { saved: latest }, async (nextSaved) => {
            if (typeof _input?.client?.auth?.set === "function") {
              await _input.client.auth.set({
                path: { id: "updream" },
                body: nextSaved,
              });
            }
          });
          return cachedClient;
        };
        const getSlot = async () => {
          const latest = await getAuth();
          if (!latest) return null;
          const { all } = pool.listAccounts();
          const hit =
            all.find(
              (a) =>
                (a.saved?.refresh && a.saved.refresh === latest.refresh) ||
                (a.saved?.access && a.saved.access === latest.access)
            ) ?? all.find((a) => a.saved?.accountId && a.saved.accountId === latest.accountId);
          return hit?.slot ?? null;
        };
        return {
          apiKey: "novadesk-updream",
          baseURL: base,
          fetch: createUPdreamOpenAIFetch({ getClient, getSlot, pool }),
        };
      },
      methods: [
        {
          type: "api",
          label: "粘贴 LocalStorage Token（access_token + refresh_token）",
          labels: {
            zh: "粘贴 Token（access_token + refresh_token）",
            en: "Paste Tokens (access_token + refresh_token)",
          },
          keyless: true,
          prompts: [
            {
              type: "password",
              key: "access_token",
              message: "粘贴 UPdream 网页端 LocalStorage 中的 access_token",
              messages: {
                zh: "粘贴 UPdream 网页端 LocalStorage 中的 access_token",
                en: "Paste access_token from UPdream LocalStorage",
              },
              placeholder: "eyJhbGciOi...",
              validate: (v) => (v && v.trim().length >= 10 ? undefined : "access_token 不能为空"),
            },
            {
              type: "password",
              key: "refresh_token",
              message: "粘贴 UPdream 网页端 LocalStorage 中的 refresh_token（用于自动续期）",
              messages: {
                zh: "粘贴 UPdream 网页端 LocalStorage 中的 refresh_token（用于自动续期）",
                en: "Paste refresh_token from UPdream LocalStorage (for auto-renewal)",
              },
              placeholder: "粘贴 refresh_token",
              validate: (v) => (v && v.trim().length >= 6 ? undefined : "refresh_token 不能为空"),
            },
            {
              type: "text",
              key: "label",
              message: "账号备注名称（可选，留空自动从 JWT 提取用户 ID）",
              messages: {
                zh: "账号备注名称（可选，留空自动从 JWT 提取用户 ID）",
                en: "Account label (optional, auto-extracted from JWT if omitted)",
              },
              placeholder: "例如：UPdream 主号 / 二号机",
            },
          ],
          async authorize(inputs) {
            const access = String(inputs?.access_token ?? "")
              .trim()
              .replace(/^Bearer\s+/i, "");
            const refresh = String(inputs?.refresh_token ?? "").trim();
            const expSec = decodeJwtExp(access);
            const accountId = deriveUpdreamAccountId(access, inputs?.label);
            return {
              type: "success",
              access,
              refresh,
              expires: expSec ? expSec * 1000 : Date.now() + 3600_000,
              ...(accountId ? { accountId } : {}),
            };
          },
        },
      ],

      // Used by NovaDesk's KeepPluginsSignedIn background worker for locked JWT auto-renewal
      async refresh(saved) {
        if (!saved?.refresh) return undefined;
        const tempClient = new UPdreamClient({
          ...options,
          tokenFile: "",
          accessToken: saved.access || "",
          refreshToken: saved.refresh,
          cookie: saved.cookie ?? options.cookie ?? "",
          projectId: saved.project_id ?? options.projectId ?? "",
        });
        const next = await tempClient.refresh();
        const expSec = decodeJwtExp(next.access_token);
        return {
          access: next.access_token,
          refresh: next.refresh_token,
          expires: expSec ? expSec * 1000 : Date.now() + 3600_000,
        };
      },
    },

    tool: createTools(pool),
  };
};

export const _internal = {
  DEFAULT_BASE_URL,
  MAX_UPLOAD_BYTES,
  NovaDeskAccountPool,
  UPdreamApiError,
  UPdreamClient,
  decodeJwtExp,
  decodeJwtPayload,
  defaultTokenFilePath,
  isJwtExpiringSoon,
  redactSecrets,
  unwrapResponseData,
  ALL_VIDEO_MODELS,
  LEGACY_VIDEO_MODEL_IDS,
  NON_SEEDANCE_MODEL_IDS,
  NON_SEEDANCE_MODELS,
  POST_PROCESS_VIDEO_MODEL_IDS,
  SEEDANCE_MODEL_IDS,
  SEEDANCE_MODELS,
  SUPPORTED_VIDEO_MODEL_IDS,
  VIDEO_MODELS_BY_ID,
  WAN_SIZE_MAP,
  getWanSize,
  inferGenerateType,
  normalizeImageReferenceUrl,
  normalizeVideoModelId,
  resolveAndValidateVideoParams,
  ACTIVE_IMAGE_MODEL_IDS,
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODEL_ALIASES,
  IMAGE_MODELS,
  IMAGE_MODELS_BY_ID,
  IMAGE_RATIO_DIMENSIONS,
  SUPPORTED_IMAGE_MODEL_IDS,
  findImageModel,
  normalizeImageModelId,
  resolveAndValidateImageParams,
  resolveImageDimensions,
  createImageHelper,
  createTools,
  extractTaskError,
  buildUPdreamModelsConfig,
  createUPdreamOpenAIFetch,
  mapUPdreamErrorToOpenAI,
  mapUPdreamImageRequestArgs,
  mapUPdreamRequestArgs,
  parseOpenAISizeToImageParams,
  parseOpenAISizeToVendor,
  getTaskHelper,
  redactPiiText,
  sanitizeAccountUser,
  uploadImageHelper,
  waitTaskHelper,
};
