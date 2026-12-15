import { $, I18N } from "./boot.ts";

let toastTimer = 0;
let savedTimer = 0;

/** A save's receipt lands on its own button: no new node, no moved row. */
export function saySaved(btn: HTMLButtonElement): void {
  clearTimeout(savedTimer);
  btn.textContent = I18N.btnSaved;
  btn.classList.add("saved");
  btn.disabled = true;
  savedTimer = window.setTimeout(() => {
    btn.textContent = I18N.btnSaveConfig;
    btn.classList.remove("saved");
    btn.disabled = false;
  }, 1600);
}

export function hideToast(): void {
  const el = $("toast");
  if (!el) return;
  clearTimeout(toastTimer);
  el.classList.remove("show");
}

// Receipts stay out of the document flow: bottom-anchored, so showing or
// hiding one moves nothing. Saves go away on their own; errors linger,
// and a click dismisses either one.
export function showToast(msg: string, type: "" | "ok" | "error" = ""): void {
  const el = $("toast");
  if (!el) return;
  clearTimeout(toastTimer);
  if (!msg) {
    hideToast();
    return;
  }
  el.className = "toast" + (type ? " " + type : "");
  el.setAttribute("aria-live", type === "error" ? "assertive" : "polite");
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add("show"));
  toastTimer = window.setTimeout(hideToast, type === "error" ? 7000 : 2600);
  el.onclick = hideToast;
}
