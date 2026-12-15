/**
 * 主题桥接。
 *
 * 带路页把 novadesk 窗口的主题、语言和颜色令牌放进 URL，本模块在页面加载
 * 时恢复这些值；页面仍处在 novadesk 框架中时，再监听父窗口的主题变化。
 */

const TOKEN_MAP = {
  bg: "--bg",
  background: "--bg",
  card: "--card",
  surface: "--card",
  fg: "--fg",
  text: "--fg",
  muted: "--muted",
  line: "--line",
  border: "--line",
  accent: "--accent",
  "accent-fg": "--accent-fg",
  code: "--code-bg",
  font: "--font",
};

/** 从 base64 字符串解析 JSON，失败时返回 null。 */
function decodeTokens(value) {
  if (!value) { return null; }
  try {
    const text = decodeURIComponent(escape(atob(value)));
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** 过滤危险值，避免把任意 CSS 注入页面。 */
function safeValue(value) {
  const text = String(value ?? "").trim();
  if (!text || text.length > 300 || /[;{}<>]/.test(text)) { return null; }
  return text;
}

/** 把 novadesk 颜色令牌映射到页面自身的 CSS 变量。 */
export function applyTokens(tokens) {
  if (!tokens || typeof tokens !== "object") { return; }
  const root = document.documentElement;
  for (const [key, raw] of Object.entries(tokens)) {
    const name = String(key).replace(/^--/, "").replace(/^novadesk-/i, "").toLowerCase();
    const target = TOKEN_MAP[name];
    const value = safeValue(raw);
    if (target && value) {
      root.style.setProperty(target, value);
    }
  }
  // 令牌刷新后重新推导二级线条与卡片色，保证深浅主题一致。
  if (root.style.getPropertyValue("--line")) {
    root.style.setProperty("--line-2", "color-mix(in srgb, var(--line) 62%, var(--card))");
    root.style.setProperty("--card-2", "color-mix(in srgb, var(--card) 82%, var(--bg))");
  }
}

/** 应用窗口主题；dark 为 true 时切到深色。 */
export function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "dark" || theme === "light") {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
  }
  applyTokens(theme && typeof theme === "object" ? theme.tokens : null);
}

/** 从 URL hash 读取带路页传来的主题、语言与颜色令牌。 */
export function readInitialTheme() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ""));
  const theme = params.get("theme");
  const lang = params.get("lang");
  const tokens = decodeTokens(params.get("tokens"));
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
  }
  if (lang) { document.documentElement.lang = lang; }
  applyTokens(tokens);
  return { theme, lang, tokens, token: params.get("t") || "" };
}

/**
 * 监听父窗口主题变化。
 *
 * novadesk 的主题协议为 {novadesk:1,event:"theme",data:{dark,tokens,lang}}；
 * 页面先发送 hello 获取当前值，之后由事件持续更新。
 *
 * @param {(theme:{dark:boolean,tokens?:object,lang?:string})=>void} onChange
 */
export function listenTheme(onChange) {
  if (window.parent === window) { return; }
  const id = 1_000_000 + Math.floor(Math.random() * 1_000_000);
  window.addEventListener("message", event => {
    if (event.source !== window.parent) { return; }
    const data = event.data;
    if (!data || data.novadesk !== 1) { return; }
    const payload = data.event === "theme" ? data.data : (data.id === id ? data.result : null);
    if (!payload || typeof payload.dark !== "boolean") { return; }
    const theme = {
      dark: payload.dark,
      tokens: payload.tokens && typeof payload.tokens === "object" ? payload.tokens : null,
      lang: typeof payload.lang === "string" ? payload.lang : "",
    };
    applyTheme({ dark: theme.dark, tokens: theme.tokens });
    if (theme.lang) { document.documentElement.lang = theme.lang; }
    onChange?.(theme);
  });
  try {
    window.parent.postMessage({ novadesk: 1, id, method: "hello" }, "*");
  } catch {
    /* 没有父窗口时忽略 */
  }
}
