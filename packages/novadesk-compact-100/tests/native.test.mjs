import assert from "node:assert/strict";
import test from "node:test";
import * as middleware from "../middleware.js";
import { chatHistory, smallRule, context } from "./fixtures.mjs";

const nativeRule = { ...smallRule, mode: "native", nativeSignalTokens: 2000000 };
function request(agent = "codex", rounds = 3, rule = nativeRule) {
  const protocol = agent === "claude" ? "anthropic" : "responses";
  const ctx = { ...context("limited", [rule], protocol), agent, path: protocol === "responses" ? "/v1/responses" : "/v1/messages" };
  const history = chatHistory(rounds).messages.slice(1);
  const body = protocol === "responses" ? { model: "some-alias", input: history, stream: true, prompt_cache_key: "original" }
    : { model: "some-alias", messages: history, stream: true, system: "workspace instructions", metadata: { user_id: "original" } };
  return { body, ctx };
}
const response = () => ({ object: "response", id: "resp_test", status: "completed", output: [],
  usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15, input_tokens_details: { cached_tokens: 2 } } });
const message = () => ({ type: "message", id: "msg_test", role: "assistant", content: [{ type: "text", text: "OK" }], stop_reason: "end_turn",
  usage: { input_tokens: 12, output_tokens: 3, cache_creation_input_tokens: 4, cache_read_input_tokens: 5 } });

test("native mode leaves request history, identity and workspace instructions unchanged", () => {
  for (const agent of ["codex", "claude"]) {
    const { body, ctx } = request(agent);
    const before = structuredClone(body);
    assert.equal(middleware.onProvider(body, ctx), undefined);
    assert.deepEqual(body, before);
    assert.equal(ctx.state.nativeCompaction.providerId, "limited");
  }
});

test("Codex signals only a successful response completing the configured reply count", () => {
  for (const rounds of [0, 1, 2, 3, 4]) {
    const { body, ctx } = request("codex", rounds);
    middleware.onProvider(body, ctx);
    const original = response();
    const updated = middleware.onResponse(original, { ...ctx, status: 200 });
    if (rounds < 3) assert.equal(updated, undefined);
    else {
      assert.equal(updated.usage.total_tokens, 2000000);
      assert.equal(updated.usage.input_tokens, 12);
      assert.equal(updated.usage.output_tokens, 3);
      assert.deepEqual(updated.output, original.output);
    }
    assert.equal(original.usage.total_tokens, 15, "never mutates input response");
  }
});

test("Codex completed SSE uses the same signal and never reduces real reported usage", () => {
  const { body, ctx } = request();
  middleware.onProvider(body, ctx);
  const event = { type: "response.completed", response: response() };
  event.response.usage.total_tokens = 3000000;
  const updated = middleware.onEvent(event, ctx);
  assert.equal(updated.response.usage.total_tokens, 3000000);
  assert.equal(event.response.usage.total_tokens, 3000000);
});

test("errors, incomplete responses, missing usage and disabled rules never receive a signal", () => {
  for (const candidate of [{ ...response(), status: "failed" }, { ...response(), status: "incomplete" }, { ...response(), usage: undefined },
    { error: { message: "bad" } }, { ...response(), usage: { total_tokens: "15" } }]) {
    const { body, ctx } = request(); middleware.onProvider(body, ctx);
    assert.equal(middleware.onResponse(candidate, { ...ctx, status: 200 }), undefined);
  }
  for (const status of [400, 429, 500]) {
    const { body, ctx } = request(); middleware.onProvider(body, ctx);
    assert.equal(middleware.onResponse(response(), { ...ctx, status }), undefined);
  }
  for (const change of [ctx => { ctx.options.enabled = false; }, ctx => { ctx.options.rules[0] = { ...nativeRule, enabled: false }; },
    ctx => { ctx.provider.id = "unlimited"; }, ctx => { ctx.options.rules = []; }]) {
    const { body, ctx } = request(); change(ctx); middleware.onProvider(body, ctx);
    assert.equal(middleware.onResponse(response(), ctx), undefined);
  }
});

test("fallback clears a target supplier's plan before another supplier is tried", () => {
  const { body, ctx } = request();
  middleware.onProvider(body, ctx);
  ctx.provider = { id: "unlimited" };
  middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx), undefined);
  ctx.provider = { id: "limited" };
  middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx).usage.total_tokens, 2000000);
});

test("remote and forwarded callers are supported, with the original caller taking priority", () => {
  for (const agent of ["codex", "claude"]) {
    const { body, ctx } = request(agent);
    ctx.agent = "novadesk"; ctx.caller = { agent, via: ["workstation"] }; ctx.origin = "gateway-key";
    middleware.onProvider(body, ctx);
    const updated = middleware.onResponse(agent === "codex" ? response() : message(), ctx);
    assert.equal(agent === "codex" ? updated.usage.total_tokens : updated.usage.input_tokens, 2000000);
  }
  const { body, ctx } = request();
  ctx.caller = { agent: "other", via: [] };
  middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx), undefined);
});

test("native mode passes through other clients and mismatched protocols", () => {
  for (const [agent, protocol] of [["other", "responses"], ["claude-desktop", "anthropic"], ["codex", "chat"], ["claude", "responses"]]) {
    const { body, ctx } = request(); ctx.agent = agent; ctx.protocol = protocol;
    middleware.onProvider(body, ctx);
    assert.equal(middleware.onResponse(response(), ctx), undefined);
  }
});

test("native mode can count sealed history without changing or decoding it", () => {
  const { body, ctx } = request();
  body.input.unshift({ type: "compaction", encrypted_content: "opaque" });
  middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx).usage.total_tokens, 2000000);
  assert.equal(body.input[0].encrypted_content, "opaque");
});

test("Claude Code JSON preserves cache and output usage, including the last effective iteration", () => {
  const { body, ctx } = request("claude"); middleware.onProvider(body, ctx);
  const original = message();
  original.usage.iterations = [
    { type: "message", input_tokens: 8, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 2 },
    { type: "fallback_message", input_tokens: 12, output_tokens: 3, cache_creation_input_tokens: 4, cache_read_input_tokens: 5 },
    { type: "advisor_message", input_tokens: 6, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  ];
  const updated = middleware.onResponse(original, ctx);
  assert.equal(updated.usage.input_tokens, 2000000);
  assert.equal(updated.usage.output_tokens, 3);
  assert.equal(updated.usage.cache_creation_input_tokens, 4);
  assert.equal(updated.usage.cache_read_input_tokens, 5);
  assert.equal(updated.usage.iterations[0].input_tokens, 8);
  assert.equal(updated.usage.iterations[1].input_tokens, 2000000);
  assert.equal(updated.usage.iterations[2].input_tokens, 6);
  assert.equal(original.usage.input_tokens, 12);
  assert.equal(original.usage.iterations[1].input_tokens, 12);
});

test("Claude Code SSE signals only the final successful message_delta, keeping ordinary events intact", () => {
  const { body, ctx } = request("claude"); middleware.onProvider(body, ctx);
  const start = { type: "message_start", message: { ...message(), stop_reason: null } };
  assert.equal(middleware.onEvent(start, ctx), undefined);
  assert.equal(middleware.onEvent({ type: "content_block_delta", delta: { text: "OK" } }, ctx), undefined);
  assert.equal(middleware.onEvent({ type: "message_delta", delta: {}, usage: { output_tokens: 1 } }, ctx), undefined);
  const end = { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 3 } };
  const updated = middleware.onEvent(end, ctx);
  assert.equal(updated.usage.input_tokens, 2000000);
  assert.equal(updated.usage.output_tokens, 3);
  assert.equal(start.message.usage.input_tokens, 12);
  assert.deepEqual(end.usage, { output_tokens: 3 });
});

test("Claude stream errors and malformed final events leave usage alone", () => {
  for (const end of [{ type: "error", error: { type: "overloaded_error" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { input_tokens: "bad", output_tokens: 3 } },
    { type: "message_delta", delta: { stop_reason: null }, usage: { output_tokens: 3 } }]) {
    const { body, ctx } = request("claude"); middleware.onProvider(body, ctx);
    middleware.onEvent({ type: "message_start", message: message() }, ctx);
    assert.equal(middleware.onEvent(end, ctx), undefined);
  }
});

test("quoted old compaction prompts do not disable later normal turns", () => {
  for (const agent of ["codex", "claude"]) {
    const { body, ctx } = request(agent);
    const history = body.input ?? body.messages;
    history[0].content = "Earlier summary quotes: You are performing a CONTEXT CHECKPOINT COMPACTION.";
    middleware.onProvider(body, ctx);
    assert.ok(middleware.onResponse(agent === "codex" ? response() : message(), ctx));
  }
});

test("native compact requests skip both strategies, including forked Claude Code summaries", () => {
  const codexChanges = [
    (body, ctx) => { ctx.path += "/compact"; },
    body => { body.client_metadata = { "x-codex-turn-metadata": JSON.stringify({ turn: { request_kind: "compaction" } }) }; },
    body => { body.input.push({ type: "compaction_trigger" }); },
    body => { body.input.push({ role: "user", content: [{ type: "input_text", text: "You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary." }] }); },
  ];
  const claudeChanges = [
    body => { body.system = [{ type: "text", text: "You are a helpful AI assistant tasked with summarizing conversations." }]; },
    body => { body.messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: "tool1", content: "OK" },
      { type: "text", text: "CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.\n\nYour task is to create a detailed summary of the conversation so far" }] }); },
  ];
  for (const prompt of [
    "Your task is to create a detailed summary of the RECENT portion of the conversation",
    "Your task is to create a detailed summary of this conversation.",
  ]) {
    claudeChanges.push(body => {
      body.system = [{ type: "text", text: "Original Claude Code workspace instructions; keep the selected history intact." }];
      body.messages.push({ role: "user", content: [{ type: "text", text: `CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.\n\n${prompt}` }] });
    });
  }
  for (const [agent, changes] of [["codex", codexChanges], ["claude", claudeChanges]]) {
    for (const change of changes) for (const mode of ["native", "archive"]) {
      const { body, ctx } = request(agent, 4, { ...nativeRule, mode }); change(body, ctx);
      assert.equal(middleware.onProvider(body, ctx), undefined);
      assert.equal(middleware.onResponse(agent === "codex" ? response() : message(), ctx), undefined);
    }
  }
});

test("after the client compacts, short history restarts counting without a persistent signal", () => {
  const { body, ctx } = request(); middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx).usage.total_tokens, 2000000);
  for (const agent of ["codex", "claude"]) {
    const next = request(agent, 0); middleware.onProvider(next.body, next.ctx);
    assert.equal(middleware.onResponse(agent === "codex" ? response() : message(), next.ctx), undefined);
  }
});

test("an explicit native route rule signals on the primary provider before a capped fallback is needed", () => {
  for (const agent of ["codex", "claude"]) {
    const { body, ctx } = request(agent);
    const original = structuredClone(body);
    ctx.model = "group/protected-route";
    ctx.options.rules.push({ ...nativeRule, providerId: "group/protected-route" });
    // All earlier replies may have come from the unlimited primary. The
    // protected provider need not have answered, or even been tried yet.
    for (const id of ["unlimited-primary", "limited", "unlimited-fallback"]) {
      ctx.provider = { id };
      assert.equal(middleware.onProvider(body, ctx), undefined);
      const updated = middleware.onResponse(agent === "codex" ? response() : message(), ctx);
      assert.equal(agent === "codex" ? updated?.usage.total_tokens : updated?.usage.input_tokens, 2000000);
      assert.deepEqual(body, original);
    }
    const next = request(agent, 0);
    next.ctx.model = ctx.model;
    next.ctx.provider = { id: "unlimited-primary" };
    next.ctx.options = structuredClone(ctx.options);
    middleware.onProvider(next.body, next.ctx);
    assert.equal(middleware.onResponse(agent === "codex" ? response() : message(), next.ctx), undefined);
  }
});

test("route protection matches the exact logical route rather than another route or the body model", () => {
  for (const model of ["group/another-route", "group/protected-route-extra", "unlimited-primary/model", undefined]) {
    const { body, ctx } = request();
    body.model = "group/protected-route";
    ctx.model = model;
    ctx.provider = { id: "unlimited-primary" };
    ctx.options.rules = [{ ...nativeRule, providerId: "group/protected-route" }];
    middleware.onProvider(body, ctx);
    assert.equal(middleware.onResponse(response(), ctx), undefined);
  }
  const { body, ctx } = request();
  ctx.model = "group/protected-route:high[1m]";
  ctx.provider = { id: "unlimited-primary" };
  ctx.options.rules = [{ ...nativeRule, providerId: "group/protected-route" }];
  middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx)?.usage.total_tokens, 2000000);
});

test("disabled route rules and compaction requests never arm route-wide signals", () => {
  for (const change of [
    (body, ctx) => { ctx.options.rules[0].enabled = false; },
    body => { body.input.push({ role: "user", content: "You are performing a CONTEXT CHECKPOINT COMPACTION." }); },
  ]) {
    const { body, ctx } = request();
    ctx.model = "group/protected-route";
    ctx.provider = { id: "unlimited-primary" };
    ctx.options.rules = [{ ...nativeRule, providerId: "group/protected-route" }];
    change(body, ctx);
    middleware.onProvider(body, ctx);
    assert.equal(middleware.onResponse(response(), ctx), undefined);
  }
});

test("a lower supplier threshold remains effective inside a protected route", () => {
  const { body, ctx } = request("codex", 3);
  ctx.model = "group/protected-route";
  ctx.options.rules.push({ ...nativeRule, providerId: "group/protected-route", threshold: 8 });
  middleware.onProvider(body, ctx);
  assert.equal(middleware.onResponse(response(), ctx)?.usage.total_tokens, 2000000);
});

test("explicit native route protection takes priority over an archive supplier rule only on that route", () => {
  const { body, ctx } = request("codex", 4);
  ctx.model = "group/protected-route";
  ctx.options.rules = [smallRule, { ...nativeRule, providerId: "group/protected-route" }];
  assert.equal(middleware.onProvider(body, ctx), undefined);
  assert.equal(middleware.onResponse(response(), ctx)?.usage.total_tokens, 2000000);
  ctx.model = "limited/model";
  const archived = middleware.onProvider(body, ctx);
  assert.ok(JSON.stringify(archived).includes("NovaDesk conversation checkpoint"));
  assert.equal(middleware.onResponse(response(), ctx), undefined);
});

test("Codex parallel tool calls receive a conservative native count without changing archive boundaries", () => {
  const { body, ctx } = request("codex", 0);
  body.input = [
    { role: "user", content: "Inspect both files." },
    { type: "reasoning", encrypted_content: "opaque-original" },
    { type: "function_call", call_id: "call-a", name: "read_file", arguments: "{}" },
    { type: "function_call", call_id: "call-b", name: "read_file", arguments: "{}" },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "Reading both files." }] },
    { type: "function_call_output", call_id: "call-a", output: "file A" },
    { type: "function_call_output", call_id: "call-b", output: "file B" },
  ];
  const original = structuredClone(body);
  middleware.onProvider(body, ctx);
  // Three replayed output items plus the upcoming reply reach threshold 4.
  assert.equal(middleware.onResponse(response(), ctx)?.usage.total_tokens, 2000000);
  assert.deepEqual(body, original);
});
