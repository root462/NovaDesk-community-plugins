import { describe, test, expect } from "bun:test";
import { resolveSessionId, clearSessionCache } from "../../src/session/session-id.ts";

describe("session id", () => {
  test("reuses the NovaDesk conversation session id instead of minting a fresh UUID per request", () => {
    clearSessionCache();
    expect(resolveSessionId("conv-1")).toBe("conv-1");
    expect(resolveSessionId("conv-1")).toBe("conv-1");
    expect(resolveSessionId("conv-2")).toBe("conv-2");
    expect(resolveSessionId("conv-2")).not.toBe("conv-1");
  });

  test("fallback UUID is stable within a process when NovaDesk supplies no session id", () => {
    clearSessionCache();
    const first = resolveSessionId(undefined);
    const second = resolveSessionId(undefined);
    expect(first).toBe(second);
    expect(first.length).toBeGreaterThan(0);
  });
});
