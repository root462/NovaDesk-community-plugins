(async () => {
  const dot = document.getElementById("dot");
  const statusEl = document.getElementById("status");
  const detail = document.getElementById("detail");
  const toggle = document.getElementById("toggle");

  function showError(e) {
    if (statusEl) statusEl.textContent = "\u9875\u9762\u51fa\u9519";
    if (detail) detail.textContent = String(e && e.message ? e.message : e);
    if (toggle) toggle.disabled = true;
  }

  try {
    await novadesk.ready;

    async function isEnabled() {
      const opts = await novadesk.options.get();
      return !(opts && opts.enabled === false);
    }

    async function refresh() {
      const enabled = await isEnabled();
      dot.className = "dot " + (enabled ? "on" : "off");
      statusEl.textContent = enabled ? "\u5df2\u5f00\u542f" : "\u5df2\u5173\u95ed";
      toggle.textContent = enabled ? "\u5173\u95ed RTK" : "\u5f00\u542f RTK";
      detail.textContent = enabled
        ? "DSH \u7684 pwsh \u547d\u4ee4\u4f1a\u7ecf\u8fc7 rtk-wrap.ps1\uff0c\u8f93\u51fa\u7531 RTK \u538b\u7f29\u3002"
        : "DSH \u7684\u547d\u4ee4\u539f\u6837\u6267\u884c\uff0c\u4e0d\u7ecf\u8fc7 RTK\u3002";
      toggle.disabled = false;
    }

    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      try {
        const opts = await novadesk.options.get();
        const enabled = !(opts && opts.enabled === false);
        await novadesk.options.set({ ...(opts || {}), enabled: !enabled });
        await refresh();
      } catch (e) {
        showError(e);
      }
    });

    await refresh();
  } catch (e) {
    showError(e);
  }
})();
