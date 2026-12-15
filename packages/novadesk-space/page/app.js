"use strict";

(() => {
  const byId = (id) => document.getElementById(id);
  const elements = {
    account: byId("accountLabel"),
    cliVersion: byId("cliVersion"),
    toolCount: byId("toolCount"),
    stateError: byId("stateError"),
    space: byId("spaceSelect"),
    refresh: byId("refreshButton"),
    test: byId("testButton"),
    save: byId("saveButton"),
    connection: byId("connectionStatus"),
    saved: byId("saveStatus"),
  };
  const accessInputs = Array.from(document.querySelectorAll('input[name="access"]'));
  const token = document.querySelector('meta[name="novadesk-space-token"]')?.getAttribute("content") || "";

  let state = null;
  let spaces = [];
  let busy = "";
  let reloadedForToken = false;

  function showMessage(element, text, error = false) {
    element.textContent = text || "";
    element.hidden = !text;
    element.classList.toggle("error", Boolean(text && error));
    element.setAttribute("role", error ? "alert" : "status");
    element.setAttribute("aria-live", error ? "assertive" : "polite");
  }

  function clearMessages(...targets) {
    for (const target of targets) showMessage(target, "");
  }

  function errorText(error) {
    return String(error?.message || error || "Unknown error");
  }

  function selectedAccess() {
    return accessInputs.find((input) => input.checked)?.value || "read";
  }

  function renderControls() {
    const locked = Boolean(busy);
    const hasState = state !== null;
    elements.space.disabled = locked || !hasState;
    elements.refresh.disabled = locked;
    elements.test.disabled = locked || !hasState || !elements.space.value;
    elements.save.disabled = locked || !hasState;
    for (const input of accessInputs) input.disabled = locked || !hasState;

    elements.refresh.textContent = busy === "refresh" ? "Refreshing…" : busy === "load" ? "Loading…" : "Refresh";
    elements.test.textContent = busy === "test" ? "Testing…" : "Test connection";
    elements.save.textContent = busy === "save" ? "Saving…" : "Save selection";
    for (const [name, button] of [["refresh", elements.refresh], ["test", elements.test], ["save", elements.save]]) {
      button.setAttribute("aria-busy", String(busy === name || (name === "refresh" && busy === "load")));
    }
  }

  function addOption(value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    elements.space.appendChild(option);
    return option;
  }

  function renderState(next) {
    state = next && typeof next === "object" && !Array.isArray(next) ? next : {};
    const loggedIn = state.loggedIn === true;
    const accountLabel = typeof state.accountLabel === "string" ? state.accountLabel.trim() : "";
    elements.account.textContent = loggedIn ? accountLabel || "Signed in" : "Not signed in";

    const cliVersion = typeof state.cliVersion === "string" ? state.cliVersion.trim() : "";
    elements.cliVersion.textContent = cliVersion ? `Codex CLI ${cliVersion}` : "";
    elements.cliVersion.hidden = !cliVersion;

    const count = state.toolCount;
    elements.toolCount.textContent = Number.isFinite(count) && count >= 0
      ? `${Math.floor(count)} tool${Math.floor(count) === 1 ? "" : "s"} available`
      : "Tool count unavailable";

    spaces = Array.isArray(state.spaces)
      ? state.spaces.filter((space) => space && typeof space.id === "string" && space.id && typeof space.name === "string")
      : [];
    const selected = typeof state.selectedSpaceId === "string" ? state.selectedSpaceId : "";
    elements.space.replaceChildren();

    addOption("", "Private — no default Space");
    if (selected && !spaces.some((space) => space.id === selected)) {
      addOption(selected, `Saved Space unavailable — ${selected}`);
    }
    for (const space of spaces) addOption(space.id, space.name || space.id);
    elements.space.value = selected;

    const access = ["read", "write", "sensitive"].includes(state.access) ? state.access : "read";
    for (const input of accessInputs) input.checked = input.value === access;

    if (state.error) {
      showMessage(elements.stateError, `Space state error: ${String(state.error)}`, true);
    } else if (!loggedIn) {
      showMessage(elements.stateError, "Not signed in to the current ChatGPT account. Sign in through Codex CLI, then refresh.", true);
    } else {
      clearMessages(elements.stateError);
    }
    renderControls();
  }

  function setBusy(kind) {
    busy = kind;
    renderControls();
  }

  async function api(path, { method = "GET", body } = {}) {
    const headers = {
      accept: "application/json",
      "x-novadesk-space-token": token,
    };
    const init = { method, headers, credentials: "omit", cache: "no-store" };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const response = await fetch(path, init);
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      if (response.status === 403 && data?.reload && !reloadedForToken) {
        reloadedForToken = true;
        location.reload();
      }
      throw new Error(data?.error || text.slice(0, 300) || `Space service returned HTTP ${response.status}.`);
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Space service returned an invalid JSON response.");
    }
    return data;
  }

  async function operation(kind, work, onFailure) {
    if (busy) return;
    setBusy(kind);
    try {
      await work();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy("");
    }
  }

  elements.refresh.addEventListener("click", () => {
    clearMessages(elements.stateError, elements.connection, elements.saved);
    operation("refresh", async () => {
      renderState(await api("api/refresh", { method: "POST" }));
    }, (error) => {
      showMessage(elements.stateError, `Refresh failed: ${errorText(error)}`, true);
    });
  });

  elements.test.addEventListener("click", () => {
    const spaceId = elements.space.value;
    if (!spaceId) {
      showMessage(elements.connection, "Choose a Space before testing the connection.", true);
      return;
    }
    clearMessages(elements.connection);
    operation("test", async () => {
      const result = await api("api/test", { method: "POST", body: { spaceId } });
      const message = result.message || (result.ok ? "Connection succeeded." : "Connection failed.");
      showMessage(elements.connection, result.ok ? `Connection succeeded: ${message}` : `Connection failed: ${message}`, !result.ok);
    }, (error) => {
      showMessage(elements.connection, `Connection test failed: ${errorText(error)}`, true);
    });
  });

  elements.save.addEventListener("click", () => {
    const spaceId = elements.space.value;
    clearMessages(elements.saved);
    operation("save", async () => {
      renderState(await api("api/selection", {
        method: "POST",
        body: { spaceId, access: selectedAccess() },
      }));
      showMessage(elements.saved, spaceId
        ? "Saved. This Space is now the default destination for new items."
        : "Saved. New items remain private unless a Space is explicitly selected.");
    }, (error) => {
      showMessage(elements.saved, `Save failed: ${errorText(error)}`, true);
    });
  });

  elements.space.addEventListener("change", () => {
    clearMessages(elements.connection, elements.saved);
    renderControls();
  });
  for (const input of accessInputs) {
    input.addEventListener("change", () => clearMessages(elements.saved));
  }

  renderControls();
  operation("load", async () => {
    renderState(await api("api/state"));
  }, (error) => {
    elements.account.textContent = "Unavailable";
    showMessage(elements.stateError, `Could not load Space settings: ${errorText(error)}`, true);
  });
})();
