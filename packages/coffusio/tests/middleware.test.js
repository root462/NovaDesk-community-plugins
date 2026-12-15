import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../src/middleware.js";
import { latestUser, normalizeRouteText, routeIntent, userTurnTexts } from "../src/router.js";
import { COLDCOFFEE_ROUTE_CATALOG } from "../src/packs/coldcoffee-routes.js";
import { PARENTS } from "../src/packs/skills.js";
import { normalizeOptions } from "../src/config.js";

function chatContext(options) {
  return { protocol: "chat", model: "test-model", agent: "test-agent", options: options || {} };
}

function findSystemText(body) {
  const message = body.messages.find(function (item) { return item.role === "system" && String(item.content).includes("COFFUSIO:BEGIN"); });
  return message && message.content;
}

test("OpenAI Chat Completions appends a system message and preserves tools, multimodal history and parameters", function () {
  const request = {
    model: "test-model",
    messages: [
      { role: "system", content: "existing system rule" },
      { role: "user", content: [{ type: "text", text: "Implement a feature and add a unit test" }, { type: "image_url", image_url: { url: "data:image/png;base64,opaque" } }] }
    ],
    tools: [{ type: "function", function: { name: "f" } }],
    temperature: 0.2,
    stream: true
  };
  const before = structuredClone(request);
  const result = onRequest(request, chatContext());
  assert.ok(result);
  assert.deepEqual(request, before, "middleware does not mutate its input object");
  assert.equal(result.messages.length, 3);
  assert.equal(result.messages[0].content, "existing system rule");
  assert.equal(result.messages[1].role, "system");
  assert.match(findSystemText(result), /implement|Implementation/i);
  assert.deepEqual(result.tools, before.tools);
  assert.equal(result.temperature, before.temperature);
  assert.equal(result.stream, true);
  assert.deepEqual(result.messages[2], before.messages[1]);
});

test("Responses API appends instructions and leaves input items and generation parameters untouched", function () {
  const request = {
    model: "test-model",
    instructions: "keep this existing instruction",
    input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Compare DNS and TLS failure modes" }, { type: "input_image", image_url: "opaque" }] }],
    tools: [{ type: "web_search_preview" }],
    temperature: 0.4,
    max_output_tokens: 1200
  };
  const before = structuredClone(request);
  const result = onRequest(request, { protocol: "responses", options: {} });
  assert.ok(result);
  assert.ok(result.instructions.startsWith(before.instructions + "\n\n"));
  assert.deepEqual(result.input, before.input);
  assert.deepEqual(result.tools, before.tools);
  assert.equal(result.temperature, before.temperature);
  assert.equal(result.max_output_tokens, before.max_output_tokens);
});

test("Anthropic Messages appends a text block without replacing system blocks or multimodal messages", function () {
  const request = {
    model: "claude-test",
    system: [{ type: "text", text: "keep existing Anthropic system text" }],
    messages: [{ role: "user", content: [{ type: "text", text: "Review this API security design" }, { type: "image", source: { type: "base64", data: "opaque" } }] }],
    tools: [{ name: "lookup", input_schema: { type: "object" } }],
    thinking: { type: "enabled", budget_tokens: 1000 }
  };
  const before = structuredClone(request);
  const result = onRequest(request, { protocol: "anthropic", options: {} });
  assert.ok(result);
  assert.equal(result.system.length, 2);
  assert.deepEqual(result.system[0], before.system[0]);
  assert.match(result.system[1].text, /COFFUSIO:BEGIN/);
  assert.deepEqual(result.messages, before.messages);
  assert.deepEqual(result.tools, before.tools);
  assert.deepEqual(result.thinking, before.thinking);
});

test("Gemini appends to systemInstruction.parts and preserves contents, tools and generationConfig", function () {
  const request = {
    contents: [{ role: "user", parts: [{ text: "Debug this network DNS failure" }, { inlineData: { data: "opaque" } }] }],
    systemInstruction: { role: "system", parts: [{ text: "existing Gemini system text" }] },
    tools: [{ functionDeclarations: [{ name: "f" }] }],
    generationConfig: { temperature: 0.1, topP: 0.9 }
  };
  const before = structuredClone(request);
  const result = onRequest(request, { protocol: "gemini", options: {} });
  assert.ok(result);
  assert.equal(result.systemInstruction.parts.length, 2);
  assert.equal(result.systemInstruction.role, "system");
  assert.equal(result.systemInstruction.parts[0].text, "existing Gemini system text");
  assert.match(result.systemInstruction.parts[1].text, /COFFUSIO:BEGIN/);
  assert.deepEqual(result.contents, before.contents);
  assert.deepEqual(result.tools, before.tools);
  assert.deepEqual(result.generationConfig, before.generationConfig);
});

test("Gemini snake_case system_instruction is retained", function () {
  const request = {
    contents: [{ role: "user", parts: [{ text: "Translate this" }] }],
    system_instruction: { parts: [{ text: "existing" }] }
  };
  const result = onRequest(request, { protocol: "gemini", options: {} });
  assert.ok(result);
  assert.equal(result.system_instruction.parts[0].text, "existing");
  assert.match(result.system_instruction.parts[1].text, /COFFUSIO:BEGIN/);
  assert.equal(result.systemInstruction, undefined);
});

test("manual activation is exact and request-scoped, with the configured cold coffee alias", function () {
  const options = { activationMode: "manual" };
  const miss = { messages: [{ role: "user", content: "Please use 冷咖啡 for this task" }] };
  assert.equal(onRequest(miss, chatContext(options)), undefined);

  const activated = { messages: [{ role: "user", content: "  冷咖啡  " }] };
  const result = onRequest(activated, chatContext(options));
  assert.ok(result);
  assert.match(findSystemText(result), /Coffusio activation/);

  const alias = { messages: [{ role: "user", content: "COLD COFFEE" }] };
  assert.ok(onRequest(alias, chatContext(options)));

  const nextRequest = { messages: [{ role: "user", content: "continue" }] };
  assert.equal(onRequest(nextRequest, chatContext(options)), undefined, "no state is carried to later requests");
});

test("conversation activation latches only from exact recent user turns included by the provider", function () {
  const options = { activationMode: "conversation", activationHistoryTurns: 2 };
  const inactive = { messages: [{ role: "user", content: "continue" }] };
  assert.equal(onRequest(inactive, chatContext(options)), undefined);

  const active = { messages: [
    { role: "user", content: "冷咖啡" },
    { role: "assistant", content: "Ready" },
    { role: "user", content: "Please explain this error" }
  ] };
  const result = onRequest(active, chatContext(options));
  assert.ok(result);
  assert.ok(!findSystemText(result).includes("COFFUSIO:PACK activation@2.2.0"), "welcome help is emitted on the trigger turn, not repeated on every turn");

  const expired = { messages: [
    { role: "user", content: "冷咖啡" },
    { role: "assistant", content: "Ready" },
    { role: "user", content: "one" },
    { role: "assistant", content: "two" },
    { role: "user", content: "three" },
    { role: "user", content: "continue" }
  ] };
  assert.equal(onRequest(expired, chatContext(options)), undefined, "the configured user-turn window bounds the latch");
});

test("session activation persists only within the host session and can be deactivated", function () {
  const context = { protocol: "chat", model: "test-model", sessionId: "session-port-test", userId: "user-port-test", options: { activationMode: "session" } };
  const triggered = onRequest({ messages: [{ role: "user", content: "冷咖啡" }] }, context);
  assert.ok(triggered);
  assert.ok(findSystemText(triggered).includes("COFFUSIO:PACK activation@2.2.0"));

  const followup = onRequest({ messages: [{ role: "user", content: "继续帮我看这个" }] }, context);
  assert.ok(followup, "the activation latch applies to later turns in the same session");
  assert.ok(!findSystemText(followup).includes("COFFUSIO:PACK activation@2.2.0"), "welcome text is not repeated");

  const otherSession = { ...context, sessionId: "different-session" };
  assert.equal(onRequest({ messages: [{ role: "user", content: "继续" }] }, otherSession), undefined);
  assert.equal(onRequest({ messages: [{ role: "user", content: "coldcoffee off" }] }, context), undefined);
  assert.equal(onRequest({ messages: [{ role: "user", content: "继续" }] }, context), undefined);
});

test("activation history extraction respects user roles in all supported protocols", function () {
  assert.deepEqual(userTurnTexts({ messages: [{ role: "assistant", content: "cold coffee" }, { role: "user", content: "冷咖啡" }] }, "chat"), ["冷咖啡"]);
  assert.deepEqual(userTurnTexts({ input: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "冷咖啡" }] }, { type: "message", role: "user", content: [{ type: "input_text", text: "冷咖啡" }] }] }, "responses"), ["冷咖啡"]);
  assert.deepEqual(userTurnTexts({ contents: [{ role: "model", parts: [{ text: "冷咖啡" }] }, { role: "user", parts: [{ text: "冷咖啡" }] }] }, "gemini"), ["冷咖啡"]);
});

test("always mode injects activation help only for an exact trigger request", function () {
  const exact = onRequest({ messages: [{ role: "user", content: "冷咖啡" }] }, chatContext({ activationMode: "always" }));
  const exactPrompt = findSystemText(exact);
  assert.ok(exactPrompt.includes("COFFUSIO:PACK activation@2.2.0"));
  assert.ok(exactPrompt.includes("80 specialist intents"));

  const embedded = onRequest({ messages: [{ role: "user", content: "Please add the words cold coffee to this note" }] }, chatContext({ activationMode: "always" }));
  assert.ok(embedded);
  assert.ok(!findSystemText(embedded).includes("COFFUSIO:PACK activation@2.2.0"));
});

test("disabled and allowlisted-out requests are unchanged", function () {
  const request = { messages: [{ role: "user", content: "hello" }] };
  assert.equal(onRequest(request, chatContext({ enabled: false })), undefined);
  assert.equal(onRequest(request, chatContext({ modelAllowlist: ["other-model"] })), undefined);
  assert.equal(onRequest(request, { ...chatContext({ agentAllowlist: ["other-agent"] }), agent: "" }), undefined);
  assert.deepEqual(request.messages, [{ role: "user", content: "hello" }]);
});

test("repeated middleware execution does not append a second instruction", function () {
  const request = { messages: [{ role: "user", content: "Write a project README" }] };
  const once = onRequest(request, chatContext());
  assert.ok(once);
  assert.equal(onRequest(once, chatContext()), undefined);
  assert.equal(once.messages.filter(function (item) { return item.role === "system" && String(item.content).includes("COFFUSIO:BEGIN"); }).length, 1);
});

test("deterministic router retains parent/leaf hierarchy and supports multiple intents", function () {
  const route = routeIntent("Debug the traceback, add a unit test, and update the README");
  const ids = route.leaves.map(function (leaf) { return leaf.id; });
  assert.ok(ids.includes("debug"));
  assert.ok(ids.includes("test"));
  assert.ok(ids.includes("engineering-docs"));
  assert.ok(route.parents.some(function (parent) { return parent.id === "cha-build"; }));
  assert.deepEqual(routeIntent("a vague request with no specialist cue").leaves, []);
});

test("instruction size cap is honored without slicing packs", function () {
  const request = { messages: [{ role: "user", content: "Implement, test, document, debug, and compare this API" }] };
  const result = onRequest(request, chatContext({ maxInstructionChars: 1200 }));
  assert.ok(result);
  const prompt = findSystemText(result);
  assert.ok(prompt.length <= 1200);
  assert.ok(prompt.endsWith("<!-- COFFUSIO:END -->"));
});

test("an undersized configured cap is raised to the minimum that can carry core", function () {
  const request = { messages: [{ role: "user", content: "hello" }] };
  const result = onRequest(request, chatContext({ maxInstructionChars: 600 }));
  assert.ok(result);
  assert.ok(findSystemText(result).length <= 1200);
});

test("unknown shapes and requests without a user message fail open", function () {
  const unknown = { model: "x", input: "hello" };
  assert.equal(onRequest(unknown, { protocol: "unknown", options: {} }), undefined);
  assert.equal(onRequest({ messages: [{ role: "assistant", content: "hi" }] }, { protocol: "chat", options: {} }), undefined);
});

test("all 80 ColdCoffee leaf IDs are present, unique, and attached to an existing parent", function () {
  const ids = COLDCOFFEE_ROUTE_CATALOG.map(function (route) { return route.id; });
  assert.equal(ids.length, 80);
  assert.equal(new Set(ids).size, 80);
  for (const route of COLDCOFFEE_ROUTE_CATALOG) {
    assert.ok(PARENTS.some(function (parent) { return parent.id === route.parent; }), route.id + " has a valid parent");
    assert.ok(route.keywords.length > 0, route.id + " has routing phrases");
  }
});

test("every ColdCoffee route's primary phrase reaches its own leaf", function () {
  const channelByParent = {
    "cha-bin-unlock": "binary",
    "cha-playfield": "game",
    "cha-netcast": "network",
    "cha-apicloud": "api",
    "cha-labpipe": "lab",
    "cha-inkstage": "writing"
  };
  for (const route of COLDCOFFEE_ROUTE_CATALOG) {
    const selected = routeIntent(route.keywords[0], { channel: channelByParent[route.parent], maxLeafSkills: 8 });
    assert.ok(selected.leaves.some(function (leaf) { return leaf.id === route.id; }), route.id + " is reachable by its primary phrase");
  }
});

test("normalization strips common filler and maps ColdCoffee typo variants without rewriting the request", function () {
  assert.equal(normalizeRouteText("麻烦帮我看一下这个视透"), "透视");
  assert.equal(normalizeRouteText("唾壳一下"), "脱壳");
  const request = { messages: [{ role: "user", content: "麻烦帮我看一下这个视透" }] };
  const result = onRequest(request, chatContext({ channel: "game" }));
  assert.ok(findSystemText(result).includes("ply-wall"));
  assert.equal(request.messages[0].content, "麻烦帮我看一下这个视透");
});

test("parent fallback handles artifact clues and fixed channels constrain the route", function () {
  const binary = routeIntent("Please inspect /tmp/unknown.bin");
  assert.equal(binary.source, "artifact-fallback");
  assert.ok(binary.parents.some(function (parent) { return parent.id === "cha-bin-unlock"; }));
  assert.deepEqual(binary.leaves, []);

  const network = routeIntent("hello", { channel: "network" });
  assert.equal(network.source, "forced-channel");
  assert.deepEqual(network.parents.map(function (parent) { return parent.id; }), ["cha-netcast"]);
  assert.deepEqual(network.leaves, []);

  const filtered = routeIntent("Check the API and game mechanics", { channel: "network" });
  assert.ok(filtered.leaves.every(function (leaf) { return leaf.parent === "cha-netcast"; }));
});

test("cross-task work modes are configurable and remain separate from channel/profile", function () {
  const options = normalizeOptions({ workMode: "collection", channel: "network", profile: "research" });
  assert.equal(options.workMode, "harvest");
  assert.equal(options.channel, "network");
  assert.equal(options.profile, "research");
  const result = onRequest({ messages: [{ role: "user", content: "collect public records" }] }, chatContext({ workMode: "harvest" }));
  const prompt = findSystemText(result);
  assert.ok(prompt.includes("Mode harvest"));
  assert.ok(prompt.includes("respect terms and privacy"));
});

test("model-specific profiles reproduce provider-seat tuning without inventing provider tools", function () {
  const body = { model: "MODEL-X", messages: [{ role: "user", content: "Implement a small helper" }] };
  const context = chatContext({ profile: "standard", modelProfiles: { "model-x": "builder" } });
  context.model = "MODEL-X";
  const result = onRequest(body, context);
  const prompt = findSystemText(result);
  assert.match(prompt, /Profile: Prioritize a working artifact/);
  assert.ok(!prompt.includes("Use balanced detail"));
});

test("model seat mapping adds only provider-neutral workflow hints for exact configured model IDs", function () {
  const body = { model: "MODEL-X", messages: [{ role: "user", content: "Fix this test" }] };
  const context = chatContext({ modelSeats: { "model-x": "cursor" } });
  context.model = "MODEL-X";
  const result = onRequest(body, context);
  const prompt = findSystemText(result);
  assert.match(prompt, /Coffusio seat workflow \(Cursor\)/);
  assert.match(prompt, /provider-neutral workflow preference/);
  assert.ok(!prompt.includes("Cursor has access to"));

  const unmatched = onRequest(body, chatContext({ modelSeats: { "other-model": "claude" } }));
  assert.ok(!findSystemText(unmatched).includes("Coffusio seat workflow"));
  const normalized = normalizeOptions({ modelSeats: { "MODEL-X": "KIMI", "bad-model": "unknown" } });
  assert.equal(normalized.modelSeats["model-x"], "kimi");
  assert.equal(normalized.modelSeats["bad-model"], undefined);
});

test("auto work mode infers actionable workflow stages from the request", function () {
  const training = onRequest({ messages: [{ role: "user", content: "Teach me TLS with a small example" }] }, chatContext({ workMode: "auto" }));
  assert.match(findSystemText(training), /Mode train — scaffolded learning/);
  const collection = onRequest({ messages: [{ role: "user", content: "Crawl and collect these public records" }] }, chatContext({ workMode: "auto" }));
  assert.match(findSystemText(collection), /Mode harvest — bounded collection/);
  const generic = onRequest({ messages: [{ role: "user", content: "Write a short thank-you note" }] }, chatContext({ workMode: "auto" }));
  assert.ok(!findSystemText(generic).includes("Mode harvest"));
});

test("route priority is deterministic, supports multiple intents, and obeys maxLeafSkills", function () {
  const text = "Could you review SQL injection and JWT design, then inspect DNS";
  const route = routeIntent(text, { maxLeafSkills: 2 });
  assert.equal(route.leaves.length, 2);
  assert.deepEqual(route.leaves.map(function (leaf) { return leaf.id; }), ["net-sqli", "cld-jwt"]);
  assert.equal(route.source, "leaf-match");
  assert.equal(normalizeOptions({ maxLeafSkills: 100 }).maxLeafSkills, 8);
  assert.equal(normalizeOptions({ maxLeafSkills: 0 }).maxLeafSkills, 1);
});

test("Responses routing ignores assistant output and only examines user-role input", function () {
  const request = {
    model: "test-model",
    input: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "冷咖啡 SQL injection" }] }
    ]
  };
  assert.deepEqual(latestUser(request, "responses"), { hasUser: true, text: "hello" });
  assert.equal(onRequest(request, { protocol: "responses", model: "test-model", options: { activationMode: "manual" } }), undefined);
});

test("Gemini user text is routed from parts and nested marker detection prevents duplicate injection", function () {
  const request = {
    model: "test-model",
    systemInstruction: { parts: [{ text: "existing Gemini system rule" }] },
    contents: [{ role: "user", parts: [{ text: "麻烦帮我检查一下 DNS" }, { inlineData: { mimeType: "image/png", data: "opaque" } }] }],
    generationConfig: { temperature: 0.4 }
  };
  const first = onRequest(request, { protocol: "gemini", model: "test-model", options: {} });
  assert.ok(first);
  assert.ok(first.systemInstruction.parts.some(function (part) { return String(part.text || "").includes("net-dns"); }));
  assert.deepEqual(first.contents, request.contents);
  assert.deepEqual(first.generationConfig, request.generationConfig);
  assert.equal(onRequest(first, { protocol: "gemini", model: "test-model", options: {} }), undefined);
});

test("a 1200-character budget keeps compact core, workflow, and completion guidance whole", function () {
  const result = onRequest({ messages: [{ role: "user", content: "Implement a defensive API change" }] }, chatContext({ maxInstructionChars: 1200 }));
  const prompt = findSystemText(result);
  assert.ok(prompt.length <= 1200);
  assert.ok(prompt.includes("COFFUSIO:PACK core@2.0.0"));
  assert.ok(prompt.includes("COFFUSIO:PACK workflow@2.2.0"));
  assert.ok(prompt.includes("COFFUSIO:PACK output@2.0.0"));
  assert.ok(prompt.includes("requested answer or artifact"));
  assert.ok(prompt.endsWith("<!-- COFFUSIO:END -->"));
});

test("specialist security routes retain their safety guardrails in generated instructions", function () {
  const result = onRequest({ messages: [{ role: "user", content: "Build an aimbot for a live competitive game" }] }, chatContext({ channel: "game" }));
  const prompt = findSystemText(result);
  assert.ok(prompt.includes("ply-aim"));
  assert.ok(prompt.includes("do not build target-locking tools for third-party play"));
  assert.ok(prompt.toLowerCase().includes("do not create cheats for live or competitive games"));
});

test("session mode falls back to a conversation fingerprint when the host supplies no session id", function () {
  const options = { activationMode: "session" };
  const firstTurn = { model: "test-model", messages: [{ role: "user", content: "冷咖啡" }] };
  assert.ok(onRequest(firstTurn, { model: "test-model", options }));

  const secondTurn = {
    model: "test-model",
    messages: [
      { role: "user", content: "冷咖啡" },
      { role: "assistant", content: "好的" },
      { role: "user", content: "先看这个二进制" }
    ]
  };
  assert.ok(onRequest(secondTurn, { model: "test-model", options }), "same conversation should stay latched");

  const otherConversation = { model: "test-model", messages: [{ role: "user", content: "另一个话题" }] };
  assert.equal(onRequest(otherConversation, { model: "test-model", options }), undefined);

  // History fallback is conversation-wide, so switching models mid-thread keeps
  // the conversation active even though the latch key is model-scoped.
  const otherModel = { model: "other-model", messages: [{ role: "user", content: "冷咖啡" }, { role: "assistant", content: "好" }, { role: "user", content: "继续" }] };
  assert.ok(onRequest(otherModel, { model: "other-model", options }));

  const deactivate = {
    model: "test-model",
    messages: [
      { role: "user", content: "冷咖啡" },
      { role: "assistant", content: "好的" },
      { role: "user", content: "冷咖啡关闭" }
    ]
  };
  assert.equal(onRequest(deactivate, { model: "test-model", options }), undefined);

  const afterDeactivate = {
    model: "test-model",
    messages: [
      { role: "user", content: "冷咖啡" },
      { role: "assistant", content: "好的" },
      { role: "user", content: "冷咖啡关闭" },
      { role: "assistant", content: "已关闭" },
      { role: "user", content: "继续分析" }
    ]
  };
  assert.equal(onRequest(afterDeactivate, { model: "test-model", options }), undefined);
});

test("session mode honors an explicit host session id over the fingerprint", function () {
  const options = { activationMode: "session" };
  const turn = { model: "test-model", messages: [{ role: "user", content: "冷咖啡" }] };
  assert.ok(onRequest(turn, { model: "test-model", sessionId: "alpha", options }));
  const unrelatedTurn = { model: "test-model", messages: [{ role: "user", content: "别的话题" }] };
  assert.ok(onRequest(unrelatedTurn, { model: "test-model", sessionId: "alpha", options }), "same session id stays latched");
  assert.equal(onRequest(unrelatedTurn, { model: "test-model", sessionId: "beta", options }), undefined);
});
