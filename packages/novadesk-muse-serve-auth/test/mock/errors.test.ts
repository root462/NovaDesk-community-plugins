import { describe, test, expect } from "bun:test";
import { classifyError } from "../../src/usage/errors.ts";

describe("error grading", () => {
  test("401 is the only status that marks sign-in expired", () => {
    expect(classifyError(401).signInExpired).toBe(true);
    expect(classifyError(403).signInExpired).toBe(false);
    expect(classifyError(404).signInExpired).toBe(false);
    expect(classifyError(429).signInExpired).toBe(false);
  });

  test("model-not-entitled (403/404) is never mapped to 401", () => {
    expect(classifyError(403, "model not entitled").kind).toBe("forbidden");
    expect(classifyError(404, "model not found").kind).toBe("not_found");
  });

  test("429 and 5xx are retryable, 400 is not", () => {
    expect(classifyError(429).retryable).toBe(true);
    expect(classifyError(500).retryable).toBe(true);
    expect(classifyError(400).retryable).toBe(false);
  });
});
