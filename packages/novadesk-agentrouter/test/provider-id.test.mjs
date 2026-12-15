import assert from "node:assert/strict";
import test from "node:test";
import plugin from "../src/index.mjs";

test("session header injection accepts the documented provider ID suffix", async () => {
  const p = await plugin();
  for (const input of [
    { model: { providerID: "agentrouter" }, sessionID: "fixture-session" },
    { model: { providerID: "agentrouter-plugin" }, sessionID: "fixture-session" },
    { provider: { info: { id: "agentrouter-plugin" } }, sessionID: "fixture-session" },
  ]) {
    const output = { headers: {} };
    await p["chat.headers"](input, output);
    assert.equal(output.headers["x-session-id"], "fixture-session");
  }
  for (const providerID of ["agentrouterx", "other"]) {
    const output = { headers: {} };
    await p["chat.headers"]({ model: { providerID }, sessionID: "fixture-session" }, output);
    assert.deepEqual(output.headers, {});
  }
});
