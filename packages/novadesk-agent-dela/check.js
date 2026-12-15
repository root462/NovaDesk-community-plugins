// Offline self-check: no novadesk, no real ~/.dela. Mirrors agentplug.Desc.check
// and the shape of the provider entry that Dela's llm-config.ts reads.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agent, connect } from "./agent.js";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
assert.equal(pkg.novadesk.agent, "./agent.js");
assert.equal(pkg.main, undefined, "a main would make novadesk's host load this as an OpenCode plugin");
assert.equal(pkg.exports, undefined);

assert.match(agent.id, /^[a-z0-9][a-z0-9._-]{0,63}$/);
assert.equal(agent.config, "~/.dela/config.json");
assert.ok(agent.config.endsWith(".json"), "format is read from the extension");
assert.equal(agent.model, undefined, "connect only: no model key");
assert.equal(agent.startup, undefined);
assert.deepEqual(agent.merge, ["providers"]);
assert.equal(agent.library.mcp, "~/.dela/mcp.json");
assert.equal(agent.library.mcpFormat, "claude");
assert.equal(agent.library.skills, "~/.dela/skills");
assert.match(agent.icon, /^data:image\/png;base64,/);
assert.ok(agent.icon.length < 1 << 20);

const gateway = { url: "http://127.0.0.1:7777", v1: "http://127.0.0.1:7777/v1", key: "mp-test-key" };
const models = [
  { id: "deepseek/pro", name: "pro", context: 128000, output: 8000, images: false, efforts: ["low", "high", "turbo"] },
  { id: "openai/gpt-x", name: "gpt-x", context: 400000, output: 128000, images: true, efforts: ["minimal", "medium", "xhigh", "max"] },
  { id: "unknown/none", name: "none", context: 0, output: 0, images: false, efforts: [] },
  { id: "bad/limits", name: "bad", context: 8000, output: 8000, images: false },
];
const input = { gateway, models, decisionModels: [], agent: { id: "dela", config: "~/.dela/config.json" } };
const out = JSON.parse(JSON.stringify(connect(input)));

assert.deepEqual(Object.keys(out), ["providers"]);
assert.deepEqual(Object.keys(out.providers), ["novadesk"]);
assert.match("novadesk", /^[\w.-]{1,64}$/);
const p = out.providers.novadesk;
assert.deepEqual(p, {
  name: "NovaDesk",
  baseUrl: gateway.v1,
  apiKey: gateway.key,
  enabled: true,
  models: {
    "deepseek/pro": { contextWindow: 128000, maxOutputTokens: 8000, effortLevels: ["low", "high"], effort: "high" },
    "openai/gpt-x": { contextWindow: 400000, maxOutputTokens: 128000, vision: true, effortLevels: ["minimal", "medium", "xhigh", "max"], effort: "medium" },
    "unknown/none": {},
    "bad/limits": { contextWindow: 8000 },
  },
});
assert.equal(p.vendor, undefined, "no vendor: a custom OpenAI-compatible service");

// Dela's modelEntrySchema: positive ints, booleans, string arrays; output below context
for (const e of Object.values(p.models)) {
  for (const k of ["contextWindow", "maxOutputTokens"]) {
    if (k in e) assert.ok(Number.isInteger(e[k]) && e[k] > 0);
  }
  if (e.contextWindow && e.maxOutputTokens) assert.ok(e.maxOutputTokens < e.contextWindow);
  assert.deepEqual(Object.keys(e).filter((k) => !["contextWindow", "maxOutputTokens", "vision", "effortLevels", "effort"].includes(k)), []);
}

// no models yet
assert.deepEqual(connect({ gateway, models: [] }).providers.novadesk.models, {});

console.log("ok");
console.log(JSON.stringify(out, null, 2));
