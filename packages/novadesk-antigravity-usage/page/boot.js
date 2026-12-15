// NovaDesk-hosted bootstrapper page: negotiates lang/theme/port with window.novadesk
// and navigates to either novadesk web's proxied service URL or 127.0.0.1:<port>.
//
// Note: NovaDesk serves plugin pages under CSP `connect-src 'none'`, so never call
// fetch/XHR here; rely on bridge handshake + direct navigation and timed retries.
(async () => {
  const DEFAULT_PORT = 3496;
  const words = {
    zh: {
      title: "Antigravity 用量",
      ready: "已定位监控服务，正在跳转…",
      readyLocal: "正在打开 Antigravity 看板…",
      waiting: (n) => `本地服务正在启动中，重试第 ${n} 次…`,
      waitingHint: "NovaDesk 重启或重载插件后服务通常需要几秒恢复。",
      retrying: "正在重新打开…",
      retry: "重试",
    },
    en: {
      title: "Antigravity Usage",
      ready: "Service located, navigating…",
      readyLocal: "Opening Antigravity dashboard…",
      waiting: (n) => `Local service is starting up (attempt ${n})…`,
      waitingHint: "After a NovaDesk restart or reload, the service takes a few seconds.",
      retrying: "Retrying navigation…",
      retry: "Retry",
    },
  };

  let lang = String(navigator.language || "zh").toLowerCase().startsWith("zh") ? "zh" : "en";
  let port = DEFAULT_PORT;
  let theme = "";
  let service = "";

  const bar = document.getElementById("bar");
  const msg = document.getElementById("msg");
  const say = (text, bad = false) => {
    if (!msg) return;
    msg.textContent = text;
    msg.classList.toggle("bad", bad);
  };
  const setBar = (pct, bad = false) => {
    if (!bar) return;
    bar.style.width = `${pct}%`;
    bar.parentElement?.classList.toggle("bad", bad);
  };

  setBar(20);
  const creep = setInterval(() => {
    setBar(Math.min(45, (parseFloat(bar?.style.width) || 20) + 3));
  }, 300);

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
  } catch {
    // Fallback to browser defaults
  }

  try {
    const opts = await window.novadesk?.options?.get?.();
    const n = Number(opts?.port);
    if (Number.isInteger(n) && n > 0 && n < 65536) port = n;
  } catch {}

  try {
    const s = window.novadesk?.service;
    if (typeof s === "string" && /^https?:\/\//.test(s)) service = s;
  } catch {}

  clearInterval(creep);
  const w = words[lang] || words.zh;
  document.title = w.title;
  const head = document.querySelector(".box b");
  if (head) head.textContent = w.title;

  const base = service || `http://127.0.0.1:${port}`;

  function addRetry(onRetry) {
    if (document.querySelector(".box button")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = w.retry;
    btn.addEventListener("click", () => {
      btn.disabled = true;
      say(w.retrying);
      setTimeout(() => { btn.disabled = false; }, 1200);
      onRetry();
    });
    document.querySelector(".box")?.appendChild(btn);
  }

  function gotoBoard() {
    let target = service || `${base}/`;
    try {
      const u = new URL(target, location.href);
      u.searchParams.set("lang", lang);
      if (theme) u.searchParams.set("theme", theme);
      target = u.href;
    } catch {
      target += `${target.includes("?") ? "&" : "?"}lang=${lang}${theme ? `&theme=${theme}` : ""}`;
    }

    let attempts = 0;
    const attempt = () => {
      attempts += 1;
      setBar(Math.min(94, 72 + attempts * 3));
      if (attempts === 1) {
        say(service ? w.ready : w.readyLocal);
      } else {
        const n = attempts - 1;
        say(n > 6 ? `${w.waiting(n)} ${w.waitingHint}` : w.waiting(n), n > 6);
        if (n > 6) addRetry(attempt);
      }
      try {
        location.assign(target);
      } catch {}
      setTimeout(attempt, Math.min(2500, 700 + (attempts - 1) * 250));
    };
    attempt();
  }

  gotoBoard();
})();
