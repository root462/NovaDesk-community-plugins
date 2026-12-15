import { randomUUID } from "node:crypto";

export const MODEL = "deepseek/deepseek-v4.1-flash";

export function readSearch(body) {
  if (!body || body.model !== MODEL) throw new Error("Unsupported search model");
  if (body.stream !== undefined && typeof body.stream !== "boolean")
    throw new Error("stream must be a boolean");
  if (!Array.isArray(body.tools) || body.tools.length !== 1 ||
      body.tools[0]?.type !== "web_search_20250305" || body.tools[0]?.name !== "web_search")
    throw new Error("This provider only executes hosted web_search requests");
  const tool = body.tools[0];
  for (const name of Object.keys(tool))
    if (!["name", "type", "max_uses", "allowed_domains", "blocked_domains"].includes(name))
      throw new Error(`Unsupported web_search option: ${name}`);
  const maxSearches = tool.max_uses ?? 2;
  if (!Number.isInteger(maxSearches) || maxSearches < 1)
    throw new Error("max_uses must be a positive integer");
  if (tool.allowed_domains && tool.blocked_domains)
    throw new Error("allowed_domains and blocked_domains are mutually exclusive");
  for (const field of ["allowed_domains", "blocked_domains"]) {
    if (tool[field] !== undefined && (!Array.isArray(tool[field]) ||
        !tool[field].every((domain) => typeof domain === "string" &&
          /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(domain))))
      throw new Error(`${field} must contain DNS hostnames`);
  }
  const choice = body.tool_choice;
  if (choice && !(["auto", "any"].includes(choice.type) ||
      (choice.type === "tool" && choice.name === "web_search")))
    throw new Error("tool_choice must allow web_search");
  const last = Array.isArray(body.messages) ? body.messages.at(-1) : undefined;
  if (last?.role !== "user") throw new Error("Last message must be a user search query");
  const query = Array.isArray(last.content)
    ? last.content.filter((part) => part?.type === "text").map((part) => part.text).join("\n")
    : last.content;
  if (typeof query !== "string" || !query.trim() || query.length > 8000)
    throw new Error("Search query must contain 1 to 8000 characters");
  return { query: query.trim(), maxSearches: Math.min(2, maxSearches),
    allowed_domains: tool.allowed_domains, blocked_domains: tool.blocked_domains };
}

export function verifiedResult(stdout, network) {
  const frames = stdout.trim().split("\n").map((line) => JSON.parse(line));
  const final = frames.findLast((frame) => frame.type === "result");
  if (final?.subtype !== "success" || typeof final.finalText !== "string" || !final.finalText.trim())
    throw new Error("CLI did not return a successful answer");
  const completed = frames.some((frame) => frame.event?.type === "tool_completed" &&
    frame.event.toolName === "web_search");
  const generations = network.filter((row) => row.path === "/alpha/generate");
  const searches = network.filter((row) => row.path === "/alpha/web-search" && row.status === 200);
  if (!completed || !generations.length ||
      generations.some((row) => row.model !== MODEL) ||
      !generations.some((row) => row.status === 200) ||
      !searches.some((row) => row.results?.length))
    throw new Error("Search evidence did not confirm DeepSeek and successful retrieval");
  return { text: final.finalText, usage: final.usage, searches };
}

export function responseFor(result, streaming) {
  const content = result.searches.flatMap((search) => {
    const id = "srvtoolu_" + randomUUID().replaceAll("-", "");
    return [
      { type: "server_tool_use", id, name: "web_search", input: { query: search.query } },
      { type: "web_search_tool_result", tool_use_id: id,
        content: search.results.map(({ title, url }) => ({
          type: "web_search_result", title, url, encrypted_content: "",
        })) },
    ];
  });
  content.push({ type: "text", text: result.text });
  const message = {
    id: "msg_" + randomUUID().replaceAll("-", ""), type: "message", role: "assistant",
    model: MODEL, content, stop_reason: "end_turn", stop_sequence: null,
    usage: {
      input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens,
      server_tool_use: { web_search_requests: result.searches.length },
    },
  };
  if (!streaming) return Response.json(message);

  // NovaDesk asks for SSE even when the original search call was non-streaming.
  const frames = [];
  const emit = (type, fields) => frames.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
  emit("message_start", { message: { ...message, content: [], stop_reason: null,
    usage: { ...message.usage, output_tokens: 0 } } });
  for (const [index, block] of content.entries()) {
    if (block.type === "text") {
      emit("content_block_start", { index, content_block: { type: "text", text: "" } });
      emit("content_block_delta", { index, delta: { type: "text_delta", text: block.text } });
    } else if (block.type === "server_tool_use") {
      emit("content_block_start", { index, content_block: { ...block, input: {} } });
      emit("content_block_delta", { index, delta: {
        type: "input_json_delta", partial_json: JSON.stringify(block.input),
      } });
    } else emit("content_block_start", { index, content_block: block });
    emit("content_block_stop", { index });
  }
  emit("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { output_tokens: message.usage.output_tokens } });
  emit("message_stop", {});
  return new Response(frames.join(""), { headers: { "Content-Type": "text/event-stream" } });
}
