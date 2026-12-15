/**
 * novadesk 页面带路脚本。
 *
 * novadesk 的插件页面运行在 sandbox="allow-scripts" 的框架中，CSP 禁止
 * fetch、WebSocket 与存储，唯一可靠的联网动作是把自身导航到插件服务。
 * 因此这里只做三件事：读取窗口主题与令牌、拼出固定端口地址、立即跳转。
 *
 * 宿主不再向插件目录写 session.js；固定端口由 package.json 的
 * novadesk.page.service.port 与插件选项共同保证。
 */
(function () {
  "use strict";

  var DEFAULT_PORT = 3488;
  var status = document.getElementById("status");
  var said = document.getElementById("said");
  var detail = document.getElementById("detail");
  var actions = document.getElementById("actions");
  var retry = document.getElementById("retry");
  var sub = document.querySelector(".boot .sub");
  var navigated = false;
  var locale = String(navigator.language || "").toLowerCase().indexOf("zh") === 0 ? "zh" : "en";

  /** 启动页文案；宿主语言就绪后按 bridge.lang 重新选择。 */
  var BOOT_TEXT = {
    en: {
      sub: "Database workbench",
      connecting: "Connecting to the local Sqlens service…",
      retry: "Retry",
      noResponse: "The local service is not responding",
      noResponseHint: "Make sure novadesk is running and the Sqlens plugin is enabled.\nService address: 127.0.0.1:",
      badAddress: "Cannot reach the Sqlens service from this address",
      badAddressHint: "The Sqlens service only listens on 127.0.0.1:",
      badAddressTail: " on the computer running novadesk. Open it from the novadesk desktop window or set up SSH port forwarding.",
      startFailed: "Page failed to start",
    },
    zh: {
      sub: "数据库工作台",
      connecting: "正在连接本地 Sqlens 服务…",
      retry: "重试",
      noResponse: "本地服务没有响应",
      noResponseHint: "请确认 novadesk 正在运行，并已启用 Sqlens 插件。\n服务地址：127.0.0.1:",
      badAddress: "无法从当前地址连接 Sqlens 服务",
      badAddressHint: "Sqlens 服务只监听运行 novadesk 那台电脑的 127.0.0.1:",
      badAddressTail: "。请在这台电脑上建立 SSH 端口转发，或使用 novadesk 桌面窗口打开。",
      startFailed: "页面启动失败",
    },
  };

  /** 读取当前语言的启动页文案。 */
  function text(key) {
    return (BOOT_TEXT[locale] || BOOT_TEXT.en)[key];
  }

  /** 回填启动页静态文案；失败态的提示由 fail 单独写入。 */
  function applyBootText() {
    if (sub) { sub.textContent = text("sub"); }
    if (retry) { retry.textContent = text("retry"); }
    if (status && said && status.getAttribute("data-state") !== "error") {
      said.textContent = text("connecting");
    }
  }

  /** 把界面切到失败态，并显示可操作的说明。 */
  function fail(message, hint) {
    if (!status || !said) { return; }
    status.setAttribute("data-state", "error");
    said.textContent = message;
    if (detail) { detail.textContent = hint || ""; }
    if (actions) { actions.hidden = false; }
  }

  /** 记录一次跳转；超时后仍停留在本页说明服务没有响应。 */
  function armTimeout(port) {
    setTimeout(function () {
      if (navigated && document.visibilityState === "hidden") { return; }
      fail(
        text("noResponse"),
        text("noResponseHint") + port,
      );
    }, 25000);
  }

  /** 判断当前页面是否从本机打开；novadesk web 远程访问时需要服务转发。 */
  function isLoopback(host) {
    var value = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
    return value === "" || value === "localhost" || value.endsWith(".localhost")
      || value === "::1" || /^127\./.test(value);
  }

  /** 把查询参数拼到服务地址上，兼容地址已带查询串的情况。 */
  function withQuery(base, params) {
    var text = params.toString();
    if (!text) { return base; }
    return base + (base.indexOf("?") >= 0 ? "&" : "?") + text;
  }

  /** 读取 novadesk 桥接层提供的主题、令牌与服务转发地址。 */
  async function readBridge() {
    var result = { theme: "", tokens: null, lang: "", service: "" };
    try {
      var theme = await window.novadesk?.ready;
      if (theme) {
        if (typeof theme.dark === "boolean") { result.theme = theme.dark ? "dark" : "light"; }
        if (theme.tokens && typeof theme.tokens === "object") { result.tokens = theme.tokens; }
        if (typeof theme.lang === "string") { result.lang = theme.lang; }
      }
    } catch {
      /* 没有桥接层时使用兜底主题 */
    }
    try {
      var service = window.novadesk?.service;
      if (typeof service === "string" && /^https?:\/\//.test(service)) {
        result.service = service;
      }
    } catch {
      /* 旧版 novadesk 没有 service 字段 */
    }
    if (result.theme) { document.documentElement.dataset.theme = result.theme; }
    if (result.lang) { document.documentElement.lang = result.lang; }
    return result;
  }

  /** 把主题、语言与设计令牌编码进查询参数。 */
  function buildParams(bridge) {
    var params = new URLSearchParams();
    if (bridge.theme) { params.set("theme", bridge.theme); }
    if (bridge.lang) { params.set("lang", bridge.lang); }
    if (bridge.tokens) {
      try {
        var slim = {};
        Object.keys(bridge.tokens).forEach(function (key) {
          var value = String(bridge.tokens[key] ?? "").trim();
          if (value) { slim[key] = value; }
        });
        if (Object.keys(slim).length) {
          params.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim)))));
        }
      } catch {
        /* 令牌编码失败时只带主题 */
      }
    }
    return params;
  }

  /** 主流程：读取环境、拼出目标地址并导航。 */
  async function main() {
    var bridge = await readBridge();
    if (bridge.lang) {
      locale = String(bridge.lang).toLowerCase().indexOf("zh") === 0 ? "zh" : "en";
      applyBootText();
    }
    var port = DEFAULT_PORT;
    var params = buildParams(bridge);

    if (bridge.service) {
      navigated = true;
      armTimeout(port);
      location.replace(withQuery(bridge.service, params));
      return;
    }

    if (!isLoopback(location.hostname)) {
      fail(
        text("badAddress"),
        text("badAddressHint") + port + text("badAddressTail"),
      );
      return;
    }

    navigated = true;
    armTimeout(port);
    location.replace(withQuery("http://127.0.0.1:" + port + "/", params));
  }

  retry?.addEventListener("click", function () { location.reload(); });
  main().catch(function (error) {
    fail(text("startFailed"), error && error.message ? error.message : String(error));
  });

  applyBootText();
})();
