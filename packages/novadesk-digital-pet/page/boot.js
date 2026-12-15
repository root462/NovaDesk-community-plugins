// 带路页：把 novadesk 页面框架导航到插件的本地服务。
// 页面 CSP 是 connect-src 'none'，唯一能做的联网动作就是跳转自己。
// bridge 偶发不应答时也不能停在加载页：最多等 350ms，然后直接盲跳。
const withTimeout = (promise, ms) =>
  Promise.race([
    Promise.resolve(promise).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ]);

(async () => {
  const DEFAULT_PORT = 3571;
  let port = DEFAULT_PORT;

  const theme = await withTimeout(window.novadesk?.ready, 350);
  const options = await withTimeout(window.novadesk?.options?.get?.(), 350);
  if (options && Number.isFinite(Number(options.port)) && Number(options.port) > 0) {
    port = Number(options.port);
  }

  let service = "";
  try {
    const s = window.novadesk?.service;
    if (typeof s === "string" && /^https?:\/\//.test(s)) service = s;
  } catch {}

  const q = new URLSearchParams();
  if (theme && typeof theme.dark === "boolean") q.set("theme", theme.dark ? "dark" : "light");
  if (theme && typeof theme.lang === "string") q.set("lang", theme.lang);

  // 带一个时间戳：novadesk 的 WebView 会把同一个 URL 的旧文档（连同旧的 app.js
  // 引用）缓存下来，换了版本也还在跑老代码。每次进页面都换 URL，强制重取。
  q.set("v", String(Date.now()));

  // WebKit/WebView2 在目标不可达时可能静默停留在引导页；超时后给出可点击的重试按钮
  setTimeout(() => {
    const said = document.getElementById("said");
    if (!said) return;
    said.textContent = "宠物服务暂未响应（127.0.0.1:" + port + "），可能正在启动或重启中";
    if (document.getElementById("boot-retry")) return;
    const btn = document.createElement("button");
    btn.id = "boot-retry";
    btn.type = "button";
    btn.textContent = "重试连接";
    btn.style.cssText = "margin-left:10px;padding:2px 12px;font:inherit;cursor:pointer;";
    btn.addEventListener("click", () => location.reload());
    said.parentNode.appendChild(btn);
  }, 4500);

  if (service) {
    const sep = service.includes("?") ? "&" : "?";
    location.replace(service + sep + q.toString());
    return;
  }

  location.replace("http://127.0.0.1:" + port + "/?" + q.toString());
})();
