import test from "node:test";
import assert from "node:assert/strict";

import {
  isLoopbackURL,
  normalizeBaseURL,
  parseConnection,
} from "../src/connection.mjs";

const BASE = "http://127.0.0.1:18616/r/abc123/v1";
const KEY = "test-key-123456";

test("normalizes a loopback OpenAI-compatible base URL", () => {
  assert.equal(
    normalizeBaseURL(`${BASE}/chat/completions`),
    BASE,
  );
  assert.equal(isLoopbackURL(BASE), true);
});

test("rejects non-loopback URLs", () => {
  assert.throws(
    () => normalizeBaseURL("https://example.com/v1"),
    /只允许连接/,
  );
});

test("parses pipe, two-line, JSON and labelled connection formats", () => {
  const expected = { baseURL: BASE, apiKey: KEY, source: "manual" };
  assert.deepEqual(parseConnection(`${BASE} | ${KEY}`), expected);
  assert.deepEqual(parseConnection(`${BASE}\n${KEY}`), expected);
  assert.deepEqual(
    parseConnection(JSON.stringify({ baseURL: BASE, apiKey: KEY })),
    expected,
  );
  assert.deepEqual(
    parseConnection(`base_url=${BASE}\napi_key=${KEY}`),
    expected,
  );
});

test("requires both an address and a key", () => {
  assert.throws(() => parseConnection(""), /请粘贴/);
  assert.throws(() => parseConnection(BASE), /格式/);
});
