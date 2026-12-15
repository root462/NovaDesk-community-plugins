(async function readCatalog() {
  const hosts = ["xipuai.xjtlu.edu.cn", "xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn"];
  if (location.protocol !== "https:" || !hosts.includes(location.host) || !/^\/(?:v3\/)?chat\/?$/.test(location.pathname)
      || /^#!?\/login(?:[/?]|$)/i.test(location.hash || "")) return null;
  const modern = /^\/chat\/?$/.test(location.pathname);
  const userKey = btoa("__XP_JM_USER__");
  const state = document.querySelector("#app")?.__vue_app__?.config?.globalProperties?.$pinia?.state?.value;
  let token = modern ? state?.[userKey]?.data?.token : state?.user?.token;
  if (!modern && (typeof token !== "string" || !token.trim())) {
    try {
      const stored = JSON.parse(localStorage.getItem(userKey));
      token = stored?.token || stored?.state?.token;
    } catch { /* The legacy store may still be hydrating. */ }
  }
  if (typeof token !== "string" || !token.trim()) return null;

  const lang = localStorage.getItem(btoa("__XP_JM_LANG__")) || "zh";
  const url = new URL(modern ? "/jmapi/api/v2/chat/configV3" : "/jmapi/api/chat/config", "https://xipuai.xjtlu.edu.cn");
  url.searchParams.set("lang", lang);
  const headers = { "Jm-Token": token };
  if (modern) Object.assign(headers, { "x-lang": lang, "x-platform": "web" });
  const expired = { error: "School sign-in expired. Sign in to XIPU AI again.", expired: true };
  const options = { credentials: "include", cache: "no-store", redirect: "manual", headers };
  let response = await window.fetch(url.href, options);
  if (!redirectKind(response) && [502, 503, 504].includes(response.status)) {
    response = await window.fetch(url.href, options);
  }
  const redirect = redirectKind(response);
  if (response.status === 401 || redirect === "login") return expired;
  if (redirect) return { error: "The school redirected the catalog request to an unverified destination." };
  if (response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
    const html = (await response.text()).slice(0, 65536);
    if (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html)
        && /统一身份认证|XJTLU\s+(?:Single Sign.On|Unified Identity)|https:\/\/(?:uim|sso)\.xjtlu\.edu\.cn\//i.test(html)) return expired;
    return { error: "The school returned HTML in place of the model catalog." };
  }
  let body;
  try { body = await response.json(); }
  catch { return { error: "Invalid catalog response (HTTP " + response.status + ")." }; }
  if (authFailure(body, response.status)) return expired;
  if (!response.ok) return { error: "Catalog HTTP " + response.status };
  const list = modern ? body?.data?.model?.chat?.list : body?.data?.models;
  if (![0, "0"].includes(body?.code) || !Array.isArray(list)) return { error: "Invalid catalog response" };
  const models = [];
  const first = (...values) => values.find(value => typeof value === "string" && value.trim());
  for (const item of list) {
    const id = typeof item === "string" ? first(item) : first(item?.value, item?.model, item?.id, item?.name);
    if (!id) continue;
    const model = { id, name: first(item?.label, item?.alias, item?.name, id) };
    if (item?.multimodal === true || item?.multimodal === 1) model.multimodal = true;
    models.push(model);
  }
  return { models };

  function redirectKind(response) {
    const redirect = [301, 302, 303, 307, 308].includes(response.status);
    if (!redirect && !response.redirected && response.type !== "opaqueredirect") return;
    const destination = redirect ? response.headers?.get("location") : response.redirected && response.url;
    if (destination) {
      try {
        if (isSignInURL(new URL(destination, response.url || "https://xipuai.xjtlu.edu.cn"))) return "login";
      } catch { /* An unreadable redirect cannot establish that the login expired. */ }
    }
    return "unknown";
  }

  function authFailure(body, status) {
    if ([401, "401", "TOKEN_EXPIRED", "INVALID_TOKEN", "UNAUTHENTICATED"].includes(body?.code)) return true;
    if (status < 400 && (body?.code == null || [0, "0"].includes(body.code))) return false;
    const expired = /^(?:(?:invalid|expired|revoked) (?:access )?token|(?:session|(?:access )?token|login) (?:has |is )?(?:expired|invalid|revoked)|(?:登录(?:状态)?|令牌|token)(?:已经|已)?(?:失效|过期|无效)|未登录|请(?:先|重新)登录)(?:[\s,，。.!！]|$)/i;
    return [body?.msg, body?.message].some(value => typeof value === "string" && expired.test(value.trim()));
  }

  function isSignInURL(url) {
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (["uim.xjtlu.edu.cn", "sso.xjtlu.edu.cn"].includes(url.hostname)) return true;
    if (!url.hostname.endsWith(".xjtlu.edu.cn")) return false;
    return /^\/por\/login(?:_psw)?\.csp$/i.test(url.pathname)
      || (/^\/portal(?:\/index\.html|\/)?$/i.test(url.pathname) && /^#!?\/login(?:[/?]|$)/i.test(url.hash))
      || (hosts.includes(url.hostname) && (/^\/(?:v3\/)?(?:login|logout)\/?$/i.test(url.pathname) || /^#!?\/login(?:[/?]|$)/i.test(url.hash)));
  }
})
