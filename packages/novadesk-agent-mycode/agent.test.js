import assert from "node:assert/strict";
import test from "node:test";
import { agent, connect } from "./agent.js";

test("NovaDesk looks for the MYCode desktop executable", () => {
  assert.equal(agent.bin, "mycode-desktop");
});

test("connect writes the gateway binding beside the host-managed model", () => {
  const gateway = {
    url: "http://127.0.0.1:3425",
    v1: "http://127.0.0.1:3425/v1",
    key: "fixture-key",
  };
  assert.equal(agent.model, "novadesk.model");
  assert.deepEqual(connect({ gateway, model: { id: "fixture/model" } }), {
    "novadesk.enabled": true,
    "novadesk.baseUrl": gateway.v1,
    "novadesk.apiKey": gateway.key,
  });
});

test("a model selection requires both the gateway URL and its key", () => {
  const model = { id: "fixture/model" };
  assert.throws(() => connect({ model }), /gateway/);
  assert.throws(
    () => connect({ model, gateway: { v1: "http://127.0.0.1:3425/v1" } }),
    /gateway/,
  );
  assert.deepEqual(connect(), {});
});
