// 带路页：把 novadesk 页面那个 frame 自己导航到插件的本地服务。
//
// 为什么必须"直接跳"：插件页面的 CSP 是 connect-src 'none'，fetch / XHR /
// WebSocket 全被拒，连 no-cors 探测都不行；页面唯一被允许的联网动作就是
// 把自身导航到别处（novadesk 文档 Pages 一节，@novadesk-community/page-chat 同款做法）。
//
// 顺带把窗口的主题与语言带过去，真界面才不会和 novadesk 两个色。
(async () => {
  const DEFAULT_PORT = 3486;
  const said = document.getElementById("said");
  let port = DEFAULT_PORT;
  let service = "";
  let theme = null;

  try {
    theme = await window.novadesk?.ready;
  } catch {
    /* 没有 bridge：退回默认主题 */
  }
  try {
    const o = await window.novadesk?.options?.get?.();
    const n = Number(o?.port);
    if (Number.isFinite(n) && n > 0) port = n;
  } catch {
    /* 没有 options 就用默认端口 */
  }
  try {
    const s = window.novadesk?.service;
    if (typeof s === "string" && s) service = s;
  } catch {
    /* 旧版 novadesk 没有 service */
  }

  let base = `http://127.0.0.1:${port}/`;
  if (service) {
    try {
      base = new URL(service, location.href).href;
    } catch {
      /* 解析不了就退回 127.0.0.1 */
    }
  }
  if (!base.endsWith("/")) base += "/";

  const q = new URLSearchParams();
  if (theme && typeof theme.dark === "boolean") q.set("theme", theme.dark ? "dark" : "light");
  if (theme && theme.lang) q.set("lang", String(theme.lang));
  if (theme && theme.tokens && typeof theme.tokens === "object") {
    // 只带非空字符串，且控制总长度：这是个 URL。
    const slim = {};
    for (const [k, v] of Object.entries(theme.tokens)) {
      const s = String(v ?? "").trim();
      if (s && s.length <= 200) slim[k] = s;
    }
    const json = JSON.stringify(slim);
    if (json.length > 3000) delete slim.font;
    if (Object.keys(slim).length) q.set("t", JSON.stringify(slim));
  }
  q.set("port", String(port));

  try {
    if (said) said.textContent = "正在连接本地用量服务…";
    // 宿主就绪不等于服务已经 listen：留一小段，别撞在空端口上
    await new Promise((r) => setTimeout(r, 400));
    location.replace(`${base}?${q.toString()}`);
  } catch {
    if (said) said.textContent = "无法打开本地用量服务，请确认插件已开启。";
  }
})();
