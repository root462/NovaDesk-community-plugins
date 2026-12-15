// Theme (B4). The saved setting: "auto" = follow the host (NovaDesk's light/dark when the page runs inside NovaDesk, the OS otherwise),
// "light" / "dark" = always that one, even inside NovaDesk. NovaDesk's injected colors (--novadesk-bg/fg/…) only apply while the page
// shows the same light/dark as NovaDesk (data-host-colors); otherwise our own palette is used. NovaDesk's font always applies.
export type ThemeSetting = "auto" | "light" | "dark";
export type Theme = "light" | "dark";

let hostTheme: Theme | null = null;
let current: ThemeSetting = "auto";
let mq: MediaQueryList | null = null;

function osTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function normalizeThemeSetting(v: unknown): ThemeSetting {
  return v === "light" || v === "dark" ? v : "auto";
}

/** What the page shows for a setting, given the host's theme (null outside NovaDesk) and the OS's */
export function resolveTheme(setting: ThemeSetting, host: Theme | null, os: Theme): { theme: Theme; hostColors: boolean } {
  const theme = setting === "light" || setting === "dark" ? setting : host ?? os;
  return { theme, hostColors: host !== null && theme === host };
}

/** Startup: ?theme= is NovaDesk's light/dark (boot.js passes it). Shows the host theme until the saved setting arrives. */
export function initTheme(search: string): void {
  const p = new URLSearchParams(search).get("theme");
  hostTheme = p === "light" || p === "dark" ? p : null;
  applyTheme("auto");
  if (typeof window !== "undefined" && window.matchMedia) {
    mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener?.("change", () => applyTheme(current));
  }
}

/** Inside NovaDesk (it passed its theme): the "auto" option reads "Follow NovaDesk" */
export function embeddedInNovaDesk(): boolean {
  return hostTheme !== null;
}

/** NovaDesk switched light/dark while the page is open (bridge theme event, see novadeskBridge.ts) */
export function setHostTheme(t: Theme): void {
  hostTheme = t;
  applyTheme(current);
}

export function currentSetting(): ThemeSetting {
  return current;
}

export function applyTheme(setting: unknown): void {
  current = normalizeThemeSetting(setting);
  const { theme, hostColors } = resolveTheme(current, hostTheme, osTheme());
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (hostColors) root.dataset.hostColors = "1";
  else delete root.dataset.hostColors;
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
