import type { PluginConfig } from "../../../types.ts";
import { api } from "../api.ts";
import { $, h, I18N, SENSITIVITY_PRESETS, type ModelsResponse, withReloadSpin } from "../boot.ts";
import { saySaved, showToast } from "../toast.ts";

function sensitivityOf(cfg: PluginConfig): string {
  for (const name of Object.keys(SENSITIVITY_PRESETS)) {
    const p = SENSITIVITY_PRESETS[name]!;
    if (
      p.minFragments === cfg.minFragments &&
      p.minSessions === cfg.minSessions &&
      p.minSpanMinutes === cfg.minSpanMinutes &&
      p.idleMinutes === cfg.idleMinutes &&
      p.sessionGapMinutes === cfg.sessionGapMinutes
    ) {
      return name;
    }
  }
  return "custom";
}

// Normally the select holds exactly the three presets. A hand-tuned config
// (the gates are still settable through api/config) matches none of them,
// so it gets a one-off option instead of being silently snapped to the
// nearest preset — and picking it back to a preset is how you undo it.
function applySensitivityChoice(cfg: PluginConfig): void {
  const select = $<HTMLSelectElement>("cfgSensitivity");
  if (!select) return;
  const choice = sensitivityOf(cfg);
  const existing = select.querySelector('option[value="custom"]');
  if (choice === "custom" && !existing) {
    select.appendChild(h("option", { text: I18N.sensitivityCustom, attrs: { value: "custom" } }));
  } else if (choice !== "custom" && existing) {
    existing.remove();
  }
  select.value = choice;
}

export function populateConfig(
  cfg: PluginConfig,
  novadeskDefaults?: { imageModel?: string },
): void {
  const autoDream = $<HTMLInputElement>("cfgAutoDream");
  if (autoDream) autoDream.checked = Boolean(cfg.autoDreamEnabled);
  const autoUpload = $<HTMLInputElement>("cfgAutoUpload");
  if (autoUpload) autoUpload.checked = Boolean(cfg.autoUploadEnabled);
  const textModel = $<HTMLInputElement>("cfgTextModel");
  if (textModel) textModel.value = cfg.textModel || "";
  const imageModel = $<HTMLInputElement>("cfgImageModel");
  if (imageModel) {
    imageModel.value = cfg.imageModel || "";
    const defImg = novadeskDefaults && novadeskDefaults.imageModel ? novadeskDefaults.imageModel : "";
    imageModel.placeholder = defImg ? I18N.modelFollowing + defImg : I18N.modelBlankFollow;
  }
  applySensitivityChoice(cfg);
  const maxPerDay = $<HTMLInputElement>("cfgMaxPerDay");
  if (maxPerDay) maxPerDay.value = String(cfg.maxDreamsPerDay);
}

export async function loadModels(): Promise<void> {
  try {
    const data = await api<ModelsResponse>("api/models");
    const models = data.models || [];
    const textModels = models.filter((m) => m.kind !== "image");
    const imageModels = models.filter((m) => m.kind === "image");

    const textList = $("textModelList");
    if (textList) {
      const source = textModels.length > 0 ? textModels : models;
      textList.replaceChildren(...source.map((m) => h("option", { attrs: { value: m.id } })));
    }
    const imageList = $("imageModelList");
    if (imageList) {
      const source = imageModels.length > 0 ? imageModels : models;
      imageList.replaceChildren(...source.map((m) => h("option", { attrs: { value: m.id } })));
    }
    showToast(I18N.modelsDetected.replace("{n}", String(models.length)), "ok");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    showToast(I18N.msgModelsFail + message, "error");
  }
}

export function bindSettingsEvents(reloadState: () => Promise<void>): void {
  $("btnRefreshModels")?.addEventListener("click", () => {
    void withReloadSpin("btnRefreshModels", loadModels);
  });

  $("btnSaveConfig")?.addEventListener("click", async () => {
    const settingsError = $("settingsError");
    try {
      const sensitivityKey = $<HTMLSelectElement>("cfgSensitivity")?.value || "";
      const payload = {
        autoDreamEnabled: Boolean($<HTMLInputElement>("cfgAutoDream")?.checked),
        autoUploadEnabled: Boolean($<HTMLInputElement>("cfgAutoUpload")?.checked),
        textModel: $<HTMLInputElement>("cfgTextModel")?.value || "",
        imageModel: $<HTMLInputElement>("cfgImageModel")?.value || "",
        // A custom selection (hand-tuned via api/config) maps to no preset,
        // so nothing is sent and the gates stay exactly as they are.
        ...(SENSITIVITY_PRESETS[sensitivityKey] || {}),
        maxDreamsPerDay: Number($<HTMLInputElement>("cfgMaxPerDay")?.value),
      };
      await api("api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (settingsError) settingsError.hidden = true;
      const saveBtn = $<HTMLButtonElement>("btnSaveConfig");
      if (saveBtn) saySaved(saveBtn);
      await reloadState();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (settingsError) {
        settingsError.textContent = I18N.msgConfigFail + message;
        settingsError.hidden = false;
      }
    }
  });
}
