// 由 scripts/extract-novadesk-data.mjs 生成 —— 不要手改。
// 构建时从本机 novadesk 状态文件提取（agent 名单 / 供应商与模型 / 路由组）。
// 桥接不提供这些 read（只有 providers:list / usage:summary），所以走构建时快照；
// 供应商列表在运行时还会先尝试 novadesk.read("providers:list")。
// 状态文件不存在时这里是空表，页面回退到 page/agents.js 与内置名单。

window.HG_NOVADESK_DATA = {
 "AGENTS": [
  {
   "id": "agy",
   "name": "Antigravity CLI"
  },
  {
   "id": "alma",
   "name": "Alma"
  },
  {
   "id": "astrbot",
   "name": "AstrBot"
  },
  {
   "id": "cherrystudio",
   "name": "Cherry Studio"
  },
  {
   "id": "claude",
   "name": "Claude Code"
  },
  {
   "id": "claude-desktop",
   "name": "Claude Desktop"
  },
  {
   "id": "cline",
   "name": "Cline"
  },
  {
   "id": "codebuddy",
   "name": "CodeBuddy"
  },
  {
   "id": "codex",
   "name": "Codex"
  },
  {
   "id": "cursor",
   "name": "Cursor CLI"
  },
  {
   "id": "dsh",
   "name": "DeepSeek Harness"
  },
  {
   "id": "gemini",
   "name": "Gemini CLI"
  },
  {
   "id": "grok",
   "name": "Grok Build"
  },
  {
   "id": "hanako",
   "name": "OpenHanako"
  },
  {
   "id": "hermes",
   "name": "Hermes Agent"
  },
  {
   "id": "kilo",
   "name": "Kilo Code"
  },
  {
   "id": "kimi",
   "name": "Kimi Code"
  },
  {
   "id": "minimax-design",
   "name": "MiniMax Design"
  },
  {
   "id": "openbot",
   "name": "OpenBot"
  },
  {
   "id": "openclaw",
   "name": "OpenClaw"
  },
  {
   "id": "opencode",
   "name": "OpenCode"
  },
  {
   "id": "openmausbot",
   "name": "OpenMausBot"
  },
  {
   "id": "pi",
   "name": "Pi"
  },
  {
   "id": "qoder",
   "name": "Qoder"
  },
  {
   "id": "qwen",
   "name": "Qwen Code"
  },
  {
   "id": "qwenpaw",
   "name": "QwenPaw"
  },
  {
   "id": "t3code",
   "name": "T3 Code"
  },
  {
   "id": "vscode",
   "name": "VS Code"
  },
  {
   "id": "workbuddy",
   "name": "WorkBuddy"
  },
  {
   "id": "zcode",
   "name": "ZCode"
  },
  {
   "id": "zed",
   "name": "Zed"
  }
 ],
 "PROVIDERS": [
  {
   "id": "123nhh",
   "name": "123nhh"
  },
  {
   "id": "42-api",
   "name": "42 API"
  },
  {
   "id": "9router",
   "name": "9router"
  },
  {
   "id": "agent-router",
   "name": "Agent Router"
  },
  {
   "id": "agnes",
   "name": "Agnes"
  },
  {
   "id": "ai-hybgzs",
   "name": "黑与白"
  },
  {
   "id": "anyrouter",
   "name": "anyrouter"
  },
  {
   "id": "api666-zzzcoding",
   "name": "千刀"
  },
  {
   "id": "apikey",
   "name": "Apikey | 福利公益"
  },
  {
   "id": "astudio",
   "name": "astudio"
  },
  {
   "id": "cloudflare-workers-ai",
   "name": "cloudflare-workers-ai"
  },
  {
   "id": "cloudflare-workers-ai-plugin",
   "name": "cloudflare-workers-ai-plugin"
  },
  {
   "id": "codearts",
   "name": "codearts"
  },
  {
   "id": "deepseek",
   "name": "DeepSeek"
  },
  {
   "id": "dumate",
   "name": "dumate"
  },
  {
   "id": "e-c-h-e",
   "name": "猫猫头"
  },
  {
   "id": "emrank",
   "name": "EMRank | 决策"
  },
  {
   "id": "freegg",
   "name": "FreeGG"
  },
  {
   "id": "gemini",
   "name": "gemini"
  },
  {
   "id": "grsai",
   "name": "Grsai"
  },
  {
   "id": "howtofix",
   "name": "howtofix"
  },
  {
   "id": "intern-inkstone",
   "name": "intern-inkstone"
  },
  {
   "id": "minimax-code",
   "name": "minimax-code"
  },
  {
   "id": "minimax-code-global",
   "name": "minimax-code-global"
  },
  {
   "id": "modelscope",
   "name": "ModelScope"
  },
  {
   "id": "moyu",
   "name": "魔芋AI"
  },
  {
   "id": "numes",
   "name": "Numes"
  },
  {
   "id": "nvidia",
   "name": "NVIDIA NIM"
  },
  {
   "id": "officeace",
   "name": "officeace"
  },
  {
   "id": "opencode-zen",
   "name": "OpenCode Zen"
  },
  {
   "id": "openrouter",
   "name": "OpenRouter"
  },
  {
   "id": "orbitix",
   "name": "Orbitix"
  },
  {
   "id": "our-free-model",
   "name": "our-free-model"
  },
  {
   "id": "qoder",
   "name": "qoder"
  },
  {
   "id": "qoder-cn",
   "name": "qoder-cn"
  },
  {
   "id": "raccoon",
   "name": "raccoon"
  },
  {
   "id": "superqiyu",
   "name": "奇遇"
  },
  {
   "id": "tiancai",
   "name": "天才的隐藏窝"
  },
  {
   "id": "token-stellaisle",
   "name": "飓星"
  },
  {
   "id": "trae-cn",
   "name": "trae-cn"
  },
  {
   "id": "ultra-router",
   "name": "Ultra Router - 艺の公益站"
  },
  {
   "id": "vercel",
   "name": "Vercel AI Gateway"
  },
  {
   "id": "vps",
   "name": "运转"
  },
  {
   "id": "vulbox",
   "name": "vulbox"
  },
  {
   "id": "workbuddy",
   "name": "workbuddy"
  },
  {
   "id": "workbuddy-ai",
   "name": "workbuddy-ai"
  },
  {
   "id": "xingchi",
   "name": "星驰API公益站"
  },
  {
   "id": "zcode",
   "name": "zcode"
  }
 ],
 "PROVIDER_MODELS": {
  "zcode": [
   "GLM-5.3-Flash"
  ],
  "workbuddy-ai": [
   "hy4std",
   "deepseek-v4.1-flash-sg",
   "glm-5.3-flash",
   "minimax-m3.1-flash",
   "glm-5.3",
   "hy4flash-free",
   "deepseek-v4.1-flash"
  ],
  "raccoon": [
   "sn-glm-5-3",
   "sn-glm-5-3-flash",
   "sn-deepseek-v4-1-flash-1017"
  ],
  "9router": [
   "Pro",
   "ag/gemini-4-argon-medium"
  ],
  "workbuddy": [
   "auto",
   "hy4std",
   "hy4flash-free",
   "hy4flash",
   "deepseek-v4.1-flash",
   "glm-5.4",
   "glm-5.3",
   "glm-5.3-flash",
   "glm-5.2",
   "space-bunny",
   "minimax-m3.1-flash",
   "kimi-k3.1-pro",
   "kimi-k3-1",
   "kimi-k2.8-preview",
   "deepseek-v4-pro",
   "mimo-v2.6-pro"
  ],
  "superqiyu": [
   "gpt-6.1-sol",
   "gpt-6-sol",
   "gpt-6-astra"
  ],
  "qoder": [
   "qfmodel",
   "kmodel_latest",
   "gfmodel",
   "dfmodel",
   "qmodel_38max"
  ],
  "modelscope": [
   "deepseek-ai/DeepSeek-V4.1-Flash-1017",
   "ZhipuAI/GLM-5.2"
  ],
  "moyu": [
   "DeepSeek-V4.1-flash",
   "DeepSeek-V4.1-Flash-1017",
   "glm-5.3",
   "glm-5.3-flash",
   "kimi-k3",
   "kimi-k3.1-pro",
   "MiniMax-H3",
   "MiniMax-H3-Fast",
   "MiniMax-H3-Max"
  ],
  "opencode-zen": [
   "big-pickle",
   "mimo-v2.6-flash-free",
   "deepseek-v4.1-flash-free",
   "iceman-free",
   "flint-40b-free",
   "nemotron-3.5-super-vl-free",
   "nemotron-3.5-lightning-free",
   "hy4-flash-free"
  ],
  "api666-zzzcoding": [
   "gpt-6.1-sol",
   "gpt-6-astra"
  ],
  "e-c-h-e": [
   "grok-4.7",
   "claude-sonnet-5.5-chat"
  ],
  "apikey": [
   "gpt-6-astra",
   "gpt-6-luna",
   "gpt-6-sol",
   "gpt-6.1-sol",
   "gpt-6.2-astra",
   "gpt-6.2-sol",
   "gpt6.2-sol",
   "gemini-4-neon",
   "gemini-4-argon",
   "gemini-4-hydrogen-sonar",
   "gemini-4-hydrogen",
   "gemini-4-carbon",
   "gemini-4-hydrogen-tiered"
  ],
  "ai-hybgzs": [
   "deepseek-ai/deepseek-v4.1-flash",
   "z-ai/glm-5.3-flash",
   "minimaxai/minimax-m3.1-flash",
   "minimax-m3.1-flash",
   "stepfun-ai/step-5-preview",
   "step-5-preview",
   "moonshotai/kimi-k3.1-pro",
   "deepseek-ai/DeepSeek-V4.1-Flash-1017"
  ],
  "our-free-model": [
   "stepfun-ai/step-5-preview",
   "kilo-auto/free",
   "baidu/ernie-5.5-flash-preview:free",
   "liquid/lfm-3-1.7b:free",
   "recursive/flint-v1.0:free",
   "nvidia/nemotron-3.5-super-vl:free",
   "nvidia/nemotron-3.5-lightning:free",
   "cohere/north-mini-code:free",
   "nvidia/nemotron-3-ultra-550b-a55b:free",
   "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
   "openrouter/free",
   "stealth/glyph-cluster",
   "opencode/deepseek-v4.1-flash-free",
   "lobsterai/deepseek-v4-pro",
   "lobsterai/MiniMax-M3",
   "lobsterai/deepseek-v4-flash",
   "lobsterai/qwen3.7-max",
   "lobsterai/qwen3.7-plus",
   "lobsterai/glm-5.2"
  ],
  "xingchi": [
   "gpt-6.1-sol",
   "gpt-6-astra"
  ],
  "officeace": [
   "deepseek-v4.1-flash",
   "glm-5.3",
   "openpangu-2.1-pro",
   "kimi-k3.1-pro-highspeed",
   "kimi-k3",
   "glm-5.3-flash",
   "deepseek-v4-flash-0731"
  ],
  "anyrouter": [
   "gpt-6-astra-cc-format",
   "gpt-6.1-sol",
   "gpt-6-astra",
   "gemini-2.5-pro",
   "gpt-5-codex"
  ],
  "numes": [
   "dealignai/deepseek-v4.1-flash-uncensored-fp8",
   "dealignai/glm-5.3-flash-uncensored-fp8",
   "deepseek/deepseek-v4.1-flash",
   "z-ai/glm-5.3-flash",
   "uniboshi/kimi-k3-abliterated-v1",
   "ealignai/glm-5.3-uncensored-fp8",
   "z-ai/glm-5.3"
  ],
  "openrouter": [
   "inclusionai/ling-3.2-flash:free",
   "baidu/ernie-5.5-flash-preview:free",
   "liquid/lfm-3-1.7b:free",
   "particle-ai/particle-1:free",
   "recursive/flint-v1.0:free",
   "nvidia/nemotron-3.5-super-vl:free",
   "dots-studio/dots-3-note-preview:free",
   "nvidia/nemotron-3.5-lightning:free",
   "cohere/north-mini-code:free",
   "nvidia/nemotron-3-ultra-550b-a55b:free",
   "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
   "google/lyria-3-clip-preview",
   "openrouter/free",
   "perplexity/pplx-decider-flash-v1.3:free",
   "perplexity/pplx-decider-v1.3:free"
  ],
  "grsai": [
   "gpt-6-astra",
   "gpt-6.1-sol",
   "gpt-6.1-terra"
  ],
  "agnes": [
   "agnes-image-2.1-flash",
   "agnes-image-2.0-flash",
   "agnes-image-2.5-flash",
   "agnes-2.5-pro-alpha",
   "agnes-video-2.5-flash",
   "agnes-3.0-flash",
   "agnes-video-2.5",
   "agnes-2.5-flash",
   "agnes-2.5-pro",
   "agnes-2.5-pro-beta"
  ],
  "tiancai": [
   "[福利]deepseek-v4.1-flash-1017",
   "[福利]hy3",
   "codestral-latest",
   "command-r-plus-08-2024",
   "e2b-queen-uncensored",
   "gpt-oss-120b",
   "muse-glimmer-30b-br",
   "nai-diffusion-4-5-full",
   "nemo-2407-heretic",
   "nemotron-3-nano-omni-br",
   "openai-fast",
   "qwen3-30b-a3b",
   "qwen3.8-27b",
   "vlm-diffusiongemma-26b"
  ],
  "vercel": [
   "alibaba/qwen3.8-omni-flash",
   "bytedance/seed-2.1-turbo",
   "inclusionai/ling-3.1-flash",
   "meituan/longcat-2.5",
   "meta/muse-spark-open",
   "minimax/minimax-m2.7-highspeed",
   "minimax/minimax-m3.1-flash",
   "moonshotai/kimi-k2.7-code",
   "nvidia/nemotron-3-ultra-550b-a55b",
   "nvidia/nemotron-3.5-super-vl",
   "xiaomi/mimo-v2.6-flash"
  ],
  "agent-router": [
   "gpt-5.6-sol",
   "gpt-6.1-sol"
  ],
  "howtofix": [
   "grok-4.6",
   "hy4-flash-free",
   "deepseek-v4-flash-0731",
   "grok-4.6-liberated",
   "grok-4.5",
   "glm-5.3-flash",
   "grok-4.5-liberated",
   "minimax-m2.7",
   "grok-4.7",
   "grok-4.7-liberated"
  ],
  "123nhh": [
   "minimax-m3.1-flash",
   "step-5-preview",
   "grok-4.7",
   "deepseek-ai/DeepSeek-V4.1-Flash-1017",
   "grok-4.6",
   "openrouter/free"
  ],
  "freegg": [
   "gpt-6.1-sol"
  ],
  "ultra-router": [
   "deepseek-v4.1-flash",
   "codex-auto-review",
   "glm-5.3-flash",
   "trae-cn/volc/deepseek-v4-1-flash"
  ],
  "42-api": [
   "grok-4.7",
   "grok-4.7-build-fast",
   "MiniMax-M2.7",
   "step-5-preview",
   "MiniMax-M2.7-highspeed",
   "deepseek-v4-flash",
   "deepseek-v4.1-flash-1017",
   "deepseek-v4.1-flash"
  ],
  "emrank": [
   "BAAI/bge-base-en-v1.5",
   "BAAI/bge-large-en-v1.5",
   "BAAI/bge-m3",
   "BAAI/bge-small-en-v1.5",
   "Qwen/Qwen3-Embedding-0.6B",
   "Qwen/Qwen3-Embedding-8B",
   "Qwen/Qwen3-Reranker-8B",
   "cohere/embed-english-light-v3.0",
   "cohere/embed-english-v3.0",
   "cohere/embed-multilingual-light-v3.0",
   "cohere/embed-multilingual-v3.0",
   "cohere/embed-v4.0",
   "google/embeddinggemma-300m",
   "jina/jina-reranker-v3",
   "openai/text-embedding-3-large[official]",
   "openai/text-embedding-3-small",
   "openai/text-embedding-3-small[official]",
   "pfnet/plamo-embedding-1b",
   "voyage/rerank-2.5",
   "voyage/rerank-2.5-lite",
   "voyage/voyage-3-lite",
   "voyage/voyage-4",
   "voyage/voyage-4-large",
   "voyage/voyage-4-lite",
   "voyage/voyage-code-2",
   "voyage/voyage-code-3",
   "voyage/voyage-multimodal-3.5",
   "cloudflare/clef",
   "cloudflare/clef-flash",
   "openai/gpt-6-luna-decisions",
   "typesafe/jev-1.13.0[slow]",
   "typesafe/jev[slow]"
  ],
  "nvidia": [
   "bigcode/starcoder2-15b",
   "fastino/gliner2-pii",
   "google/gemma-3-12b-it",
   "google/gemma-3-4b-it",
   "google/gemma-4-31b-it",
   "meta/muse-glimmer-30b",
   "minimaxai/minimax-m3.1-flash",
   "mistralai/mistral-large-4-1t-a52b",
   "moonshotai/kimi-k3.1-pro",
   "nvidia/ai-synthetic-video-detector",
   "nvidia/cosmos-reason2-8b",
   "nvidia/embed-qa-4",
   "nvidia/ising-calibration-1.5-31b",
   "nvidia/llama-3.1-nemoguard-8b-topic-control",
   "nvidia/llama-3.1-nemotron-safety-guard-8b-v3",
   "nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1",
   "nvidia/llama-3.2-nv-embedqa-1b-v1",
   "nvidia/nemotron-3-embed-1b",
   "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
   "nvidia/nemotron-3-ultra-550b-a55b",
   "nvidia/nemotron-3.5-bolt-e4b",
   "nvidia/nemotron-3.5-content-safety",
   "nvidia/nemotron-3.5-embed-1b",
   "nvidia/nemotron-3.5-embed-8b",
   "nvidia/nemotron-3.5-lightning-30b-a3b",
   "nvidia/nemotron-3.5-super-vl-120b-a12b",
   "nvidia/nv-embedqa-mistral-7b-v2",
   "nvidia/nvclip",
   "nvidia/riva-translate-4b-instruct-v2",
   "poolside/laguna-xs-2.1",
   "snowflake/arctic-embed-l",
   "stepfun-ai/step-5-preview",
   "z-ai/glm-5.3-flash"
  ],
  "vps": [
   "mistral/deepseek-v4-1-flash-1017",
   "local-probe/echo"
  ],
  "token-stellaisle": [
   "deepseek-v4-pro",
   "deepseek-v4.1-flash",
   "glm-5.3-flash",
   "glm-5.3"
  ]
 },
 "ROUTING_GROUPS": [
  {
   "id": "auto-deepseek-v4-1-flash",
   "name": "大肥鱼",
   "members": 25
  },
  {
   "id": "auto-grok-4-7",
   "name": "Grok 4.X",
   "members": 11
  },
  {
   "id": "cheap-first",
   "name": "便宜优先",
   "members": 3
  },
  {
   "id": "never-stuck",
   "name": "永不卡住",
   "members": 12
  },
  {
   "id": "smart-split",
   "name": "强者强",
   "members": 2
  }
 ]
}
