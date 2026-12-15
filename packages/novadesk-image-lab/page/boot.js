// 带路页：把自己（novadesk 的沙盒框架）导航到本插件的本地服务。
//
// 页面的 CSP 是 connect-src 'none'，fetch/XHR/WebSocket 全被禁，连探活都发不出去，
// 所以只能直接跳。端口按 options.port（默认 3486）来，服务也监听同一个端口；
// 被别的程序占着时带路页到不了，需要用 options.port 换一个。
//
// 顺手把窗口的主题令牌带过去，界面就跟窗口一个样子。
(async () => {
  const DEFAULT_PORT = 3486;
  let port = DEFAULT_PORT;
  let theme = "";
  let tokens = null;

  try {
    const t = await window.novadesk?.ready;
    if (t) {
      if (typeof t.dark === "boolean") theme = t.dark ? "dark" : "light";
      if (t.tokens && typeof t.tokens === "object") tokens = t.tokens;
    }
  } catch {
    /* 没有 bridge 就用默认主题 */
  }

  try {
    const o = await window.novadesk?.options?.get?.();
    if (o && Number.isFinite(Number(o.port)) && Number(o.port) > 0) port = Number(o.port);
  } catch {
    /* 没有 options 就用默认端口 */
  }

  // 从别的电脑打开 novadesk web 时，127.0.0.1 指的是那台电脑自己：
  // 用页面自己的主机名，服务也因此在局域网上监听。
  let host = "127.0.0.1";
  try {
    if (/^https?:$/.test(location.protocol) && location.hostname && !["127.0.0.1", "localhost", "::1", "[::1]"].includes(location.hostname)) {
      host = location.hostname;
    }
  } catch {
    /* 用回环地址 */
  }

  const q = new URLSearchParams();

  // 别的电脑上，服务要能确认"这个浏览器登录过 novadesk web"。沙盒里的页面拿不到 cookie，
  // 但它的地址里有 novadesk 这一轮签的页面令牌（/_novadesk/plugin/<token>/…）：
  // 把令牌和 novadesk 的端口带过去，服务会向本机 novadesk 复核一次。
  try {
    const m = /^\/_novadesk\/plugin\/([0-9a-f]+)\//.exec(location.pathname);
    const port = Number(location.port);
    if (m && port) {
      q.set("t", m[1]);
      q.set("p", String(port));
      if (location.protocol === "https:") q.set("s", "https");
    }
  } catch {
    /* 没有令牌就只在本机用 */
  }
  if (theme) q.set("theme", theme);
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
        /* 编码不了就只带主题 */
      }
    }
  }
  location.replace(`http://${host}:${port}/?${q.toString()}`);
})();
