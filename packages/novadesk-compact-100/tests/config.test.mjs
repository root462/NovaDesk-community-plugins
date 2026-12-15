import assert from "node:assert/strict";
import test from "node:test";
import { normalizeOptions, validateOptions } from "../ui/config.js";

test("an unconfigured plugin targets no suppliers", () => {
  const options = normalizeOptions(undefined);
  assert.deepEqual(options.rules, []);
  assert.equal(options.enabled, true);
  assert.deepEqual(validateOptions(undefined), []);
});

test("a new supplier gets a 90 reply threshold and keeps six recent replies", () => {
  const rule = normalizeOptions({ rules: [{ providerId: " relay " }] }).rules[0];
  assert.deepEqual(rule, {
    providerId: "relay", enabled: true, threshold: 90, keepRecent: 6,
    mode: "archive", resetSession: true, nativeSignalTokens: 2000000,
  });
});

test("a minimal history-merge rule manages retention below a small threshold", () => {
  for (const [threshold, keepRecent] of [[2, 1], [4, 3], [7, 6], [90, 6]]) {
    const raw = { rules: [{ providerId: "relay", mode: "archive", threshold }] };
    assert.deepEqual(validateOptions(raw), []);
    assert.equal(normalizeOptions(raw).rules[0].keepRecent, keepRecent);
  }
});

test("rejects thresholds that cannot leave room for the recent history", () => {
  for (const [threshold, keepRecent] of [[0, 6], [2.5, 1], [90, 90], [90, 0], [Infinity, 6]]) {
    assert.ok(validateOptions({ rules: [{ providerId: "relay", threshold, keepRecent }] }).length > 0);
  }
  assert.deepEqual(validateOptions({ rules: [{ providerId: "relay", threshold: 2, keepRecent: 1 }] }), []);
});

test("rejects empty and duplicate supplier ids instead of applying ambiguous rules", () => {
  assert.ok(validateOptions({ rules: [{ providerId: " " }] }).some(e => e.path.includes("providerId")));
  assert.ok(validateOptions({ rules: [{ providerId: "relay" }, { providerId: " relay " }] }).length > 0);
  assert.ok(validateOptions({ rules: [{ providerId: "__proto__" }] }).length > 0);
});

test("rejects wrong flag types and malformed options", () => {
  for (const options of [[], "bad", { enabled: "false" }, { rules: {} }, { rules: [null] },
    { rules: [{ providerId: "relay", enabled: "no" }] }, { enabled: null }, { rules: [{ providerId: "relay", mode: "unknown" }] }]) {
    assert.ok(validateOptions(options).length > 0);
  }
});

test("native mode needs no external service or archive retention settings", () => {
  const options = { rules: [{ providerId: "relay", mode: "native", threshold: 2 }] };
  assert.deepEqual(validateOptions(options), []);
  assert.equal(normalizeOptions(options).rules[0].nativeSignalTokens, 2000000);
  for (const nativeSignalTokens of [0, 999, null, "2000000", Infinity, 1000000001]) {
    assert.ok(validateOptions({ rules: [{ ...options.rules[0], nativeSignalTokens }] }).some(e => e.path.endsWith("nativeSignalTokens")));
  }
});

test("old summary mode reports an actionable migration error instead of silently changing behavior", () => {
  const options = { rules: [{ providerId: "relay", mode: "summary" }] };
  const error = validateOptions(options).find(e => e.path.endsWith("mode"));
  assert.ok(error.message.includes("archive"));
  assert.ok(error.message.includes("native"));
  assert.equal(normalizeOptions(options).rules[0].mode, "summary");
});

test("retired external summary settings are removed on normalization", () => {
  const options = normalizeOptions({ rules: [], summarizer: { endpoint: "https://old-service.test" }, gatewayTimeoutMs: 15000, custom: "keep" });
  assert.equal(options.summarizer, undefined);
  assert.equal(options.gatewayTimeoutMs, undefined);
  assert.equal(options.custom, "keep");
});

test("routing groups accept only native rules and require a complete canonical group id", () => {
  assert.deepEqual(validateOptions({ rules: [{ providerId: "group/protected-route", mode: "native", threshold: 90 }] }), []);
  for (const providerId of ["group/", "group/nested/model", "auto/gpt-model"]) {
    assert.ok(validateOptions({ rules: [{ providerId, mode: "native" }] }).some(error => error.path.endsWith("providerId")));
  }
  assert.ok(validateOptions({ rules: [{ providerId: "group/protected-route", mode: "archive" }] })
    .some(error => error.path.endsWith("mode")));
});
