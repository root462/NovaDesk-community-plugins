// A guard for the token-expiry auto-reload in app.js.
//
// A module variable resets on every page reload, so it cannot count reloads
// across documents; a still-mismatched token would then reload forever. The
// guard keeps the count in the page URL instead: the first reload adds a
// marker, and a document that already carries the marker never auto-reloads
// again, so it falls through to the normal error path. The module also caps
// the current document at one automatic reload. Kept DOM-free so it can be
// tested without a browser.

export const RELOAD_MARKER = "clean_login_reloaded";
export const RELOAD_MARKER_VALUE = "1";
export const DEFAULT_RELOAD_TIMEOUT_MS = 3000;

export function createReloadGuard({
  location,
  history,
  timeoutMs = DEFAULT_RELOAD_TIMEOUT_MS,
  setTimeoutImpl = globalThis.setTimeout,
  clearTimeoutImpl = globalThis.clearTimeout,
  onTimeout,
} = {}) {
  let attempted = false;
  let timer = null;
  let timedOut = false;

  function clearTimer() {
    if (timer === null) return;
    const handle = timer;
    timer = null;
    try {
      clearTimeoutImpl?.(handle);
    } catch {
      /* ignore timer cleanup failures */
    }
  }

  function hasMarker() {
    try {
      if (!location) return false;
      const search = String(location.search || "");
      return new URLSearchParams(search).get(RELOAD_MARKER) === RELOAD_MARKER_VALUE;
    } catch {
      return false;
    }
  }

  // The marker only ever suppresses another automatic reload. A successful
  // load removes it so the next genuine token expiry can reload again; the
  // launcher's theme/lang and the provider hash are left untouched.
  function clearMarker() {
    clearTimer();
    try {
      if (!location || !history) return;
      const url = new URL(location.href);
      if (url.searchParams.get(RELOAD_MARKER) !== RELOAD_MARKER_VALUE) return;
      url.searchParams.delete(RELOAD_MARKER);
      history.replaceState(history.state, "", url.href);
    } catch {
      // A sandboxed frame may not expose location or history; a leftover marker
      // stays harmless because it only suppresses another automatic reload.
    }
  }

  // Returns true when it navigated away. The caller must then stop: the
  // document is about to be replaced. Returns false when the reload is
  // suppressed (already attempted here, or the marker is present, or sandbox
  // restrictions block access), so the caller can show the real error instead.
  function reloadOnce() {
    if (attempted || hasMarker()) return false;
    attempted = true;
    try {
      if (!location || typeof location.replace !== "function") return false;
      const url = new URL(location.href);
      url.searchParams.set(RELOAD_MARKER, RELOAD_MARKER_VALUE);
      location.replace(url.href);
    } catch {
      clearTimer();
      return false;
    }
    clearTimer();
    timedOut = false;
    if (typeof setTimeoutImpl === "function" && Number.isFinite(timeoutMs) && timeoutMs >= 0) {
      try {
        timer = setTimeoutImpl(() => {
          timer = null;
          timedOut = true;
          try {
            onTimeout?.();
          } catch {
            /* caller callback errors must not escape timer */
          }
        }, timeoutMs);
        timer?.unref?.();
      } catch {
        timer = null;
      }
    }
    return true;
  }

  function dispose() {
    clearTimer();
  }

  return {
    hasMarker,
    clearMarker,
    reloadOnce,
    dispose,
    get timedOut() {
      return timedOut;
    },
  };
}
