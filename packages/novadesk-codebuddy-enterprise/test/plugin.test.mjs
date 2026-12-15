import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CodeBuddyEnterprisePlugin, _internal } from "../index.mjs";
import { startMockServer } from "./mock-server.mjs";

test("exports one plugin and declares a provider without a public fallback", async () => {
  assert.equal(typeof CodeBuddyEnterprisePlugin, "function");
  assert.equal(typeof _internal, "object");
  const hooks = await CodeBuddyEnterprisePlugin({});
  const cfg = {};
  await hooks.config(cfg);
  const provider = cfg.provider[_internal.PROVIDER];
  assert.equal(provider.name, "CodeBuddy Enterprise Self-Hosted");
  assert.equal(provider.npm, "@ai-sdk/openai-compatible");
  assert.equal("api" in provider, false);
  assert.deepEqual(provider.models, {});
  assert.equal(hooks.auth.provider, _internal.PROVIDER);
  assert.equal(hooks.provider.id, _internal.PROVIDER);

  const existing = { provider: { [_internal.PROVIDER]: { name: "Custom" } } };
  await hooks.config(existing);
  assert.equal(existing.provider[_internal.PROVIDER].name, "Custom");
});

test("login asks for one endpoint and uses the native API key field", async () => {
  const hooks = await CodeBuddyEnterprisePlugin({});
  const [method] = hooks.auth.methods;
  assert.equal(method.type, "api");
  assert.equal(method.authorize, undefined);
  assert.equal(method.prompts.length, 1);
  assert.equal(method.prompts[0].key, "baseURL");
  assert.equal(method.prompts[0].validate("example.com"), undefined);
  assert.match(method.prompts[0].validate("https://example.com/v3/config"), /root endpoint/);
});

test("provider hook discovers models through the plugin", async (t) => {
  const mock = await startMockServer();
  t.after(() => mock.close());
  const hooks = await CodeBuddyEnterprisePlugin({});
  const models = await hooks.provider.models(
    { models: {} },
    { auth: { type: "api", key: "test-key", metadata: { baseURL: mock.url } } },
  );
  assert.deepEqual(Object.keys(models), ["auto", "deepseek-v4.1-flash"]);
  assert.equal(models.auto.name, "Auto");
  assert.equal(models["deepseek-v4.1-flash"].name, "Deepseek-V4.1-Flash");
});

test("packages the README and an embedded offline icon", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const svg = await readFile(new URL("../icon.svg", import.meta.url), "utf8");
  assert.ok(pkg.files.includes("README.md"));
  assert.ok(pkg.files.includes("icon.svg"));
  assert.equal(pkg.novadesk.icon, `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
  assert.ok(pkg.novadesk.icon.length < 1_000_000);
});
