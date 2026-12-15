import { $ } from "./boot.ts";
import { pollDreaming } from "./dreamState.ts";
import { bindExternalLinks } from "./external.ts";
import { bindArchiveEvents, loadGallery } from "./views/archive.ts";
import { bindJournalEvents, loadState } from "./views/journal.ts";
import { bindSettingsEvents, loadModels, populateConfig } from "./views/settings.ts";

const params = new URLSearchParams(location.search);
if (params.get("dark") === "0") {
  document.documentElement.dataset.theme = "light";
}

let currentTab = "journal";
const reloadState = () => loadState(populateConfig);

document.querySelectorAll<HTMLElement>("[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentTab = btn.dataset.tab || "journal";
    document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    const journalView = $("view-journal");
    const archiveView = $("view-archive");
    const settingsView = $("view-settings");
    if (journalView) journalView.hidden = currentTab !== "journal";
    if (archiveView) archiveView.hidden = currentTab !== "archive";
    if (settingsView) settingsView.hidden = currentTab !== "settings";
    if (currentTab === "archive") void loadGallery();
    if (currentTab === "settings") void loadModels();
  });
});

bindExternalLinks();
bindJournalEvents(reloadState);
bindArchiveEvents();
bindSettingsEvents(reloadState);

setInterval(() => {
  void pollDreaming(reloadState);
}, 3000);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  void pollDreaming(reloadState);
  if (currentTab === "journal") void reloadState();
});

void reloadState();
setInterval(() => {
  if (currentTab === "journal") void reloadState();
}, 15000);
