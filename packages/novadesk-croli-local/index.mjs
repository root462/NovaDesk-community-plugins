import {
  authSuccess,
  connectionFromAuth,
  parseConnection,
} from "./src/connection.mjs";
import {
  probeConnection,
  resolveConnection,
} from "./src/discovery.mjs";

const PROVIDER = "croli-local";
const PROVIDER_NAME = "Croli 本地路由 Croli Local";
const DEFAULT_BASE = "http://127.0.0.1:18616/v1";
const SDK = "@ai-sdk/openai-compatible";

const STABLE_MODELS = [
  ["gpt-6.1-sol", "GPT-6.1 Sol", 200000, 64000],
  ["claude-opus-5.5", "Claude Opus 5.5", 200000, 64000],
  ["gpt-5.6-sol", "GPT-5.6 Sol", 200000, 64000],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5", 200000, 64000],
  ["DeepSeek-V4.1-Flash", "DeepSeek V4.1 Flash", 200000, 64000],
];

const MODEL_ORDER = new Map(STABLE_MODELS.map(([id], index) => [id, index]));

function modelInfo(id, name, context = 200000, output = 64000) {
  return {
    id,
    name,
    api: { id, url: DEFAULT_BASE, npm: SDK },
    status: "active",
    limit: { context, output },
    modalities: { input: ["text", "image"], output: ["text"] },
    capabilities: {
      temperature: true,
      reasoning: true,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true, audio: false, video: false, pdf: false },
      output: { text: true },
    },
    variants: {},
  };
}

function staticModels() {
  return Object.fromEntries(
    STABLE_MODELS.map(([id, name, context, output]) => [
      id,
      modelInfo(id, name, context, output),
    ]),
  );
}

function modelName(id) {
  return STABLE_MODELS.find(([slug]) => slug === id)?.[1] ?? id;
}

function shouldShowModel(id, option) {
  return option("show_unstable_models", false) || id !== "gpt-5.6-luna";
}

function liveModels(rows, option) {
  const fallback = staticModels();
  const out = {};
  const ranked = rows
    .map((row, index) => ({
      row,
      index,
      id: typeof row === "string" ? row : row?.id,
    }))
    .filter(({ id }) => id && shouldShowModel(id, option))
    .sort((a, b) => {
      const rankA = MODEL_ORDER.get(a.id) ?? (a.id === "gpt-5.6-luna" ? 1000 : 500);
      const rankB = MODEL_ORDER.get(b.id) ?? (b.id === "gpt-5.6-luna" ? 1000 : 500);
      return rankA - rankB || a.index - b.index;
    });

  for (const { row, id } of ranked) {
    const context =
      Number(row?.context_length ?? row?.context_window ?? row?.limit?.context) ||
      fallback[id]?.limit?.context ||
      200000;
    out[id] = {
      ...(fallback[id] ?? modelInfo(id, modelName(id), context)),
      id,
      name: fallback[id]?.name ?? modelName(id),
      api: { id, url: DEFAULT_BASE, npm: SDK },
      status: "active",
    };
  }
  return Object.keys(out).length > 0 ? out : fallback;
}

export const CroliLocalPlugin = async (ctx = {}, options = {}) => {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const option = (key, fallback) => {
    try {
      const value = ctx?.novadesk?.option?.(PROVIDER, key);
      return typeof value === "boolean" ? value : fallback;
    } catch {
      return fallback;
    }
  };

  let cachedConnection = null;
  let cacheUntil = 0;
  let pendingManualConnection = null;

  const discoveryOptions = (auth, extraConnections = []) => ({
    auth,
    extraConnections,
    fetchImpl,
    env: options.env,
    novadeskConfigDir: options.novadeskConfigDir,
    croliDataDir: options.croliDataDir,
    defaultBaseURL: DEFAULT_BASE,
  });

  const connectionForAuth = async (auth) => {
    const fromAuth = connectionFromAuth(auth, DEFAULT_BASE);
    if (cachedConnection && Date.now() < cacheUntil) return cachedConnection;

    const resolved = await resolveConnection(
      discoveryOptions(auth, fromAuth ? [fromAuth] : []),
    );
    if (resolved) {
      cachedConnection = resolved;
      cacheUntil = Date.now() + 15000;
      return resolved;
    }

    if (fromAuth) {
      cachedConnection = fromAuth;
      cacheUntil = Date.now() + 5000;
      return fromAuth;
    }
    return null;
  };

  const autoImport = async () => {
    const connection = await resolveConnection(
      discoveryOptions(null, pendingManualConnection ? [pendingManualConnection] : []),
    );
    if (!connection) {
      return {
        type: "failed",
        error:
          "没有找到可用的 Croli 本地路由。请保持 Croli 运行，或使用“手动导入本地地址和 Key”。",
      };
    }
    cachedConnection = connection;
    cacheUntil = Date.now() + 15000;
    return authSuccess(connection);
  };

  return {
    config(cfg) {
      cfg.provider ??= {};
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: SDK,
        api: DEFAULT_BASE,
        models: staticModels(),
      };
    },

    auth: {
      provider: PROVIDER,
      maxConcurrency: 4,
      options: [
        {
          key: "show_unstable_models",
          label: "显示不稳定模型",
          description: "显示 gpt-5.6-luna 等在 Croli 上游可能返回 500 的模型。",
          default: false,
          placement: "top",
        },
      ],
      methods: [
        {
          type: "oauth",
          label: "自动发现本机 Croli",
          async authorize() {
            return {
              url: "https://www.croli.net/",
              instructions:
                "请先启动并登录 Croli。NovaDesk 会读取现有本地兼容接口，不读取或上传远程登录令牌。",
              method: "auto",
              opened: true,
              callback: autoImport,
            };
          },
        },
        {
          type: "oauth",
          label: "手动导入本地地址和 Key",
          get prompts() {
            if (pendingManualConnection) return [];
            return [
              {
                type: "text",
                key: "connection",
                message: "粘贴本地接口地址和 API Key",
                placeholder: "http://127.0.0.1:18616/r/.../v1 | <API Key>",
                description: "支持“地址 | Key”、两行文本，或 JSON。只允许本机回环地址。",
              },
            ];
          },
          async ask(inputs = {}) {
            if (!inputs.connection) {
              return {
                type: "text",
                key: "connection",
                message: "粘贴本地接口地址和 API Key",
                placeholder: "http://127.0.0.1:18616/r/.../v1 | <API Key>",
                description: "支持“地址 | Key”、两行文本，或 JSON。只允许本机回环地址。",
              };
            }
            try {
              pendingManualConnection = parseConnection(inputs.connection);
              return null;
            } catch (error) {
              return {
                type: "text",
                key: "connection",
                message: String(error?.message ?? error),
                placeholder: "http://127.0.0.1:18616/r/.../v1 | <API Key>",
              };
            }
          },
          async authorize() {
            if (!pendingManualConnection) {
              throw new Error("没有收到本地连接信息");
            }
            const connection = pendingManualConnection;
            return {
              url: connection.baseURL,
              instructions: "正在验证 Croli 本地接口。",
              method: "auto",
              opened: true,
              async callback() {
                const live = await probeConnection(connection, {
                  fetchImpl,
                  timeoutMs: 6000,
                });
                if (!live) {
                  return {
                    type: "failed",
                    error: "本地接口验证失败，请检查 Croli、地址和 Key 是否仍然有效。",
                  };
                }
                cachedConnection = live;
                cacheUntil = Date.now() + 15000;
                return authSuccess(live);
              },
            };
          },
        },
      ],
      async refresh(auth) {
        const connection = await connectionForAuth(auth);
        if (!connection) return undefined;
        return {
          access: connection.apiKey,
          refresh: auth?.refresh ?? "",
          metadata: {
            ...(auth?.metadata ?? {}),
            baseURL: connection.baseURL,
            source: connection.source,
          },
        };
      },
      async loader(getAuth) {
        const auth = await getAuth();
        const connection = await connectionForAuth(auth);
        if (!connection) return {};
        return {
          baseURL: connection.baseURL,
          apiKey: connection.apiKey,
          async fetch(input, init) {
            const response = await fetchImpl(input, init);
            if (response.status === 401 || response.status === 403) {
              cachedConnection = null;
              cacheUntil = 0;
            }
            return response;
          },
        };
      },
    },

    provider: {
      id: PROVIDER,
      async models(_provider, { auth } = {}) {
        const fallback = staticModels();
        if (!auth) return fallback;
        const connection = await connectionForAuth(auth);
        if (!connection) return fallback;

        try {
          const live = await probeConnection(connection, {
            fetchImpl,
            timeoutMs: 6000,
          });
          return live ? liveModels(live.models, option) : fallback;
        } catch {
          return fallback;
        }
      },
    },

    "chat.headers": async () => {},
  };
};

export const _internal = {
  DEFAULT_BASE,
  PROVIDER,
  STABLE_MODELS,
  liveModels,
  staticModels,
};
