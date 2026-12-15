/** NovaDesk accent tokens (accent, accent-soft, accent-fg, and a bare --accent*) are dropped: the page's accent is monochrome on purpose. */
export function isAccentToken(key: string): boolean {
  return /^accent(-|$)/i.test(key.replace(/^--/, "").replace(/^novadesk-/i, ""));
}

/** Parse the ?tokens= (base64 JSON) passed by boot.js and write --novadesk-* CSS variables (neutrals, fonts, semantic colors; never the accent) */
export function applyNovaDeskTokensFromSearch(search: string): void {
  const raw = new URLSearchParams(search).get("tokens");
  if (!raw) return;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(decodeURIComponent(escape(atob(raw)))) as Record<string, unknown>;
  } catch {
    return;
  }
  applyNovaDeskTokens(obj);
}

/** NovaDesk token map → CSS variables name → value (accent dropped; odd names / values skipped). Pure, for tests. */
export function novadeskTokenVars(obj: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!obj || typeof obj !== "object") return out;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== "string" && typeof v !== "number") continue;
    const s = String(v).trim();
    if (!s || s.length > 300 || /[;{}<>]/.test(s) || isAccentToken(k)) continue;
    const name = k.replace(/^--/, "").replace(/^novadesk-/i, "");
    if (!/^[a-zA-Z0-9-]{1,48}$/.test(name)) continue;
    out[`--novadesk-${name}`] = s;
  }
  return out;
}

/** Write NovaDesk's tokens as --novadesk-* variables (at load from ?tokens=, and live from the bridge's theme events) */
export function applyNovaDeskTokens(obj: Record<string, unknown> | null | undefined): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(novadeskTokenVars(obj))) root.style.setProperty(k, v);
}
