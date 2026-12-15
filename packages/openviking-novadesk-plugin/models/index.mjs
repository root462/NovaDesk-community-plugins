import { startAdapter } from "./lib/runtime.mjs";

// NovaDesk interprets every exported function as a plugin entry.
const started = Symbol.for("openviking.novadesk-models.adapter.v1");
export function startModelManagement(input, options = {}) {
  if (!globalThis[started]) {
    globalThis[started] = startAdapter(input, options);
  }
}
