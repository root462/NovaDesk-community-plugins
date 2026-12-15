import test from "node:test";
import assert from "node:assert/strict";
import {
  assertChatUrl,
  chatBaseUrl,
  chatUrl,
  configUrl,
  credentialsOf,
  normalizeEndpoint,
  validateEndpoint,
} from "../lib/endpoint.mjs";

test("normalizes domains, slashes, ports, and deployment paths", () => {
  assert.equal(normalizeEndpoint(" codebuddy.example.com/ "), "https://codebuddy.example.com");
  assert.equal(normalizeEndpoint("http://127.0.0.1:8080/base/"), "http://127.0.0.1:8080/base");
  assert.equal(normalizeEndpoint("https://[::1]:8443/"), "https://[::1]:8443");
  assert.equal(configUrl("https://example.com/base"), "https://example.com/base/v3/config");
  assert.equal(chatBaseUrl("https://example.com/base"), "https://example.com/base/v2");
  assert.equal(chatUrl("https://example.com/base"), "https://example.com/base/v2/chat/completions");
  assert.equal(validateEndpoint("https://example.com"), undefined);
});

test("rejects unsafe or non-root endpoints", () => {
  const values = [
    "",
    "ftp://example.com",
    "https://user:pass@example.com",
    "https://example.com?key=secret",
    "https://example.com#fragment",
    "https://example.com/v3/config",
    "https://example.com/v2/chat/completions",
    "https://example.com/v2/",
    "not a url",
  ];
  for (const value of values) assert.throws(() => normalizeEndpoint(value), undefined, value);
  assert.match(validateEndpoint("ftp://example.com"), /HTTP or HTTPS/);
});

test("reads only non-empty API credentials", () => {
  assert.deepEqual(
    credentialsOf({ type: "api", key: " key ", metadata: { baseURL: "example.com/" } }),
    { key: "key", endpoint: "https://example.com" },
  );
  assert.throws(() => credentialsOf({ type: "oauth" }), /Sign in/);
  assert.throws(() => credentialsOf({ type: "api", key: "", metadata: { baseURL: "example.com" } }), /empty/);
});

test("accepts only the account's chat completions URL", () => {
  assertChatUrl("https://example.com/base/v2/chat/completions?beta=true", "https://example.com/base");
  assert.throws(
    () => assertChatUrl("https://other.example/base/v2/chat/completions", "https://example.com/base"),
    /Refusing/,
  );
  assert.throws(
    () => assertChatUrl("https://example.com/base/v1/chat/completions", "https://example.com/base"),
    /Refusing/,
  );
});
