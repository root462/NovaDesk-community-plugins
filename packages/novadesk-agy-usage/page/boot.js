// Launcher served by NovaDesk under `/_novadesk/plugin/<token>/index.html`.
// Collects theme & service proxy info from `_novadesk/bridge.js`, then hands the
// frame off to our local loopback service (or NovaDesk's `_novadesk/service/` proxy
// under `novadesk web`) where the UI and its `/api/*` endpoints live together.
(async () => {
  const DEFAULT_PORT = 37412;
  let base = `http://127.0.0.1:${DEFAULT_PORT}/`;
  const bootPayload = { lang: navigator.language || "en", dark: null, tokens: null };

  if (typeof novadesk !== "undefined" && novadesk.ready) {
    try {
      const theme = await Promise.race([
        novadesk.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
      ]);
      if (theme) {
        if (theme.lang) bootPayload.lang = theme.lang;
        if (typeof theme.dark === "boolean") bootPayload.dark = theme.dark;
        if (theme.tokens && typeof theme.tokens === "object") {
          bootPayload.tokens = theme.tokens;
        }
      }
      if (novadesk.service) {
        base = novadesk.service;
      }
    } catch {
      // Fall back to loopback service
    }
  }

  const normalizedBase = String(base).replace(/\/+$/, "");
  const hash = encodeURIComponent(JSON.stringify(bootPayload));
  const targetUrl = `${normalizedBase}/ui/#boot=${hash}`;
  const bootEl = document.getElementById("boot");
  const isZh = String(bootPayload.lang || "").toLowerCase().startsWith("zh");

  if (bootEl && isZh) {
    bootEl.textContent = "正在连接 AGY 额度服务…";
  }

  setTimeout(() => {
    if (!bootEl) return;
    bootEl.innerHTML = "";
    const msg = document.createElement("div");
    msg.textContent = isZh
      ? "无法连接到 AGY 额度本地服务（127.0.0.1:37412），请点击重试或在 NovaDesk 插件页重新启用。"
      : "Could not connect to AGY Quota local service (127.0.0.1:37412). Click Retry or re-enable the plugin.";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = isZh ? "重试连接" : "Retry";
    btn.style.cssText =
      "margin-top:12px;padding:6px 14px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;font:inherit;";
    btn.onclick = () => location.reload();
    bootEl.append(msg, btn);
  }, 3000);
  location.replace(targetUrl);
})();
