import type { PluginConfig } from "../../types.ts";
import { api } from "./api.ts";
import { $, h, I18N, type HealthResponse } from "./boot.ts";
import { journalCardHost, mountedPlateCount } from "./views/journalHost.ts";

// ---- REM synthesis state -------------------------------------------
// dreaming is what the page shows. It is derived from two sources:
// the server's synthesizing flag (covers ambient/auto dreams) and
// dreamLock, set synchronously by a click. The lock exists because
// the 15s status poll can answer a request that left BEFORE the click
// and would otherwise re-enable the button mid-synthesis.
let dreaming = false;
let dreamLock = false;
let dreamStartedAt = 0;
let dreamElapsedTimer = 0;
let dreamJustFinished = false;
let cachedConfig: PluginConfig | null = null;
let statusSeq = 0;

export function setCachedConfig(cfg: PluginConfig | null): void {
  cachedConfig = cfg;
}

export function isDreaming(): boolean {
  return dreaming;
}

export function getDreamLock(): boolean {
  return dreamLock;
}

export function setDreamLock(on: boolean): void {
  dreamLock = on;
}

/** Did the click actually start something? Guarded by the lock too. */
export function dreamInProgress(): boolean {
  return dreamLock || dreaming;
}

export function consumeDreamJustFinished(): boolean {
  const born = dreamJustFinished;
  dreamJustFinished = false;
  return born;
}

function tickElapsed(root: ParentNode | null): void {
  const el = (root || document).querySelector("#dreamElapsed");
  if (!el) return;
  const secs = Math.max(0, Math.round((Date.now() - dreamStartedAt) / 1000));
  el.textContent = secs + "s";
}

// Honest progress: the seconds really elapsed, never a fake percentage.
function startElapsed(): void {
  stopElapsed();
  dreamElapsedTimer = window.setInterval(() => tickElapsed(null), 1000);
}

function stopElapsed(): void {
  if (dreamElapsedTimer) {
    clearInterval(dreamElapsedTimer);
    dreamElapsedTimer = 0;
  }
}

/** The placeholder plate sits in the slot the finished dream will take. */
export function ensurePendingCard(): void {
  const grid = journalCardHost();
  if (!grid || $("dreamPending")) return;

  const card = h(
    "article",
    { className: "card is-pending", id: "dreamPending" },
    h(
      "div",
      { className: "img-wrap" },
      h("div", { className: "pending-field", attrs: { "aria-hidden": "true" } }),
      h("div", { className: "pending-glow", attrs: { "aria-hidden": "true" } }),
      h("div", { className: "pending-scan", attrs: { "aria-hidden": "true" } }),
      h(
        "div",
        { className: "pending-label" },
        h("span", {
          id: "dreamPendingCaption",
          text: I18N.dreamPendingTitle,
          attrs: { role: "status" },
        }),
        h("span", {
          className: "pending-elapsed",
          id: "dreamElapsed",
          text: "0s",
          attrs: { "aria-hidden": "true" },
        }),
      ),
      h(
        "div",
        { className: "badge-row" },
        h("span", { className: "badge pending", text: "REM" }),
      ),
      h("div", { className: "pending-bar", attrs: { "aria-hidden": "true" } }),
    ),
    h(
      "div",
      { className: "card-body" },
      h("p", { className: "monologue pending-copy", text: I18N.dreamPendingDesc }),
      h(
        "div",
        { className: "pending-lines", attrs: { "aria-hidden": "true" } },
        h("span"),
        h("span"),
        h("span"),
      ),
      h("p", { className: "trigger pending-hint", text: I18N.dreamPendingHint }),
    ),
  );

  tickElapsed(card);
  grid.prepend(card);
}

/**
 * Single source of truth for every "a dream is being synthesized" cue.
 * Called from loadState(), the fast status poll and the click handler —
 * all of them may pass a stale answer, which is why the lock wins.
 */
export function applyDreaming(on: boolean): void {
  on = Boolean(on);
  const was = dreaming;
  dreaming = on;

  // The same action is rendered twice: as the full toolbar button on wide
  // layouts and as the compact strip button on narrow ones. Both sit in the
  // DOM at all times (CSS picks which one is visible), so both must report
  // the same lock state — otherwise the hidden copy could be clicked after a
  // resize while a dream is already running.
  for (const btnId of ["btnDreamNow", "btnDreamNowStrip"]) {
    const btn = $<HTMLButtonElement>(btnId);
    if (btn) {
      btn.classList.toggle("is-dreaming", on);
      btn.disabled = on;
      btn.setAttribute("aria-busy", on ? "true" : "false");
      const label = btn.querySelector(".btn-dream-label");
      if (label) label.textContent = on ? I18N.btnDreaming : I18N.btnDreamNow;
    }
  }

  const pill = $("remPill");
  if (pill) pill.hidden = !on;
  const strip = document.querySelector(".console-strip");
  if (strip) strip.classList.toggle("is-dreaming", on);

  const stat = $("statState");
  if (stat) stat.classList.toggle("is-dreaming", on);
  const val = $("valState");
  if (val) {
    val.textContent = on
      ? "DREAMING…"
      : cachedConfig && cachedConfig.autoDreamEnabled
        ? "REM ARMED"
        : "MANUAL";
  }

  if (on && !was) {
    dreamStartedAt = Date.now();
    ensurePendingCard();
    startElapsed();
    const empty = $("dreamEmpty");
    if (empty) empty.hidden = true;
  } else if (!on && was) {
    stopElapsed();
    const card = $("dreamPending");
    if (card) card.remove();
    dreamJustFinished = true;
    // The plate that just landed should announce itself; if the dream
    // failed and nothing landed, the empty hint comes back instead. Count
    // plates rather than containers: a grouped journal wraps them in a
    // month section, so `children.length` would lie.
    const empty = $("dreamEmpty");
    if (empty) empty.hidden = mountedPlateCount() > 0;
  } else if (on) {
    // Still dreaming: repair the placeholder after any re-render.
    ensurePendingCard();
  }
}

// An ambient dream starts with nobody clicking, so the page has to notice
// on its own. api/health carries the same status without the dream
// list, and a 3s beat means the button is never offered mid-synthesis.
export async function pollDreaming(onFinished: () => Promise<void>): Promise<void> {
  if (document.hidden) return;
  const seq = ++statusSeq;
  try {
    const data = await api<HealthResponse>("api/health");
    if (seq !== statusSeq) return;
    const st = data && data.status;
    const on = Boolean(st && st.synthesizing) || dreamLock;
    const finished = dreaming && !on;
    applyDreaming(on);
    // The dream is done: pull the plate that just landed (and the new
    // fragment buffer) rather than waiting for the 15s full poll.
    if (finished) await onFinished();
  } catch {
    // A missed beat is not worth a toast; the full poll reports errors.
  }
}
