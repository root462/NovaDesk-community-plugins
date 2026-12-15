import assert from "node:assert/strict";
import test from "node:test";
import { PiRouterFreeAstra } from "./index.mjs";
const base = "https://api.pirouter.ai/v1";
const model = "openai/gpt-6.2-astra-free";
const end = Date.parse("2026-12-15T16:00:00Z");
const request = (body = { model }, headers = {}) => ({
  method: "POST", headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
async function fixture(key = "unit-test-key") {
  const calls = [];
  let now = end - 1;
  let token = key;
  const plugin = await PiRouterFreeAstra({}, {
    now: () => now,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response('data: {"fixture":true}\n\ndata: [DONE]\n\n', {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  return {
    plugin, calls, auth: await plugin.auth.loader(async () => ({ type: "api", key: token })),
    expire: () => { now = end; }, setKey: (v) => { token = v; },
  };
}
test("registers one provider and only the advertised free model", async () => {
  const f = await fixture();
  const cfg = {};
  await f.plugin.config(cfg);
  assert.equal(f.plugin.auth.methods[0].type, "api");
  assert.deepEqual(Object.keys(cfg.provider["pirouter-astra-free"].models), [model]);
  assert.equal(f.calls.length, 0);
});
test("canonicalizes free aliases and preserves SSE; does not forward incoming authorization", async () => {
  const f = await fixture();
  const out = await f.auth.fetch(base + "/chat/completions", request(
    {model: "openai/gpt-6.2-astra:free", stream: true}, {authorization: "Bearer unrelated"},
  ));
  assert.match(await out.text(), /data: \[DONE\]/);
  assert.equal(f.calls[0].init.headers.get("authorization"), "Bearer unit-test-key");
  assert.equal(f.calls[0].init.redirect, "error");
  assert.deepEqual(JSON.parse(f.calls[0].init.body), {model, stream: true});
});
test("uses official authentication headers for Responses and Messages", async () => {
  const f = await fixture();
  await f.auth.fetch(base + "/responses", request());
  f.setKey("changed-in-novadesk");
  await f.auth.fetch(base + "/messages", request());
  assert.equal(f.calls[0].init.headers.get("authorization"), "Bearer unit-test-key");
  assert.equal(f.calls[1].init.headers.get("x-api-key"), "changed-in-novadesk");
  assert.equal(f.calls[1].init.headers.get("anthropic-version"), "2023-06-01");
  assert.equal(f.calls[1].init.headers.get("authorization"), null);
});
test("rejects paid models, invalid bodies, wrong hosts, methods, and paths without sending them", async () => {
  const f = await fixture();
  const cases = [
    [base + "/chat/completions", request({ model: "openai/gpt-6.2-astra" })],
    [base + "/chat/completions", request("not-json")],
    ["https://other.invalid/v1/chat/completions", request()],
    [base + "/chat/completions?route=elsewhere", request()],
    [base + "/admin/keys", request()],
    [base + "/chat/completions", {method: "GET"}],
  ];
  for (const [url, init] of cases) await assert.rejects(f.auth.fetch(url, init), {status: 400});
  assert.equal(f.calls.length, 0);
});
test("does not send requests without an API key", async () => {
  const f = await fixture("");
  await assert.rejects(f.auth.fetch(base + "/responses", request()), {status: 401});
  assert.equal(f.calls.length, 0);
});
test("at the announced cutoff even a cached loader cannot send a request", async () => {
  const f = await fixture();
  f.expire();
  assert.deepEqual(await f.plugin.provider.models(), {});
  await assert.rejects(f.auth.fetch(base + "/responses", request()), {status: 402});
  assert.equal(f.calls.length, 0);
});
