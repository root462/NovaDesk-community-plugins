import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "../tool-image-compat.middleware.js";
import { cases } from "./cases.mjs";

function freezeTree(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freezeTree(child);
  return Object.freeze(value);
}

for (const fixture of cases) {
  test(fixture.name, () => {
    const before = structuredClone(fixture.input);
    const input = freezeTree(structuredClone(fixture.input));
    const actual = onRequest(input, freezeTree(fixture.context));
    assert.deepStrictEqual(actual, fixture.expected);
    assert.deepStrictEqual(input, before);

    if (fixture.expected !== undefined) {
      assert.notStrictEqual(actual, input);
      assert.strictEqual(onRequest(freezeTree(actual), fixture.context), undefined);
    }
  });
}

test("a large historical input preserves all unrelated fields", () => {
  const fixture = cases[0];
  const input = structuredClone(fixture.input);
  input.input = Array.from({ length: 5000 }, () => ({ type: "message", role: "user", content: "keep" }))
    .concat(input.input);
  const actual = onRequest(freezeTree(input), fixture.context);
  assert.equal(actual.input.length, input.input.length);
  assert.equal(actual.input[5002].output[0].text, "Image attached.");
  assert.strictEqual(actual.input[0], input.input[0]);
  assert.strictEqual(actual.tools, input.tools);
  assert.strictEqual(actual.metadata, input.metadata);
});
