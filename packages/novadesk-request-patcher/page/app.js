(() => {
  "use strict";

  const DEFAULTS = {
    enabled: true,
    tier: "priority",
    cyberAccessEnabled: false,
    cyberAccessProgram: "standard",
  };
  const VALID_TIERS = new Set(["priority", "ultrafast"]);
  const VALID_CYBER_ACCESS_PROGRAMS = new Set(["standard", "daybreak_blue", "daybreak_red"]);
  const WRITE_INTERVAL_MS = 1000;
  const SLOW_OPERATION_MS = 10000;
  const controls = document.getElementById("controls");
  const enabledInput = document.getElementById("enabled");
  const tierInputs = [...document.querySelectorAll('input[name="tier"]')];
  const toggleLabel = document.getElementById("toggle-label");
  const cyberAccessEnabledInput = document.getElementById("cyber-access-enabled");
  const cyberAccessProgramInputs = [...document.querySelectorAll('input[name="cyberAccessProgram"]')];
  const cyberToggleLabel = document.getElementById("cyber-toggle-label");
  const status = document.getElementById("save-status");
  const errorMessage = document.getElementById("error-message");
  const errorText = document.getElementById("error-text");
  const retrySave = document.getElementById("retry-save");
  const retryLoad = document.getElementById("retry-load");
  const reloadPage = document.getElementById("reload-page");
  const reloadNote = document.getElementById("reload-note");
  const invalidNotice = document.getElementById("invalid-notice");
  const pendingRecovery = document.getElementById("pending-recovery");
  const pendingText = document.getElementById("pending-text");
  const reloadPending = document.getElementById("reload-pending");
  const confirmedFallback = document.getElementById("confirmed-fallback");
  const confirmedStatusValue = document.getElementById("confirmed-status-value");
  const confirmedStatusDetail = document.getElementById("confirmed-status-detail");
  const confirmedList = document.getElementById("confirmed-list");
  const confirmedTierValue = document.getElementById("confirmed-tier-value");
  const confirmedTierDetail = document.getElementById("confirmed-tier-detail");
  const confirmedCyberValue = document.getElementById("confirmed-cyber-value");
  const confirmedCyberDetail = document.getElementById("confirmed-cyber-detail");

  let bridge;
  let desired = { ...DEFAULTS };
  let confirmed = null;
  let loaded = false;
  let loading = false;
  let writing = false;
  let needsSave = false;
  let savedOnce = false;
  let invalidOptions = false;
  let loadError = false;
  let saveError = false;
  let lastWriteSettled = -Infinity;
  let slowOperation = false;

  function watchOperation() {
    slowOperation = false;
    return setTimeout(() => {
      slowOperation = true;
      render();
    }, SLOW_OPERATION_MS);
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function decodeOptions(raw) {
    const options = isObject(raw) ? raw : {};
    const enabled = Object.hasOwn(options, "enabled") ? options.enabled : DEFAULTS.enabled;
    const tier = Object.hasOwn(options, "tier") ? options.tier : DEFAULTS.tier;
    const cyberAccessEnabled = Object.hasOwn(options, "cyberAccessEnabled")
      ? options.cyberAccessEnabled
      : DEFAULTS.cyberAccessEnabled;
    const cyberAccessProgram = Object.hasOwn(options, "cyberAccessProgram")
      ? options.cyberAccessProgram
      : DEFAULTS.cyberAccessProgram;
    const validTier = VALID_TIERS.has(tier);
    const validCyberAccessProgram = VALID_CYBER_ACCESS_PROGRAMS.has(cyberAccessProgram);
    const invalid = (raw != null && !isObject(raw))
      || typeof enabled !== "boolean"
      || !validTier
      || typeof cyberAccessEnabled !== "boolean"
      || !validCyberAccessProgram;

    return {
      value: {
        enabled: !invalid && enabled,
        tier: validTier ? tier : DEFAULTS.tier,
        cyberAccessEnabled: !invalid && cyberAccessEnabled,
        cyberAccessProgram: validCyberAccessProgram ? cyberAccessProgram : DEFAULTS.cyberAccessProgram,
      },
      invalid,
    };
  }

  function sameSettings(left, right) {
    return left.enabled === right.enabled
      && left.tier === right.tier
      && left.cyberAccessEnabled === right.cyberAccessEnabled
      && left.cyberAccessProgram === right.cyberAccessProgram;
  }

  function tierName(tier) {
    return tier === "ultrafast" ? "Ultrafast" : "Fast";
  }

  function cyberAccessProgramName(program) {
    if (program === "daybreak_blue") return "Daybreak Blue";
    if (program === "daybreak_red") return "Daybreak Red";
    return "Standard";
  }

  function render() {
    controls.disabled = !loaded || loading;
    enabledInput.checked = desired.enabled;
    toggleLabel.textContent = desired.enabled ? "ON" : "OFF";
    for (const input of tierInputs) input.checked = input.value === desired.tier;
    cyberAccessEnabledInput.checked = desired.cyberAccessEnabled;
    cyberToggleLabel.textContent = desired.cyberAccessEnabled ? "ON" : "OFF";
    for (const input of cyberAccessProgramInputs) {
      input.checked = input.value === desired.cyberAccessProgram;
    }

    if (loading) {
      status.textContent = "Loading…";
      status.dataset.state = "loading";
    } else if (loadError) {
      status.textContent = "Settings unavailable";
      status.dataset.state = "error";
    } else if (writing) {
      status.textContent = "Saving…";
      status.dataset.state = "saving";
    } else if (saveError) {
      status.textContent = "Save not confirmed";
      status.dataset.state = "error";
    } else {
      status.textContent = savedOnce ? "Saved" : "Auto-save on";
      status.dataset.state = "saved";
    }

    errorMessage.hidden = !loadError && !saveError;
    errorText.textContent = loadError
      ? "Unable to load settings. Try again or reload."
      : "Save not confirmed. Retry or load saved settings.";
    retrySave.hidden = !saveError;
    retryLoad.hidden = !loadError && !saveError;
    retryLoad.textContent = loadError ? "Retry loading" : "Load saved";
    reloadPage.hidden = !loadError;
    reloadNote.hidden = !saveError;
    invalidNotice.hidden = !invalidOptions;
    pendingRecovery.hidden = !slowOperation;
    pendingText.textContent = loading
      ? "Loading is taking longer than usual."
      : "Save pending. Reloading does not cancel it.";

    if (!confirmed) {
      confirmedFallback.hidden = false;
      confirmedList.hidden = true;
      confirmedStatusValue.textContent = loadError ? "Unavailable" : "Checking…";
      confirmedStatusDetail.textContent = "—";
    } else {
      confirmedFallback.hidden = true;
      confirmedList.hidden = false;
      if (!confirmed.enabled) {
        confirmedTierValue.textContent = "OFF";
        confirmedTierDetail.textContent = "No tier override";
      } else {
        confirmedTierValue.textContent = `ON · ${tierName(confirmed.tier)}`;
        confirmedTierDetail.textContent = `service_tier: "${confirmed.tier}"`;
      }
      if (!confirmed.cyberAccessEnabled) {
        confirmedCyberValue.textContent = "OFF";
        confirmedCyberDetail.textContent = "No access program override";
      } else {
        confirmedCyberValue.textContent = `ON · ${cyberAccessProgramName(confirmed.cyberAccessProgram)}`;
        confirmedCyberDetail.textContent = `access_programs.cyber: "${confirmed.cyberAccessProgram}"`;
      }
    }
  }

  async function loadOptions() {
    if (loading || writing) return;
    loading = true;
    loadError = false;
    saveError = false;
    const slowTimer = watchOperation();
    render();

    try {
      if (!bridge) {
        const api = window.novadesk;
        if (!api?.ready || typeof api.options?.get !== "function" || typeof api.options?.set !== "function") {
          throw new Error("NovaDesk bridge is unavailable");
        }
        await api.ready;
        bridge = api;
      }
      const decoded = decodeOptions(await bridge.options.get());
      confirmed = decoded.value;
      desired = { ...confirmed };
      invalidOptions = decoded.invalid;
      needsSave = false;
      savedOnce = false;
      loaded = true;
    } catch {
      loadError = true;
      loaded = false;
    } finally {
      clearTimeout(slowTimer);
      slowOperation = false;
      loading = false;
      render();
    }
  }

  async function saveChanges() {
    if (writing || loading || !loaded || !needsSave) return;
    writing = true;
    saveError = false;
    const slowTimer = watchOperation();
    render();

    try {
      while (needsSave) {
        let delay = WRITE_INTERVAL_MS - (performance.now() - lastWriteSettled);
        while (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay = WRITE_INTERVAL_MS - (performance.now() - lastWriteSettled);
        }

        const latest = await bridge.options.get();
        const attempted = { ...desired };
        needsSave = false;
        let saved;
        try {
          saved = await bridge.options.set({
            ...(isObject(latest) ? latest : {}),
            ...attempted,
          });
        } finally {
          lastWriteSettled = performance.now();
        }
        const decoded = decodeOptions(saved);
        if (!isObject(saved)
          || typeof saved.enabled !== "boolean"
          || !Object.hasOwn(saved, "tier")
          || typeof saved.cyberAccessEnabled !== "boolean"
          || !Object.hasOwn(saved, "cyberAccessProgram")
          || decoded.invalid
          || !sameSettings(decoded.value, attempted)) {
          throw new Error("The bridge did not confirm the requested settings");
        }

        confirmed = decoded.value;
        invalidOptions = false;
        savedOnce = true;
        needsSave = !sameSettings(desired, confirmed);
        render();
      }
    } catch {
      saveError = true;
      needsSave = true;
    } finally {
      clearTimeout(slowTimer);
      slowOperation = false;
      writing = false;
      render();
    }
  }

  controls.addEventListener("change", () => {
    const selectedTier = tierInputs.find((input) => input.checked)?.value;
    const selectedCyberAccessProgram = cyberAccessProgramInputs.find((input) => input.checked)?.value;
    desired = {
      enabled: enabledInput.checked,
      tier: VALID_TIERS.has(selectedTier) ? selectedTier : DEFAULTS.tier,
      cyberAccessEnabled: cyberAccessEnabledInput.checked,
      cyberAccessProgram: VALID_CYBER_ACCESS_PROGRAMS.has(selectedCyberAccessProgram)
        ? selectedCyberAccessProgram
        : DEFAULTS.cyberAccessProgram,
    };
    needsSave = true;
    saveError = false;
    render();
    void saveChanges();
  });
  retrySave.addEventListener("click", () => {
    enabledInput.focus();
    void saveChanges();
  });
  retryLoad.addEventListener("click", async () => {
    await loadOptions();
    (loadError ? retryLoad : enabledInput).focus();
  });
  reloadPage.addEventListener("click", () => { window.location.reload(); });
  reloadPending.addEventListener("click", () => { window.location.reload(); });

  void loadOptions();
})();
