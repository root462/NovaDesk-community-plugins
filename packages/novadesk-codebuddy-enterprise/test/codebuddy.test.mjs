import test from "node:test";
import assert from "node:assert/strict";
import {
  createLoader,
  discoverModels,
  fetchConfig,
  modelsFromConfig,
  PRODUCT,
  USER_AGENT,
} from "../lib/codebuddy.mjs";
import { startMockServer } from "./mock-server.mjs";

const authFor = (url, key = "test-key") => ({
  type: "api",
  key,
  metadata: { baseURL: url },
});

test("maps only CLI-authorized models and preserves their order", () => {
  const body = {
    data: {
      agents: [{ name: "cli", models: ["auto", "deepseek-v4.1-flash", "auto"] }],
      models: [
        { id: "hidden", name: "Hidden" },
        {
          id: "deepseek-v4.1-flash",
          name: "Deepseek-V4.1-Flash",
          maxInputTokens: 1000000,
          maxOutputTokens: 50000,
          supportsImages: true,
          supportsReasoning: true,
          reasoning: { effort: "high", summary: "auto" },
        },
      ],
    },
  };
  const models = modelsFromConfig(body, "https://example.com");
  assert.deepEqual(Object.keys(models), ["auto", "deepseek-v4.1-flash"]);
  assert.equal(models.auto.name, "auto");
  assert.deepEqual(models.auto.limit, { context: 0, output: 0 });
  assert.equal(models.auto.api.url, "https://example.com/v2");
  assert.equal(models.auto.api.id, "auto");
  assert.equal(models.auto.capabilities.toolcall, true);
  assert.equal(models.hidden, undefined);

  const model = models["deepseek-v4.1-flash"];
  assert.equal(model.name, "Deepseek-V4.1-Flash");
  assert.deepEqual(model.limit, { context: 1000000, output: 50000 });
  assert.equal(model.capabilities.reasoning, true);
  assert.equal(model.capabilities.attachment, true);
  assert.deepEqual(model.capabilities.input, { text: true, image: true });
  assert.deepEqual(model.options, { reasoning_effort: "high", reasoning_summary: "auto" });
});

test("supports legacy agents and falls back to maxAllowedSize", () => {
  const models = modelsFromConfig({
    data: {
      agent: { agents: [{ name: "cli", models: ["legacy"] }] },
      models: [{ id: "legacy", maxAllowedSize: 200000, maxOutputTokens: 8192 }],
    },
  }, "https://example.com");
  assert.equal(models.legacy.name, "legacy");
  assert.deepEqual(models.legacy.limit, { context: 200000, output: 8192 });
  assert.equal(models.legacy.capabilities.reasoning, false);
});

test("rejects a missing CLI model list", () => {
  assert.throws(() => modelsFromConfig({ data: { agents: [], models: [] } }, "https://example.com"), /no CLI model list/);
});

test("fetches /v3/config with all CodeBuddy protocol headers", async (t) => {
  const mock = await startMockServer();
  t.after(() => mock.close());
  const body = await fetchConfig(authFor(mock.url));
  assert.equal(body.code, 0);
  const request = mock.requests[0];
  assert.equal(request.method, "GET");
  assert.equal(request.url, "/v3/config");
  assert.equal(request.headers.authorization, "Bearer test-key");
  assert.equal(request.headers["x-api-key"], "test-key");
  assert.equal(request.headers["x-product"], PRODUCT);
  assert.equal(request.headers["user-agent"], USER_AGENT);
  assert.equal(request.headers.accept, "application/json");
});

test("marks HTTP authentication failures as expired without leaking the key", async (t) => {
  const mock = await startMockServer();
  t.after(() => mock.close());
  await assert.rejects(fetchConfig(authFor(mock.url, "wrong-secret")), (error) => {
    assert.equal(error.signIn, "expired");
    assert.doesNotMatch(error.message, /wrong-secret/);
    return true;
  });
});

test("reports HTTP, business, JSON, and schema errors", async (t) => {
  const cases = [
    { response: { status: 500, body: { msg: "upstream unavailable" } }, pattern: /HTTP 500: upstream unavailable/ },
    { response: { status: 200, body: { code: 1001, msg: "key denied" } }, pattern: /key denied/ },
    { response: { status: 200, body: "not-json" }, pattern: /invalid JSON/ },
    { response: { status: 200, body: { code: 0, data: { agents: [] } } }, pattern: /no CLI model list/ },
  ];
  for (const item of cases) {
    const mock = await startMockServer({ configResponse: item.response });
    await assert.rejects(discoverModels(authFor(mock.url), {}), item.pattern);
    await mock.close();
  }
});

test("loader sends chat to /v2 with unchanged body and streaming response", async (t) => {
  const mock = await startMockServer();
  t.after(() => mock.close());
  const loader = await createLoader(async () => authFor(mock.url));
  assert.equal(loader.baseURL, `${mock.url}/v2`);
  assert.equal(loader.apiKey, "test-key");

  const body = JSON.stringify({ model: "auto", messages: [{ role: "user", content: "test" }], stream: true });
  const controller = new AbortController();
  const response = await loader.fetch(`${mock.url}/v2/chat/completions`, {
    method: "POST",
    headers: {
      authorization: "Bearer stale",
      "content-type": "application/json",
      "x-custom": "preserved",
    },
    body,
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  const text = await response.text();
  assert.ok(text.indexOf("连接成功") < text.indexOf("data: [DONE]"));

  const request = mock.requests.at(-1);
  assert.equal(request.url, "/v2/chat/completions");
  assert.equal(request.body, body);
  assert.equal(request.headers.authorization, "Bearer test-key");
  assert.equal(request.headers["x-api-key"], "test-key");
  assert.equal(request.headers["x-product"], PRODUCT);
  assert.equal(request.headers["x-custom"], "preserved");
  assert.equal(request.headers["content-type"], "application/json");
});

test("loader isolates accounts and refuses unexpected URLs", async (t) => {
  const first = await startMockServer({ apiKey: "first-key" });
  const second = await startMockServer({ apiKey: "second-key" });
  t.after(() => Promise.all([first.close(), second.close()]));
  const one = await createLoader(async () => authFor(first.url, "first-key"));
  const two = await createLoader(async () => authFor(second.url, "second-key"));

  await assert.rejects(one.fetch(`${second.url}/v2/chat/completions`, { method: "POST" }), /Refusing/);
  await one.fetch(`${first.url}/v2/chat/completions`, { method: "POST", body: "{}" });
  await two.fetch(`${second.url}/v2/chat/completions`, { method: "POST", body: "{}" });
  assert.equal(first.requests.at(-1).headers["x-api-key"], "first-key");
  assert.equal(second.requests.at(-1).headers["x-api-key"], "second-key");
});

test("chat errors are returned untouched and redirects are not followed", async (t) => {
  const target = await startMockServer();
  const limited = await startMockServer({
    chatResponse: { status: 429, body: { error: { message: "slow down" } } },
  });
  const redirect = await startMockServer({
    chatResponse: { status: 302, body: "", headers: { location: `${target.url}/v2/chat/completions` } },
  });
  t.after(() => Promise.all([target.close(), limited.close(), redirect.close()]));

  const limitedLoader = await createLoader(async () => authFor(limited.url));
  const response = await limitedLoader.fetch(`${limited.url}/v2/chat/completions`, { method: "POST", body: "{}" });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: { message: "slow down" } });

  const redirectLoader = await createLoader(async () => authFor(redirect.url));
  await assert.rejects(redirectLoader.fetch(`${redirect.url}/v2/chat/completions`, { method: "POST", body: "{}" }));
  assert.equal(target.requests.length, 0);
});
