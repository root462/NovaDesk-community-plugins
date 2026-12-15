(async () => {
  await novadesk.ready;

  const DEFAULTS = { enabled: true, notifications: true, includeCacheTokens: false, backfill: false, pollSeconds: 60 };
  const $ = (id) => document.getElementById(id);
  const els = { enabled: $("enabled"), notifications: $("notifications"), includeCacheTokens: $("includeCacheTokens"), backfill: $("backfill"), pollSeconds: $("pollSeconds") };
  const result = $("result");
  const saveBtn = $("save");

  let opts = { ...DEFAULTS };
  try {
    const saved = await novadesk.options.get();
    opts = { ...DEFAULTS, ...(typeof saved === "object" && saved ? saved : {}) };
  } catch {}

  const paint = () => {
    els.enabled.checked = opts.enabled !== false;
    els.notifications.checked = opts.notifications !== false;
    els.includeCacheTokens.checked = opts.includeCacheTokens === true;
    els.backfill.checked = opts.backfill === true;
    els.pollSeconds.value = Number.isFinite(opts.pollSeconds) ? opts.pollSeconds : 60;
  };

  saveBtn.onclick = async () => {
    result.textContent = "";
    result.className = "";
    saveBtn.disabled = true;
    saveBtn.textContent = "保存中…";
    try {
      opts = await novadesk.options.set({
        enabled: els.enabled.checked,
        notifications: els.notifications.checked,
        includeCacheTokens: els.includeCacheTokens.checked,
        backfill: els.backfill.checked,
        pollSeconds: Math.max(15, Math.min(3600, Number(els.pollSeconds.value) || 60)),
      });
      result.textContent = "已保存。开关立即生效；补录/间隔需重载插件（禁用再启用即可）。";
      result.className = "ok";
    } catch (e) {
      result.textContent = "没能保存：" + (e?.message ?? e);
      result.className = "bad";
    }
    saveBtn.disabled = false;
    saveBtn.textContent = "保存";
    paint();
  };

  paint();
})();
