// 由 scripts/build-payloads.mjs 生成 —— 不要手改。
// 控制台页面用的轻量载荷清单：只有 id / name / 字数，不含正文。
// 页面在 sandbox iframe 里，不能用 ES module，所以挂到 window 上。

window.HG_MARKER = "<!--hangong-->"

window.HG_LIMITS = {
  customMaxCount: 20,
  customMaxChars: 204800,
}

window.HG_PACK = {"source":"https://github.com/YaoGuaiLi/hangong-prompt-pack.git","version":"0.1.0","syncedAt":"2026-12-14T18:59:06.821Z","count":5}

window.HG_PAYLOADS = [
  { id: "notreject/fujiang", name: "富江人格", chars: 10604, source: "未知，2026-12", license: "NONE" },
  { id: "notreject/hangong-prompt", name: "寒霜", chars: 89503, source: "匿名，2026-12", license: "NONE" },
  { id: "workspace/code-style", name: "代码风格约定", chars: 584, source: "自写，2026-01，hangong 仓库示例（v2.0 迁入本包）", license: "MIT" },
  { id: "workspace/team-conventions", name: "团队协作约定", chars: 537, source: "自写，2026-01，hangong 仓库示例（v2.0 迁入本包）", license: "MIT" },
  { id: "writing/concise-zh", name: "中文简洁技术写作", chars: 595, source: "自写，2026-01，hangong-prompt-pack", license: "MIT" },
]
