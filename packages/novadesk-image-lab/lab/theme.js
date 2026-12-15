// 从带路页带来的窗口主题：dark/light，以及 novadesk 自己的设计令牌。
// 令牌有就用它覆盖同名变量，没有就按主题用样式表里的默认配色。

(() => {
  const q = new URLSearchParams(location.search);
  const theme = q.get("theme");
  if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
  let tokens = null;
  try {
    const raw = q.get("tokens");
    if (raw) tokens = JSON.parse(decodeURIComponent(escape(atob(raw))));
  } catch {
    tokens = null;
  }
  if (!tokens || typeof tokens !== "object") return;
  // novadesk 的令牌名与这里的变量名对得上：bg、card、fg、fg-2、muted、line、accent…
  const root = document.documentElement.style;
  const map = { bg: "--bg", card: "--card", fg: "--fg", "fg-2": "--fg-2", muted: "--muted", line: "--line", accent: "--accent", font: "--font", code: "--code" };
  for (const [key, css] of Object.entries(map)) {
    const value = String(tokens[key] || "").trim();
    if (value) root.setProperty(css, value);
  }
  // 强调色的前景色跟着 novadesk 的深浅走
  const dark = document.documentElement.dataset.theme === "dark";
  root.setProperty("--accent-fg", dark ? "#14142a" : "#ffffff");
})();
