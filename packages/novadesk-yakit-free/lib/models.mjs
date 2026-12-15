// 免费模型清单（2026-11 实测 9 个 chat 模型全部 200）。
// qwen3.5-27b-free / embedding-free 在 chat/completions 上返回 404，未列入。
// 单独放在 lib/：index.mjs 是插件入口，只导出插件函数。
export const MODELS = [
  { id: "memfit-standard-free", name: "Yakit Standard 免费", reasoning: true },
  { id: "memfit-standard-thinking-free", name: "Yakit Standard Thinking 免费", reasoning: true },
  { id: "memfit-blade-free", name: "Yakit Blade 免费", reasoning: true },
  { id: "memfit-light-free", name: "Yakit Light 免费", reasoning: true },
  { id: "memfit-basic-free", name: "Yakit Basic 免费", reasoning: false },
  { id: "memfit-vision-free", name: "Yakit Vision 免费", reasoning: false, vision: true },
  { id: "memfit-deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash 免费", reasoning: true },
  { id: "memfit-glm-5.3-flash-free", name: "GLM-5.3 Flash 免费", reasoning: true },
  { id: "memfit-qwen3.8-flash-free", name: "Qwen3.8 Flash 免费", reasoning: true },
]
