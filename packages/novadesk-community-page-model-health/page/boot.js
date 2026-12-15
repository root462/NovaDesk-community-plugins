// 沙箱页无法 fetch，只能直接导航；真正界面由 127.0.0.1 服务提供。
(async () => {
  let port = 3486;
  let theme = "";
  let tokens = null;
  try {
    const ready = await window.novadesk?.ready;
    if (ready) {
      if (typeof ready.dark === "boolean") theme = ready.dark ? "dark" : "light";
      if (ready.tokens && typeof ready.tokens === "object") tokens = ready.tokens;
    }
  } catch { /* 没有 bridge 时使用默认主题 */ }
  try {
    const options = await window.novadesk?.options?.get?.();
    const custom = Number(options?.port);
    if (Number.isInteger(custom) && custom > 0 && custom < 65536) port = custom;
  } catch { /* 使用默认端口 */ }

  const query = new URLSearchParams();
  if (theme) query.set("theme", theme);
  if (tokens) {
    const slim = {};
    for (const [key, value] of Object.entries(tokens)) {
      const text = String(value ?? "").trim();
      if (text) slim[key] = text;
    }
    if (Object.keys(slim).length) {
      try { query.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim))))); } catch { /* 忽略主题令牌 */ }
    }
  }
  location.replace(`http://127.0.0.1:${port}/?${query}`);
})();
