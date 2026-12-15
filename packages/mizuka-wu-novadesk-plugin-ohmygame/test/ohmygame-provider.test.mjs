import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncOhMyGameProvider } from "../lib/ohmygame-provider.mjs";

test("synchronizes provider metadata and model definitions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-"));
  const novadeskConfigDir = path.join(root, "novadesk");
  const ohmygameDataDir = path.join(root, "ohmygame");

  await import("node:fs/promises").then(({ mkdir }) => mkdir(novadeskConfigDir, { recursive: true }));
  await writeFile(path.join(novadeskConfigDir, "providers.json"), JSON.stringify({
    providers: [{
      id: "demo",
      name: "Demo Provider",
      chat: "https://api.demo.test/v1",
    }],
  }));

  const result = await syncOhMyGameProvider({
    provider: "demo",
    novadeskConfigDir,
    ohmygameDataDir,
    models: [{
      id: "demo-model",
      name: "Demo Model",
      contextWindow: 100000,
      maxTokens: 20000,
      reasoning: true,
      supportsImages: true,
    }],
  });

  assert.equal(result.changed, true);
  const models = JSON.parse(await readFile(path.join(ohmygameDataDir, "pi-agent", "models.json"), "utf8"));
  const visibility = JSON.parse(await readFile(path.join(ohmygameDataDir, "model-visibility.json"), "utf8"));
  assert.equal(models.providers.demo.baseUrl, "https://api.demo.test/v1");
  assert.deepEqual(models.providers.demo.models[0].input, ["text", "image"]);
  assert.equal(visibility.customProviders.demo.modelConfigurationVersion, 2);
  assert.equal(visibility.customProviders.demo.models[0].usages.language, true);
});

test("dry-run does not touch OhMyGame files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-dry-"));
  const novadeskConfigDir = path.join(root, "novadesk");
  const ohmygameDataDir = path.join(root, "ohmygame");

  await import("node:fs/promises").then(({ mkdir }) => mkdir(novadeskConfigDir, { recursive: true }));
  await writeFile(path.join(novadeskConfigDir, "providers.json"), JSON.stringify({
    providers: [{
      id: "demo",
      name: "Demo Provider",
      chat: "https://api.demo.test/v1",
    }],
  }));

  const result = await syncOhMyGameProvider({
    provider: "demo",
    novadeskConfigDir,
    ohmygameDataDir,
    dryRun: true,
    models: [{ id: "demo-model" }],
  });

  assert.equal(result.changed, true);
  await assert.rejects(
    () => readFile(path.join(ohmygameDataDir, "pi-agent", "models.json"), "utf8"),
  );
});
