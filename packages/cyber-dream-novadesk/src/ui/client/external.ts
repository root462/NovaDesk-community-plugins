import { api } from "./api.ts";
import { I18N } from "./boot.ts";
import { showToast } from "./toast.ts";

// The sidebar is a sandboxed iframe WITHOUT allow-popups. That blocks two
// things, not one: a plain target="_blank" navigation, and window.open()
// — the latter is what logs "Blocked opening ... allow-popups is not
// set". So a popup is only ever attempted from a top-level page (a real
// browser tab on remote novadesk web); everywhere else, including the
// desktop Wails webview serving from wails.localhost, the click goes
// straight to the host, which opens the OS browser.
export function isLocalHostname(host: string): boolean {
  return (
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    /\.localhost$/.test(host)
  );
}

export function isEmbeddedFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin ancestor: reading window.top threw, so we are framed.
    return true;
  }
}

export function externalTargetOf(ev: Event): string {
  const node = ev.target;
  if (!node || !(node instanceof Element)) return "";
  const link = node.closest<HTMLElement>("[data-external]");
  return (link && link.dataset && link.dataset.external) || "";
}

export async function openExternal(targetUrl: string, ev?: Event): Promise<void> {
  // Cancel the anchor's own navigation FIRST: letting a blocked
  // target="_blank" fire before we decide does nothing except log the
  // sandbox error the user sees as a failure.
  if (ev && ev.cancelable) ev.preventDefault();
  if (!isEmbeddedFrame() && !isLocalHostname(location.hostname)) {
    try {
      const opened = window.open(targetUrl, "_blank", "noopener,noreferrer");
      if (opened) return;
    } catch {
      // Blocked anyway — fall through to the host.
    }
  }
  try {
    await api("api/open-external", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: targetUrl }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    showToast(I18N.msgOpenFail + message, "error");
  }
}

export function bindExternalLinks(): void {
  document.addEventListener("click", (ev) => {
    const targetUrl = externalTargetOf(ev);
    if (!targetUrl) return;
    void openExternal(targetUrl, ev);
  });

  // Middle-click asks for a new tab too, and the same sandbox eats it.
  document.addEventListener("auxclick", (ev) => {
    if (ev.button !== 1) return;
    const targetUrl = externalTargetOf(ev);
    if (!targetUrl) return;
    void openExternal(targetUrl, ev);
  });
}
