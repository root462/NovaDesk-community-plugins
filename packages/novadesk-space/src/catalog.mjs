export const SPACE_TOOL_PREFIX = "chatgpt_space.";

const VALID_TOOL_KEY = /^[a-z][a-z0-9_]*$/;

/**
 * Build NovaDesk-facing entries without projecting away upstream tool metadata.
 * Entries from every other connector are ignored.
 */
export function createSpaceCatalog(rawTools) {
  if (!Array.isArray(rawTools)) throw new TypeError("rawTools must be an array");

  const catalog = [];
  const seen = new Set();
  for (const raw of rawTools) {
    if (!raw || typeof raw.name !== "string" || !raw.name.startsWith(SPACE_TOOL_PREFIX)) continue;

    const key = raw.name.slice(SPACE_TOOL_PREFIX.length);
    if (!VALID_TOOL_KEY.test(key)) {
      throw new Error(`Invalid ChatGPT Space tool name: ${JSON.stringify(raw.name)}`);
    }
    if (seen.has(key)) throw new Error(`Duplicate ChatGPT Space tool key: ${key}`);
    if (typeof raw.description !== "string") {
      throw new TypeError(`Space tool ${raw.name} is missing a description`);
    }
    if (!raw.inputSchema || typeof raw.inputSchema !== "object" || Array.isArray(raw.inputSchema)) {
      throw new TypeError(`Space tool ${raw.name} is missing an inputSchema object`);
    }

    seen.add(key);
    catalog.push({
      key,
      upstreamName: raw.name,
      description: raw.description,
      inputSchema: raw.inputSchema,
      outputSchema: raw.outputSchema,
      annotations: raw.annotations,
      raw,
    });
  }
  return catalog;
}
