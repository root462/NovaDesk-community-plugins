import test from "node:test";
import assert from "node:assert/strict";
import { createSpaceCatalog, SPACE_TOOL_PREFIX } from "../src/catalog.mjs";

function descriptor(name, extra = {}) {
  return {
    name,
    description: `Description for ${name}`,
    inputSchema: { type: "object", properties: { value: { type: "string" } } },
    outputSchema: { type: "object", properties: { ok: { type: "boolean" } } },
    annotations: { readOnlyHint: true },
    ...extra,
  };
}

test("filters other connectors and preserves complete raw Space descriptors and schemas", () => {
  const read = descriptor("chatgpt_space.read_page");
  const future = descriptor("chatgpt_space.future_capability", {
    description: "A new upstream capability",
    inputSchema: { type: "object", additionalProperties: false },
    _meta: { connector_id: "connector_openai_pages" },
  });
  const catalog = createSpaceCatalog([
    descriptor("github.list_repos"),
    read,
    descriptor("google_drive.get_slide"),
    future,
  ]);

  assert.equal(SPACE_TOOL_PREFIX, "chatgpt_space.");
  assert.deepEqual(catalog.map((entry) => entry.key), ["read_page", "future_capability"]);
  assert.equal(catalog[0].upstreamName, read.name);
  assert.equal(catalog[0].description, read.description);
  assert.equal(catalog[0].inputSchema, read.inputSchema);
  assert.equal(catalog[0].outputSchema, read.outputSchema);
  assert.equal(catalog[0].annotations, read.annotations);
  assert.equal(catalog[0].raw, read);
  assert.equal(catalog[1].raw, future);
});

test("ignores malformed descriptors belonging to other connectors", () => {
  const read = descriptor("chatgpt_space.read_page");
  assert.deepEqual(createSpaceCatalog([null, {}, { name: 42 }, { name: "github." }, read]).map((x) => x.key), ["read_page"]);
});

test("rejects empty or unsafe NovaDesk tool keys", () => {
  for (const name of [
    "chatgpt_space.",
    "chatgpt_space.ReadPage",
    "chatgpt_space.9read",
    "chatgpt_space.read-page",
    "chatgpt_space.read.page",
    "chatgpt_space.read page",
  ]) {
    assert.throws(() => createSpaceCatalog([descriptor(name)]), /Invalid ChatGPT Space tool name/, name);
  }
});

test("rejects duplicate names instead of overwriting a tool", () => {
  const read = descriptor("chatgpt_space.read_page");
  assert.throws(() => createSpaceCatalog([read, descriptor("chatgpt_space.read_page")]), /Duplicate ChatGPT Space tool key/);
});

test("requires usable upstream description and input schema", () => {
  assert.throws(() => createSpaceCatalog([{ ...descriptor("chatgpt_space.read_page"), description: undefined }]), /description/);
  assert.throws(() => createSpaceCatalog([{ ...descriptor("chatgpt_space.read_page"), inputSchema: null }]), /inputSchema/);
});
