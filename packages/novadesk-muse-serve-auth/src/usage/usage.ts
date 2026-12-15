/**
 * Usage observability (auth.usage).
 *
 * The reviewed plugin could only report usage after an account's first
 * request, because Meta sends `response.subscription_usage` events in the
 * response stream and provides no separate usage endpoint. This module
 * keeps that honest: unknown values are omitted, never fabricated, and
 * never reported as 0 to mean "unknown".
 *
 * Windows: 5-hour + weekly, each with used percent and resets_at when
 * known. An exhausted window (>= 100%) is surfaced in the window's
 * display text, not as a sign-in error, so usage alone never marks an
 * account as signed out.
 */

import type { SubscriptionUsageEvent, UsageSnapshot, UsageWindowInput } from "../types.ts";

export const USAGE_EXHAUSTED_THRESHOLD = 100;
export const USAGE_WARNING_THRESHOLD = 90;

function toWindow(name: string, used?: number, resetsAt?: string): UsageWindowInput | undefined {
  if (used === undefined && resetsAt === undefined) return undefined;
  const window: UsageWindowInput = { name };
  if (used !== undefined) {
    window.used = used;
    window.display =
      used >= USAGE_EXHAUSTED_THRESHOLD
        ? `${name}: ${used}% used — exhausted, resets ${resetsAt ?? "at an unknown time"}`
        : `${name}: ${used}% used`;
  }
  if (resetsAt !== undefined) window.resetsAt = resetsAt;
  return window;
}

/** Merge a subscription-usage stream event into a stored snapshot. Pure; no network. */
export function mergeSubscriptionUsageEvent(
  previous: UsageSnapshot | undefined,
  event: SubscriptionUsageEvent,
): UsageSnapshot {
  const next: UsageSnapshot = { ...(previous ?? {}) };
  const windows: UsageWindowInput[] = [...(previous?.windows ?? [])];
  const upsert = (win: UsageWindowInput | undefined) => {
    if (!win) return;
    const index = windows.findIndex((w) => w.name === win.name);
    if (index >= 0) windows[index] = win;
    else windows.push(win);
  };
  upsert(toWindow("5 hours", event.window?.used_percent, event.window?.resets_at));
  upsert(toWindow("Weekly", event.weekly?.used_percent, event.weekly?.resets_at));
  if (windows.length > 0) next.windows = windows;
  return next;
}

/**
 * Build the NovaDesk `auth.usage` result from a stored snapshot.
 * Returns only what is known. With no snapshot at all, returns an empty
 * object — the caller must not invent plan, user, or usage numbers.
 */
export function buildUsage(snapshot?: UsageSnapshot): Record<string, unknown> {
  if (!snapshot) return {};
  const out: Record<string, unknown> = {};
  if (snapshot.plan !== undefined) out.plan = snapshot.plan;
  if (snapshot.user !== undefined) out.user = snapshot.user;
  if (snapshot.until !== undefined) out.until = snapshot.until;
  if (snapshot.renew !== undefined) out.renew = snapshot.renew;
  if (snapshot.balance !== undefined) out.balance = snapshot.balance;
  if (snapshot.windows !== undefined) {
    out.windows = snapshot.windows.map((w) => {
      const win: Record<string, unknown> = { name: w.name };
      if (w.used !== undefined) win.used = w.used;
      if (w.resetsAt !== undefined) win.resetsAt = w.resetsAt;
      if (w.resetSecs !== undefined) win.resetSecs = w.resetSecs;
      if (w.display !== undefined) win.display = w.display;
      if (w.amount !== undefined) win.amount = w.amount;
      if (w.limit !== undefined) win.limit = w.limit;
      if (w.unit !== undefined) win.unit = w.unit;
      if (w.model !== undefined) win.model = w.model;
      return win;
    });
  }
  return out;
}

/** True when any known window is at or above the warning threshold. */
export function isUsageWarning(snapshot?: UsageSnapshot): boolean {
  return (snapshot?.windows ?? []).some(
    (w) => w.used !== undefined && w.used >= USAGE_WARNING_THRESHOLD,
  );
}
