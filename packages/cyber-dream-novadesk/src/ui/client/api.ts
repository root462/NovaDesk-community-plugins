import { BOOT } from "./boot.ts";

const BUILD_RELOAD_KEY = "cyber_dream_build_reload_at";

/**
 * The host keeps this panel's iframe alive across a plugin reload, so a new UI
 * would sit behind the old document until novadesk itself restarts. Every JSON
 * answer carries the service's build id; when it stops matching the id this
 * document was rendered with, reload once — the HTML is served no-store, so the
 * reload really lands on the new page.
 */
function reloadForNewBuild(build: unknown): void {
  if (typeof build !== "string" || !build) return;
  if (!BOOT.buildId || build === BOOT.buildId) return;
  try {
    const now = Date.now();
    const prev = Number(sessionStorage.getItem(BUILD_RELOAD_KEY) || "0");
    // A guard, not a throttle: a build id that keeps differing means the page
    // cannot be refreshed into agreement, and reloading in a loop is not a fix.
    if (Number.isFinite(prev) && now - prev < 10000) return;
    sessionStorage.setItem(BUILD_RELOAD_KEY, String(now));
  } catch {
    // No session storage: the id itself is the proof, reload anyway.
  }
  location.reload();
}

// The service only answers JSON calls that prove they came from this page.
// The token rides in the URL — deliberately NOT in a header: this document
// may be cross-origin to the service (the host can frame it from its own
// origin), and a custom header would then force a preflight the service
// refuses, killing the request before the token is ever read. A query
// parameter needs no preflight and survives any proxy.
export function withToken(path: string): string {
  const sep = path.indexOf("?") === -1 ? "?" : "&";
  return path + sep + BOOT.clientTokenParam + "=" + encodeURIComponent(BOOT.clientToken);
}

export async function api<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(withToken(path), init || {});
  const data = (await res.json().catch(() => ({}))) as { error?: string; build?: string };
  reloadForNewBuild(data.build);
  if (!res.ok) {
    if (res.status === 403 && data && data.error === "Missing client credentials") {
      try {
        const key = "cyber_dream_reloaded_at";
        const now = Date.now();
        const prev = Number(sessionStorage.getItem(key) || "0");
        if (!Number.isFinite(prev) || now - prev > 10000) {
          sessionStorage.setItem(key, String(now));
          location.reload();
        }
      } catch {
        // Ignore storage failures
      }
    }
    throw new Error(data.error || "HTTP " + res.status);
  }
  return data as T;
}
