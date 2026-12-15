const PROVIDER = "tongji-agi";
const BASE_URL = "https://agi.tongji.edu.cn/v1";
const CHAT_URL = BASE_URL + "/chat/completions";

// Model capabilities from the Tongji AGI Model Hub.
// /v1/models also lists services such as speech, embeddings and image generation.
const CHAT_MODELS = {
  "DeepSeek-V4.1-Flash": { context: 1_000_000, image: true },
  "Kimi-K3.1-Pro": { context: 512_000, image: true },
  "MiniMax-M3.1-Flash": { context: 512_000, image: true },
  "GLM-5.3": { context: 512_000, image: false },
  "MiMo-V2.6-Pro": { context: 512_000, image: true },
  "GLM-5.3-Flash": { context: 1_000_000, image: true },
  "Qwen3.8-Flash-Next": { context: 256_000, image: true },
  "MiMo-V2.6-Flash": { context: 1_000_000, image: true },
  "Qwen3.8-27B": { context: 256_000, image: true },
  "Qwen3.8-Max": { context: 256_000, image: false },
};

async function listModelIds(key, signal) {
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch(BASE_URL + "/models", {
    headers: { authorization: "Bearer " + key },
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    await response.body?.cancel();
    const denied = response.status === 401 || response.status === 403;
    const error = new Error(denied
      ? "同济 AGI 拒绝了该密钥。请检查是否复制完整、已启用且未过期。"
      : "同济 AGI 模型列表请求失败（HTTP " + response.status + "）。");
    if (denied) error.signIn = "expired";
    throw error;
  }

  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error("同济 AGI 返回了无效的模型列表。");
  return new Set(data.map((model) => model?.id));
}

export const TongjiAgiAuth = async () => ({
  config: async (config) => {
    config.provider ??= {};
    config.provider[PROVIDER] ??= {
      name: "同济 AGI",
      api: BASE_URL,
      npm: "@ai-sdk/openai-compatible",
      models: Object.fromEntries(Object.entries(CHAT_MODELS).map(([id, { context, image }]) => [
        id,
        {
          name: id,
          limit: { context },
          reasoning: true,
          tool_call: true,
          attachment: image,
          modalities: { input: image ? ["text", "image"] : ["text"], output: ["text"] },
        },
      ])),
    };
  },

  auth: {
    provider: PROVIDER,
    methods: [{
      type: "api",
      label: "Tongji AGI API key",
      labels: { zh: "同济 AGI 套餐 Key" },
      prompts: [{
        type: "password",
        key: "apiKey",
        message: "Paste your key from https://agi.tongji.edu.cn/system/my-apikey",
        messages: { zh: "请粘贴同济 AGI「我的 API Key」中创建的套餐 Key" },
        placeholder: "API Key",
      }],
      async authorize(inputs, { signal } = {}) {
        const key = inputs?.apiKey?.trim();
        if (!key || /\s/.test(key)) return { type: "failed", error: "请粘贴完整的同济 AGI API Key。" };

        try {
          await listModelIds(key, signal);
        } catch (error) {
          return {
            type: "failed",
            error: error.signIn === "expired"
              ? error.message
              : "无法验证同济 AGI API Key，请确认平台可访问后重试。",
          };
        }
        return { type: "success", key };
      },
    }],
    async loader(getAuth) {
      const auth = await getAuth();
      if (auth?.type !== "api" || !auth.key) return {};

      return {
        apiKey: auth.key,
        baseURL: BASE_URL,
        async fetch(input, init) {
          // Send the key only to the documented Tongji chat endpoint.
          if (String(input) !== CHAT_URL) throw new Error("Unsupported Tongji AGI endpoint.");
          const headers = new Headers(init?.headers);
          headers.set("authorization", "Bearer " + auth.key);
          return fetch(CHAT_URL, { ...init, headers, redirect: "error" });
        },
      };
    },
  },

  provider: {
    id: PROVIDER,
    async models(provider, { auth, signal } = {}) {
      if (auth?.type !== "api") return provider.models;
      const ids = await listModelIds(auth.key, signal);
      return Object.fromEntries(Object.entries(provider.models).filter(([id]) => ids.has(id)));
    },
  },
});
