// Bilingual i18n helper synced with novadesk.theme.lang (zh / zh-TW / en).
(function () {
  "use strict"

  var ZH = {
    "Prompt Studio": "提示词工作室",
    "Plugin enabled": "插件已开启",
    "Plugin disabled": "插件已关闭",
    "Plugin paused": "插件已关闭",
    "Plugin enabled immediately.": "插件已开启并实时生效。",
    "Plugin disabled immediately.": "插件已关闭并实时生效。",
    "Syncing switch state…": "正在同步开关状态…",
    "Master switch is off. Requests and responses pass through unchanged; you can still edit and manage presets.": "插件已关闭：当前不会修改任何请求或响应，你仍可自由编辑、切换与导入导出预设。",
    "Paused": "已暂停",
    "Active preset": "当前预设",
    "Preset": "预设",
    "Default preset": "默认预设",
    "New": "新建",
    "Rename": "重命名",
    "Duplicate": "复制",
    "Import": "导入",
    "Export": "导出",
    "Delete": "删除",
    "Rename preset": "重命名预设",
    "Preset name": "预设名称",
    "Delete preset": "删除预设",
    "At least one preset must remain.": "至少保留一个预设（如需暂停可关闭顶部插件总开关）。",
    "Save": "保存",
    "Cancel": "取消",
    "Confirm": "确认",
    "Apply": "确认",
    "Close": "关闭",
    "Edit": "编辑",
    "Enabled": "启用",
    "Active": "启用",
    "Status": "状态",
    "Name": "名称",
    "Role": "角色",

    "Targeting Scope": "生效范围",
    "Global": "全局",
    "Custom": "自定义",
    "Custom (All requests)": "自定义（全部请求）",
    "filters": "项过滤",
    "Global mode: applies to all requests passing through novadesk.": "全局模式：对所有经过 NovaDesk 的请求生效。",
    "Custom mode: all conditions are optional. Empty means match all; filled conditions combine with AND.": "自定义模式：以下条件均为可选，留空表示不限制，填写多个条件时需同时满足（AND）。",
    "Provider IDs (optional)": "供应商 ID（可选）",
    "Provider IDs": "供应商 ID",
    "Leave empty to match all providers. Supports * wildcard.": "留空则对所有供应商生效，支持 * 通配符。",
    "Add provider ID (supports * wildcard) and press Enter…": "输入供应商 ID（支持 * 通配符）回车添加…",
    "Configured in novadesk:": "NovaDesk 已配置供应商：",
    "Models (optional)": "模型前缀（可选）",
    "Models": "模型",
    "Add model prefix (e.g. gemini-2.5, google/gemini) and press Enter…": "输入模型前缀（如 gemini-2.5、google/gemini）回车添加…",
    "Agents (optional)": "客户端 Agent（可选）",
    "Agents": "Agent",
    "Add agent ID (e.g. claude, codex, pi, opencode) and press Enter…": "输入 Agent ID（如 claude、codex、pi、opencode）回车添加…",
    "Quick pick:": "快捷选择：",

    "Prompt Configuration": "提示词配置",
    "Advanced Orchestration": "高级编排模式",
    "Arrange system, user, assistant prompts & markers": "自由编排系统/用户/助手提示词与原对话顺序",
    "Advanced orchestration: toggle, drag to reorder, and click Edit to open the prompt editor.": "高级编排模式：支持独立开关、拖拽排序，点击「编辑」打开完整提示词编辑界面。",
    "Simple mode: injects a single system prompt (click Edit to open editor with search & replace).": "默认简单模式：注入单条系统提示词（点击「编辑」打开编辑器与搜索替换）。",
    "entries": "条启用",
    "chars": "字符",
    "lines": "行",
    "(Empty — click Edit to write prompt)": "（空 — 点击「编辑」编写系统提示词）",
    "Untitled prompt": "未命名提示词",
    "Untitled regex": "未命名正则",
    "When request already has a system prompt": "当请求已有系统提示词时",
    "Keep original only (do not override)": "仅保留原系统提示词（不追加）",
    "Append after original (keeps prompt cache)": "追加到原系统提示词之后（推荐，保护 Prompt Cache）",
    "Prepend before original (New API style)": "前置到原系统提示词之前（New API 风格）",
    "Replace original system prompt completely (not recommended)": "完全替换原系统提示词（不推荐）",
    "+ System": "+ 系统提示词",
    "+ User": "+ 用户提示词",
    "+ Assistant": "+ 助手提示词",
    "Templates:": "快捷模板：",
    "Few-shot / Ack before original": "系统 + 确认对话 + 原对话",
    "Drag rows or use arrows to reorder. Click Edit to open the prompt editor with search & replace.": "拖拽左侧手柄或点击上下箭头调整顺序；点击条目或「编辑」打开提示词编辑界面（支持查找替换）。",
    "Original System Prompt": "原系统提示词",
    "Original Messages": "原对话消息流",
    "Orig Sys": "原系统",
    "Original": "原对话",
    "Built-in marker": "内置标识",
    "Stripped": "已移除",
    "Keep original system prompt": "保留原系统提示词",
    "Strip original system prompt": "移除原系统提示词",
    "Always enabled (cannot be disabled)": "始终启用（原对话消息流不可关闭）",
    "Incoming conversation history & user input": "代表客户端发来的原始对话消息流",
    "Agent's original system prompt (toggle off to strip)": "代表客户端原本的系统提示词（关闭开关则移除）",
    "Keep": "保留",
    "Strip": "移除",
    "System": "系统",
    "User": "用户",
    "Assistant": "助手",
    "Move up": "上移",
    "Move down": "下移",
    "Drag to reorder": "拖拽排序",
    "Anthropic & Gemini note: all enabled System blocks are combined into the top-level system field in their relative order; Chat & Responses keep mid-conversation System blocks in place.": "协议说明：Anthropic 与 Gemini 的系统提示词块会按相对顺序汇总到顶层 system/systemInstruction 字段；OpenAI Chat 与 Responses 支持在对话任意位置原位保留 system 块。",

    // Prompt & Regex Editor Modals
    "Edit prompt": "编辑提示词",
    "Edit system prompt": "编辑系统提示词",
    "Edit regex rule": "编辑正则规则",
    "Maximize": "最大化",
    "Restore size": "还原大小",
    "Drag to resize": "拖拽调整窗口大小",
    "Prompt name (optional)…": "提示词名称（可选）…",
    "Rule name (optional)…": "正则名称（可选）…",
    "Write prompt content…": "输入提示词内容…",
    "Undo": "撤销",
    "Redo": "重做",
    "Find & Replace": "查找替换",
    "Select all": "全选",
    "Copy": "复制",
    "Trim spaces": "整理空白",
    "Clear": "清空",
    "Find text…": "查找内容…",
    "Replace with…": "替换为…",
    "Replace": "替换",
    "Replace all": "全部替换",
    "Match case": "区分大小写",
    "Use RegExp": "使用正则搜索",
    "Ctrl+F Find · Ctrl+Enter Apply": "Ctrl+F 查找 · Ctrl+Enter 确认",
    "Ctrl+Enter Apply": "Ctrl+Enter 确认",
    "Live regex tester": "正则实时测试",
    "Test input": "测试文本",
    "Result": "替换结果",
    "Type sample text to test this regex…": "输入测试文本以实时预览正则匹配与替换结果…",
    "matches": "处匹配",

    // Import / Export Modal
    "Export preset": "导出预设",
    "Import preset": "导入预设",
    "Current preset": "当前预设",
    "All presets": "全部预设",
    "Tip: you can download the .json file or copy the JSON directly.": "提示：可下载 .json 文件，或直接一键复制 JSON 分享。",
    "Download .json": "下载 .json",
    "Download triggered: ": "已触发下载：",
    "If blocked by embedded frame, use Copy JSON.": "若内嵌环境限制文件下载，请点击「复制 JSON」。",
    "Download blocked by sandbox; please use Copy JSON.": "当前沙箱环境限制下载，请使用「复制 JSON」。",
    "Select the JSON text above and press Ctrl+C.": "请选中上方 JSON 文本并按 Ctrl+C 复制。",
    "Choose .json file": "选择 .json 文件",
    "or drag & drop a .json file here, or paste JSON below": "或将 .json 文件拖放到此处，也可直接粘贴 JSON",
    "Supports Prompt Studio presets/bundles and standard chat-completion preset JSON.": "支持 Prompt Studio 预设/合集，以及通用对话补全预设 JSON。",
    "Paste preset JSON here…": "在此粘贴预设 JSON…",
    "Import mode": "导入方式",
    "Append presets": "追加到现有预设",
    "Replace all presets": "替换全部现有预设",
    "Detected: ": "已识别：",
    "Prompt Studio Preset": "Prompt Studio 单个预设",
    "Prompt Studio Preset Bundle": "Prompt Studio 预设合集",
    "Chat Completion Preset": "通用对话预设",
    "Imported Chat Preset": "导入的对话预设",
    "Legacy Rules Format": "旧版规则格式",
    "prompts": "条提示词",
    "regexes": "条正则",
    "presets": "个预设",
    "Imported ": "已导入 ",
    "preset(s). Remember to save changes.": "个预设，记得点击「保存更改」生效。",
    "Root must be a JSON object.": "根节点必须是 JSON 对象。",
    "Unrecognized preset JSON format.": "未能识别的预设 JSON 格式。",

    // Regex section
    "Regex Replacements": "正则替换",
    "Find and replace text with regular expressions before sending upstream or when returning to the client.": "支持在发送到上游前或返回客户端时执行正则查找替换，点击「编辑」可配置范围并实时测试。",
    "Add regex": "添加正则",
    "No regex rules yet. Click \"+ Add regex\" to rewrite outgoing requests or incoming responses.": "暂无正则规则，点击「+ 添加正则」即可配置发送前或返回时的正则替换。",
    "Response streaming note: non-streaming replies apply regex to the full response; streaming replies (SSE) apply regex per chunk in real time.": "流式说明：非流式回复会对完整返回内容执行正则；流式回复（SSE）按分片实时执行，跨分片拆分的长匹配在流式模式下可能无法完整命中。",
    "Regex": "正则",
    "regex active": "条正则启用",
    "Direction": "生效方向",
    "Outgoing to upstream (Request)": "发送到上游（请求）",
    "Returning to client (Response)": "返回到客户端（回复）",
    "Both (Request + Response)": "双向（发送 + 返回）",
    "To Upstream": "发送到上游",
    "To Client": "返回客户端",
    "Both": "双向",
    "Apply scope": "生效范围",
    "All": "全部",
    "Reply text": "回复正文",
    "All (Original + Custom)": "全部（原对话 + 自定义）",
    "Original only": "仅原对话",
    "Custom only": "仅自定义",
    "Specific entries": "指定条目",
    "All response text": "全部回复正文",
    "Specific entries (Text / Thinking)": "指定条目（正文 / 思考内容）",
    "All (Original + Custom + Response)": "全部（原对话 + 自定义 + 回复正文）",
    "Original + Response": "仅原对话 + 回复正文",
    "Custom + Response": "仅自定义 + 回复正文",
    "Original entries": "原对话条目",
    "Custom entries": "自定义条目",
    "Response entries": "返回条目",
    "Original Messages (All)": "原对话消息流（全部）",
    "Original · User messages": "原对话 · 仅用户消息",
    "Original · Assistant messages": "原对话 · 仅助手消息",
    "Custom System Prompt": "自定义系统提示词",
    "Response · Reply text": "返回 · 回复正文",
    "Response · Thinking / Reasoning": "返回 · 思考/推理内容",
    "No custom blocks in Advanced Orchestration yet.": "高级编排中暂无自定义条目。",
    "Select at least one target entry for this regex to take effect.": "请至少勾选一个生效条目，否则此正则不会生效。",
    "Find pattern (RegExp)": "查找正则（Pattern）",
    "Enter regular expression pattern…": "输入正则表达式（无需首尾斜杠）…",
    "Replace with": "替换为",
    "Replacement text (supports $1, $2, $& capture groups; leave empty to delete matches)…": "替换文本（支持 $1、$2、$& 等捕获组，留空表示删除匹配内容）…",
    "Invalid regex: ": "正则语法错误：",
    "Invalid regex": "语法错误",
    "No targets": "未选条目",
    "Flag g: Global match": "g：全局替换所有匹配",
    "Flag i: Case-insensitive": "i：忽略大小写",
    "Flag m: Multiline (^ and $)": "m：多行模式（^/$ 匹配行首行尾）",
    "Flag s: Dot matches newline": "s：点号 . 匹配换行符",
    "Flag u: Unicode mode": "u：Unicode 模式",
    "disabled": "已停用",

    // Preview & Save bar
    "Live Preview & Raw JSON": "实时协议预览 & 原始 JSON",
    "Protocol preview": "协议输出预览",
    "Raw options JSON": "原始 Options JSON",
    "Sample original system prompt": "示例原系统提示词",
    "Sample original user message": "示例原对话用户消息",
    "Unchanged (preset has no active prompt effect)": "未修改（当前预设无有效提示词变更）",
    "Unchanged (no active response regex matched)": "未修改（当前预设无生效的返回正则命中）",
    "Apply JSON": "应用 JSON",
    "Copy JSON": "复制 JSON",
    "Copied!": "已复制！",
    "Invalid JSON: ": "JSON 格式错误：",
    "Reading settings…": "正在读取设置…",
    "Ready.": "已就绪。",
    "Preview mode (outside novadesk): changes are kept in memory only.": "本地预览模式（非 NovaDesk 环境）：更改仅保存在当前页面内存中。",
    "Unsaved changes.": "有未保存的更改。",
    "No unsaved changes.": "所有更改均已保存。",
    "Saving…": "正在保存…",
    "Saved.": "保存成功，网关将在 1 秒内热生效。",
    "Save failed: ": "保存失败：",
    "Too frequent; please wait a moment and try again.": "保存过于频繁（NovaDesk 限流 1 秒/次），请稍后再试。",
    "Configuration exceeds NovaDesk's 64 KB options limit. Please shorten or remove unused presets.": "配置体积超过 NovaDesk 的 64 KB 上限，请精简或移除未使用的预设后再保存。",
    "Discard changes": "放弃修改",
    "Save changes": "保存更改",
    "Simple": "简单",
    "Advanced": "高级",
    "Add": "添加",
    "Provider action: switched to preset for ": "已切换到该供应商预设：",
    "Provider action: created new preset for ": "已为该供应商新建预设：",
    "Show preview": "展开预览",
    "Hide preview": "收起预览",
    "Preview request": "发送预览",
    "Preview response": "返回预览",
    "Sample model response": "示例模型回复正文",
    "Sample thinking content (optional)": "示例思考/推理内容（可选）",
  }

  function normalizeLang(value) {
    var lower = String(value || "").toLowerCase()
    if (lower.indexOf("zh") === 0) return "zh"
    return "en"
  }

  function detectInitialLang() {
    var host = globalThis.novadesk
    if (host && host.theme && host.theme.lang) return normalizeLang(host.theme.lang)
    if (typeof navigator !== "undefined" && navigator.language) return normalizeLang(navigator.language)
    return "zh"
  }

  var lang = detectInitialLang()
  var listeners = []

  function applyTheme(theme) {
    if (!theme) return
    if (theme.lang) lang = normalizeLang(theme.lang)
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.lang = lang === "zh" ? "zh-CN" : "en"
      document.title = lang === "zh" ? "提示词工作室 · Prompt Studio" : "Prompt Studio"
    }
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](lang) } catch (_) {}
    }
  }

  globalThis.PromptStudioI18n = {
    get lang() { return lang },
    setLang: function (next) {
      lang = normalizeLang(next)
      applyTheme({ lang: lang })
    },
    t: function (text) {
      return lang === "zh" ? (ZH[text] || text) : text
    },
    onChange: function (fn) {
      if (typeof fn === "function") listeners.push(fn)
    },
  }

  var host = globalThis.novadesk
  if (host) {
    if (host.theme) applyTheme(host.theme)
    if (host.ready && typeof host.ready.then === "function") {
      host.ready.then(applyTheme).catch(function () {})
    }
    if (typeof host.onTheme === "function") host.onTheme(applyTheme)
  } else {
    applyTheme({ lang: lang })
  }
})()
