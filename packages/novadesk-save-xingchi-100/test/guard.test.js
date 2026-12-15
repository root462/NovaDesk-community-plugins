import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MARKER, compacting, compactionSignalTokens, historyReplies, optionsOf, wanted, windowIdentity } from "../src/policy.js";
import { reserve, onRequest as countRequest } from "../src/counter.hooks.js";
import { onRequest, onProvider, onEvent, onResponse } from "../src/guard.middleware.js";

const options = optionsOf({
  enabled: true,
  agents: ["codex"],
  protocols: ["responses"],
  models: ["group/test-model"],
  roundLimit: 3,
  overflowAt: 5,
  overflowModel: "rescue/test-model",
  contextWindowTokens: 1000,
  compactionRatio: 0.9
});

function ctx(extra = {}) {
  return { agent: "codex", protocol: "responses", model: "group/test-model", path: "/v1/responses", state: {}, options, ...extra };
}

function request(replies = 0, window = "window-1") {
  const input = [];
  for (let i = 0; i < replies; i++) {
    input.push({ type: "message", role: "user", content: "continue" });
    input.push({ type: "message", role: "assistant", content: "done" });
  }
  return {
    model: "group/test-model",
    prompt_cache_key: "thread-1",
    client_metadata: { "x-codex-window-id": window },
    input
  };
}

function completed() {
  return { type: "response.completed", response: { status: "completed", usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } };
}

test("package defaults are inert and exact model scope is required", () => {
  const body = request(8);
  const disabled = optionsOf();
  assert.equal(disabled.enabled, false);
  assert.equal(wanted(body, ctx({ options: disabled }), disabled), false);
  assert.equal(wanted(body, ctx(), { ...options, models: [] }), false);
  assert.equal(wanted(body, ctx(), { ...options, contextWindowTokens: 0 }), false);
  assert.equal(optionsOf(null).enabled, false);
  assert.equal(optionsOf({ roundLimit: 90, overflowAt: 1 }).overflowAt, 90);
  for (const extra of [{ model: "other/model" }, { agent: "opencode" }, { protocol: "chat" }]) {
    const c = ctx(extra);
    const b = structuredClone(body);
    b.model = c.model;
    assert.equal(wanted(b, c, options), false);
  }
});

test("compaction requests are excluded by path, metadata, trigger, and prompt", () => {
  const cases = [
    [request(), ctx({ path: "/v1/responses/compact" })],
    [Object.assign(request(), { client_metadata: { "x-codex-turn-metadata": JSON.stringify({ request_kind: "compaction" }) } }), ctx()],
    [Object.assign(request(), { input: [{ type: "compaction_trigger" }] }), ctx()],
    [Object.assign(request(), { input: [{ role: "user", content: "You are performing a CONTEXT CHECKPOINT COMPACTION. Summarize." }] }), ctx()]
  ];
  for (const [body, c] of cases) assert.equal(compacting(body, c, options), true);
});

test("history counts assistant and tool replies, not user turns", () => {
  const body = request();
  body.input.push({ type: "reasoning" }, { type: "function_call" }, { type: "function_call_output" });
  body.input.push({ type: "message", role: "assistant", content: "done" });
  assert.equal(historyReplies(body), 2);
});

test("persistent reservations isolate windows and model scopes and serialize concurrency", async () => {
  const dir = await mkdtemp(join(tmpdir(), "novadesk-context-guard-"));
  const path = join(dir, "state.json");
  try {
    const body = request(0);
    const c = ctx();
    const rows = await Promise.all(Array.from({ length: 4 }, () => reserve(body, c, options, path)));
    assert.deepEqual(rows.map((row) => row.requests), [1, 2, 3, 4]);
    assert.equal(rows[2].trigger, true);
    assert.equal((await reserve(request(0, "window-2"), c, options, path)).requests, 1);
    const otherModel = ctx({ model: "group/other-model" });
    const otherBody = { ...request(), model: otherModel.model };
    assert.equal((await reserve(otherBody, otherModel, options, path)).requests, 1);
    const state = JSON.parse(await readFile(path, "utf8"));
    assert.equal(Object.keys(state.windows).length, 3);
    assert.equal(JSON.stringify(state).includes("continue"), false);
    assert.notEqual(windowIdentity(body, c), windowIdentity(request(0, "window-2"), c));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("request hook adds only a private handoff marker and skips compact requests", async () => {
  const root = await mkdtemp(join(tmpdir(), "novadesk-context-hook-"));
  const old = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = root;
  try {
    const body = request();
    assert.equal(await countRequest(body, ctx()), body);
    const mark = JSON.parse(body.client_metadata[MARKER]);
    assert.equal(mark.requests, 1);
    const compact = request();
    compact.client_metadata["x-codex-turn-metadata"] = JSON.stringify({ request_kind: "compaction" });
    assert.equal(await countRequest(compact, ctx()), undefined);
  } finally {
    if (old === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = old;
    await rm(root, { recursive: true, force: true });
  }
});

test("round threshold emits a configurable native compaction signal", () => {
  const c = ctx();
  const body = request();
  body.client_metadata[MARKER] = JSON.stringify({ requests: 3, trigger: true });
  assert.equal(onRequest(body, c), body);
  assert.equal(body.client_metadata[MARKER], undefined);
  const event = completed();
  assert.equal(onEvent(event, c), event);
  assert.equal(event.response.usage.total_tokens, 901);
  assert.equal(event.response.usage.input_tokens, 10);
  assert.equal(event.response.usage.x_novadesk_context_guard.actual_total_tokens, 12);
  assert.equal(compactionSignalTokens(options), 901);
});

test("stale windows may route through the configured rescue model until compaction", () => {
  const c = ctx();
  const body = request();
  body.client_metadata[MARKER] = JSON.stringify({ requests: 5, trigger: true });
  assert.equal(onRequest(body, c), body);
  assert.equal(body.model, "rescue/test-model");
  assert.equal(onEvent(completed(), c).response.usage.total_tokens, 901);
});

test("history fallback returns the rescue rewrite even without the request hook", () => {
  const c = ctx();
  const body = request(4);
  assert.equal(onRequest(body, c), body);
  assert.equal(body.model, options.overflowModel);
  assert.equal(onEvent(completed(), c).response.usage.total_tokens, 901);
});

test("invalid private markers are stripped before provider delivery", () => {
  for (const marker of ["invalid json", "null", '{"requests":-1}', { requests: 99 }]) {
    const c = ctx();
    const body = request();
    body.client_metadata[MARKER] = marker;
    assert.equal(onRequest(body, c), body);
    assert.equal(MARKER in body.client_metadata, false);
    assert.equal(c.state.contextGuard.requests, 1);
    assert.equal(onEvent(completed(), c), undefined);
  }
});

test("summary quotes are hidden only for routing and restored exactly before each provider", () => {
  const c = ctx();
  const preamble = options.summaryPreamble;
  const prompt = options.compactionPrompt;
  const originalText = `${preamble}\n\nSummary quotes: ${prompt} Continue.`;
  const body = request();
  body.input.push({ type: "message", role: "user", content: [{ type: "input_text", text: originalText }] });
  body.client_metadata[MARKER] = JSON.stringify({ requests: 2, trigger: false });
  const original = structuredClone(body);
  assert.equal(onRequest(body, c), body);
  assert.equal(body.model, "group/test-model");
  assert.equal(body.input.at(-1).content[0].text.includes(prompt), false);
  for (const provider of [{ id: "primary" }, { id: "fallback" }]) {
    const attempt = structuredClone(body);
    assert.equal(onProvider(attempt, { ...c, provider }), attempt);
    assert.deepEqual(attempt.input.at(-1).content, original.input.at(-1).content);
  }
  assert.equal(onEvent(completed(), c), undefined);
});

test("custom compaction instructions are masked and restored without keyword assumptions", () => {
  for (const prompt of ["Please summarize this conversation.", "总结当前会话。", "aba", "x"]) {
    const custom = { ...options, compactionPrompt: prompt };
    const c = ctx({ options: custom });
    const body = request();
    const original = `${custom.summaryPreamble}\nQuote: ${prompt} ${prompt}\nContinue.`;
    body.input.push({ role: "user", content: original });
    assert.equal(onRequest(body, c), body);
    assert.notEqual(body.input.at(-1).content, original);
    assert.equal(body.input.at(-1).content.includes(prompt), false);
    assert.equal(onProvider(body, c), body);
    assert.equal(body.input.at(-1).content, original);

    const compact = { ...request(), input: [{ role: "user", content: `${prompt} More instructions.` }] };
    assert.equal(compacting(compact, c, custom), true);
    const before = structuredClone(compact);
    assert.equal(onRequest(compact, c), undefined);
    assert.deepEqual(compact, before);
  }
});

test("quoted instructions outside summary messages are preserved", () => {
  const c = ctx();
  const body = request();
  body.input.push({ role: "user", content: `Explain the prompt: ${options.compactionPrompt}` });
  const original = structuredClone(body);
  assert.equal(onRequest(body, c), undefined);
  assert.deepEqual(body, original);
  assert.equal(onProvider(body, c), undefined);
});

test("a fresh window returns directly to the primary route after every compaction", async () => {
  const root = await mkdtemp(join(tmpdir(), "novadesk-context-cycles-"));
  const old = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = root;
  try {
    for (const window of ["first-window", "second-window"]) {
      for (let round = 1; round <= options.roundLimit; round++) {
        const c = ctx();
        const body = request(0, window);
        body.input.push({ role: "user", content: `${options.summaryPreamble}\nPrevious task mentioned ${options.compactionPrompt}` });
        await countRequest(body, c);
        onRequest(body, c);
        assert.equal(c.state.contextGuard.requests, round);
        assert.equal(body.model, "group/test-model");
        assert.equal(body.input.at(-1).content.includes(options.compactionPrompt), false);
        onProvider(body, c);
        assert.equal(body.input.at(-1).content.includes(options.compactionPrompt), true);
        assert.equal(Boolean(onEvent(completed(), c)), round === options.roundLimit);
      }
    }
    const c = ctx();
    const body = request(0, "third-window");
    await countRequest(body, c);
    onRequest(body, c);
    assert.equal(c.state.contextGuard.requests, 1);
    assert.equal(body.model, "group/test-model");
    assert.equal(onEvent(completed(), c), undefined);
  } finally {
    if (old === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = old;
    await rm(root, { recursive: true, force: true });
  }
});

test("real compaction and unrelated sources remain byte-for-byte unchanged", () => {
  for (const extra of [
    { model: "other/model" },
    { agent: "opencode" },
    { protocol: "chat" },
    { path: "/v1/responses/compact" }
  ]) {
    const c = ctx(extra);
    const body = request();
    body.model = c.model;
    if (extra.path) body.input.push({ role: "user", content: "You are performing a CONTEXT CHECKPOINT COMPACTION. Summarize." });
    const before = structuredClone(body);
    assert.equal(onRequest(body, c), undefined);
    assert.deepEqual(body, before);
    assert.equal(onProvider(body, c), undefined);
    assert.equal(onEvent(completed(), c), undefined);
  }
});

test("JSON response hook signals only successful completed responses with configured context", () => {
  const c = ctx({ status: 200 });
  const body = request();
  body.client_metadata[MARKER] = JSON.stringify({ requests: 3, trigger: true });
  onRequest(body, c);
  const response = completed().response;
  assert.equal(onResponse(response, c), response);
  assert.equal(response.usage.total_tokens, 901);
  assert.equal(onResponse(completed().response, { ...c, status: 400 }), undefined);
  const withoutContext = { ...c, options: { ...options, contextWindowTokens: 0 }, state: { contextGuard: { trigger: true } } };
  assert.equal(onResponse(completed().response, withoutContext), undefined);
});
