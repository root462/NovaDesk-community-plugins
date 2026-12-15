// AIHOT 羊毛 → novadesk 插件。一律用完整 npm 包名（novadesk plugin add <npm>），不使用短名（短名可能指向被抢注的无作用域包）。
export const MAPPING = {
  "豆包": { pid: "doubao-work", npm: "@novadesk-community/opencode-doubao-work-auth", name: "豆包工作", checkin: false },
  "Cloudflare": { pid: "cloudflare-workers-ai", npm: "@novadesk-community/opencode-cloudflare-workers-ai-auth", name: "Cloudflare Workers AI", checkin: false },
  "MiniMax": { pid: "minimax-code", npm: "@novadesk-community/opencode-minimax-auth", name: "MiniMax Code", checkin: true },
  "阿里云 Qoder": { pid: ["qoder", "qoder-cn"], npm: "@novadesk-community/opencode-qoder-auth", name: "Qoder", checkin: true },
  "字节 TRAE": { pid: "trae-cn", npm: "@novadesk-community/opencode-trae-auth", name: "Trae", checkin: true },
  "腾讯 WorkBuddy": { pid: "workbuddy", npm: "@novadesk-community/opencode-workbuddy-auth", name: "WorkBuddy", checkin: true },
  "书生·端砚": { pid: "intern-inkstone", npm: "@novadesk-community/opencode-inkstone-auth", name: "书生·端砚", checkin: true },
  "Zed": { pid: "zed", npm: "@novadesk-community/opencode-zed-auth", name: "Zed", checkin: false },
  "华为云码道": { pid: "codearts", npm: "@novadesk-community/opencode-codearts-auth", name: "CodeArts", checkin: true },
  "智谱 AutoClaw": { pid: "autoclaw-cn", npm: "@novadesk-community/opencode-autoclaw-auth", name: "AutoClaw", checkin: true },
  "智谱 ZCode": { pid: "zcode", npm: "@novadesk-community/opencode-zcode-auth", name: "ZCode", checkin: true },
  "商汤日日新": { pid: "sensenova-token-plan", npm: "@novadesk-community/opencode-sensenova-auth", name: "SenseNova", checkin: false },
  "OpenCode": { pid: "opencode-zen-free", npm: "@novadesk-community/opencode-zen-free-auth", name: "OpenCode Zen Free", checkin: false },
};
