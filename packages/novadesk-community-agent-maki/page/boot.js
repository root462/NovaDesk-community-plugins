// The host page cannot fetch. Navigate its existing sandboxed frame
// directly to the plugin service; novadesk.service supplies a proxy URL for
// NovaDesk Web, and the service validates this concrete origin before
// including it in its response's connect-src policy.
(async () => {
  const DEFAULT_PORT = 3498;
  let theme = "";
  let lang = "en";
  let port = DEFAULT_PORT;
  let service = null;
  try {
    const ready = await window.novadesk?.ready;
    if (typeof ready?.dark === "boolean") theme = ready.dark ? "dark" : "light";
    if (typeof ready?.lang === "string" && ready.lang) lang = ready.lang;
  } catch { /* The service can use the system theme without the bridge. */ }
  const chinese = /^zh(?:-|$)/i.test(lang);
  if (document.documentElement) document.documentElement.lang = chinese ? "zh" : "en";
  document.title = chinese ? "Maki 会话" : "Maki sessions";
  const message = document.getElementById("message");
  const retry = document.getElementById("retry");
  if (message) message.textContent = chinese ? "正在连接 Maki 服务…" : "Connecting to the Maki service…";
  try {
    const options = await window.novadesk?.options?.get?.();
    const value = Number(options?.servicePort);
    if (Number.isInteger(value) && value > 0 && value < 65536) port = value;
  } catch { /* The server and launcher share the same default. */ }
  try {
    const value = window.novadesk?.service;
    if (typeof value === "string") {
      const url = new URL(value, location.href);
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) service = url;
    }
  } catch { /* An old host may not provide a service proxy. */ }
  if (!service) {
    const host = String(location.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    const local =
      host === "" || host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1";
    if (!local) {
      if (message)
        message.textContent = chinese
          ? "未获得 Maki 服务地址。请在运行 NovaDesk 的桌面端打开，或使用支持插件服务代理的 NovaDesk Web。"
          : "No Maki service address is available. Open this page on the NovaDesk desktop, or use NovaDesk Web with plugin service proxy support.";
      retry.hidden = false;
      return;
    }
    service = new URL(`http://127.0.0.1:${port}/`);
  }
  if (!service.pathname.endsWith("/")) service.pathname += "/";
  if (theme) service.searchParams.set("theme", theme);
  service.searchParams.set("lang", lang);
  service.searchParams.set("uiOrigin", service.origin);
  retry.textContent = chinese ? "重试" : "Retry";
  let attempts = 0;
  const connect = () => {
    attempts += 1;
    // WebKit can leave this document alive when a navigation is refused.
    setTimeout(() => {
      if (attempts < 3) connect();
      else {
        if (message)
          message.textContent = chinese
            ? "未能打开 Maki 服务。请稍候，然后点击“重试”。"
            : "The Maki service could not be opened. Wait a moment, then select Retry.";
        retry.hidden = false;
      }
    }, 3000);
    location.replace(service.href);
  };
  retry.addEventListener("click", () => {
    attempts = 0;
    retry.hidden = true;
    if (message) message.textContent = chinese ? "正在连接 Maki 服务…" : "Connecting to the Maki service…";
    connect();
  });
  connect();
})();
