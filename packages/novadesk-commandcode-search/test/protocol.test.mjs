import assert from "node:assert/strict";
import { test } from "node:test";
import { CommandCodeSearchPlugin } from "../index.mjs";
import { MODEL, readSearch, verifiedResult, responseFor } from "../src/protocol.mjs";
import { boundedText } from "../src/body.mjs";

const request = () => ({ model: MODEL, messages: [{ role: "user", content: "中文来源" }],
  tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }] });
const final = { type: "result", subtype: "success", finalText: "中文来源 https://example.com",
  usage: { inputTokens: 15, outputTokens: 10 } };
const stdout = [{ type: "event", event: { type: "tool_completed", toolName: "web_search" } },
  final].map(JSON.stringify).join("\n");
const network = [
  { path: "/alpha/generate", model: MODEL, status: 200 },
  { path: "/alpha/web-search", query: "中文来源", status: 200, results: [] },
  { path: "/alpha/web-search", query: "中文来源", status: 200,
    results: [{ title: "来源", url: "https://example.com" }] },
];

test("request constraints are enforced before running the CLI", () => {
  assert.equal(readSearch(request()).maxSearches, 2);
  for (const change of [
    (body) => { body.model = "other"; },
    (body) => { body.tool_choice = { type: "none" }; },
    (body) => { body.tools[0].max_uses = 0; },
    (body) => { body.tools[0].user_location = {}; },
    (body) => { body.tools[0].allowed_domains = ["https://example.com"]; },
    (body) => { body.tools.push({ type: "custom" }); },
  ]) {
    const body = request(); change(body);
    assert.throws(() => readSearch(body));
  }
});

test("answer text and URLs alone cannot prove retrieval", () => {
  assert.throws(() => verifiedResult(JSON.stringify(final), network));
  assert.throws(() => verifiedResult(stdout, network.slice(0, 2)));
  assert.throws(() => verifiedResult(stdout, [{ ...network[0], model: "other" }, network[2]]));
  assert.equal(verifiedResult(stdout, network).text, final.finalText);
  assert.equal(verifiedResult(stdout, [{ ...network[0], status: 503 }, ...network]).text, final.finalText);
});

test("body reading stops immediately on overflow or cancellation", async () => {
  let cancelled = false;
  const oversized = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(65537)); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(boundedText(oversized, 65536), /exceeds/);
  assert.equal(cancelled, true);
  const controller = new AbortController();
  const pending = boundedText(new Response(new ReadableStream({})), 65536, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("SSE carries parsable tool input deltas and the exact non-streaming answer", async () => {
  const result = verifiedResult(stdout, network);
  const json = await responseFor(result, false).json();
  const stream = await responseFor(result, true).text();
  const events = stream.split("\n").filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
  const deltas = events.filter((event) => event.delta?.type === "input_json_delta");
  assert.deepEqual(deltas.map((event) => JSON.parse(event.delta.partial_json)),
    result.searches.map((row) => ({ query: row.query })));
  assert.equal(events.find((event) => event.delta?.type === "text_delta").delta.text,
    json.content.at(-1).text);
  assert.equal(events[0].message.usage.output_tokens, 0);
  assert.equal(events.at(-1).type, "message_stop");
});

test("provider config preserves an existing provider and rejects bad Request inputs", async () => {
  const hooks = await CommandCodeSearchPlugin({});
  const config = { provider: {} };
  await hooks.config(config);
  assert.equal(config.provider["commandcode-search"].searches, true);
  const existing = { provider: { "commandcode-search": { custom: true } } };
  await hooks.config(existing);
  assert.deepEqual(existing.provider["commandcode-search"], { custom: true });
  const { fetch } = await hooks.auth.loader(async () => { throw new Error("auth should not be read"); });
  const response = await fetch(new Request("https://commandcode-search.invalid/v1/messages", {
    method: "POST", body: JSON.stringify({ ...request(), tool_choice: { type: "none" } }),
  }));
  assert.equal(response.status, 400);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(fetch(new Request("https://commandcode-search.invalid/v1/messages", {
    method: "POST", body: JSON.stringify(request()), signal: controller.signal,
  })), { name: "AbortError" });
});
