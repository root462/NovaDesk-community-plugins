export const PROVIDER = "ccode";
export const VERSION = "0.1.0";

export const DEFAULT_API_ORIGIN = "https://api.ccode.si";
export const API_BASE_PATH = "/v1";

export const MODELS_PATH = "/models";
export const KEY_PATH = "/key";
export const USAGE_PATH = "/usage";
export const CHAT_PATH = "/chat/completions";
export const MESSAGES_PATH = "/messages";
export const RESPONSES_PATH = "/responses";

export const RUNTIME_USER_AGENT = "Bun/1.4.2";
export const ANTHROPIC_VERSION = "2023-06-01";

export const HEADER_SIGN_IN = "X-NovaDesk-Sign-In";

export const CREDENTIALS_FILE = "accounts.json";
export const HOME_ENV_NAMES = ["CCODE_HOME", "CCODE_HOME_PATH"];
export const DEFAULT_HOME_DIR = ".novadesk-ccode";

export const NPM_OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible";
export const NPM_ANTHROPIC = "@ai-sdk/anthropic";

export const REQUEST_WINDOW_MS = 60_000;
export const DEFAULT_RPM = 30;
export const DEFAULT_CONCURRENCY = 4;
export const BACKOFF_FALLBACK_MS = 61_000;
export const MAX_UPSTREAM_RETRIES = 2;
export const LIMITS_TTL_MS = 300_000;

export const CATALOG_TTL_MS = 60_000;
export const USAGE_TTL_OK_MS = 60_000;
export const USAGE_TTL_ERR_MS = 30_000;
export const CATALOG_TIMEOUT_MS = 20_000;
export const KEY_TIMEOUT_MS = 15_000;
export const USAGE_TIMEOUT_MS = 20_000;
export const MAX_JSON_BYTES = 1 << 20;

export const USAGE_DEFAULT_DAYS = 30;
export const USAGE_WINDOW_SECONDS = 2_592_000;
export const MINUTE_WINDOW_SECONDS = 60;

export const FREE_POOL_USD = 10;
export const FREE_MODEL_COUNT = 7;
export const FREE_DAILY_WINDOW_HOURS = 5;

export const POOL_OFF = "off";
export const POOL_ROUND_ROBIN = "round-robin";
export const POOL_LEAST_USED = "least-used";
export const POOL_MODES = [POOL_OFF, POOL_ROUND_ROBIN, POOL_LEAST_USED];

export const PLAN_FREE = "free";
export const PLAN_PRO = "pro";

export const DEFAULT_OPTIONS = {
  lang: "auto",
  defaultAccount: "",
  pool: POOL_OFF,
  usageTtlSeconds: 60,
  catalogTtlSeconds: 60,
  debug: false,
};

export const USER_OPTION_KEYS = Object.freeze(Object.keys(DEFAULT_OPTIONS));

export const FALLBACK_SNAPSHOT_DATE = "2026-12-03";
export const FALLBACK_CONTEXT_TOKENS = 131072;
export const FALLBACK_OUTPUT_TOKENS = 16384;

export const FALLBACK_MODELS = [
  { id: "glm-5.4", name: "GLM 5.4", free: false },
  { id: "glm-5.3", name: "GLM 5.3", free: false },
  { id: "glm-5.3-flash", name: "GLM 5.3 Flash", free: false },
  { id: "deepseek-v4.1-flash", name: "DeepSeek v4.1 Flash", free: false },
  { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", free: false },
  { id: "qwen-4-max", name: "Qwen 4 Max", free: false },
  { id: "qwen-3.8-max", name: "Qwen 3.8 Max", free: false },
  { id: "glm-5.4-free", name: "GLM 5.4 Free", free: true },
  { id: "glm-5.3-free", name: "GLM 5.3 Free", free: true },
  { id: "glm-5.3-flash-free", name: "GLM 5.3 Flash Free", free: true },
  {
    id: "deepseek-v4.1-flash-free",
    name: "DeepSeek v4.1 Flash Free",
    free: true,
  },
  { id: "kimi-k3.1-pro-free", name: "Kimi K3.1 Pro Free", free: true },
  { id: "qwen-4-max-free", name: "Qwen 4 Max Free", free: true },
  { id: "qwen-3.8-max-free", name: "Qwen 3.8 Max Free", free: true },
];
