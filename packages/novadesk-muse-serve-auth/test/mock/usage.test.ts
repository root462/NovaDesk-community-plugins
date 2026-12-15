import { describe, test, expect } from "bun:test";
import { buildUsage, mergeSubscriptionUsageEvent, isUsageWarning } from "../../src/usage/usage.ts";

describe("usage observability", () => {
  test("no snapshot means no fabricated numbers", () => {
    expect(buildUsage(undefined)).toEqual({});
    expect(buildUsage({})).toEqual({});
  });

  test("merges 5-hour and weekly windows from subscription-usage events", () => {
    const merged = mergeSubscriptionUsageEvent(undefined, {
      window: { used_percent: 37, resets_at: "2026-11-28T18:00:00Z" },
      weekly: { used_percent: 12, resets_at: "2026-12-01T00:00:00Z" },
    });
    expect(merged.windows?.map((w) => w.name)).toEqual(["5 hours", "Weekly"]);
    expect(merged.windows?.[0].used).toBe(37);
  });

  test("warning threshold is 90%, exhausted is surfaced in display text, not as a sign-in error", () => {
    const snapshot = mergeSubscriptionUsageEvent(undefined, {
      window: { used_percent: 95, resets_at: "2026-11-28T18:00:00Z" },
    });
    expect(isUsageWarning(snapshot)).toBe(true);
    const usage = buildUsage(snapshot);
    expect(usage).not.toHaveProperty("signIn");
    const windows = usage.windows as { display?: string }[];
    expect(windows[0].display).toMatch(/95% used/);
  });
});
