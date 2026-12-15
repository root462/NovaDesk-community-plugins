import assert from "node:assert/strict";
import test from "node:test";
import { planHistory } from "../lib/history.js";
import { makeCheckpoint, applyCheckpoint } from "../lib/checkpoint.js";
import { chatHistory, smallRule } from "./fixtures.mjs";

test("starts compaction at the configured reply threshold", () => {
  assert.equal(planHistory(chatHistory(3), "chat", smallRule), null);
  const plan = planHistory(chatHistory(4), "chat", smallRule);
  assert.equal(plan.totalRounds, 4);
  assert.equal(plan.removedRounds, 3);
  assert.equal(plan.generation, 1);
});

test("the 100 round scenario keeps six replies at 90 and starts another generation at 174", () => {
  const rule = { ...smallRule, threshold: 90, keepRecent: 6 };
  const first = planHistory(chatHistory(90), "chat", rule);
  const next = planHistory(chatHistory(91), "chat", rule);
  const second = planHistory(chatHistory(174), "chat", rule);
  assert.equal(first.removedRounds, 84);
  assert.deepEqual(first.archived, next.archived);
  assert.equal(next.removedRounds, 84);
  assert.equal(second.generation, 2);
  assert.equal(second.removedRounds, 168);
});

test("full-history compaction keeps every old text, current instructions, recent message and tool definition", () => {
  const body = chatHistory(4);
  body.messages.splice(1, 0, { role: "developer", content: "Do not edit generated files." });
  const plan = planHistory(body, "chat", smallRule);
  const result = applyCheckpoint(body, plan, makeCheckpoint(plan));
  assert.deepEqual(result.messages.slice(0, 2), body.messages.slice(0, 2));
  assert.deepEqual(result.messages.slice(-3), body.messages.slice(-3));
  assert.equal(result.messages.filter(m => m.role === "assistant").length, 1);
  assert.deepEqual(result.tools, body.tools);
  assert.equal(result.model, body.model);
  assert.equal(result.stream, true);
  for (const text of ["Implement feature X", "Reply 1", "Reply 2", "Reply 3", "src/file-1.ts"]) {
    assert.ok(result.messages[2].content.includes(text), text);
  }
  assert.equal(body.messages.length, 11, "does not change the caller's body");
});

test("history merge retains old text and replayable images together", () => {
  const body = chatHistory(4);
  const image = { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } };
  body.messages[1].content = [{ type: "text", text: "Remember this image." }, image];
  const plan = planHistory(body, "chat", smallRule);
  const checkpoint = makeCheckpoint(plan);
  const result = applyCheckpoint(body, plan, checkpoint);
  for (const text of ["Remember this image.", "Reply 1", "Reply 2", "Reply 3"]) {
    assert.ok(result.messages[1].content[0].text.includes(text));
  }
  assert.deepEqual(result.messages[1].content[1], image);
});

test("full-history compaction retains refusal and every supported Chat reasoning text field", () => {
  const body = chatHistory(4);
  body.messages[2] = { role: "assistant", content: null, refusal: "REFUSAL_MARKER",
    reasoning_content: "REASONING_CONTENT_MARKER", reasoning: "REASONING_MARKER", reasoning_text: "REASONING_TEXT_MARKER" };
  const checkpoint = makeCheckpoint(planHistory(body, "chat", smallRule));
  for (const marker of ["REFUSAL_MARKER", "REASONING_CONTENT_MARKER", "REASONING_MARKER", "REASONING_TEXT_MARKER"]) {
    assert.ok(checkpoint.content.includes(marker), marker);
  }
});

test("replayable Chat assistant audio stays structured and binary stays out of checkpoint text", () => {
  const body = chatHistory(4);
  body.audio = { voice: "alloy", format: "wav" };
  body.messages[2].audio = { id: "audio-old", data: "d2F2LWJ5dGVz", transcript: "AUDIO_TRANSCRIPT" };
  const checkpoint = makeCheckpoint(planHistory(body, "chat", smallRule));
  assert.deepEqual(checkpoint.content[1], { type: "input_audio", input_audio: { data: "d2F2LWJ5dGVz", format: "wav" } });
  assert.ok(checkpoint.content[0].text.includes("AUDIO_TRANSCRIPT"));
  assert.ok(!checkpoint.content[0].text.includes("d2F2LWJ5dGVz"));
});

test("opaque or unreplayable archived assistant audio preserves the original request", () => {
  for (const audio of [{ id: "audio-reference", transcript: "available only on server" }, { data: "bytes" }]) {
    const body = chatHistory(4);
    body.messages[2].audio = audio;
    assert.equal(planHistory(body, "chat", smallRule), null);
  }
  const pcm = chatHistory(4);
  pcm.audio = { format: "pcm16" };
  pcm.messages[2].audio = { data: "bytes" };
  assert.equal(planHistory(pcm, "chat", smallRule), null, "Chat input_audio cannot replay raw pcm16");
});

test("tool calls and their results on opposite sides of a cut stay together", () => {
  const body = { messages: [
    { role: "user", content: "task" },
    { role: "assistant", content: "one" },
    { role: "user", content: "continue" },
    { role: "assistant", content: "two" },
    { role: "assistant", content: null, tool_calls: [{ id: "pending", type: "function", function: { name: "read", arguments: "{}" } }] },
    { role: "assistant", content: "four" },
    { role: "tool", tool_call_id: "pending", content: "exact file output" },
    { role: "user", content: "latest input" },
  ] };
  const plan = planHistory(body, "chat", smallRule);
  const result = applyCheckpoint(body, plan, makeCheckpoint(plan));
  assert.equal(plan.removedRounds, 2);
  assert.deepEqual(result.messages.slice(-4), body.messages.slice(-4));
});

test("closed tools in archived history retain their arguments and full output as context", () => {
  const body = chatHistory(4);
  body.messages[2] = { role: "assistant", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"src/a.ts"}' } }], content: null };
  body.messages.splice(3, 0, { role: "tool", tool_call_id: "c1", content: "export const answer = 42;" });
  const plan = planHistory(body, "chat", smallRule);
  const note = makeCheckpoint(plan).content;
  assert.ok(note.includes("src/a.ts"));
  assert.ok(note.includes("export const answer = 42;"));
});

test("an unresolved old call cannot be cut away", () => {
  const body = chatHistory(4);
  body.messages[2] = { role: "assistant", tool_calls: [{ id: "never-finished", type: "function", function: { name: "read", arguments: "{}" } }] };
  assert.equal(planHistory(body, "chat", smallRule), null);
});

test("malformed or orphaned tool results leave the request unchanged", () => {
  const body = chatHistory(4);
  body.messages.push({ role: "tool", tool_call_id: "missing", content: "output" });
  assert.equal(planHistory(body, "chat", smallRule), null);
  assert.equal(planHistory({ messages: "bad" }, "chat", smallRule), null);
  assert.equal(planHistory(chatHistory(4), "unknown", smallRule), null);
});

test("Anthropic text, tool results and documents are carried in the same protocol", () => {
  const document = { type: "document", source: { type: "base64", media_type: "application/pdf", data: "cGRm" } };
  const body = { model: "claude", system: [{ type: "text", text: "Workspace: /repo" }], messages: [
    { role: "user", content: [{ type: "text", text: "read the attached plan" }, document] },
    { role: "assistant", content: [{ type: "tool_use", id: "tool1", name: "read", input: { path: "/repo/plan.md" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "tool1", content: "plan contents" }] },
    { role: "assistant", content: [{ type: "text", text: "second" }] },
    { role: "user", content: "third task" },
    { role: "assistant", content: [{ type: "text", text: "third" }] },
    { role: "user", content: "latest" },
  ] };
  const plan = planHistory(body, "anthropic", { ...smallRule, threshold: 3 });
  const result = applyCheckpoint(body, plan, makeCheckpoint(plan));
  assert.deepEqual(result.system, body.system);
  assert.equal(result.messages.filter(m => m.role === "assistant").length, 1);
  assert.ok(result.messages[0].content[0].text.includes("plan contents"));
  assert.deepEqual(result.messages[0].content[1], document);
  assert.deepEqual(result.messages.slice(-3), body.messages.slice(-3));
});

test("Responses counts several output items of one model reply as one round", () => {
  const body = { instructions: "Workspace /repo", input: [
    { role: "user", content: "task" },
    { type: "reasoning", summary: [{ type: "summary_text", text: "reasoning" }] },
    { type: "function_call", call_id: "c1", name: "read", arguments: "{}" },
    { type: "function_call", call_id: "c2", name: "list", arguments: "{}" },
    { type: "function_call_output", call_id: "c1", output: "file" },
    { type: "function_call_output", call_id: "c2", output: "files" },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "done one" }] },
    { role: "user", content: "next" },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "done two" }] },
    { role: "user", content: "latest" },
  ] };
  const plan = planHistory(body, "responses", { ...smallRule, threshold: 3 });
  assert.equal(plan.totalRounds, 3);
  assert.equal(plan.removedRounds, 2);
  const result = applyCheckpoint(body, plan, makeCheckpoint(plan));
  assert.equal(result.instructions, "Workspace /repo");
  assert.equal(result.input[0].role, "user");
  assert.equal(result.input[0].content[0].type, "input_text");
  assert.ok(result.input[0].content[0].text.includes("files"));
  assert.deepEqual(result.input.slice(-3), body.input.slice(-3));
});

test("Responses opaque references and native checkpoints are never discarded", () => {
  for (const opaque of [
    { type: "item_reference", id: "remote-item" },
    { type: "compaction", encrypted_content: "sealed" },
    { type: "context_compaction", encrypted_content: "sealed" },
    { type: "reasoning", encrypted_content: "sealed", summary: [] },
  ]) {
    const body = { input: chatHistory(4).messages.slice(1) };
    body.input.unshift(opaque);
    assert.equal(planHistory(body, "responses", smallRule), null);
  }
});

test("nested Responses encrypted handoffs and item references preserve the entire request", () => {
  for (const hidden of [
    { type: "encrypted_content", encrypted_content: "gAAAAATest_ciphertext==" },
    { type: "item_reference", id: "server-owned" },
    { wrapper: { encrypted_content: "sealed payload" } },
  ]) {
    const body = { input: chatHistory(4).messages.slice(1) };
    body.input.unshift({ type: "agent_message", author: "/root", recipient: "/root/worker", content: [
      { type: "input_text", text: "Message Type: NEW_TASK\nPayload:\n" }, hidden,
    ] });
    assert.equal(planHistory(body, "responses", smallRule), null);
  }
});

test("Responses images returned by a tool remain attachments and stay out of checkpoint text", () => {
  const image = { type: "input_image", image_url: "data:image/png;base64,dG9vbC1pbWFnZQ==" };
  const body = { input: [
    { role: "user", content: "inspect the screen" },
    { type: "function_call", call_id: "screen1", name: "screenshot", arguments: "{}" },
    { type: "function_call_output", call_id: "screen1", output: [{ type: "input_text", text: "screen output" }, image] },
    { role: "assistant", content: "screen checked" },
    { role: "user", content: "continue" },
    { role: "assistant", content: "another reply" },
    { role: "user", content: "latest" },
  ] };
  const plan = planHistory(body, "responses", { ...smallRule, threshold: 3 });
  const checkpoint = makeCheckpoint(plan);
  assert.deepEqual(checkpoint.content[1], image);
  assert.ok(checkpoint.content[0].text.includes("screen output"));
  assert.ok(!checkpoint.content[0].text.includes("dG9vbC1pbWFnZQ=="));
});

test("Gemini keeps inline media and function outputs without inventing chat fields", () => {
  const image = { inlineData: { mimeType: "image/png", data: "aW1hZ2U=" } };
  const body = { systemInstruction: { parts: [{ text: "workspace" }] }, contents: [
    { role: "user", parts: [{ text: "task" }, image] },
    { role: "model", parts: [{ functionCall: { name: "read", args: { path: "/repo/a" } } }] },
    { role: "user", parts: [{ functionResponse: { name: "read", response: { output: "file contents" } } }] },
    { role: "model", parts: [{ text: "two" }] },
    { role: "user", parts: [{ text: "continue" }] },
    { role: "model", parts: [{ text: "three" }] },
    { role: "user", parts: [{ text: "latest" }] },
  ] };
  const plan = planHistory(body, "gemini", { ...smallRule, threshold: 3 });
  const result = applyCheckpoint(body, plan, makeCheckpoint(plan));
  assert.deepEqual(result.systemInstruction, body.systemInstruction);
  assert.equal(result.contents.filter(m => m.role === "model").length, 1);
  assert.ok(result.contents[0].parts[0].text.includes("file contents"));
  assert.deepEqual(result.contents[0].parts[1], image);
  assert.deepEqual(result.contents.slice(-3), body.contents.slice(-3));
  assert.equal(result.messages, undefined);
});
