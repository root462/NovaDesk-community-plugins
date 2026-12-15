// The launcher NovaDesk sandboxes. It can't fetch anything (connect-src
// 'none'), so it reads the theme, language and this plugin's port through
// the bridge and navigates the frame to the plugin's local service.
(async () => {
  const DEFAULT_PORT = 3517;
  const words = {
    en: { title: "Key usage", connecting: "Connecting to the plugin's usage service…", stopped: (p, remote) => remote ? `The plugin's service did not answer through NovaDesk. This NovaDesk may be too old to relay page services in novadesk web: update it, or open an SSH tunnel (ssh -L ${p}:127.0.0.1:${p} <server>) and retry.` : `The local usage service is not answering on 127.0.0.1:${p}. Turn the plugin off and on in NovaDesk's Plugins, or check its "port" option.`, retry: "Retry" },
    zh: { title: "Key 用量", connecting: "正在连接插件的用量服务…", stopped: (p, remote) => remote ? `没能通过 NovaDesk 连上插件服务。可能是服务器上的 NovaDesk 版本太旧、在 novadesk web 里还不会转发插件服务：请先升级 NovaDesk，或者开一个 SSH 隧道（ssh -L ${p}:127.0.0.1:${p} <服务器>）后重试。` : `本机用量服务没有响应（127.0.0.1:${p}）。可在 NovaDesk 插件页把本插件关掉再打开，或检查 port 选项。`, retry: "重试" },
  };
  let port = DEFAULT_PORT;
  let theme = "light";
  let lang = "en";
  let tokens = null;
  let service = "";

  try {
    const t = await window.novadesk?.ready;
    if (t) {
      theme = t.dark ? "dark" : "light";
      lang = String(t.lang || "en");
      tokens = t.tokens || null;
    }
  } catch {}
  try {
    const o = await window.novadesk?.options?.get?.();
    const v = Number(o?.port);
    if (Number.isInteger(v) && v > 0 && v < 65536) port = v;
  } catch {}
  try {
    const s = window.novadesk?.service;
    if (typeof s === "string" && /^https?:\/\//.test(s)) service = s;
  } catch {}

  const w = lang.toLowerCase().startsWith("zh") ? words.zh : words.en;
  document.title = w.title;
  document.getElementById("title").textContent = w.title;
  document.getElementById("said").textContent = w.connecting;
  document.getElementById("retry").textContent = w.retry;

  const url = new URL(service || `http://127.0.0.1:${port}/`, location.href);
  url.searchParams.set("theme", theme);
  url.searchParams.set("lang", lang);
  if (tokens && typeof tokens === "object") {
    try {
      const slim = {};
      for (const [k, v] of Object.entries(tokens)) {
        const s = String(v ?? "").trim();
        if (s && s.length <= 160) slim[k] = s;
      }
      url.searchParams.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim)))));
    } catch {}
  }

  setTimeout(() => {
    const remote = !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) && location.protocol !== "file:";
    document.getElementById("said").textContent = w.stopped(port, remote || Boolean(service));
    document.getElementById("bars")?.classList.add("stopped");
    const r = document.getElementById("retry");
    r.hidden = false;
  }, 6000);
  document.getElementById("retry").addEventListener("click", () => location.reload());
  location.replace(url.href);
})();
