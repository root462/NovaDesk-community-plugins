// Antigravity · native + novadesk 控制页（classic script，零目录写入，纯通过 novadesk.options 交互）
(function () {
  "use strict";

  const hasBridge = typeof window.novadesk !== "undefined" && window.novadesk && window.novadesk.ready;
  function previewBridge() {
    const dark = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches;
    return {
      ready: Promise.resolve({ dark }),
      options: { get: async () => ({}), set: async (o) => o },
      onTheme() {},
    };
  }
  const MAG = hasBridge ? window.novadesk : previewBridge();
  const $ = (s) => document.querySelector(s);

  let busyUntil = 0;

  function applyTheme(dark) {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }

  function showFeedback(kind, text) {
    const el = $("#launchFeedback");
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.className = "banner" + (kind ? " " + kind : "");
    el.textContent = text;
    el.hidden = false;
  }

  function setDot(el, cls, text) {
    el.textContent = "";
    const dot = document.createElement("span");
    dot.className = "dot" + (cls ? " " + cls : "");
    el.appendChild(dot);
    el.appendChild(document.createTextNode(text));
  }

  function renderOptions(opts) {
    const o = opts || {};
    const port = Number.isInteger(Number(o.port)) && Number(o.port) > 1024 ? Number(o.port) : 47390;
    setDot($("#tileEndpoint"), "ok", "127.0.0.1:" + port);

    if (o.shell === "off") {
      setDot($("#tileEnv"), "warn", "已手动关闭");
    } else {
      setDot($("#tileEnv"), "ok", "随开关自动托管");
    }

    const orchLabels = { both: "编排 + 执行", executors: "仅执行", off: "关闭" };
    $("#tileOrch").textContent = orchLabels[o.orchestrator] || "编排 + 执行";

    const appPath = typeof o.appPath === "string" ? o.appPath.trim() : "";
    $("#appPathInput").value = appPath;
    $("#pathSource").textContent = appPath ? "自定义路径" : "自动探测";
    $("#pathDetected").textContent = appPath
      ? "当前自定义路径：" + appPath
      : "留空时将自动查找默认安装目录或 PATH 中的 Antigravity。";
  }

  async function saveOptions(patch) {
    const now = Date.now();
    if (now < busyUntil) {
      await new Promise((r) => setTimeout(r, busyUntil - now));
    }
    busyUntil = Date.now() + 1100;
    const cur = (await MAG.options.get()) || {};
    return MAG.options.set(Object.assign({}, cur, patch));
  }

  async function onLaunch() {
    const btn = $("#launchBtn");
    if (btn.disabled) return;
    if (!hasBridge) {
      showFeedback("warn", "请在 NovaDesk 客户端内点击重启。");
      return;
    }
    btn.disabled = true;
    btn.textContent = "正在重启…";
    showFeedback("", "已发送重启指令，正在关闭旧窗口并重新启动 Antigravity…");
    try {
      const saved = await saveOptions({ _launch: { ts: Date.now() } });
      renderOptions(saved);
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = "一键重启生效";
        showFeedback("ok", "已触发重启 Antigravity（若未弹出窗口，请确认 Agents 页开关已开启）。");
      }, 2200);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "一键重启生效";
      showFeedback("err", "触发重启失败：" + (err && err.message ? err.message : String(err)));
    }
  }

  async function onSavePath() {
    const btn = $("#savePathBtn");
    const val = $("#appPathInput").value.trim();
    btn.disabled = true;
    try {
      const saved = await saveOptions({ appPath: val });
      renderOptions(saved);
      showFeedback("ok", val ? "已保存自定义路径" : "已恢复自动探测路径");
    } catch (err) {
      showFeedback("err", "保存失败：" + (err && err.message ? err.message : String(err)));
    } finally {
      btn.disabled = false;
    }
  }

  MAG.ready.then(async (theme) => {
    applyTheme(!!(theme && theme.dark));
    if (MAG.onTheme) MAG.onTheme((t) => applyTheme(!!(t && t.dark)));
    $("#launchBtn").addEventListener("click", onLaunch);
    $("#savePathBtn").addEventListener("click", onSavePath);
    try {
      renderOptions(await MAG.options.get());
    } catch {
      renderOptions({});
    }
  });
})();
