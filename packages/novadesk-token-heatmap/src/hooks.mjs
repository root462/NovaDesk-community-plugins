import { isChildProcessGuard } from "./config.mjs";
import { getSharedRuntime } from "./scheduler.mjs";

/**
 * Pass-through request hook (zero mutation, zero routing latency).
 */
export async function onRequest(_body, _ctx) {
  return undefined;
}

/**
 * Best-effort completion hook fired after a gateway request finishes.
 * Strictly synchronous & fire-and-forget so it never holds the stream or hits hook timeouts.
 */
export async function onResponse(_reply, ctx) {
  if (isChildProcessGuard()) return;
  try {
    const rt = getSharedRuntime(ctx?.options || null);
    rt.scheduler.notifyActivity();
    ctx?.report?.("ready", 0);
  } catch {
    // Fail open: never impact NovaDesk gateway traffic
  }
}
