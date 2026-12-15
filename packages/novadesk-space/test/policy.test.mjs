import test from "node:test";
import assert from "node:assert/strict";
import { createPolicy, POLICY_LEVELS, TOOL_CLASSIFICATIONS } from "../src/policy.mjs";

const READ = [
  "find_pages",
  "get_artifact_execution_status",
  "get_page_sharing",
  "get_presentation_import_status",
  "get_sharing_availability",
  "get_space",
  "get_space_sharing",
  "inspect_artifact",
  "inspect_page_reference",
  "list_page_automations",
  "list_page_comments",
  "list_pages",
  "list_spaces",
  "read_page",
  "read_page_changes",
  "read_page_reference",
  "read_page_transcript",
  "search_page_file_references",
  "search_sharing_recipients",
  "search_templates",
];
const WRITE = [
  "create_page",
  "create_page_visualization",
  "create_presentation",
  "create_space",
  "create_template",
  "duplicate_page",
  "edit_page",
  "edit_page_metadata",
  "manage_page_comment",
  "patch_page",
  "progress_update",
  "reply_page_comment",
  "upload_artifact_images",
  "use_native_template",
  "write_page_reference",
];
const SENSITIVE = [
  "attach_automation_to_page",
  "execute_artifact_code",
  "move_page",
  "trash_page",
  "trash_space",
  "update_page_sharing",
  "update_space_sharing",
];
const EXPECTED = Object.fromEntries([
  ...READ.map((key) => [key, "read"]),
  ...WRITE.map((key) => [key, "write"]),
  ...SENSITIVE.map((key) => [key, "sensitive"]),
]);

function catalog(keys = Object.keys(EXPECTED)) {
  return keys.map((key) => ({ key, upstreamName: `chatgpt_space.${key}` }));
}

test("audited table covers exactly all 42 selected Space tools", () => {
  assert.equal(READ.length, 20);
  assert.equal(WRITE.length, 15);
  assert.equal(SENSITIVE.length, 7);
  assert.deepEqual(TOOL_CLASSIFICATIONS, EXPECTED);
  assert.deepEqual(POLICY_LEVELS, ["read", "write", "sensitive"]);
});

test("secure default enables every read tool and disables every write/sensitive tool", () => {
  const policy = createPolicy(catalog());
  assert.equal(policy.level, "read");
  for (const [key, classification] of Object.entries(EXPECTED)) {
    assert.equal(policy.isEnabled(key), classification === "read", key);
    if (classification === "read") assert.doesNotThrow(() => policy.assertEnabled(key));
    else assert.throws(() => policy.assertEnabled(key), new RegExp(`requires the ${classification} policy level`));
  }
  assert.deepEqual(policy.counts, {
    total: 42,
    enabled: 20,
    disabled: 22,
    read: 20,
    write: 15,
    sensitive: 7,
    unknown: 0,
  });
  assert.equal(policy.status().tools.length, 42);
});

test("write level adds all normal create/edit/comment/upload operations only", () => {
  const policy = createPolicy(catalog(), { level: "write" });
  for (const [key, classification] of Object.entries(EXPECTED)) {
    assert.equal(policy.isEnabled(key), classification !== "sensitive", key);
  }
  assert.deepEqual(policy.counts, {
    total: 42,
    enabled: 35,
    disabled: 7,
    read: 20,
    write: 15,
    sensitive: 7,
    unknown: 0,
  });
});

test("sensitive level explicitly enables every known upstream capability", () => {
  const policy = createPolicy(catalog(), { level: "sensitive" });
  for (const key of Object.keys(EXPECTED)) {
    assert.equal(policy.isEnabled(key), true, key);
    assert.doesNotThrow(() => policy.assertEnabled(key));
  }
  assert.equal(policy.counts.enabled, 42);
  assert.equal(policy.counts.disabled, 0);
});

test("unknown future tools remain disabled at every level and are counted", () => {
  for (const level of POLICY_LEVELS) {
    const policy = createPolicy(catalog([...Object.keys(EXPECTED), "brand_new_tool"]), { level });
    assert.equal(policy.isEnabled("brand_new_tool"), false, level);
    assert.equal(policy.counts.unknown, 1, level);
    assert.equal(policy.counts.total, 43, level);
    assert.throws(() => policy.assertEnabled("brand_new_tool"), /no audited policy classification/);
  }
});

test("rejects invalid levels, duplicate catalog entries, and undiscovered calls", () => {
  assert.throws(() => createPolicy(catalog(), { level: "everything" }), /Invalid policy level/);
  assert.throws(() => createPolicy(catalog(["read_page", "read_page"])), /Duplicate tool key/);
  const policy = createPolicy(catalog());
  assert.equal(policy.isEnabled("not_discovered"), false);
  assert.throws(() => policy.assertEnabled("not_discovered"), /not in the discovered catalog/);
});
