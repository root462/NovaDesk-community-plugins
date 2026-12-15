// NovaDesk plugin page launcher: follows NovaDesk's strict sandbox CSP (connect-src 'none')
// by negotiating theme, language, options, service URL, and provider actions via _novadesk/bridge.js,
// then navigating to the local (or novadesk web proxied) Council UI service.
(() => {
  const DEFAULT_PORT = 3493;
  const MESSAGES = {
    en: {
      title: "NovaDesk Council",
      connecting: "Connecting to local NovaDesk Council service…",
      invalidPort: "Invalid NovaDesk Council service port in plugin options.",
      fallback: (p) =>
        `Could not reach 127.0.0.1:${p}. Ensure novadesk-council is installed, toggle this plugin in NovaDesk, or open the address below:`,
      retry: "Retry",
      remote1: (p) =>
        `NovaDesk Council listens only on 127.0.0.1:${p} on the NovaDesk host and cannot be reached directly from this browser.`,
      remote2: "Upgrade NovaDesk for proxied remote services, or start an SSH tunnel first:",
      continueBtn: "Continue",
    },
    "zh-Hans": {
      title: "NovaDesk 议会",
      connecting: "正在连接本地 NovaDesk Council 服务…",
      invalidPort: "插件选项中的服务端口无效。",
      fallback: (p) =>
        `暂未连上 127.0.0.1:${p}。请确认已安装 novadesk-council 并在 NovaDesk 中重新开关该插件，或在本机浏览器打开以下地址：`,
      retry: "重试",
      remote1: (p) =>
        `NovaDesk Council 服务仅监听在运行 NovaDesk 的机器的 127.0.0.1:${p} 上，当前电脑的浏览器无法直连。`,
      remote2: "请升级 NovaDesk 以启用远程转发，或在本机先开启 SSH 端口转发后点击「继续」：",
      continueBtn: "继续",
    },
    "zh-Hant": {
      title: "NovaDesk 議會",
      connecting: "正在連線至本機 NovaDesk Council 服務…",
      invalidPort: "外掛選項中的服務連接埠無效。",
      fallback: (p) =>
        `暫時無法連上 127.0.0.1:${p}。請確認已安裝 novadesk-council 並在 NovaDesk 中重新開關此外掛，或於本機瀏覽器開啟以下網址：`,
      retry: "重試",
      remote1: (p) =>
        `NovaDesk Council 服務僅監聽於執行 NovaDesk 主機的 127.0.0.1:${p}，目前瀏覽器無法直接連線。`,
      remote2: "請升級 NovaDesk 以啟用遠端轉發，或先在本機開啟 SSH 連接埠轉送後點擊「繼續」：",
      continueBtn: "繼續",
    },
  };

  function resolveLocale(raw) {
    const norm = String(raw || navigator.language || "en")
      .toLowerCase()
      .replaceAll("_", "-");
    const parts = norm.split("-");
    if (parts[0] === "zh") {
      if (parts.includes("hant") || (!parts.includes("hans") && parts.some((p) => ["tw", "hk", "mo"].includes(p)))) {
        return "zh-Hant";
      }
      return "zh-Hans";
    }
    return "en";
  }

  function isLoopbackHost(host) {
    const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
    return h === "" || h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\./.test(h);
  }

  const within = (p, ms) =>
    new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (!done) {
          done = true;
          resolve(v);
        }
      };
      const timer = setTimeout(() => finish(undefined), ms);
      Promise.resolve(p).then(
        (v) => {
          clearTimeout(timer);
          finish(v);
        },
        () => {
          clearTimeout(timer);
          finish(undefined);
        }
      );
    });

  const titleEl = document.getElementById("title");
  const saidEl = document.getElementById("said");
  const fallbackEl = document.getElementById("fallback");
  const urlBox = document.getElementById("service-url");
  const retryBtn = document.getElementById("retry");

  let locale = resolveLocale(new URLSearchParams(location.search).get("lang"));
  let msg = MESSAGES[locale] || MESSAGES.en;

  function setStatus(text) {
    if (!saidEl) return;
    saidEl.textContent = "";
    const p = document.createElement("p");
    p.textContent = text;
    saidEl.appendChild(p);
  }

  function applyLocale(rawLang) {
    locale = resolveLocale(rawLang);
    msg = MESSAGES[locale] || MESSAGES.en;
    document.documentElement.lang = locale;
    document.title = msg.title;
    if (titleEl) titleEl.textContent = msg.title;
    if (retryBtn) retryBtn.textContent = msg.retry;
  }

  function showRemote(port, targetHref) {
    if (!saidEl) return;
    const host = location.hostname.replace(/^\[|\]$/g, "");
    saidEl.textContent = "";
    const addP = (t) => {
      const p = document.createElement("p");
      p.textContent = t;
      saidEl.appendChild(p);
    };
    addP(msg.remote1(port));
    addP(msg.remote2);
    const code = document.createElement("code");
    code.className = "cmd";
    code.textContent = `ssh -N -L ${port}:127.0.0.1:${port} <user>@${host}`;
    saidEl.appendChild(code);
    const actions = document.createElement("div");
    actions.className = "actions";
    const go = document.createElement("button");
    go.type = "button";
    go.textContent = msg.continueBtn;
    go.addEventListener("click", () => location.replace(targetHref));
    actions.appendChild(go);
    saidEl.appendChild(actions);
  }

  (async () => {
    applyLocale(new URLSearchParams(location.search).get("lang"));
    setStatus(msg.connecting);

    const readyTheme = await within(window.novadesk?.ready, 1500);
    let theme = "";
    let lang = "";
    if (readyTheme) {
      if (typeof readyTheme.dark === "boolean") theme = readyTheme.dark ? "dark" : "light";
      if (typeof readyTheme.lang === "string" && readyTheme.lang) {
        lang = readyTheme.lang;
        applyLocale(lang);
        setStatus(msg.connecting);
      }
    }
    window.novadesk?.onTheme?.((t) => {
      if (t?.lang) applyLocale(t.lang);
    });

    const opts = (await within(window.novadesk?.options?.get?.(), 1500)) || {};
    const port =
      opts.port === undefined || opts.port === null || opts.port === ""
        ? DEFAULT_PORT
        : Number(opts.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setStatus(msg.invalidPort);
      return;
    }

    let service = "";
    try {
      const s = window.novadesk?.service;
      if (typeof s === "string" && /^https?:\/\//.test(s)) service = s;
    } catch {}

    let localFallback = "";
    if (!service) {
      service = `http://127.0.0.1:${port}/`;
      localFallback = service;
    }

    const url = new URL(service, location.href);
    if (theme) {
      url.searchParams.set("hostTheme", theme);
      url.searchParams.set("theme", theme);
    }
    if (lang) url.searchParams.set("lang", lang);

    const ctxProvider = window.novadesk?.context?.provider;
    if (ctxProvider?.id) {
      url.searchParams.set("action", "debate-provider");
      url.searchParams.set("provider", ctxProvider.id);
      if (ctxProvider.name) url.searchParams.set("providerName", ctxProvider.name);
    }

    // Support NovaDesk Provider right-click action ("Convene Council" / "召开多模型议会").
    let redirectedByAction = false;
    window.novadesk?.onAction?.((action) => {
      if (action?.provider?.id) {
        redirectedByAction = true;
        url.searchParams.set("action", action.id || "debate-provider");
        url.searchParams.set("provider", action.provider.id);
        if (action.provider.name) url.searchParams.set("providerName", action.provider.name);
        location.replace(url.href);
      }
    });

    if (localFallback && !isLoopbackHost(location.hostname)) {
      showRemote(port, url.href);
      return;
    }

    setTimeout(() => {
      setStatus(msg.fallback(port));
      if (urlBox) {
        urlBox.value = localFallback || url.origin + url.pathname;
        urlBox.onclick = () => urlBox.select();
      }
      if (retryBtn) retryBtn.onclick = () => location.reload();
      if (fallbackEl) fallbackEl.hidden = false;
    }, 3500);

    if (!redirectedByAction) {
      location.replace(url.href);
    }
  })().catch((err) => {
    setStatus(String(err?.message || err));
  });
})();
