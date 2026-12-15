// Dynamic Port Discovery Bootstrap:
// Reads `session.js` written atomically by the plugin host (`index.mjs`),
// so the user never has to configure or worry about port numbers or collisions.
(async () => {
  let theme = "";
  let tokens = null;
  let lang = "";

  try {
    const t = await window.novadesk?.ready;
    if (t) {
      if (typeof t.dark === "boolean") theme = t.dark ? "dark" : "light";
      if (t.tokens && typeof t.tokens === "object") tokens = t.tokens;
      if (typeof t.lang === "string" && t.lang) lang = t.lang;
    }
  } catch {
    // fallback to default theme
  }

  function validSession(s) {
    return (
      s &&
      typeof s === "object" &&
      Number.isInteger(s.port) &&
      s.port > 0 &&
      s.port <= 65535 &&
      typeof s.ts === "number" &&
      Math.abs(Date.now() - s.ts) < 15000
    );
  }

  function loadSessionScript(attempt) {
    return new Promise((resolve) => {
      globalThis.NovaDeskSpeedLabSession = undefined;
      const script = document.createElement("script");
      script.src = `session.js?t=${Date.now()}-${attempt}`;
      script.onload = () => {
        script.remove();
        resolve(validSession(globalThis.NovaDeskSpeedLabSession) ? globalThis.NovaDeskSpeedLabSession : null);
      };
      script.onerror = () => {
        script.remove();
        resolve(null);
      };
      document.head.appendChild(script);
    });
  }

  let session = await loadSessionScript(0);
  // Wait up to ~10 seconds if the plugin host just started and is finishing its 800ms debounce
  for (let i = 1; !session && i <= 25; i++) {
    await new Promise((r) => setTimeout(r, 350));
    session = await loadSessionScript(i);
  }

  if (!session) {
    const st = document.getElementById("status");
    if (st) {
      st.textContent = "本地测速服务尚未就绪，请点击重试或在 NovaDesk 插件页重新开关一次插件。";
      const btn = document.createElement("button");
      btn.textContent = "重试连接";
      btn.style.cssText = "display:block;margin:10px auto 0;padding:4px 14px;cursor:pointer;";
      btn.onclick = () => location.reload();
      st.parentNode.appendChild(btn);
    }
    return;
  }

  const q = new URLSearchParams();
  if (theme) q.set("theme", theme);
  if (lang) q.set("lang", lang);
  if (tokens) {
    const slim = {};
    for (const [k, v] of Object.entries(tokens)) {
      const s = String(v ?? "").trim();
      if (s) slim[k] = s;
    }
    if (Object.keys(slim).length) {
      try {
        q.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim)))));
      } catch {
        // ignore token encoding error
      }
    }
  }

  location.replace(`http://127.0.0.1:${session.port}/?${q.toString()}`);
})();
