export const PROVIDER = "super-xiaoai";
export const PROVIDER_NAME = "超级小爱";

export const HOST = "https://api.miclaw.xiaomi.net";

// The gateway appends `/chat/completions` or `/responses` to this.
export const BASE = `${HOST}/osbot/pc/llm/v2`;

// Required by the upstream billing router on every LLM request.
export const LLM_QUERY = {
  bizId: "xiaoai_pc",
  featureId: "common",
  isFirstQuery: "false",
};

export const QUOTA_PATH =
  "/osbot/pc/user/v2/status?bizId=xiaoai_pc&featureId=common";

export const ACCOUNT = "https://account.xiaomi.com";
export const AUTH2_URL = `${ACCOUNT}/pass/serviceLoginAuth2`;
export const SERVICE_LOGIN_URL = `${ACCOUNT}/pass/serviceLogin`;

// Business sid that scopes the serviceToken to LLM calls.
export const SID = "miclaw";

// account.xiaomi.com only delivers SMS 2FA to this Dalvik UA.
export const ANDROID_UA =
  "Dalvik/2.1.0 (Linux; U; Android 16; 2509FPN0BC Build/BP2A.250605.031.A3)";

// The serviceToken mint leg rejects the Dalvik UA.
export const PC_UA =
  "miNative PC/Normal(Apple Mac16,10) Darwin/25.6.0 SDKV/0.0.1 MK/TWFjLW1pbmkubGFu L/zh-CN DEVT/UEM= DEVS/TWFj BRA/QXBwbGU= APP/Xiaomi miclaw APPV/0.0.1-beta.114+a3e3203f Chrome/144.0.7559.111";

export const NODE_UA = "node";

// Re-mint the serviceToken this long after the previous mint.
export const SERVICE_TOKEN_TTL_MS = 20 * 60 * 60 * 1000;

export const REFRESH_LEAD_MS = 30 * 60 * 1000;

// `key` is what an agent writes after `<provider>/`; `id` is the API id, which
// carries the vendor prefix the upstream router requires.
const M = (key, id, name, context, output, input, extra = {}) => [
  key,
  {
    id,
    name,
    limit: { context, output },
    tool_call: true,
    reasoning: true,
    modalities: { input },
    cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
    ...extra,
  },
];

export const MODELS = Object.fromEntries([
  M("mimo", "xiaomi/mimo", "MiMo", 1_000_000, 128_000, ["text", "image"]),
  M("mimo-pro", "xiaomi/mimo-pro", "MiMo Pro", 1_000_000, 128_000, ["text"]),
  M("mimo-v2.5", "xiaomi/mimo-v2.5", "MiMo v2.5", 1_000_000, 128_000, [
    "text",
    "image",
    "video",
    "audio",
  ]),
  M(
    "mimo-v2.5-pro",
    "xiaomi/mimo-v2.5-pro",
    "MiMo v2.5 Pro",
    1_000_000,
    128_000,
    ["text"],
  ),
  M(
    "mimo-v2.6-flash",
    "xiaomi/mimo-v2.6-flash",
    "MiMo v2.6 Flash",
    1_000_000,
    128_000,
    ["text", "image", "video", "audio"],
  ),
  M(
    "mimo-v2.6-pro",
    "xiaomi/mimo-v2.6-pro",
    "MiMo v2.6 Pro",
    1_000_000,
    128_000,
    ["text", "image", "video", "audio"],
  ),
  M(
    "mimo-v2.6-pro-ultraspeed",
    "xiaomi/mimo-v2.6-pro-ultraspeed",
    "MiMo v2.6 Pro UltraSpeed",
    1_000_000,
    128_000,
    ["text", "image", "video", "audio"],
  ),
  M(
    "mimo-claw-0301",
    "xiaomi/mimo-claw-0301",
    "MiMo Claw 0301",
    262_144,
    128_000,
    ["text"],
    {
      status: "deprecated",
    },
  ),
  M("minimax-m2.5", "xiaomi/MiniMax-M2.5", "MiniMax M2.5", 204_800, 131_072, [
    "text",
  ]),
  M("kimi-k2.5", "xiaomi/kimi-k2.5", "Kimi K2.5", 262_144, 262_144, [
    "text",
    "image",
    "video",
  ]),
  M("glm-5", "xiaomi/glm-5", "GLM-5", 204_800, 131_072, ["text"]),
  M(
    "deepseek-v4-flash",
    "deepseek/deepseek-v4-flash",
    "DeepSeek V4 Flash",
    1_000_000,
    393_216,
    ["text", "image"],
  ),
  M(
    "deepseek-v4-pro",
    "deepseek/deepseek-v4-pro",
    "DeepSeek V4 Pro",
    1_000_000,
    393_216,
    ["text"],
  ),
]);

export const DEFAULT_MODEL = "mimo-v2.6-pro";
