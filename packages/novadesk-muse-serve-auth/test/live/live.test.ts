import { describe, test, expect } from "bun:test";

/**
 * Live test stub — skipped unless MUSE_LIVE_TEST=1 is set explicitly.
 * Never run in CI, never with a main account. See test/live/README.md.
 * This file intentionally contains no login, device-code flow, or live
 * API call: the steps are a manual checklist in the README.
 */
const LIVE = process.env.MUSE_LIVE_TEST === "1";

describe("live (manual, skipped by default)", () => {
  test("serve-mode smoke test", () => {
    if (!LIVE) {
      expect(true).toBe(true);
      return;
    }
    // Manual only. If this branch ever runs in CI, the test setup is wrong.
    throw new Error("live test must be run manually, with a spare account, following test/live/README.md");
  });
});
