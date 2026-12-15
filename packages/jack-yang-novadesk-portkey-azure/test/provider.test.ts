import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeContext, type Api, type AssistantMessage, type Context, type Model, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import { decodeReasoning, encodeReasoning } from "../src/convert.ts";
import plugin, {
  accountFormOf, azureBaseUrl, CONFIG_PATH, createPortkeyStream, DEFAULT_SWITCHES, discoverGatewayModels, isChatModel, keyName, loadConfig,
  NOVADESK_PLUGINS_PATH, normalizeBaseUrl, readConfig, readNovaDeskOptions, toProviderModels, type PortkeyConfig,
} from "../index.ts";
import { completed, created, functionCall, message, reasoning, textEvents, usage, wireResponse, type ResponsesEvent } from "./wire.ts";

const MODELS = fileURLToPath(new URL("../models.json", import.meta.url));
const root = dirname(MODELS);
const noSettings = () => readConfig(join(tmpdir(), "portkey-azure-no-such-config.json"), MODELS);

// gpt-6.1-sol as the catalog has it: reasons from low to max, no off.
export const model: Model<Api> = {
  id: "gpt-6.1-sol", name: "GPT-6.1 Sol", provider: "portkey-azure", api: "portkey-azure-ai-sdk",
  baseUrl: "https://account-gateway.invalid/v1", reasoning: true, input: ["text", "image"],
  thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
  contextWindow: 1_050_000, maxTokens: 128_000,
  cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};
const context: Context = {
  systemPrompt: "You are helpful.",
  messages: [{ role: "user", content: "Hello", timestamp: 0 }],
  tools: [{ name: "lookup", description: "Look up a value", parameters: { type: "object", properties: { q: { type: "string" } } } }],
};

// The account as pi hands it to streamSimple: the resolved courier among the
// request headers.
const account = { "x-portkey-account-base-url": "https://portkey.example/v1" };
const RESPONSES_URL = "https://portkey.example/v1/v1/responses?api-version=preview";

async function ask(events: ResponsesEvent[] = textEvents(), ctx = context, extra: SimpleStreamOptions = {}, m = model) {
  const captured: { url?: string; init?: RequestInit; body?: any; response?: any; raw: unknown[] } = { raw: [] };
  const stream = createPortkeyStream({ "x-portkey-provider": "@azure-test", "x-portkey-config": "test-config" })(m, normalizeContext(ctx), {
    apiKey: "test-key", reasoning: "high", temperature: 0.2, headers: account,
    fetch: async (url, init) => {
      captured.url = String(url); captured.init = init; captured.body = JSON.parse(init?.body as string);
      return wireResponse(events);
    },
    onResponse: (response) => { captured.response = response; },
    onProviderStreamEvent: (data) => { captured.raw.push(data); },
    ...extra,
  });
  const seen = [];
  for await (const event of stream) seen.push(structuredClone(event));
  return { captured, seen, message: await stream.result() };
}

const replayOf = (turn: AssistantMessage): Context => ({
  ...context, messages: [...context.messages, turn, { role: "user", content: "Continue", timestamp: 1 }],
});

test("real Responses request: Azure's v1 API through the passthrough, Portkey's headers only", async () => {
  const { captured: c, seen, message: m } = await ask();
  assert.equal(m.stopReason, "stop", m.errorMessage ?? "");
  assert.deepEqual(m.content, [{ type: "text", text: "Hello 世界 🐦" }]);
  // {gateway}/v1 + Azure's /v1/responses, with the v1 API's version.
  assert.equal(c.url, RESPONSES_URL);
  const headers = new Headers(c.init?.headers);
  assert.equal(headers.get("x-portkey-api-key"), "test-key");
  assert.equal(headers.get("x-portkey-provider"), "@azure-test");
  assert.equal(headers.get("x-portkey-config"), "test-config");
  assert.equal(headers.get("x-portkey-debug"), "false");
  // No Azure credential of the SDK's own, and the courier stays home.
  assert.equal(headers.get("api-key"), null);
  assert.equal(headers.get("authorization"), null);
  assert.equal(headers.get("x-portkey-account-base-url"), null);
  // The deployment is the body's model; nothing is stored on Azure's side.
  assert.equal(c.body.model, "gpt-6.1-sol");
  assert.equal(c.body.store, false);
  assert.equal(c.body.stream, true);
  assert.deepEqual(c.body.input[0], { role: "developer", content: "You are helpful." });
  assert.deepEqual(c.body.input[1], { role: "user", content: [{ type: "input_text", text: "Hello" }] });
  assert.equal(c.body.tools[0].name, "lookup");
  assert.deepEqual(c.body.reasoning, { effort: "high", summary: "auto" });
  assert.deepEqual(c.body.include, ["reasoning.encrypted_content"]);
  assert.equal(c.body.temperature, undefined);
  assert.equal(c.body.prompt_cache_key, undefined);
  assert.equal(c.body.max_output_tokens, 128_000);
  assert.equal(c.response.status, 200);
  assert.ok(c.raw.length > 0);
  assert.deepEqual(seen.map((e) => e.type), ["start", "text_start", "text_delta", "text_delta", "text_end", "done"]);
  // Azure's input_tokens include the cached part; output includes reasoning.
  assert.deepEqual({ ...m.usage, cost: undefined }, { input: 8, output: 7, reasoning: 2, cacheRead: 3, cacheWrite: 0, totalTokens: 18, cost: undefined });
  assert.ok(Math.abs(m.usage.cost.total - (8 * 2 + 7 * 10 + 3 * 0.1) / 1_000_000) < 1e-12);
});

test("the base URL keeps the gateway's /v1 and adds Azure's own", () => {
  assert.equal(azureBaseUrl("https://api.portkey.ai/v1/"), "https://api.portkey.ai/v1/v1");
  assert.equal(normalizeBaseUrl(" https://gw.example/v1/ "), "https://gw.example/v1");
  assert.throws(() => normalizeBaseUrl("https://api.portkey.ai"), /must end in \/v1/);
  assert.throws(() => normalizeBaseUrl("api.portkey.ai/v1"), /http/);
});

test("reasoning efforts follow the model: none where it can be off, its lowest effort where not", async () => {
  const effort = async (level: SimpleStreamOptions["reasoning"], m: Model<Api>) => (await ask(textEvents(), context, { reasoning: level }, m)).captured.body.reasoning;
  // gpt-6.1-sol: no none or minimal (Azure refuses both), so off and minimal are low.
  assert.deepEqual(await effort(undefined, model), { effort: "low" });
  assert.deepEqual(await effort("minimal", model), { effort: "low", summary: "auto" });
  assert.deepEqual(await effort("max", model), { effort: "max", summary: "auto" });
  // gpt-6-luna: off is "none", and asks for no summary.
  const luna = { ...model, id: "gpt-6-luna", thinkingLevelMap: { ...model.thinkingLevelMap, off: "none" } };
  assert.deepEqual(await effort(undefined, luna), { effort: "none" });
  // gpt-5: no off, so its lowest, minimal; no xhigh, so high.
  const gpt5 = { ...model, id: "gpt-5", thinkingLevelMap: { off: null } };
  assert.deepEqual(await effort(undefined, gpt5), { effort: "minimal" });
  assert.deepEqual(await effort("xhigh", gpt5), { effort: "high", summary: "auto" });
  // A model that does not reason gets no reasoning, no encrypted reasoning,
  // and its temperature.
  const chat = (await ask(textEvents(), context, { reasoning: "high" }, { ...model, id: "gpt-5-chat", reasoning: false, thinkingLevelMap: undefined })).captured.body;
  assert.equal(chat.reasoning, undefined);
  assert.equal(chat.include, undefined);
  assert.equal(chat.temperature, 0.2);
  assert.equal(chat.store, false);
});

test("reasoning streams as one thinking block per item, signed with its encrypted content, and is replayed", async () => {
  const events = [...created(), ...reasoning(["First thought.", "Second thought."], "ZW5jLTE=", "rs_1", 0), ...message("Answer", "msg_1", 1), completed()];
  const { message: m, seen } = await ask(events);
  assert.equal(m.stopReason, "stop", m.errorMessage ?? "");
  const [thinking, text] = m.content as any[];
  assert.equal(thinking.type, "thinking");
  assert.equal(thinking.thinking, "First thought.\n\nSecond thought.");
  assert.deepEqual(decodeReasoning(thinking.thinkingSignature), { id: "rs_1", encrypted: "ZW5jLTE=" });
  assert.deepEqual(text, { type: "text", text: "Answer" });
  assert.equal(seen.filter((e) => e.type === "thinking_start").length, 1);
  assert.equal(seen.filter((e) => e.type === "thinking_end").length, 1);

  // Replayed to the same model: the reasoning item goes back whole.
  const replay = await ask(textEvents(), replayOf(m));
  assert.equal(replay.message.stopReason, "stop", replay.message.errorMessage ?? "");
  const items = replay.captured.body.input;
  const item = items.find((i: any) => i.type === "reasoning");
  assert.deepEqual(item, { type: "reasoning", id: "rs_1", encrypted_content: "ZW5jLTE=", summary: [{ type: "summary_text", text: "First thought.\n\nSecond thought." }] });
  assert.deepEqual(items.find((i: any) => i.role === "assistant"), { role: "assistant", content: "Answer" });
});

test("reasoning with no summary still carries its encrypted item to the next turn", async () => {
  const { message: m } = await ask([...created(), ...reasoning([], "ZW5jLTI=", "rs_2", 0), ...message("Hi", "msg_1", 1), completed()]);
  assert.equal(m.stopReason, "stop", m.errorMessage ?? "");
  const thinking = m.content[0] as any;
  assert.equal(thinking.thinking, "");
  assert.deepEqual(decodeReasoning(thinking.thinkingSignature), { id: "rs_2", encrypted: "ZW5jLTI=" });
  const replay = await ask(textEvents(), replayOf(m));
  assert.deepEqual(replay.captured.body.input.find((i: any) => i.type === "reasoning"), { type: "reasoning", id: "rs_2", encrypted_content: "ZW5jLTI=", summary: [] });
});

test("another model's reasoning is context: its item is dropped, its text kept", async () => {
  const foreign: AssistantMessage = {
    role: "assistant", api: model.api, provider: "other", model: "claude-x",
    content: [{ type: "thinking", thinking: "Foreign reasoning", thinkingSignature: encodeReasoning({ id: "rs_x", encrypted: "eA==" }) }, { type: "text", text: "Foreign answer" }],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "stop", timestamp: 0,
  };
  const { captured } = await ask(textEvents(), replayOf(foreign));
  const input = captured.body.input;
  assert.ok(!input.some((i: any) => i.type === "reasoning"));
  assert.ok(!JSON.stringify(input).includes("rs_x"));
  assert.ok(JSON.stringify(input).includes("Foreign reasoning"));
  // A signature from another protocol (an Anthropic one, say) is no item either.
  assert.equal(decodeReasoning("c2ln"), undefined);
});

test("tool calls, text/image tool results and user images round-trip", async () => {
  const { message: m, seen } = await ask([...created(), ...functionCall("lookup", '{"q":"世界"}', "call_1", "fc_1", 0), completed()]);
  assert.equal(m.stopReason, "toolUse", m.errorMessage ?? "");
  assert.deepEqual(m.content, [{ type: "toolCall", id: "call_1", name: "lookup", arguments: { q: "世界" } }]);
  assert.equal(seen.filter((e) => e.type === "toolcall_end").length, 1);
  const image = { type: "image" as const, data: "iVBORw0KGgo=", mimeType: "image/png" };
  for (const isError of [false, true]) {
    const replay = await ask(textEvents(), { ...context, messages: [
      { role: "user", content: [{ type: "text", text: "See this" }, image], timestamp: 0 }, m,
      { role: "toolResult", toolCallId: "call_1", toolName: "lookup", content: [{ type: "text", text: "result" }, image], isError, timestamp: 1 },
    ] });
    assert.equal(replay.message.stopReason, "stop", replay.message.errorMessage ?? "");
    const input = replay.captured.body.input;
    assert.ok(input[1].content.some((p: any) => p.type === "input_image" && p.image_url.startsWith("data:image/png;base64,")));
    assert.deepEqual(input.find((i: any) => i.type === "function_call"), { type: "function_call", call_id: "call_1", name: "lookup", arguments: '{"q":"世界"}' });
    const output = input.find((i: any) => i.type === "function_call_output");
    assert.equal(output.call_id, "call_1");
    assert.match(JSON.stringify(output.output), isError ? /Error: result/ : /result/);
    assert.match(JSON.stringify(output.output), /input_image/);
  }
});

test("parallel tool calls stream as separate blocks", async () => {
  const { message: m } = await ask([...created(), ...functionCall("lookup", '{"q":"a"}', "call_a", "fc_a", 0), ...functionCall("lookup", '{"q":"b"}', "call_b", "fc_b", 1), completed()]);
  assert.equal(m.stopReason, "toolUse", m.errorMessage ?? "");
  assert.deepEqual(m.content.map((c: any) => [c.id, c.arguments]), [["call_a", { q: "a" }], ["call_b", { q: "b" }]]);
});

test("length stops succeed; content filters, refusals and truncated streams fail", async () => {
  const cut = await ask([...created(), ...message("cut"), completed({ incomplete_details: { reason: "max_output_tokens" } }, "incomplete")]);
  assert.equal(cut.message.stopReason, "length", cut.message.errorMessage ?? "");
  const filtered = await ask([...created(), completed({ incomplete_details: { reason: "content_filter" } }, "incomplete")]);
  assert.equal(filtered.message.stopReason, "error");
  assert.match(filtered.message.errorMessage!, /^Response blocked by Azure OpenAI content filtering \(reason: content_filter\)/);
  const refusalEvents: ResponsesEvent[] = [
    ...created(),
    { type: "response.output_item.added", output_index: 0, item: { id: "msg_r", type: "message", status: "in_progress", role: "assistant", content: [] } },
    { type: "response.refusal.delta", item_id: "msg_r", output_index: 0, content_index: 0, delta: "I can't help with that." },
    { type: "response.refusal.done", item_id: "msg_r", output_index: 0, content_index: 0, refusal: "I can't help with that." },
    { type: "response.output_item.done", output_index: 0, item: { id: "msg_r", type: "message", status: "completed", role: "assistant", content: [{ type: "refusal", refusal: "I can't help with that." }] } },
    completed(),
  ];
  const refused = await ask(refusalEvents);
  assert.equal(refused.message.stopReason, "error");
  assert.match(refused.message.errorMessage!, /^The model declined to answer: I can't help with that/);
  const truncated = await ask(textEvents().slice(0, 5));
  assert.equal(truncated.message.stopReason, "error");
  assert.match(truncated.message.errorMessage!, /ended (before completion|with an incomplete content block)/);
});

test("an error the API sends inside the stream is named", async () => {
  const { message: m } = await ask([...created(), { type: "error", sequence_number: 9, code: "server_error", message: "The server had an error.", param: null }]);
  assert.equal(m.stopReason, "error");
  assert.match(m.errorMessage!, /The server had an error/);
});

test("payload replacement, tool-choice none and observer errors", async () => {
  const { captured, message: m } = await ask(textEvents(), context, {
    toolChoice: "none", reasoning: undefined,
    onPayload: (body) => ({ ...body as object, custom: "modified" }),
    onProviderStreamEvent: () => { throw Error("observer failed"); },
  });
  assert.equal(m.stopReason, "stop", m.errorMessage ?? "");
  assert.equal(captured.body.custom, "modified");
  assert.equal(captured.body.tool_choice, "none");
});

test("a failure names the gateway's trace and says why it was refused", async () => {
  const refused = async (status: number, body: unknown, headers: Record<string, string> = {}) => {
    const { message: m } = await ask([], context, {
      fetch: async () => new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status, headers: { "content-type": "application/json", "x-portkey-trace-id": "trace-abc-123", "retry-after": "0", ...headers },
      }),
    });
    return m.errorMessage ?? "";
  };
  // Portkey's own refusal: its words, its code, and the trace to find it by.
  const portkey = await refused(403, { message: "Portkey Error: Forbidden!. Error Code: 033", error: { code: "033" } });
  assert.match(portkey, /^Portkey refused the request \(HTTP 403\)/);
  assert.match(portkey, /Error Code: 033/);
  assert.match(portkey, /Portkey trace id: trace-abc-123/);
  assert.match(await refused(412, { message: "Budget exhausted" }), /a budget is exhausted \(HTTP 412\)/);
  // A deployment the resource does not have, as Azure answers it.
  const missing = await refused(404, { error: { type: "invalid_request_error", code: "DeploymentNotFound", message: "The API deployment for this resource does not exist." } });
  assert.match(missing, /^Azure OpenAI has no deployment of this name/);
  assert.match(missing, /deploy it in Azure and add it to the provider/);
  // Azure's content filter on the prompt, with the resource name kept out.
  const filter = await refused(400, { error: { code: "content_filter", message: "The response was filtered due to the prompt triggering Azure OpenAI's content management policy at my-org-east.openai.azure.com." } });
  assert.match(filter, /content filter blocked the request/);
  assert.doesNotMatch(filter, /my-org-east/);
  // The v1 API refusing a dated version.
  assert.match(await refused(400, { error: { code: "BadRequest", message: "API version not supported" } }), /v1 API with api-version=preview/);
  // An unsupported effort keeps the API's own words, which name the efforts.
  const effort = await refused(400, { error: { message: "Unsupported value: 'none' is not supported with the 'gpt-6.1-sol-2026-09-29' model. Supported values are: 'low', 'medium', 'high', 'xhigh', and 'max'.", type: "invalid_request_error", param: "reasoning.effort", code: "unsupported_value" } });
  assert.match(effort, /Supported values are: 'low'/);
  assert.doesNotMatch(effort, /Portkey refused/);
  // Throttling is not a refusal: it keeps the SDK's wording, with the trace.
  const throttled = await refused(429, { error: { code: "429", message: "Rate limit is exceeded." } });
  assert.doesNotMatch(throttled, /refused/);
  assert.match(throttled, /Rate limit is exceeded/);
  assert.match(throttled, /Portkey trace id: trace-abc-123/);
  // A failure the gateway does not own keeps the SDK's own account.
  const down = await refused(502, "<html><body>502 Bad Gateway</body></html>");
  assert.doesNotMatch(down, /scopes|refused/);
  assert.match(down, /HTTP 502/);
  assert.doesNotMatch(await refused(500, "boom", { "x-portkey-trace-id": "" }), /trace id/);
  // An organization's Block Inline Configs, with the body Portkey documents.
  const blocked = (code: string, field: string) => ({
    status: "failure",
    error: { code, message: `Inline ${field} is not allowed when saved-only mode is enabled.`, field },
    message: `Inline ${field} is not allowed when saved-only mode is enabled.`,
  });
  const provider = await refused(400, blocked("inline_provider_blocked", "x-portkey-provider"));
  assert.match(provider, /^Portkey refused the request: inline_provider_blocked \(HTTP 400\)/);
  assert.match(provider, /@your-provider/);
  assert.match(await refused(400, blocked("inline_config_blocked", "x-portkey-config")), /configId/);
  // A guardrail: one that refuses DO NOT TRACK is told to turn logging on.
  assert.match(await refused(446, { error: { message: "Header Check failed: x-portkey-debug matched false" } }), /turn the log switch on/);
  assert.match(await refused(446, { error: { message: "PII detected" } }), /organization's policy/);
});

test("a request without a key or an account gateway is refused before anything is sent", async () => {
  let sent = false;
  const fetch = async () => { sent = true; return wireResponse(); };
  assert.match((await ask([], context, { apiKey: undefined, fetch })).message.errorMessage!, /no account is signed in/);
  const m = await createPortkeyStream({})(model, normalizeContext(context), { apiKey: "pk-keep-me-home", headers: {}, fetch }).result();
  assert.equal(m.stopReason, "error");
  assert.match(m.errorMessage!, /carries no gateway/);
  assert.equal(sent, false);
});

test("template headers resolve against the account env, and the courier never leaves", async () => {
  const seen: Array<{ url: string; headers: Headers }> = [];
  const config = noSettings();
  const send = (env?: Record<string, string>) => createPortkeyStream({ ...config.headers, "x-portkey-config": "fixed" })(model, normalizeContext(context), {
    apiKey: "k",
    env: { PORTKEY_BASE_URL: "https://env.example/v1", ...env },
    fetch: async (url: any, init: any) => { seen.push({ url: String(url), headers: new Headers(init?.headers) }); return wireResponse(); },
  }).result();
  assert.equal((await send({ PORTKEY_PROVIDER: "@azure-env" })).stopReason, "stop");
  assert.equal((await send()).stopReason, "stop");
  assert.equal(seen[0].url, "https://env.example/v1/v1/responses?api-version=preview");
  assert.equal(seen[0].headers.get("x-portkey-provider"), "@azure-env");
  assert.equal(seen[0].headers.get("x-portkey-config"), "fixed");
  assert.equal(seen[1].headers.get("x-portkey-provider"), null);
  for (const { headers } of seen) for (const [name] of headers) assert.ok(!name.startsWith("x-portkey-account-"), name);
});

// ---- the plugin, its catalog and its config ----------------------------------------

test("the plugin registers its provider, models and sign-in", () => {
  let registered: any;
  plugin({ registerProvider: (id: string, options: unknown) => { registered = { id, options }; } } as any);
  assert.equal(registered.id, "portkey-azure");
  const catalog = JSON.parse(readFileSync(MODELS, "utf8"));
  assert.equal(registered.options.models.length, catalog.length);
  const sol = registered.options.models.find((m: any) => m.id === "gpt-6.1-sol");
  assert.equal(sol.name, "GPT-6.1 Sol");
  assert.equal(sol.contextWindow, 1_050_000);
  assert.equal(sol.thinkingLevelMap.off, null);
  assert.equal(typeof registered.options.refreshModels, "function");
  assert.equal(typeof registered.options.oauth.login, "function");
  assert.match(registered.options.baseUrl, /\.invalid\//);
});

test("bare ids take defaults by model family", () => {
  const [six, five4, five, chat, other] = toProviderModels([{ id: "gpt-6.9-nova" }, { id: "gpt-5.4-x" }, { id: "gpt-5-codex" }, { id: "gpt-5-chat" }, { id: "my-deployment" }], {}) as any[];
  assert.equal(six.reasoning, true);
  assert.deepEqual(six.thinkingLevelMap, { off: null, minimal: null, xhigh: "xhigh", max: "max" });
  assert.equal(six.contextWindow, 1_050_000);
  assert.equal(five4.thinkingLevelMap.xhigh, "xhigh");
  assert.equal(five.contextWindow, 400_000);
  assert.equal(five.thinkingLevelMap.xhigh, undefined);
  assert.equal(chat.reasoning, false);
  assert.equal(other.reasoning, false);
});

// A form sign-in's credential: the key plus the account's routing.
const formCredential = {
  type: "oauth", access: "pk-test", refresh: "pk-test", expires: 4_102_444_800_000,
  env: { PORTKEY_BASE_URL: "https://portkey.example/v1", PORTKEY_PROVIDER: "@azure-test" },
};
const discoveryContext = (overrides: Record<string, unknown> = {}) => ({
  credential: formCredential, baseUrl: "https://ignored.example/v1", allowNetwork: true, signal: new AbortController().signal, ...overrides,
});

test("model discovery lists the provider's chat deployments", async () => {
  const config = noSettings();
  let sent: { url: string; init: RequestInit } | undefined;
  // Portkey's integrated list for an Azure provider: its deployments by alias.
  const entry = (slug: string) => ({ id: `@azure-test/${slug}`, slug, canonical_slug: slug, object: "model" });
  const send = async (url: any, init: any) => {
    sent = { url: String(url), init };
    return new Response(JSON.stringify({ object: "list", data: [
      "gpt-6.1-sol", "gpt-5-chat", "gpt-5.2-codex", "gpt-realtime-2.1-mini", "sora", "text-embedding-3-small",
    ].map(entry) }), { status: 200 });
  };
  const models = await discoverGatewayModels(config, discoveryContext() as any, send as any);
  assert.deepEqual(models.map((m: any) => m.id), ["gpt-6.1-sol", "gpt-5-chat", "gpt-5.2-codex"]);
  assert.equal((models[0] as any).name, "GPT-6.1 Sol");
  assert.equal((models[0] as any).cost.input, 2);
  assert.equal((models[1] as any).reasoning, false);
  assert.equal((models[2] as any).reasoning, true);
  assert.equal(sent!.url, "https://portkey.example/v1/models");
  const headers = new Headers(sent!.init.headers);
  assert.equal(headers.get("x-portkey-fetch-integrated-models"), "true");
  assert.equal(headers.get("x-portkey-api-key"), "pk-test");
  assert.equal(headers.get("authorization"), null);
  assert.equal(headers.get("x-portkey-provider"), "@azure-test");
  for (const [name] of headers) assert.ok(!name.startsWith("x-portkey-account-"), name);
});

test("which deployments can hold a conversation", () => {
  for (const id of ["gpt-6.1-sol", "gpt-6-luna", "gpt-5-chat", "gpt-5.2-codex", "gpt-5-nano", "o4-mini"]) assert.ok(isChatModel(id), id);
  for (const id of ["text-embedding-3-small", "gpt-realtime-2.1-mini", "sora", "gpt-image-1", "dall-e-3", "whisper", "gpt-4o-mini-tts", "gpt-4o-transcribe", "gpt-audio"]) assert.ok(!isChatModel(id), id);
});

test("model discovery fails closed and keeps the catalog", async () => {
  const config = noSettings();
  const offline = await discoverGatewayModels(config, discoveryContext({ allowNetwork: false }) as any, async () => { throw new Error("must not be called"); });
  assert.equal(offline.length, config.models.length);
  const quiet: string[] = [];
  assert.equal((await discoverGatewayModels(config, discoveryContext() as any, async () => new Response("no", { status: 404 }), (m) => quiet.push(m))).length, config.models.length);
  assert.deepEqual(quiet, []);
  await assert.rejects(() => discoverGatewayModels(config, discoveryContext() as any, async () => new Response("boom", { status: 500 })), /answered 500/);
  for (const credential of [{ type: "oauth" }, { type: "api_key", key: "pk-old" }, { ...formCredential, env: { PORTKEY_BASE_URL: "https://x/v1" } }]) {
    await assert.rejects(
      () => discoverGatewayModels(config, discoveryContext({ credential }) as any, async () => { throw new Error("must not be called"); }),
      /carries no gateway/,
    );
  }
});

test("a refused model list keeps the catalog and says why", async () => {
  const config = noSettings();
  const refused = async (response: Response) => {
    const logged: string[] = [];
    const models = await discoverGatewayModels(config, discoveryContext() as any, async () => response, (m) => logged.push(m));
    assert.equal(models.length, config.models.length);
    assert.equal(logged.length, 1);
    return logged[0];
  };
  const portkey = await refused(new Response(JSON.stringify({ status: "failure", message: "Portkey Error: Forbidden!. Error Code: 033", error: { message: "Portkey Error: Forbidden!. Error Code: 033", code: "033" } }), { status: 403 }));
  assert.match(portkey, /^portkey-azure: Portkey refused the request \(HTTP 403\)/);
  assert.match(portkey, /completions\.write/);
  assert.equal(portkey.match(/Error Code: 033/g)?.length, 1);
  assert.match(await refused(new Response(JSON.stringify({ data: [] }), { status: 200 })), /HTTP 200/);
  assert.match(await refused(new Response(JSON.stringify({ data: [{ slug: "text-embedding-3-small" }] }), { status: 200 })), /no chat deployment/);
  const policy = await refused(new Response(JSON.stringify({ status: "failure", error: { code: "inline_provider_blocked", message: "no" } }), { status: 400 }));
  assert.match(policy, /inline_provider_blocked/);
  assert.doesNotMatch(policy, /Chat (is|may be) unaffected/);
});

test("the sign-in form asks its four fields and stores the account's routing", async () => {
  let registered: any;
  plugin({ registerProvider: (_id: string, options: unknown) => { registered = options; } } as any);
  const fields = {
    base: "Portkey gateway base URL",
    slug: "Portkey provider slug (x-portkey-provider)",
    key: "Portkey API key",
    name: "Account name (optional, leave empty to use part of the key)",
  };
  const signIn = async (answers: Record<string, string>) => {
    const asked: Array<{ message: string; placeholder?: string }> = [];
    let announcedUrl: string | undefined;
    const credentials = await registered.oauth.login({
      onPrompt: async (prompt: { message: string; placeholder?: string }) => { asked.push(prompt); return answers[prompt.message] ?? ""; },
      onAuth: (info: { url?: string }) => { announcedUrl = info.url; },
      onProgress: () => {}, onDeviceCode: () => {}, onSelect: async () => undefined,
    });
    return { credentials, asked, announcedUrl };
  };
  const first = await signIn({ [fields.base]: "https://gw.form.example/v1/", [fields.slug]: "@azure-form", [fields.key]: "pk-form-a" });
  assert.deepEqual(first.asked, [
    { message: fields.base, placeholder: "https://api.portkey.ai/v1" },
    { message: fields.slug, placeholder: "@your-azure-provider" },
    { message: fields.key, placeholder: "pk-…" },
    { message: fields.name, placeholder: "API key pk-f…rm-a" },
  ]);
  assert.equal(first.announcedUrl, undefined);
  assert.equal(registered.oauth.getApiKey(first.credentials), "pk-form-a");
  assert.deepEqual(first.credentials.env, { PORTKEY_BASE_URL: "https://gw.form.example/v1", PORTKEY_PROVIDER: "@azure-form" });
  assert.equal(first.credentials.accountId, "API key pk-f…rm-a");
  assert.ok(first.credentials.expires > Date.now() + 3650 * 24 * 3600 * 1000);
  assert.deepEqual(accountFormOf(first.credentials), { baseUrl: "https://gw.form.example/v1", provider: "@azure-form", apiKey: "pk-form-a", name: "API key pk-f…rm-a" });

  const second = await signIn({ [fields.slug]: "@a", [fields.key]: "pk-b", [fields.name]: "  Team B  " });
  assert.equal(second.credentials.accountId, "Team B");
  assert.equal(second.credentials.env.PORTKEY_BASE_URL, "https://api.portkey.ai/v1");

  await assert.rejects(() => signIn({ [fields.key]: "pk" }), /provider slug is required.*@your-azure-provider/);
  await assert.rejects(() => signIn({ [fields.slug]: "@a" }), /API key is required/);
  await assert.rejects(() => signIn({ [fields.base]: "https://api.portkey.ai", [fields.slug]: "@a", [fields.key]: "pk" }), /must end in \/v1/);
});

test("config validation covers headers, models, switches and secret fields", () => {
  const temp = mkdtempSync(join(tmpdir(), "portkey-azure-config-"));
  try {
    const path = join(temp, "config.json");
    const models = join(temp, "models.json");
    const read = (config: unknown, modelsList: unknown = ["gpt-1"]) => {
      writeFileSync(models, JSON.stringify(modelsList));
      writeFileSync(path, JSON.stringify(config));
      return readConfig(path, models);
    };
    assert.deepEqual(read({}).headers, { "x-portkey-provider": "$PORTKEY_PROVIDER", "x-portkey-account-base-url": "$PORTKEY_BASE_URL" });
    assert.throws(() => read({}, []), /non-empty array/);
    assert.throws(() => read({ configId: [] }), /configId must be a string/);
    assert.equal(read({}).log, false);
    assert.equal(read({ log: true }).log, true);
    for (const log of ["false", 0, null]) assert.throws(() => read({ log }), /log must be true or false/);
    assert.equal(read({}).retry, 2);
    for (const retry of [-1, 6, 1.5, "3", null]) assert.throws(() => read({ retry }), /retry must be a whole number from 0 to 5/);
    assert.throws(() => read({ headers: [] }), /headers must be an object/);
    assert.throws(() => read({ headers: { "x-ok": 1 } }), /must be a string/);
    for (const field of ["apiKey", "api_key", "authToken", "virtualKey", "credentials"]) assert.throws(() => read({ [field]: "s" }), /secret/);
    for (const header of ["Authorization", "api-key", "x-portkey-api-key"]) assert.throws(() => read({ headers: { [header]: "s" } }), /secret/);
    assert.equal(read({ configId: "pc-1" }).headers["x-portkey-config"], "pc-1");
    const extra = read({ models: ["gpt-hidden-1", { id: "gpt-1", name: "Renamed" }] }, ["gpt-1", "gpt-2"]);
    assert.deepEqual(extra.models.map((m) => m.id), ["gpt-2", "gpt-hidden-1", "gpt-1"]);
    assert.equal(extra.models.find((m) => m.id === "gpt-1")?.name, "Renamed");
    for (const [entry, error] of [
      [{ id: "g", contextwindow: 1 }, /unknown field contextwindow/],
      [{ id: "g", maxTokens: 0 }, /maxTokens must be a whole number/],
      [{ id: "g", input: ["text", "audio"] }, /input must be a list/],
      [{ id: "g", cost: { inptu: 1 } }, /unknown cost field inptu/],
      [{ id: "g", thinkingLevelMap: { ultra: "high" } }, /not a thinking level/],
    ] as const) assert.throws(() => read({ models: [entry] }), error as RegExp);
    assert.ok(noSettings().models.length > 0);
  } finally { rmSync(temp, { recursive: true }); }
});

test("a failure that may pass is sent again on the same account, and the last reply reaches novadesk", async () => {
  let calls = 0;
  let response: any;
  const stream = createPortkeyStream({}, DEFAULT_SWITCHES)(model, normalizeContext(context), {
    apiKey: "k", headers: account,
    fetch: async () => {
      calls++;
      return calls < 3
        ? new Response(JSON.stringify({ error: { code: "429", message: "Rate limit is exceeded. Try again in 1 seconds." } }), { status: 429, headers: { "content-type": "application/json", "retry-after": "0" } })
        : wireResponse();
    },
    onResponse: (r) => { response = r; },
  });
  const message = await stream.result();
  assert.equal(message.stopReason, "stop", message.errorMessage ?? "");
  assert.equal(calls, 3);
  assert.equal(response.status, 200);
});

test("only a failure that may pass is retried, and only for as long as it may", async () => {
  const count = async (reply: () => Response, switches: Partial<Pick<PortkeyConfig, "retry">> = {}) => {
    let calls = 0;
    const stream = createPortkeyStream({}, { ...DEFAULT_SWITCHES, ...switches })(model, normalizeContext(context), {
      apiKey: "k", headers: account,
      fetch: async () => { calls++; return reply(); },
    });
    await stream.result();
    return calls;
  };
  const status = (code: number, headers: Record<string, string> = {}) => () =>
    new Response(JSON.stringify({ error: { code, message: "no" } }), { status: code, headers: { "content-type": "application/json", "retry-after": "0", ...headers } });
  for (const code of [429, 408, 500, 502, 503, 504]) assert.equal(await count(status(code)), 3, `HTTP ${code}`);
  for (const code of [400, 401, 403, 404, 412, 446]) assert.equal(await count(status(code)), 1, `HTTP ${code}`);
  assert.equal(await count(status(429), { retry: 0 }), 1);
  assert.equal(await count(status(429), { retry: 5 }), 6);
  assert.equal(await count(status(429, { "retry-after": "60" })), 1);
  assert.equal(await count(status(429, { "retry-after-ms": "120000" })), 1);
});

test("the waits between tries follow Retry-After, else back off from a second, and an abort ends them", async () => {
  const waits: number[] = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => { if (ms && ms >= 500) waits.push(ms); return realSetTimeout(fn, 0); }) as typeof setTimeout;
  try {
    const run = async (headers: Record<string, string>, retry = 3) => {
      waits.length = 0;
      const stream = createPortkeyStream({}, { ...DEFAULT_SWITCHES, retry })(model, normalizeContext(context), {
        apiKey: "k", headers: account,
        fetch: async () => new Response("{}", { status: 503, headers }),
      });
      await stream.result();
      return [...waits];
    };
    assert.deepEqual(await run({}), [1000, 2000, 4000]);
    assert.deepEqual(await run({ "retry-after": "3" }, 2), [3000, 3000]);
    assert.deepEqual(await run({ "retry-after-ms": "1500" }, 2), [1500, 1500]);
    assert.deepEqual(await run({ "retry-after": "25" }), [25000, 25000]);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  const abort = new AbortController();
  let calls = 0;
  const started = Date.now();
  const message = await createPortkeyStream({}, DEFAULT_SWITCHES)(model, normalizeContext(context), {
    apiKey: "k", headers: account, signal: abort.signal,
    fetch: async () => { calls++; realSetTimeout(() => abort.abort(), 20); return new Response("{}", { status: 503, headers: { "retry-after": "30" } }); },
  }).result();
  assert.equal(message.stopReason, "aborted");
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 5000, "the 30s wait was not waited out");
});

test("a timeout is reported as one, and an abort as an abort", async () => {
  const hang = async (_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal!;
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const timed = await ask([], context, { timeoutMs: 20, fetch: hang as typeof fetch });
  assert.equal(timed.message.stopReason, "error");
  assert.match(timed.message.errorMessage!, /timed out after 20 ms/);
  const abort = new AbortController();
  const pending = ask([], context, { signal: abort.signal, fetch: hang as typeof fetch });
  abort.abort();
  assert.equal((await pending).message.stopReason, "aborted");
});

test("the switches reach the gateway as headers, and a header set by hand wins", async () => {
  const capture = async (headers: Record<string, string>, switches: Partial<Pick<PortkeyConfig, "log" | "retry">> = {}) => {
    const seen = new Headers();
    const stream = createPortkeyStream(headers, { ...DEFAULT_SWITCHES, ...switches })(model, normalizeContext(context), {
      apiKey: "k", headers: account,
      fetch: async (_url, init) => { for (const [k, v] of new Headers(init?.headers)) seen.append(k, v); return wireResponse(); },
    });
    assert.equal((await stream.result()).stopReason, "stop");
    return seen;
  };
  assert.equal((await capture({})).get("x-portkey-debug"), "false");
  assert.equal((await capture({}, { log: true })).get("x-portkey-debug"), null);
  assert.equal((await capture({ "x-portkey-debug": "true" })).get("x-portkey-debug"), "true");
  assert.equal((await capture({ "X-Portkey-Debug": "false" }, { log: true })).get("x-portkey-debug"), "false");
  for (const retry of [0, 2, 5]) assert.equal((await capture({}, { retry })).get("x-portkey-config"), null, `retry ${retry}`);
  assert.equal((await capture({ "x-portkey-config": "pc-saved" }, { retry: 3 })).get("x-portkey-config"), "pc-saved");
});

test("derived account names tell keys apart without showing them", () => {
  assert.notEqual(keyName("Abcd1234567890xyzAAAA"), keyName("Abcd1234567890xyzBBBB"));
  assert.equal(keyName("Abcd1234567890xyzAAAA"), "API key Abcd…AAAA");
  assert.equal(keyName("short"), "API key");
});

test("a broken config falls back to the catalog and says why", () => {
  const temp = mkdtempSync(join(tmpdir(), "portkey-azure-broken-"));
  try {
    const path = join(temp, "config.json");
    const logged: string[] = [];
    writeFileSync(path, "{ not json");
    const config = loadConfig(path, MODELS, (m) => logged.push(m));
    assert.equal(config.models.length, noSettings().models.length);
    assert.equal(config.log, false);
    assert.match(logged[0], /ignoring .*config\.json, using the built-in catalog only: Unable to read/);
    writeFileSync(path, JSON.stringify({ models: ["gpt-x"] }));
    assert.equal(loadConfig(path, MODELS, (m) => logged.push(m)).models.at(-1)!.id, "gpt-x");
    assert.equal(logged.length, 1);
  } finally { rmSync(temp, { recursive: true }); }
});

test("the config lives in novadesk's folder, and tests stay off the user's own", () => {
  assert.equal(CONFIG_PATH, process.env.PORTKEY_AZURE_CONFIG);
  assert.equal(NOVADESK_PLUGINS_PATH(), process.env.PORTKEY_AZURE_PLUGINS);
});

test("the options novadesk's editor opens on are the defaults the code falls back to", () => {
  const { novadesk } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { novadesk: { options?: Record<string, unknown> } };
  assert.deepEqual(novadesk.options, DEFAULT_SWITCHES);
});

test("novadesk's plugin options sit over the config file, found however the plugin was added", () => {
  const temp = mkdtempSync(join(tmpdir(), "portkey-azure-novadesk-"));
  try {
    const configPath = join(temp, "config.json");
    const plugins = join(temp, "plugins.json");
    const name = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name as string;
    const switches = (config: PortkeyConfig) => ({ log: config.log, retry: config.retry });
    const load = (logged: string[] = []) => loadConfig(configPath, MODELS, (m) => logged.push(m), readNovaDeskOptions(plugins, name, (m) => logged.push(m), root));
    const writeOptions = (options: unknown, spec: unknown = name) => writeFileSync(plugins, JSON.stringify({ plugins: [{ spec, options }] }));

    writeFileSync(configPath, "{}");
    assert.deepEqual(switches(load()), DEFAULT_SWITCHES);
    writeFileSync(configPath, JSON.stringify({ log: true, retry: 1 }));
    assert.deepEqual(switches(load()), { log: true, retry: 1 });
    // novadesk saves the spec as added, with its version or tag on.
    for (const spec of [name, `${name}@latest`, `${name}@0.1.0`, root, `file://${root}`]) {
      writeOptions({ log: false, retry: 4 }, spec);
      assert.deepEqual(switches(load()), { log: false, retry: 4 }, spec);
    }
    writeOptions({ log: false }, `${name}-fork@latest`);
    assert.deepEqual(switches(load()), { log: true, retry: 1 });
    // A git spec: by the package bun installed it as.
    mkdirSync(join(temp, "plugins"));
    writeFileSync(join(temp, "plugins", "package.json"), JSON.stringify({ dependencies: { [name]: "github:yangwudong/novadesk-portkey-azure#v0.1.0" } }));
    writeOptions({ retry: 0 }, "github:yangwudong/novadesk-portkey-azure#v0.1.0");
    assert.equal(load().retry, 0);
    // A mistyped switch is refused rather than dropped in silence.
    writeOptions({ logs: false });
    const warned: string[] = [];
    assert.deepEqual(switches(load(warned)), { log: true, retry: 1 });
    assert.match(warned.at(-1)!, /unknown field logs \(known: log, retry\)/);
    writeFileSync(plugins, "{ not json");
    assert.match((load(warned), warned.at(-1)!), /ignoring novadesk's plugin options/);
  } finally { rmSync(temp, { recursive: true }); }
});

test("models from the config file are kept, whatever the provider lists", async () => {
  const temp = mkdtempSync(join(tmpdir(), "portkey-azure-keep-"));
  try {
    const path = join(temp, "config.json");
    writeFileSync(path, JSON.stringify({ models: ["gpt-hidden-1"] }));
    const config = readConfig(path, MODELS);
    const models = await discoverGatewayModels(config, discoveryContext() as any, async () => new Response(JSON.stringify({ data: [{ slug: "gpt-6.1-sol" }] })));
    assert.deepEqual(models.map((m: any) => m.id), ["gpt-6.1-sol", "gpt-hidden-1"]);
  } finally { rmSync(temp, { recursive: true }); }
});
