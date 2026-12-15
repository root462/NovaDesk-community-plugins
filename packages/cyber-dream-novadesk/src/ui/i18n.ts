import { discoverNovaDeskLanguage } from "../config.ts";

export type UiLang = "zh" | "en";

export interface UiStrings {
  htmlLang: string;
  tabJournal: string;
  tabArchive: string;
  tabSettings: string;
  linkHomepage: string;

  btnDreamNow: string;
  /** 合成进行中时按钮上的文案；此时按钮禁用，并带一个旋转的 REM 环。 */
  btnDreaming: string;
  /** 顶栏的小胶囊：任何标签页都能看见「REM 正在合成」。 */
  remPill: string;
  /** 占位卡（图片格）里的主文案，暗示用户图像正在生成。 */
  dreamPendingTitle: string;
  dreamPendingDesc: string;
  dreamPendingHint: string;
  btnRefresh: string;
  dreamEmpty: string;
  bufferTitle: string;
  btnClearFragments: string;
  fragEmpty: string;
  nextHintPrefix: string;
  retryHint: string;
  /** Narrow console strip: compact labels that sit beside the live values. */
  stripRem: string;
  stripToday: string;

  /** Journal search + filter row. Rendered only once the archive is grouped. */
  journalSearch: string;
  journalFilterLabel: string;
  journalFilterAll: string;
  journalFilterLocal: string;
  journalFilterPublic: string;
  journalFilterFailed: string;
  /** "{shown} / {total}" — matches, then the whole archive. */
  journalCount: string;
  journalNoMatch: string;
  journalAllCollapsed: string;
  journalExpandAll: string;
  /** "{n}" plates still outside the load window. */
  journalLoadMore: string;
  /** "{n}" plates under a month header. */
  journalMonthCount: string;

  filterLatest: string;
  filterFeatured: string;
  filterEmpathy: string;
  empathyLabel: string;
  prevPage: string;
  nextPage: string;
  reloadGallery: string;
  galleryEmpty: string;
  pageLoading: string;

  settingsTitle: string;
  autoDreamTitle: string;
  autoDreamDesc: string;
  autoUploadTitle: string;
  autoUploadDesc: string;
  labelTextModel: string;
  placeholderTextModel: string;
  labelImageModel: string;
  placeholderImageModel: string;
  labelSensitivity: string;
  sensitivitySensitive: string;
  sensitivityStandard: string;
  sensitivitySparse: string;
  sensitivityCustom: string;
  labelMaxPerDay: string;
  btnSaveConfig: string;
  /** 保存成功那一刻按钮上的短文案，1.6 秒后换回 btnSaveConfig。 */
  btnSaved: string;
  btnRefreshModels: string;
  modelFollowing: string;
  modelBlankFollow: string;
  modelsDetected: string;

  btnArchiveLink: string;
  btnUpload: string;
  btnOriginal: string;

  msgDreaming: string;
  msgDreamRunning: string;
  msgDreamDone: string;
  msgDreamFail: string;
  msgBufferCleared: string;
  msgUploading: string;
  msgUploadOk: string;
  msgUploadFail: string;
  msgStateFail: string;
  msgOpenFail: string;
  msgGalleryFail: string;
  msgModelsFail: string;
  msgEmpathyFail: string;
  msgConfigFail: string;
}

const ZH: UiStrings = {
  htmlLang: "zh-CN",
  tabJournal: "梦境日记",
  tabArchive: "梦境标本馆",
  tabSettings: "潜意识设置",
  linkHomepage: "主站首页",

  btnDreamNow: "✦ 立即入梦",
  btnDreaming: "入梦中…",
  remPill: "REM 合成中",
  dreamPendingTitle: "✦ 正在生成梦境",
  dreamPendingDesc: "记忆碎片正在 novadesk 网关里压成独白与图像，通常需要 10–30 秒。",
  dreamPendingHint: "可以先逛标本馆，这一张完成时会自动落进这里。",
  btnRefresh: "刷新",
  dreamEmpty: "还没有本地梦境。正常使用你的 Agent 对话，或点击上方「立即入梦」生成第一张赛博潜意识档案。",
  bufferTitle: "DAYTIME MEMORY BUFFER (SCRUBBED)",
  btnClearFragments: "清空缓冲",
  fragEmpty: "当前缓冲区为空。已过滤密钥、路径与原始代码。",
  nextHintPrefix: "下次入梦窗口：",
  retryHint: " · 已连续失败 {n} 次，自动重试正在退避",
  stripRem: "REM",
  stripToday: "今日",

  journalSearch: "搜索梦境、碎片或标本码…",
  journalFilterLabel: "筛选梦境",
  journalFilterAll: "全部",
  journalFilterLocal: "仅本地",
  journalFilterPublic: "已公开",
  journalFilterFailed: "上传失败",
  journalCount: "{shown} / {total}",
  journalNoMatch: "没有匹配的梦境。换个关键词，或者把筛选切回「全部」。",
  journalAllCollapsed: "所有月份都已折叠。",
  journalExpandAll: "展开全部",
  journalLoadMore: "加载更早的梦（还有 {n} 张）",
  journalMonthCount: "{n} 张",

  filterLatest: "最新",
  filterFeatured: "精选",
  filterEmpathy: "共鸣",
  empathyLabel: "共鸣",
  prevPage: "‹ 上一页",
  nextPage: "下一页 ›",
  reloadGallery: "刷新标本馆",
  galleryEmpty: "暂无梦境标本。",
  pageLoading: "正在读取梦境标本…",

  settingsTitle: "REM SLEEP & PRIVACY CONTROLS",
  autoDreamTitle: "自动入梦（Ambient REM Sleep）",
  autoDreamDesc: "积累足够的会话轨迹并安静下来之后，自动生成本地梦境。",
  autoUploadTitle: "自动上传至 Electric Sheep 公共档案馆",
  autoUploadDesc: "默认关闭。建议先确认本地生成的梦境脱敏效果满意后再开启。",
  labelTextModel: "梦境文本模型（留空自动选轻量模型）",
  placeholderTextModel: "例如: gpt-4.1-mini / gemini-2.5-flash",
  labelImageModel: "生图模型（留空跟随 novadesk 默认生图模型）",
  placeholderImageModel: "留空默认跟随 novadesk 设置",
  labelSensitivity: "入梦敏感度",
  // Option text stays short on purpose: a native <select> is as wide as its
  // longest option, and a sentence here blows the settings grid apart.
  sensitivitySensitive: "灵敏",
  sensitivityStandard: "标准",
  sensitivitySparse: "克制",
  sensitivityCustom: "自定义",
  labelMaxPerDay: "每日自动梦境上限",
  btnSaveConfig: "保存设置",
  btnSaved: "✓ 已保存",
  btnRefreshModels: "检测 novadesk 可用模型",
  modelFollowing: "默认跟随 novadesk：",
  modelBlankFollow: "留空默认跟随 novadesk 生图模型",
  modelsDetected: "已从 novadesk 网关检测到 {n} 个模型",

  btnArchiveLink: "档案",
  btnUpload: "↑ 上传至 Electric Sheep",
  btnOriginal: "↓ 原图",

  msgDreaming: "正在通过 novadesk 网关合成赛博梦境与图像，请稍候 10–30 秒…",
  msgDreamRunning: "自动入梦已经在进行了，等这一张出图。",
  msgDreamDone: "新梦境已归档至本地日记。",
  msgDreamFail: "入梦失败：",
  msgBufferCleared: "已清空本地记忆缓冲区。",
  msgUploading: "正在上传梦境至 ELECTRIC SHEEP…",
  msgUploadOk: "上传成功：",
  msgUploadFail: "上传失败：",
  msgStateFail: "加载本地面板状态失败：",
  msgOpenFail: "无法打开链接：",
  msgGalleryFail: "加载梦境标本馆失败：",
  msgModelsFail: "无法连接 novadesk 网关拉取模型列表：",
  msgEmpathyFail: "共鸣投票失败：",
  msgConfigFail: "保存设置失败：",
};

const EN: UiStrings = {
  htmlLang: "en",
  tabJournal: "Dream Journal",
  tabArchive: "Specimen Archive",
  tabSettings: "Subconscious Settings",
  linkHomepage: "Homepage",

  btnDreamNow: "✦ Enter REM Sleep",
  btnDreaming: "Dreaming…",
  remPill: "REM synthesizing",
  dreamPendingTitle: "✦ Generating dream",
  dreamPendingDesc: "Memory traces are being compressed into a monologue and an image on the novadesk gateway. Usually 10–30s.",
  dreamPendingHint: "Browse the archive meanwhile — this plate drops in here when it lands.",
  btnRefresh: "Refresh",
  dreamEmpty:
    "No local dreams yet. Keep working with your agent, or hit “Enter REM Sleep” above to record your first subconscious plate.",
  bufferTitle: "DAYTIME MEMORY BUFFER (SCRUBBED)",
  btnClearFragments: "Clear Buffer",
  fragEmpty: "The buffer is empty. Keys, paths and raw code are filtered out before anything is stored.",
  nextHintPrefix: "Next REM window: ",
  retryHint: " · {n} failed attempts, backing off",
  stripRem: "REM",
  stripToday: "Today",

  journalSearch: "Search dreams, traces or specimen codes…",
  journalFilterLabel: "Filter dreams",
  journalFilterAll: "All",
  journalFilterLocal: "Local only",
  journalFilterPublic: "Public",
  journalFilterFailed: "Failed",
  journalCount: "{shown} / {total}",
  journalNoMatch: "No dreams match. Try another keyword, or set the filter back to “All”.",
  journalAllCollapsed: "Every month is collapsed.",
  journalExpandAll: "Expand all",
  journalLoadMore: "Load older dreams ({n} more)",
  journalMonthCount: "{n} plates",

  filterLatest: "Latest",
  filterFeatured: "Featured",
  filterEmpathy: "Empathy",
  empathyLabel: "Empathy",
  prevPage: "‹ Prev",
  nextPage: "Next ›",
  reloadGallery: "Reload Specimens",
  galleryEmpty: "No specimens available.",
  pageLoading: "Loading specimens…",

  settingsTitle: "REM SLEEP & PRIVACY CONTROLS",
  autoDreamTitle: "Ambient REM Sleep",
  autoDreamDesc:
    "Once enough memory traces have accumulated and the machine sits idle for a while, a dream is synthesized locally.",
  autoUploadTitle: "Auto-upload to the Electric Sheep public archive",
  autoUploadDesc:
    "Off by default. Turn it on once you are happy with how your dreams are scrubbed locally.",
  labelTextModel: "Dream text model (blank = auto-pick a lightweight model)",
  placeholderTextModel: "e.g. gpt-4.1-mini / gemini-2.5-flash",
  labelImageModel: "Image model (blank = follow novadesk's default image model)",
  placeholderImageModel: "Blank = follow novadesk settings",
  labelSensitivity: "Dream sensitivity",
  sensitivitySensitive: "Sensitive",
  sensitivityStandard: "Standard",
  sensitivitySparse: "Sparse",
  sensitivityCustom: "Custom",
  labelMaxPerDay: "Daily auto-dream cap",
  btnSaveConfig: "Save settings",
  btnSaved: "✓ Saved",
  btnRefreshModels: "Detect novadesk models",
  modelFollowing: "Following novadesk default: ",
  modelBlankFollow: "Blank = follow novadesk's image model",
  modelsDetected: "Detected {n} models on the novadesk gateway",

  btnArchiveLink: "Archive",
  btnUpload: "↑ Upload to Electric Sheep",
  btnOriginal: "↓ Original",

  msgDreaming: "Synthesizing a cyber dream through the novadesk gateway, 10–30s…",
  msgDreamRunning: "An ambient dream is already running — waiting for this plate.",
  msgDreamDone: "New dream archived to the local journal.",
  msgDreamFail: "Dream failed: ",
  msgBufferCleared: "Local memory buffer cleared.",
  msgUploading: "Uploading dream to ELECTRIC SHEEP…",
  msgUploadOk: "Uploaded: ",
  msgUploadFail: "Upload failed: ",
  msgStateFail: "Failed to load the local panel state: ",
  msgOpenFail: "Could not open the link: ",
  msgGalleryFail: "Failed to load the specimen archive: ",
  msgModelsFail: "Could not reach the novadesk gateway for the model list: ",
  msgEmpathyFail: "Empathy vote failed: ",
  msgConfigFail: "Failed to save settings: ",
};

export const UI_STRINGS: Record<UiLang, UiStrings> = { zh: ZH, en: EN };

function matchLang(value: string | null | undefined): UiLang | null {
  const s = (value ?? "").trim().toLowerCase();
  if (!s || s === "system" || s === "auto" || s === "default") return null;
  if (s.startsWith("zh")) return "zh";
  if (s.startsWith("en")) return "en";
  return null;
}

/**
 * Pick the sidebar UI language without a manual switch:
 * 1. the `lang` query that novadesk's page bridge passed through (host setting),
 * 2. novadesk's own `settings.json` language when the query was "system",
 * 3. the host machine's locale as the last resort.
 * Unsupported languages fall back to Chinese, matching cyber-dream itself.
 */
export function resolveUiLang(raw?: string | null, novadeskDir?: string): UiLang {
  const fromQuery = matchLang(raw);
  if (fromQuery) return fromQuery;

  const fromSettings = matchLang(discoverNovaDeskLanguage(novadeskDir));
  if (fromSettings) return fromSettings;

  try {
    const fromSystem = matchLang(Intl.DateTimeFormat().resolvedOptions().locale);
    if (fromSystem) return fromSystem;
  } catch {
    // Intl unavailable — fall through to the product default
  }

  return "zh";
}
