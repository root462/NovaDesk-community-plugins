// Navigate NovaDesk's page frame to the local AGY Quota dashboard service.
// Prefer window.novadesk.service (proxied under NovaDesk's origin); fall back to 127.0.0.1:<port> on desktop.
(async () => {
  const DEFAULT_PORT = 3456;
  const words = {
    en: {
      title: "AGY Quota",
      bridging: "Connecting to NovaDesk host bridge…",
      err: (m) => `Bridge unavailable: ${m} — opening local dashboard…`,
      nobridge: "No host bridge detected — opening local dashboard…",
      ready: "Service located, navigating…",
      readyLocal: "Ready — opening local dashboard…",
    },
    zh: {
      title: "AGY 额度",
      bridging: "正在连接宿主桥接…",
      err: (m) => `桥接未响应：${m} —— 将直接打开本机看板…`,
      nobridge: "未检测到宿主桥接，直接打开本机看板…",
      ready: "已定位看板服务，正在跳转…",
      readyLocal: "已就绪，正在打开本机看板…",
    },
  };

  let lang = String(navigator.language || "zh").toLowerCase().startsWith("zh") ? "zh" : "en";
  let port = DEFAULT_PORT;
  let theme = "";
  const bar = document.getElementById("bar");
  const msg = document.getElementById("msg");
  const say = (t, bad) => {
    if (!msg) return;
    msg.textContent = t;
    msg.classList.toggle("bad", !!bad);
  };
  const setBar = (pct, bad) => {
    if (!bar) return;
    bar.style.width = pct + "%";
    if (bar.parentElement) bar.parentElement.classList.toggle("bad", !!bad);
  };

  setBar(18);
  const creep = setInterval(() => {
    setBar(Math.min(40, (parseFloat(bar?.style.width) || 18) + 2.5));
  }, 350);

  let service = "";
  let bridgeErr = "";
  const hasBridge = !!window.novadesk;

  try {
    const current = await window.novadesk?.ready;
    if (current) {
      if (typeof current.lang === "string" && current.lang) {
        lang = current.lang.toLowerCase().startsWith("zh") ? "zh" : "en";
      }
      if (typeof current.dark === "boolean") {
        theme = current.dark ? "dark" : "light";
      }
    }
  } catch (e) {
    bridgeErr = (e && e.message) || "bridge handshake failed";
  }

  try {
    const options = await window.novadesk?.options?.get?.();
    const n = Number(options?.port);
    if (Number.isInteger(n) && n > 0 && n < 65536) port = n;
  } catch {
    // Use default port.
  }

  try {
    const s = window.novadesk?.service;
    if (typeof s === "string" && (/^https?:\/\//.test(s) || s.startsWith("/"))) service = s;
  } catch {
    // Desktop window falls back to loopback.
  }

  clearInterval(creep);
  const w = words[lang];
  document.title = w.title;
  const head = document.querySelector(".box b");
  if (head) head.textContent = w.title;

  if (bridgeErr) {
    setBar(32, true);
    say(w.err(bridgeErr), true);
  } else if (!hasBridge) {
    setBar(75);
    say(w.nobridge);
  } else {
    setBar(75);
    say(service ? w.ready : w.readyLocal);
  }

  let target = service || `http://127.0.0.1:${port}/`;
  try {
    const u = new URL(target, location.href);
    // 保证路径以 "/" 结尾，避免反代挂载点（如 /_novadesk/service/<id>）缺少尾斜杠导致相对 fetch("api/...") 落到父路径报 404
    if (!u.pathname.endsWith("/")) u.pathname += "/";
    u.searchParams.set("lang", lang);
    if (theme) u.searchParams.set("theme", theme);
    target = u.href;
  } catch {
    target += (target.includes("?") ? "&" : "?") + "lang=" + lang + (theme ? "&theme=" + theme : "");
  }

  const go = document.getElementById("go");
  if (go) go.setAttribute("content", "0;url=" + target);
  setTimeout(() => {
    try {
      location.replace(target);
    } catch {
      // meta refresh fallback handles navigation
    }
  }, 250);
})();
