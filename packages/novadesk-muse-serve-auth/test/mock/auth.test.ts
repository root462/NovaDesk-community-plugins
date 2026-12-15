import { describe, test, expect } from "bun:test";
import { isValidDcaToken, parseDcaToken } from "../../src/auth/cli-import.ts";
import { requireDirectModeConsent, validateDirectModeConfig } from "../../src/auth/direct-mode.ts";
import { resolveServeBaseURL } from "../../src/auth/serve-mode.ts";
import { buildDeviceCodeRequest } from "../../src/auth/device-code.ts";
import { loadStoredAccounts, firstUsableAccount } from "../../src/auth/load.ts";

describe("auth guards", () => {
  test("direct mode requires explicit consent", () => {
    expect(() => requireDirectModeConsent({})).toThrow(/explicit consent/);
    expect(() => requireDirectModeConsent({ consent: true })).toThrow(/explicit consent/);
    expect(() => requireDirectModeConsent({ consent: true, understoodTosRisk: true })).not.toThrow();
  });

  test("direct mode config must be user-supplied, never defaulted", () => {
    expect(() => validateDirectModeConfig({})).toThrow(/clientId/);
  });

  test("serve mode requires a loopback URL", () => {
    expect(() => resolveServeBaseURL({})).toThrow(/serveBaseURL/);
    expect(() => resolveServeBaseURL({ serveBaseURL: "https://example.com" })).toThrow(/loopback/);
    expect(resolveServeBaseURL({ serveBaseURL: "http://127.0.0.1:3425" })).toBe("http://127.0.0.1:3425");
  });

  test("device-code flow refuses without user-supplied endpoints", () => {
    expect(() => buildDeviceCodeRequest({})).toThrow(/deviceCodeUrl/);
    expect(() => buildDeviceCodeRequest({ deviceCodeUrl: "https://example.com/device" })).toThrow(/clientId/);
  });

  test("DCA token validation and import parsing", () => {
    expect(isValidDcaToken("dca:abc12345")).toBe(true);
    expect(isValidDcaToken("LLM|abc")).toBe(false);
    expect(parseDcaToken('{"dca_token": "dca:abc12345"}')).toBe("dca:abc12345");
    expect(() => parseDcaToken("LLM|abc")).toThrow(/bare API key is refused/);
  });

  test("stored accounts load without re-minting", () => {
    const accounts = loadStoredAccounts({
      muse: { key: "k1", accountId: "acc-1" },
      "muse#2": { key: "k2", email: "a@example.com" },
    });
    expect(accounts).toHaveLength(2);
    expect(firstUsableAccount(accounts)?.id).toBe("muse");
    expect(firstUsableAccount([])).toBeUndefined();
  });
});
