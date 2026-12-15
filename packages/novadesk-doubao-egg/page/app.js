// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// page/app.js —— novadesk 沙箱入口卡逻辑（零网络请求）。
// 硬约束：iframe sandbox="allow-scripts"、CSP connect-src 'none'，无 fetch/WS/SSE、无内联脚本。
// 从 novadesk.options.get() 读 panelPort，拼出本机面板地址，供用户复制/手动打开。
// 宿主桥：novadesk.ready / novadesk.theme / novadesk.onTheme / novadesk.options.get()（防御式消费）。
(function () {
  "use strict";

  var DEFAULT_PANEL_PORT = "43862";
  var panelPort = DEFAULT_PANEL_PORT;

  function $(id) { return document.getElementById(id); }

  function applyTheme(t) {
    if (typeof t === "string" && t) document.documentElement.setAttribute("data-theme", t);
  }

  // 从宿主访问主机名推导；不可能是回环的 0.0.0.0/:: 时用 127.0.0.1
  function derivedHost() {
    var h = "";
    try { h = location.hostname || ""; } catch (e) { h = ""; }
    if (!h || h === "0.0.0.0" || h === "::") return "127.0.0.1";
    if (/^127\.|^localhost$/i.test(h)) return "127.0.0.1";
    return h;
  }

  function panelUrl() {
    return "http://" + derivedHost() + ":" + panelPort;
  }

  function render() {
    var url = panelUrl();
    var el = $("deUrl");
    if (el) el.textContent = url;
    var hint = $("deHint");
    if (hint) hint.textContent = "面板只在本机回环地址监听，需在本设备浏览器打开。";
  }

  function wireButtons() {
    var copy = $("deCopy"), open = $("deOpen");
    if (copy) copy.addEventListener("click", function () {
      var url = panelUrl();
      try {
        navigator.clipboard.writeText(url).then(function () {
          copy.textContent = "已复制";
          setTimeout(function () { copy.textContent = "复制地址"; }, 1200);
        }, function () { fallbackCopy(url); });
      } catch (e) { fallbackCopy(url); }
    });
    if (open) open.addEventListener("click", function () {
      // sandbox 无 allow-popups 时 window.open 可能被拦，静默降级
      try { window.open(panelUrl(), "_blank", "noopener"); } catch (e) { /* 忽略 */ }
    });
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (e) { /* 忽略 */ }
  }

  function consumeHost(mp) {
    if (!mp || typeof mp !== "object") return;
    try {
      var t = typeof mp.theme === "function" ? mp.theme() : mp.theme;
      if (t != null) applyTheme(t);
    } catch (e) { /* 忽略 */ }
    try { if (typeof mp.onTheme === "function") mp.onTheme(applyTheme); } catch (e) { /* 忽略 */ }
    try {
      if (mp.options && typeof mp.options.get === "function") {
        Promise.resolve(mp.options.get()).then(function (opts) {
          if (opts && typeof opts === "object") {
            var p = opts.panelPort;
            if (p != null && String(p).trim()) panelPort = String(p).trim();
          }
          render();
        }, function () { render(); });
      } else { render(); }
    } catch (e) { render(); }
  }

  function boot() {
    render();
    wireButtons();
    try {
      var mp = window.novadesk;
      if (mp) {
        try { if (typeof mp.ready === "function") mp.ready(function () { consumeHost(mp); }); else consumeHost(mp); }
        catch (e) { consumeHost(mp); }
        // 若 ready 回调未触发，也兜底消费一次
        setTimeout(function () { consumeHost(mp); }, 300);
      }
    } catch (e) { /* 忽略 */ }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();