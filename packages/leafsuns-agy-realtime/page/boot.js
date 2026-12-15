// Navigate novadesk's frame to the local Antigravity realtime dashboard service.
//
// Prefer window.novadesk.service: novadesk web proxies the service under its own origin,
// keeping novadesk's auth gate intact. Desktop windows fall back to 127.0.0.1:<port>.
// Never fetch/probe here because the page CSP sets connect-src 'none'.
(async () => {
  const DEFAULT_PORT = 3486;
  const words = {
    en: {
      title: "AGY Realtime",
      nobridge: "No host bridge detected — opening local dashboard…",
      err: (m) => `Bridge did not respond: ${m} — opening local dashboard…`,
      ready: "Dashboard service located, navigating…",
      readyLocal: "Ready — opening local dashboard…",
    },
    zh: {
      title: "AGY 实时监控",
      nobridge: "未检测到宿主桥接，直接打开本机实时看板…",
      err: (m) => `桥接未响应：${m} —— 将直接打开本机实时看板…`,
      ready: "已定位实时服务，正在跳转…",
      readyLocal: "已就绪，正在打开本机实时看板…",
    },
  };

  let lang = String(navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
  let port = DEFAULT_PORT;
  let theme = "";

  const bar = document.getElementById("bar");
  const msg = document.getElementById("msg");
  const say = (text, bad) => {
    if (!msg) return;
    msg.textContent = text;
    msg.classList.toggle("bad", !!bad);
  };
  const setBar = (pct, bad) => {
    if (!bar) return;
    bar.style.width = pct + "%";
    if (bar.parentElement) bar.parentElement.classList.toggle("bad", !!bad);
  };

  setBar(18);
  const creep = setInterval(
    () => setBar(Math.min(38, (parseFloat(bar?.style.width) || 18) + 2.5)),
    350
  );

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
    if (typeof s === "string" && /^https?:\/\//.test(s)) service = s;
  } catch {
    // Desktop window navigates directly to loopback.
  }

  clearInterval(creep);
  const w = words[lang] || words.en;
  document.title = w.title;
  const head = document.querySelector(".box b");
  if (head) head.textContent = w.title;

  if (bridgeErr) {
    setBar(30, true);
    say(w.err(bridgeErr), true);
  } else if (!hasBridge) {
    setBar(72);
    say(w.nobridge, false);
  } else {
    setBar(72);
    say(service ? w.ready : w.readyLocal, false);
  }

  let target = service || `http://127.0.0.1:${port}/`;
  try {
    const u = new URL(target, location.href);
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
      // Meta refresh fallback still triggers.
    }
  }, 300);
})();
