// Azure OpenAI's Responses API stream (stream: true), as it arrives through
// Portkey's passthrough: `event: {type}` + `data: {json}` blocks. Tests run
// the SDK's own SSE parser on them, without contacting Portkey.
export type ResponsesEvent = Record<string, unknown> & { type: string };

export const usage = {
  input_tokens: 11, input_tokens_details: { cached_tokens: 3, cache_write_tokens: 0 },
  output_tokens: 7, output_tokens_details: { reasoning_tokens: 2 }, total_tokens: 18,
};

let seq = 0;
const response = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "resp_1", object: "response", created_at: 1, status, model: "gpt-6.1-sol-2026-09-29", output: [], usage: null, ...extra,
});

export const created = (): ResponsesEvent[] => [
  { type: "response.created", sequence_number: seq++, response: response("in_progress") },
  { type: "response.in_progress", sequence_number: seq++, response: response("in_progress") },
];

export const completed = (extra: Record<string, unknown> = {}, status = "completed"): ResponsesEvent => ({
  type: status === "incomplete" ? "response.incomplete" : "response.completed", sequence_number: seq++,
  response: response(status, { usage, ...extra }),
});

export function message(text: string, id = "msg_1", outputIndex = 0): ResponsesEvent[] {
  const half = Math.ceil(text.length / 2);
  return [
    { type: "response.output_item.added", output_index: outputIndex, item: { id, type: "message", status: "in_progress", role: "assistant", content: [] } },
    { type: "response.content_part.added", item_id: id, output_index: outputIndex, content_index: 0, part: { type: "output_text", text: "", annotations: [] } },
    { type: "response.output_text.delta", item_id: id, output_index: outputIndex, content_index: 0, delta: text.slice(0, half), logprobs: [] },
    { type: "response.output_text.delta", item_id: id, output_index: outputIndex, content_index: 0, delta: text.slice(half), logprobs: [] },
    { type: "response.output_text.done", item_id: id, output_index: outputIndex, content_index: 0, text, logprobs: [] },
    { type: "response.content_part.done", item_id: id, output_index: outputIndex, content_index: 0, part: { type: "output_text", text, annotations: [] } },
    { type: "response.output_item.done", output_index: outputIndex, item: { id, type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] } },
  ];
}

// A reasoning item: summary paragraphs (possibly none) and, as with
// store: false, its encrypted content on the item's done event.
export function reasoning(summary: string[], encrypted = "ZW5jcnlwdGVk", id = "rs_1", outputIndex = 0): ResponsesEvent[] {
  const events: ResponsesEvent[] = [
    { type: "response.output_item.added", output_index: outputIndex, item: { id, type: "reasoning", summary: [], encrypted_content: null } },
  ];
  summary.forEach((text, index) => {
    events.push(
      { type: "response.reasoning_summary_part.added", item_id: id, output_index: outputIndex, summary_index: index, part: { type: "summary_text", text: "" } },
      { type: "response.reasoning_summary_text.delta", item_id: id, output_index: outputIndex, summary_index: index, delta: text },
      { type: "response.reasoning_summary_text.done", item_id: id, output_index: outputIndex, summary_index: index, text },
      { type: "response.reasoning_summary_part.done", item_id: id, output_index: outputIndex, summary_index: index, part: { type: "summary_text", text } },
    );
  });
  events.push({
    type: "response.output_item.done", output_index: outputIndex,
    item: { id, type: "reasoning", summary: summary.map((text) => ({ type: "summary_text", text })), encrypted_content: encrypted },
  });
  return events;
}

export function functionCall(name: string, args: string, callId = "call_1", id = "fc_1", outputIndex = 0): ResponsesEvent[] {
  return [
    { type: "response.output_item.added", output_index: outputIndex, item: { id, type: "function_call", status: "in_progress", name, call_id: callId, arguments: "" } },
    { type: "response.function_call_arguments.delta", item_id: id, output_index: outputIndex, delta: args.slice(0, 4) },
    { type: "response.function_call_arguments.delta", item_id: id, output_index: outputIndex, delta: args.slice(4) },
    { type: "response.function_call_arguments.done", item_id: id, output_index: outputIndex, arguments: args },
    { type: "response.output_item.done", output_index: outputIndex, item: { id, type: "function_call", status: "completed", name, call_id: callId, arguments: args } },
  ];
}

export const textEvents = (text = "Hello 世界 🐦"): ResponsesEvent[] => [...created(), ...message(text), completed()];

export function sseBody(events: ResponsesEvent[]): string {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

export function wireResponse(events = textEvents(), headers: Record<string, string> = {}): Response {
  const data = Buffer.from(sseBody(events));
  return new Response(new ReadableStream({
    start(controller) {
      // Split events, lines and multibyte UTF-8 characters across reads.
      for (let i = 0; i < data.length; i += 7) controller.enqueue(data.subarray(i, i + 7));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8", "x-portkey-trace-id": "trace-ok", ...headers } });
}
