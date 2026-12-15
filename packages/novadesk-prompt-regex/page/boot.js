// NovaDesk 要求插件页在 10 秒内“报到”（hello），否则窗口显示“此页面已停止工作”。
// _novadesk/bridge.js 自己也会报到，但它和页面文件按同一个令牌分发：新装或窗口
// 刷新插件列表时，这一次请求可能短暂 404。这里再报一次到，并在 9 秒内每 400ms
// 重发，直到窗口回话。窗口对重复的 hello 幂等，多发无害。
(() => {
  const EVERY_MS = 400;
  const MAX_MS = 9000;
  const pending = new Set();
  let next = 0;
  let answered = false;

  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || m.novadesk !== 1) return;
    if (m.event) {
      answered = true;
      applyTheme(m.result);
      return;
    }
    if (!pending.has(m.id)) return;
    pending.delete(m.id);
    answered = true;
    globalThis.__novadeskHello = m.result;
    applyTheme(m.result);
  });

  function applyTheme(result) {
    try {
      if (!result) return;
      let name = "";
      if (typeof result === "string") name = result;
      else if (typeof result === "object") {
        if (typeof result.theme === "string") name = result.theme;
        else if (typeof result.themeName === "string") name = result.themeName;
        else if (result.dark === true) name = "dark";
      }
      if (!name) return;
      const v = String(name).trim().toLowerCase();
      if (v !== "dark" && v !== "light") return;
      if (typeof document === "undefined" || !document.documentElement) return;
      document.documentElement.setAttribute("data-theme", v);
    } catch (err) {
      // 主题只是外观，拿不到不影响功能
    }
  }

  function hello() {
    if (answered) return;
    const id = "boot-" + ++next;
    pending.add(id);
    try {
      parent.postMessage({ novadesk: 1, id, method: "hello", params: {} }, "*");
    } catch (err) {
      pending.delete(id);
    }
  }

  hello();
  const timer = setInterval(hello, EVERY_MS);
  setTimeout(() => clearInterval(timer), MAX_MS);
  addEventListener("pagehide", () => clearInterval(timer));
})();
