/** Normalize only the convenience text field; retain every upstream field. */
export function normalizeToolResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new TypeError("MCP tool result must be an object");
  }
  if (!Array.isArray(result.content)) {
    throw new TypeError("MCP tool result content must be an array");
  }

  const text = result.content
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");

  return {
    ...result,
    text,
    isError: result.isError === true,
  };
}
