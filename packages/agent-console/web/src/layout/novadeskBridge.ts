// Live theme from NovaDesk (1.2 fix). The plugin page (page/boot.js) navigates its frame to the daemon page, so NovaDesk's
// bridge.js is gone from the frame; but NovaDesk's window keeps posting {novadesk:1, event:"theme", data:{dark, lang, tokens}}
// to the frame's window, and answers a {novadesk:1, method:"hello"} call with the current theme. This page speaks that small
// part of the bridge protocol itself: at load (the theme may have changed during the redirect, or after a self-heal) and on
// every switch, so the page follows NovaDesk's light/dark and neutral colours without a reload.
// Only messages from window.parent with novadesk:1 are read, and only the theme fields (and the language) are used; no commands are taken.
import { applyNovaDeskTokens } from "./applyNovaDeskTokens.js";
import { setHostTheme } from "./theme.js";

export type NovaDeskTheme = { dark: boolean; tokens: Record<string, unknown>; lang?: string };

/** A theme payload from NovaDesk (event data, or a hello answer) → {dark, tokens}, or null if it isn't one */
export function parseNovaDeskTheme(d: unknown): NovaDeskTheme | null {
  if (!d || typeof d !== "object") return null;
  const o = d as { dark?: unknown; tokens?: unknown; lang?: unknown };
  if (typeof o.dark !== "boolean") return null;
  const tokens = o.tokens && typeof o.tokens === "object" && !Array.isArray(o.tokens) ? (o.tokens as Record<string, unknown>) : {};
  const out: NovaDeskTheme = { dark: o.dark, tokens };
  if (typeof o.lang === "string" && o.lang.length <= 32) out.lang = o.lang;
  return out;
}

/** Which theme a bridge message carries, given the id of our own hello call */
export function themeFromMessage(m: unknown, helloId: number): NovaDeskTheme | null {
  if (!m || typeof m !== "object") return null;
  const msg = m as { novadesk?: unknown; event?: unknown; data?: unknown; id?: unknown; result?: unknown };
  if (msg.novadesk !== 1) return null;
  if (msg.event === "theme") return parseNovaDeskTheme(msg.data);
  if (msg.id === helloId && msg.result) return parseNovaDeskTheme(msg.result);
  return null;
}

let started = false;

export function startNovaDeskThemeBridge(onTheme?: (t: NovaDeskTheme) => void): void {
  if (started || typeof window === "undefined") return;
  const parentWin = window.parent;
  if (!parentWin || parentWin === window) return;
  started = true;
  // a large id of our own, far from what bridge.js used before the navigation
  const helloId = 1_000_000 + Math.floor(Math.random() * 1_000_000);
  window.addEventListener("message", (e) => {
    if (e.source !== parentWin) return;
    const t = themeFromMessage(e.data, helloId);
    if (!t) return;
    applyNovaDeskTokens(t.tokens);
    setHostTheme(t.dark ? "dark" : "light");
    onTheme?.(t);
  });
  try {
    parentWin.postMessage({ novadesk: 1, id: helloId, method: "hello" }, "*");
  } catch {}
}
