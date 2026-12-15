export const POLICY_LEVELS = Object.freeze(["read", "write", "sensitive"]);

// This is an explicit allowlist, not a heuristic based on mutable annotations.
const READ_TOOLS = [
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

// Ordinary content creation, editing, commenting, presence, and uploads.
const WRITE_TOOLS = [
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

// Access changes, hosted automation, destructive moves, and code execution.
const SENSITIVE_TOOLS = [
  "attach_automation_to_page",
  "execute_artifact_code",
  "move_page",
  "trash_page",
  "trash_space",
  "update_page_sharing",
  "update_space_sharing",
];

export const TOOL_CLASSIFICATIONS = Object.freeze(Object.fromEntries([
  ...READ_TOOLS.map((key) => [key, "read"]),
  ...WRITE_TOOLS.map((key) => [key, "write"]),
  ...SENSITIVE_TOOLS.map((key) => [key, "sensitive"]),
]));

const LEVEL_RANK = Object.freeze({ read: 0, write: 1, sensitive: 2 });

export function createPolicy(catalog, { level = "read" } = {}) {
  if (!Object.hasOwn(LEVEL_RANK, level)) throw new Error(`Invalid policy level: ${level}`);
  if (!Array.isArray(catalog)) throw new TypeError("catalog must be an array");

  const tools = catalog.map((entry) => {
    const classification = Object.hasOwn(TOOL_CLASSIFICATIONS, entry.key)
      ? TOOL_CLASSIFICATIONS[entry.key]
      : "unknown";
    const enabled = classification !== "unknown"
      && LEVEL_RANK[classification] <= LEVEL_RANK[level];
    return Object.freeze({ key: entry.key, classification, enabled });
  });
  const byKey = new Map(tools.map((tool) => [tool.key, tool]));
  if (byKey.size !== tools.length) throw new Error("Duplicate tool key in policy catalog");

  const counts = {
    total: tools.length,
    enabled: tools.filter((tool) => tool.enabled).length,
    disabled: tools.filter((tool) => !tool.enabled).length,
    read: tools.filter((tool) => tool.classification === "read").length,
    write: tools.filter((tool) => tool.classification === "write").length,
    sensitive: tools.filter((tool) => tool.classification === "sensitive").length,
    unknown: tools.filter((tool) => tool.classification === "unknown").length,
  };

  return Object.freeze({
    level,
    tools: Object.freeze(tools),
    counts: Object.freeze(counts),
    isEnabled(key) {
      return byKey.get(key)?.enabled ?? false;
    },
    assertEnabled(key) {
      const tool = byKey.get(key);
      if (!tool) throw new Error(`ChatGPT Space tool is not in the discovered catalog: ${key}`);
      if (!tool.enabled) {
        const reason = tool.classification === "unknown"
          ? "has no audited policy classification"
          : `requires the ${tool.classification} policy level`;
        throw new Error(`ChatGPT Space tool ${key} ${reason}; current level is ${level}`);
      }
    },
    status() {
      return { level, counts: { ...counts }, tools: tools.map((tool) => ({ ...tool })) };
    },
  });
}
