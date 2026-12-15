import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { agent, connect } from "./openscience.agent.js";
import pkg from "./package.json" with { type: "json" };
import registry from "./registry.json" with { type: "json" };

const fixture = {
  gateway: { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-openscience" },
  model: { id: "route/research-group", name: "Research group", context: 128000, output: 8192, images: 1 },
  models: [
    { id: "route/research-group", name: "Research group", context: 128000, output: 8192, images: 1 },
    { id: "provider/model", name: "Provider model" },
  ],
};

test("registers the Agent entry point in the community registry", () => {
  assert.equal(pkg.novadesk.agent, "./openscience.agent.js");
  assert.ok(registry.plugins.some((item) => item.package === pkg.name && item.kind === "agent" && item.community === true));
  assert.equal(agent.id, "openscience");
  assert.equal(agent.config, "$APPDATA/com.ai4s.workbench/runtime/xdg-config/opencode/opencode.json");
  assert.equal(agent.format, "json");
  assert.deepEqual(agent.merge, ["provider.novadesk.models"]);
});

test("translates NovaDesk gateway and model data into OpenCode provider config", () => {
  assert.deepEqual(connect(fixture), {
    "provider.novadesk": {
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL: fixture.gateway.v1, apiKey: fixture.gateway.key },
      models: {
        "route/research-group": {
          name: "Research group",
          limit: { context: 128000, output: 8192 },
          modalities: { input: ["text", "image"], output: ["text"] },
        },
        "provider/model": { name: "Provider model" },
      },
    },
  });
});

test("maps NovaDesk model catalog entries and preserves route IDs", () => {
  const result = connect({ gateway: fixture.gateway, models: fixture.models });
  assert.deepEqual(result["provider.novadesk"].models, {
    "route/research-group": {
      name: "Research group",
      limit: { context: 128000, output: 8192 },
      modalities: { input: ["text", "image"], output: ["text"] },
    },
    "provider/model": { name: "Provider model" },
  });
});

test("accepts a selected model without a catalog and omits unsupported input fields", () => {
  const result = connect({ gateway: fixture.gateway, model: fixture.model, vendorCredential: "vendor-secret" });
  assert.deepEqual(result["provider.novadesk"].models, {});
  assert.equal(JSON.stringify(result).includes("vendor-secret"), false);
});

test("rejects a missing NovaDesk gateway", () => {
  assert.throws(() => connect({ model: "provider/model" }), /NovaDesk gateway supplied/);
});

test("has no Node or filesystem dependencies in the Agent descriptor", async () => {
  const source = await readFile(new URL("./openscience.agent.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from ["'](node:|fs|path|os)/);
  assert.doesNotMatch(source, /\b(process|Bun|setTimeout|setInterval|fetch)\b/);
});
