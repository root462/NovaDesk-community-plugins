// FreePi bridge for NovaDesk
//
//   Agent ─► NovaDesk（本插件声明的供应商 freepi）─► 本地桥 127.0.0.1:18442 ─► api.freepi.ai/v1
//
// 这个插件做两件事：
//   1. 随 NovaDesk 的插件宿主启动/回收本地桥（bridge.mjs），桥掉线时重新拉起；
//   2. 声明 freepi 供应商，并把桥的访问密钥经 loader.apiKey 交给 NovaDesk。
//
// 桥只认这把钥匙（除 /health 外每条路由都要 Bearer），并且拒绝非回环 Host 和
// 任何带 Origin 的请求——浏览器页面和本机其它程序都用不了用户的 FreePi 额度。
// 供应商的模型目录由桥从 free-pi 拉取，再经 provider.models 钩子交给 NovaDesk。

import path from "node:path";
import { DEFAULT_PORT, PROVIDER_ID, PROVIDER_NAME } from "./src/providers.mjs";
import { ensureBridge, loadOrCreateKey, watchBridge } from "./src/sidecar.mjs";

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const clampInt = (value, fallbackValue, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallbackValue;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 桥取不到目录时的兜底（与 bridge.mjs 的 FALLBACK_CATALOG 一致）。
const FALLBACK_MODEL_IDS = [
  "deepseek-v4.1-flash",
  "glm-5.3-flash",
  "particle",
  "hy4-flash",
  "ling-3.1-flash",
  "ling-3.0-flash",
  "qwen3.7-flash",
  "solar-mini-4",
  "gpt-oss-20b",
];

// NovaDesk 的插件供应商靠每个模型自带的 api.url 定位端点。
function modelEntry(m, baseUrl) {
  const id = m.id;
  const context = Number(m.context_length) || 262144;
  const output = Number(m.max_output_tokens) || 32768;
  const noMedia = { text: true, image: false, audio: false, video: false, pdf: false };
  return {
    id,
    providerID: PROVIDER_ID,
    name: m.name || id,
    api: { id, url: `${baseUrl}/v1`, npm: "@ai-sdk/openai-compatible" },
    status: "active",
    headers: {},
    options: {},
    free: m.access !== "premium_only",
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context, output },
    capabilities: {
      temperature: true,
      reasoning: true,
      attachment: false,
      toolcall: true,
      input: noMedia,
      output: noMedia,
      interleaved: false,
    },
  };
}

// 宿主一加载插件就把桥拉起来（只开 NovaDesk 即可用）；宿主退出时由 sidecar 的
// 退出钩子回收。供应商由本插件声明，用户不需要再手工 novadesk provider add。
export const FreePi = async (input, options = {}) => {
  const novadeskOpts = isPlainObject(input?.novadesk?.options) ? input.novadesk.options : {};
  const port = clampInt(
    Number(options.port ?? novadeskOpts.port) || DEFAULT_PORT,
    DEFAULT_PORT,
    1024,
    65535,
  );
  const log = (msg) => {
    try {
      input?.client?.app?.log?.({ service: "freepi", level: "info", message: msg });
    } catch {
      // 日志失败不影响启动
    }
  };
  const directory = input?.directory || process.cwd();
  const dataDir = path.join(directory, "freepi");
  const baseUrl = `http://127.0.0.1:${port}`;
  const api = `${baseUrl}/v1`;
  const key = loadOrCreateKey(dataDir);
  const doFetch = options.fetchImpl || fetch;
  const authHeaders = { Authorization: `Bearer ${key}` };

  const args = { directory, options: { port }, fetchImpl: options.fetchImpl, log };
  const ready = ensureBridge(args);
  ready.catch(() => {});
  watchBridge(args);

  // NovaDesk 只把「有登录记录」的插件供应商算作可用（pluginAccounts）。桥的密钥
  // 不是用户的账号，插件自己把它存成一条 api 类型的凭据：装好即已登录，用户
  // 不用点登录、也不用填任何东西。
  try {
    await input?.client?.auth?.set?.({
      path: { id: PROVIDER_ID },
      body: { type: "api", key },
    });
  } catch (e) {
    log(`写入本机桥密钥失败（可在设置页重新登录 FreePi）: ${e?.message || e}`);
  }

  // 桥还没起来时等它一下（最多 8 秒），再取一次模型目录。
  async function fetchCatalog() {
    await Promise.race([ready.catch(() => {}), sleep(8000)]);
    const r = await doFetch(`${api}/models`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`/v1/models HTTP ${r.status}`);
    return r.json();
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      // 用户自己的设置优先；插件只补默认值。静态目录让界面在桥就绪前也有模型可选，
      // provider.models 钩子随后会用桥拉到的真实目录替换它。
      cfg.provider[PROVIDER_ID] = {
        name: PROVIDER_NAME,
        npm: "@ai-sdk/openai-compatible",
        api,
        models: Object.fromEntries(
          FALLBACK_MODEL_IDS.map((id) => [id, modelEntry({ id }, baseUrl)]),
        ),
        ...(cfg.provider[PROVIDER_ID] || {}),
      };
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider) {
        const base = provider?.models ?? {};
        try {
          const j = await fetchCatalog();
          const out = {};
          for (const m of j.data || []) {
            if (m && typeof m.id === "string") out[m.id] = modelEntry(m, baseUrl);
          }
          return Object.keys(out).length ? out : base;
        } catch {
          // 桥不可用：NovaDesk 沿用 config 里的模型（或空表），不阻塞界面
          return base;
        }
      },
    },

    auth: {
      provider: PROVIDER_ID,
      // 不需要用户登录：桥的密钥由插件生成并自动存成凭据（见上面的 auth.set），
      // 再经 loader.apiKey / fetch 带给桥。
      methods: [],
      async loader() {
        return {
          baseURL: api,
          apiKey: key,
          // 双保险：即使某个客户端路径不带 apiKey，这里也补上 Bearer。
          async fetch(request, init) {
            const headers = new Headers(
              init?.headers ?? (request instanceof Request ? request.headers : undefined),
            );
            if (!headers.has("authorization")) headers.set("Authorization", `Bearer ${key}`);
            headers.delete("content-length");
            return globalThis.fetch(request, { ...init, headers });
          },
        };
      },
    },
  };
};

export default FreePi;
