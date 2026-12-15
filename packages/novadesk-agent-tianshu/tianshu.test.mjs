import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { agent, connect, keyFor, shown } from "./tianshu.agent.js";

const gateway = { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-tianshu" };
const providers = (out) => Object.fromEntries(Object.entries(out).filter(([k]) => k.startsWith("provider.providers.")).map(([k, v]) => [k.slice("provider.providers.".length), v]));

test("says where Tianshu keeps its model", () => {
  assert.equal(agent.id, "tianshu");
  assert.equal(agent.config, "~/.rivet/config.json");
  assert.equal(agent.format, "json");
});

test("names no model and no prefix, so novadesk writes no model itself", () => {
  // a descriptor with a model makes novadesk write agent.defaultModel as its
  // own prefix + the id (one provider only); naming neither leaves every
  // key connect returns written as it is, which is what lets the split hold
  assert.equal(agent.model, undefined);
  assert.equal(agent.prefix, undefined);
});

test("is detected by Tianshu's own command, not by its config folder", () => {
  // agent.dir would make novadesk take ~/.rivet for an install on its own;
  // the folder is where Tianshu keeps its settings, not evidence it is here
  assert.equal(agent.bin, "tianshu");
  assert.equal(agent.dir, undefined);
});

test("names Tianshu's requests in usage by its User-Agent", () => {
  assert.deepEqual(agent.ua, ["tianshu", "rivet"]);
});

test("the package declares this module as its agent, and gives its own picture", async () => {
  const pkg = await readFile(new URL("./package.json", import.meta.url), "utf8").then(JSON.parse);
  assert.equal(pkg.novadesk.agent, "./tianshu.agent.js");
  // a plugin installed from a path has no package name for the market to
  // match, so its icon has to come from the package itself
  assert.match(pkg.novadesk.icon, /^data:image\/png;base64,/);
  assert.deepEqual(pkg.files.filter((f) => /\.m?js$/.test(f)), ["tianshu.agent.js"]);
  assert.equal(pkg.main, undefined);
  assert.equal(pkg.dependencies, undefined);
});

test("gives each software its own provider, and the routing group one of its own", () => {
  assert.equal(keyFor("workbuddy/deepseek-v4.1-flash"), "workbuddy-novadesk");
  assert.equal(keyFor("codex/gpt-6.2-sol"), "codex-novadesk");
  assert.equal(keyFor("minimax-code/MiniMax-M3"), "minimax-code-novadesk");
  assert.equal(keyFor("auto/minimax-m3.1-flash"), "auto-novadesk");
  // an id with no software part names none, so it goes where the group's do
  assert.equal(keyFor("opaque"), "auto-novadesk");
  assert.equal(keyFor("/leading"), "auto-novadesk");
  assert.equal(keyFor("trailing/"), "auto-novadesk");
  // rivet's provider keys are lower-case letters, digits and "-"
  assert.equal(keyFor("WorkBuddy/some-model"), "workbuddy-novadesk");
});

test("never names a provider novadesk, whose stale model list outlives an upgrade", () => {
  // Tianshu keeps a provider's models in ~/.rivet/provider-keys.json, where a
  // list only grows: the models an older version of this plugin wrote under
  // "novadesk" stay after both a disconnect and a reconnect (checked against a
  // live install, still 45 of them). Leaving no provider on that key is what
  // makes those stale ones unreadable instead of needing hand work.
  const out = connect({
    gateway,
    models: [{ id: "auto/minimax-m3.1-flash" }, { id: "workbuddy/one" }, { id: "opaque" }],
  });
  assert.ok(!("novadesk" in providers(out)), "no provider may be keyed novadesk");
  for (const key of Object.keys(providers(out))) assert.notEqual(key, "novadesk");
});

test("shows a provider by a readable name, and keeps its key lower-case", () => {
  assert.equal(shown("workbuddy-novadesk"), "Workbuddy NovaDesk");
  assert.equal(shown("minimax-code-novadesk"), "Minimax Code NovaDesk");
  assert.equal(shown("auto-novadesk"), "Auto NovaDesk");
});

test("points every provider at novadesk as an OpenAI-compatible one", () => {
  const out = connect({
    gateway,
    models: [{ id: "workbuddy/deepseek-v4.1-flash" }, { id: "auto/minimax-m3.1-flash" }],
  });
  const p = providers(out);
  assert.deepEqual(Object.keys(p).sort(), ["auto-novadesk", "workbuddy-novadesk"]);
  assert.deepEqual(p["workbuddy-novadesk"], {
    name: "Workbuddy NovaDesk",
    baseUrl: "http://127.0.0.1:3425/v1",
    protocol: "openai",
    apiKey: "novadesk-tianshu",
    models: [{ id: "workbuddy/deepseek-v4.1-flash" }],
  });
  assert.deepEqual(p["auto-novadesk"], {
    name: "Auto NovaDesk",
    baseUrl: "http://127.0.0.1:3425/v1",
    protocol: "openai",
    apiKey: "novadesk-tianshu",
    models: [{ id: "auto/minimax-m3.1-flash" }],
  });
});

test("keeps the routing group's provider to the routing group alone", () => {
  const out = connect({
    gateway,
    models: [
      { id: "auto/minimax-m3.1-flash" },
      { id: "workbuddy/auto" },
      { id: "codex/gpt-6.2-sol" },
      { id: "doubao/doubao-auto" },
    ],
  });
  assert.deepEqual(providers(out)["auto-novadesk"].models.map((m) => m.id), ["auto/minimax-m3.1-flash"]);
  assert.deepEqual(providers(out)["workbuddy-novadesk"].models.map((m) => m.id), ["workbuddy/auto"]);
  assert.deepEqual(providers(out)["codex-novadesk"].models.map((m) => m.id), ["codex/gpt-6.2-sol"]);
  assert.deepEqual(providers(out)["doubao-novadesk"].models.map((m) => m.id), ["doubao/doubao-auto"]);
});

test("keeps a model's capacity under rivet's names for it", () => {
  const out = connect({
    gateway,
    models: [{ id: "workbuddy/deepseek-v4.1-flash", name: "DeepSeek Flash", context: 1000000, output: 393216, images: true, efforts: ["high", "max"] }],
  });
  assert.deepEqual(providers(out)["workbuddy-novadesk"].models, [
    { id: "workbuddy/deepseek-v4.1-flash", contextWindow: 1000000, maxTokens: 393216, supportsVision: true },
  ]);
});

test("writes no capacity it does not know", () => {
  const out = connect({ gateway, models: [{ id: "workbuddy/opaque-model" }] });
  assert.deepEqual(providers(out)["workbuddy-novadesk"].models, [{ id: "workbuddy/opaque-model" }]);
});

test("a model novadesk gives no capacity for is not written as zero", () => {
  // novadesk fills a model it knows nothing about with 0s (#plugged.go), and
  // rivet reads 0 as no capacity budget at all
  const out = connect({ gateway, models: [{ id: "workbuddy/deepseek-v4.1-flash", context: 0, output: 0, images: false }] });
  assert.deepEqual(providers(out)["workbuddy-novadesk"].models, [{ id: "workbuddy/deepseek-v4.1-flash" }]);
});

test("lists every model of a provider again, since each provider is written whole", () => {
  const out = connect({
    gateway,
    models: [
      { id: "workbuddy/one", context: 1000, output: 100 },
      { id: "workbuddy/two", context: 2000, output: 200 },
    ],
  });
  assert.deepEqual(
    providers(out)["workbuddy-novadesk"].models.map((m) => m.id),
    ["workbuddy/one", "workbuddy/two"],
  );
});

test("starts Tianshu on a provider that exists, carrying a model it has", () => {
  const out = connect({
    gateway,
    models: [{ id: "codex/gpt-6.2-sol" }, { id: "workbuddy/deepseek-v4.1-flash" }],
  });
  // both keys must agree: agent.defaultModel may name neither a missing
  // provider nor a model that provider does not carry
  assert.equal(out["provider.default"], "codex-novadesk");
  assert.equal(out["agent.defaultModel"], "codex-novadesk:codex/gpt-6.2-sol");
  const key = out["provider.default"];
  assert.ok(providers(out)[key].models.some((m) => m.id === "codex/gpt-6.2-sol"));
});

test("points Tianshu at a whole model id, not a bare one", () => {
  // the id keeps its "<software>/" part: that is how novadesk names the model
  const out = connect({ gateway, models: [{ id: "minimax-code/MiniMax-M3" }] });
  assert.equal(out["agent.defaultModel"], "minimax-code-novadesk:minimax-code/MiniMax-M3");
});

test("writes no model at all when novadesk offers none", () => {
  const out = connect({ gateway, models: [] });
  assert.deepEqual(out, {});
});

test("refuses to point Tianshu at a gateway it was given no address or key for", () => {
  assert.throws(() => connect({ gateway: { key: "k" }, models: [] }), /no \/v1 address/);
  assert.throws(() => connect({ gateway: { v1: "http://127.0.0.1:3425/v1" }, models: [] }), /no key/);
});
