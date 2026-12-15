import test from "node:test";
import assert from "node:assert/strict";
import { normalizeToolResult } from "../src/result.mjs";

test("preserves structured content, content blocks, metadata, and text", () => {
  const content = [
    { type: "text", text: "first" },
    { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
    { type: "text", text: "second" },
  ];
  const structuredContent = { page_id: "p", blocks: [{ id: "b" }] };
  const _meta = { receipt: "unchanged" };
  const result = normalizeToolResult({ content, structuredContent, _meta, isError: false });
  assert.equal(result.content, content);
  assert.equal(result.structuredContent, structuredContent);
  assert.equal(result._meta, _meta);
  assert.equal(result.text, "first\nsecond");
  assert.equal(result.isError, false);
});

test("retains upstream error status and structured error details", () => {
  const structuredContent = { error: { code: "conflict", commit_status: "unknown" } };
  const result = normalizeToolResult({
    content: [{ type: "text", text: "The write may have committed" }],
    structuredContent,
    isError: true,
  });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent, structuredContent);
  assert.equal(result.text, "The write may have committed");
});

test("does not truncate text or manufacture links", () => {
  const text = "x".repeat(200_000);
  const result = normalizeToolResult({ content: [{ type: "text", text }] });
  assert.equal(result.text.length, 200_000);
  assert.equal(result.text, text);
  assert.equal("url" in result, false);
  assert.equal("file" in result, false);
});

test("keeps non-text content without inventing a text representation", () => {
  const image = { type: "image", data: "pixels", mimeType: "image/png" };
  const result = normalizeToolResult({ content: [image] });
  assert.equal(result.text, "");
  assert.equal(result.content[0], image);
});

test("rejects malformed results instead of turning them into successes", () => {
  assert.throws(() => normalizeToolResult(null), /must be an object/);
  assert.throws(() => normalizeToolResult({ structuredContent: { error: "failed" } }), /content must be an array/);
});
