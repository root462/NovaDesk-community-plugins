import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import { resolveOhMyGamePaths, syncOhMyGameAgent } from "../lib/ohmygame-agent.mjs";
import {
  novadeskGatewayUrl,
  novadeskMcpServer,
  ohMyGameConnections,
  ohMyGameMcpServer,
  writeOhMyGameConnections,
} from "../lib/ohmygame-mcp.mjs";
import { DEFAULT_CONTEXT_WINDOW, DEFAULT_MAX_TOKENS } from "../lib/pi-models.mjs";
import agentModule, { agent, connect, own } from "../ohmygame.agent.mjs";

test("writes the selected model where Pi and OhMyGame read it", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-agent-"));
  const paths = resolveOhMyGamePaths({ dataDir });
  await syncOhMyGameAgent({
    dataDir,
    model: {
      id: "novadesk/deepseek/deepseek-chat",
      name: "DeepSeek Chat",
      context: 100000,
      output: 8000,
    },
    gateway: { v1: "http://127.0.0.1:3425/v1" },
  });

  const settings = JSON.parse(await readFile(paths.settings, "utf8"));
  const visibility = JSON.parse(await readFile(paths.visibility, "utf8"));
  const models = JSON.parse(await readFile(paths.models, "utf8"));
  assert.equal(settings.defaultProvider, "novadesk");
  assert.equal(settings.defaultModel, "deepseek/deepseek-chat");
  // Pi reads a provider's models as an array, and needs an api and an address.
  assert.deepEqual(models.providers.novadesk.models, [{
    id: "deepseek/deepseek-chat",
    name: "DeepSeek Chat",
    api: "openai-completions",
    contextWindow: 100000,
    maxTokens: 8000,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }]);
  assert.equal(visibility.customProviders.novadesk.modelConfigurationVersion, 2);
  assert.equal(visibility.customProviders.novadesk.models[0].id, "deepseek/deepseek-chat");
  assert.equal(visibility.customProviders.novadesk.models[0].usages.language, true);
  assert.deepEqual(visibility.hidden.novadesk, []);
});

test("writes no mcp.json, which OhMyGame never reads", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-no-mcp-"));
  const paths = resolveOhMyGamePaths({ dataDir });
  await syncOhMyGameAgent({
    dataDir,
    model: { id: "xiaomi/mimo-v2.6-pro", name: "MiMo-V2.6-Pro" },
    gateway: { v1: "http://127.0.0.1:3425/v1" },
  });

  // OhMyGame hands a session only the servers from its own connections, and
  // filters Pi's MCP adapter out of its settings, so a file here is a promise
  // novadesk cannot keep.
  assert.equal(paths.mcp, undefined);
  await assert.rejects(readFile(path.join(paths.piDir, "mcp.json"), "utf8"), /ENOENT/);
});

test("builds the MCP connection OhMyGame's paste box takes", () => {
  // Gateway addresses are given as the model's `/v1`; the hub sits at the root.
  const server = novadeskMcpServer({ gateway: "http://127.0.0.1:3425/v1" });
  assert.equal(server.url, "http://127.0.0.1:3425/mcp/novadesk/hub/ohmygame");
  // NovaDesk answers a call from this computer without a key, so none is sent.
  assert.equal(server.headers, undefined);
  assert.deepEqual(ohMyGameConnections([server]), {
    mcpServers: { novadesk: { url: "http://127.0.0.1:3425/mcp/novadesk/hub/ohmygame" } },
  });

  // Somewhere else, a key has to travel with the call.
  const remote = novadeskMcpServer({ gateway: "https://novadesk.example.com/v1", key: "k" });
  assert.equal(remote.url, "https://novadesk.example.com/mcp/novadesk/hub/ohmygame");
  assert.deepEqual(remote.headers, { Authorization: "Bearer k" });

  // OhMyGame's launcher, for another agent to start instead.
  assert.deepEqual(ohMyGameConnections([ohMyGameMcpServer({ command: "/tmp/ohmygame-mcp" })]), {
    mcpServers: { ohmygame: { command: "/tmp/ohmygame-mcp" } },
  });
});

test("finds NovaDesk's address and writes the paste file where it can be found", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-hub-"));
  // The port is not fixed, so it comes from what NovaDesk wrote at startup.
  await writeFile(path.join(dir, "gateway.json"), JSON.stringify({ addr: "127.0.0.1:3425" }));
  const gateway = await novadeskGatewayUrl({ env: {}, configDir: dir });
  assert.equal(gateway, "http://127.0.0.1:3425");
  assert.equal(await novadeskGatewayUrl({ env: {}, configDir: path.join(dir, "absent") }), undefined);
  assert.equal(
    await novadeskGatewayUrl({ env: { NOVADESK_GATEWAY: "http://127.0.0.1:9/v1" }, configDir: dir }),
    "http://127.0.0.1:9/v1",
  );

  const written = await writeOhMyGameConnections([novadeskMcpServer({ gateway })], {
    filePath: path.join(dir, "novadesk-mcp-connection.json"),
  });
  assert.equal(written.changed, true);
  assert.deepEqual(JSON.parse(await readFile(written.filePath, "utf8")), {
    mcpServers: { novadesk: { url: "http://127.0.0.1:3425/mcp/novadesk/hub/ohmygame" } },
  });
  // Rewritten only when NovaDesk's address changed.
  const again = await writeOhMyGameConnections([novadeskMcpServer({ gateway })], {
    filePath: written.filePath,
  });
  assert.equal(again.changed, false);
});

test("keeps token limits inside what Pi accepts", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-limits-"));
  const paths = resolveOhMyGamePaths({ dataDir });
  // An ASR model says it has no window at all; one bad entry loses OhMyGame
  // every provider, so Pi's positive integers are filled in instead.
  await syncOhMyGameAgent({
    dataDir,
    model: { id: "xiaomi/mimo-v2.5-asr", name: "MiMo ASR", context: 0, output: 0 },
    gateway: { v1: "http://127.0.0.1:3425/v1" },
  });

  const models = JSON.parse(await readFile(paths.models, "utf8"));
  const [model] = models.providers.novadesk.models;
  assert.equal(model.contextWindow, DEFAULT_CONTEXT_WINDOW);
  assert.equal(model.maxTokens, DEFAULT_MAX_TOKENS);
  assert.ok(model.maxTokens <= model.contextWindow);

  await syncOhMyGameAgent({
    dataDir,
    model: { id: "xiaomi/mimo-v2.5-asr", name: "MiMo ASR", context: 1000, output: 4096 },
    gateway: { v1: "http://127.0.0.1:3425/v1" },
  });
  const narrowed = JSON.parse(await readFile(paths.models, "utf8")).providers.novadesk.models[0];
  assert.equal(narrowed.maxTokens, 1000, "an output limit above the window is held to it");
});

test("registers an already configured novadesk provider in model visibility", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-visibility-"));
  const paths = resolveOhMyGamePaths({ dataDir });
  await mkdir(paths.piDir, { recursive: true });
  await writeFile(paths.models, JSON.stringify({
    providers: {
      novadesk: {
        name: "novadesk",
        models: [{ id: "xiaomi/mimo-v2.6-pro" }],
      },
    },
  }));
  await writeFile(paths.visibility, JSON.stringify({
    version: 1,
    hidden: { xiaomi: [] },
    customProviders: { xiaomi: { authentication: "api_key", modelConfigurationVersion: 2 } },
  }));

  const result = await syncOhMyGameAgent({ dataDir });
  const visibility = JSON.parse(await readFile(paths.visibility, "utf8"));
  assert.equal(result.changed, true);
  assert.deepEqual(visibility.hidden.novadesk, []);
  assert.equal(visibility.customProviders.novadesk.authentication, "api_key");
  assert.equal(visibility.customProviders.novadesk.modelConfigurationVersion, 2);
  assert.ok(Array.isArray(visibility.customProviders.novadesk.models));
  assert.equal(visibility.customProviders.novadesk.models[0].id, "xiaomi/mimo-v2.6-pro");
  assert.equal(visibility.customProviders.novadesk.models[0].usages.language, true);
});

test("keeps the original API model id when updating a NovaDesk model", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-model-id-"));
  const paths = resolveOhMyGamePaths({ dataDir });
  await mkdir(paths.piDir, { recursive: true });
  await writeFile(paths.models, JSON.stringify({
    providers: {
      novadesk: {
        name: "novadesk",
        models: { "xiaomi/mimo-v2.6-pro": { id: "mimo-v2.6-pro" } },
      },
    },
  }));

  await syncOhMyGameAgent({
    dataDir,
    model: { id: "xiaomi/mimo-v2.6-pro", name: "MiMo-V2.6-Pro" },
    gateway: { url: "http://127.0.0.1:3425/v1" },
  });

  const models = JSON.parse(await readFile(paths.models, "utf8"));
  assert.equal(models.providers.novadesk.models[0].id, "mimo-v2.6-pro");
  assert.equal(models.providers.novadesk.models[0].name, "MiMo-V2.6-Pro");
});

test("connect writes a Pi-compatible provider", () => {
  const connected = connect({
    gateway: { v1: "http://127.0.0.1:3425/v1", key: "unused" },
    model: {
      id: "deepseek/deepseek-chat",
      name: "DeepSeek Chat",
      context: 100000,
      output: 8000,
    },
    models: [{
      id: "deepseek/deepseek-chat",
      name: "DeepSeek Chat",
      context: 100000,
      output: 8000,
    }, {
      id: "xiaomi/mimo-v2.6-pro",
      name: "MiMo-V2.6-Pro",
      context: 200000,
      output: 16000,
    }],
  });
  const provider = connected["providers.novadesk"];
  const model = provider.models.find((entry) => entry.id === "deepseek/deepseek-chat");
  assert.equal(provider.baseUrl, "http://127.0.0.1:3425/v1");
  assert.equal(provider.apiKey, "unused");
  assert.equal(model.contextWindow, 100000);
  assert.equal(model.maxTokens, 8000);
  assert.ok(provider.models.some((entry) => entry.id === "xiaomi/mimo-v2.6-pro"));
});

test("connect writes the models Pi reads as an array", () => {
  const { "providers.novadesk": provider } = connect({
    gateway: { v1: "http://127.0.0.1:3425/v1", key: "unused" },
    model: { id: "novadesk/xiaomi/mimo-v2.6-pro", name: "MiMo-V2.6-Pro" },
  });
  assert.ok(Array.isArray(provider.models));
  assert.equal(provider.models[0].id, "xiaomi/mimo-v2.6-pro");
  assert.equal(provider.models[0].api, "openai-completions");
});

test("declares the bundled OhMyGame icon", () => {
  assert.match(agent.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(pkg.novadesk.icon, agent.icon);
});

test("declares the display name NovaDesk should show", () => {
  assert.equal(agent.name, "Oh My Game");
  assert.equal(pkg.novadesk.name, "Oh My Game");
});

test("exposes the selected model as a non-direct agent option", () => {
  assert.deepEqual(own({ model: { id: "novadesk/xiaomi/mimo-v2.6-pro" } }), [
    { value: "novadesk/xiaomi/mimo-v2.6-pro", model: "xiaomi/mimo-v2.6-pro" },
  ]);
  assert.deepEqual(own(), [
    { value: "xiaomi/mimo-v2.6-pro", model: "xiaomi/mimo-v2.6-pro" },
  ]);
  assert.equal(agentModule.agent, agent);
  assert.equal(agentModule.connect, connect);
  assert.equal(agentModule.own, own);
});
