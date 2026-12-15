import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CroliLocalPlugin, _internal } from "../index.mjs";

const BASE = "http://127.0.0.1:18616/r/abc123/v1";
const KEY = "test-key-123456";

function fakeFetch() {
  return async (url, init) => {
    assert.match(String(url), /\/models$/);
    assert.equal(init.headers.authorization, `Bearer ${KEY}`);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          data: [
            { id: "DeepSeek-V4.1-Flash" },
            { id: "gpt-5.6-luna" },
            { id: "gpt-6.1-sol" },
            { id: "claude-sonnet-5-5" },
            { id: "gpt-5.6-sol" },
            { id: "claude-opus-5.5" },
          ],
        };
      },
    };
  };
}

function tempDirs(providers) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "croli-local-plugin-"));
  const novadesk = path.join(root, "novadesk");
  const croli = path.join(root, "croli");
  fs.mkdirSync(novadesk);
  fs.mkdirSync(croli);
  if (providers) {
    fs.writeFileSync(path.join(novadesk, "providers.json"), JSON.stringify({ providers }));
  }
  return { novadesk, croli };
}

test("declares the provider and static models", async () => {
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    fetchImpl: fakeFetch(),
  });
  const cfg = {};
  plugin.config(cfg);

  assert.equal(_internal.PROVIDER, "croli-local");
  assert.equal(cfg.provider["croli-local"].api, _internal.DEFAULT_BASE);
  assert.equal(Object.keys(cfg.provider["croli-local"].models)[0], "gpt-6.1-sol");
  assert.ok(Object.keys(cfg.provider["croli-local"].models).length >= 3);
});

test("loader uses a verified local auth connection", async () => {
  const dirs = tempDirs();
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    novadeskConfigDir: dirs.novadesk,
    croliDataDir: dirs.croli,
    fetchImpl: fakeFetch(),
  });
  const loader = await plugin.auth.loader(async () => ({
    access: KEY,
    metadata: { baseURL: BASE },
  }));

  assert.equal(loader.baseURL, BASE);
  assert.equal(loader.apiKey, KEY);
});

test("models read the live catalog and hide Luna by default", async () => {
  const dirs = tempDirs();
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    novadeskConfigDir: dirs.novadesk,
    croliDataDir: dirs.croli,
    fetchImpl: fakeFetch(),
  });
  const models = await plugin.provider.models(null, {
    auth: { access: KEY, metadata: { baseURL: BASE } },
  });

  assert.ok(models["DeepSeek-V4.1-Flash"]);
  assert.ok(models["gpt-6.1-sol"]);
  assert.equal(models["gpt-5.6-luna"], undefined);
  assert.deepEqual(Object.keys(models).slice(0, 3), [
    "gpt-6.1-sol",
    "claude-opus-5.5",
    "gpt-5.6-sol",
  ]);
});

test("automatic sign-in imports a verified provider from NovaDesk", async () => {
  const dirs = tempDirs([{ id: "crolilocal", name: "CroliLocal", chat: BASE, key: KEY }]);
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    novadeskConfigDir: dirs.novadesk,
    croliDataDir: dirs.croli,
    fetchImpl: fakeFetch(),
  });
  const authorization = await plugin.auth.methods[0].authorize();
  const result = await authorization.callback();

  assert.equal(result.type, "success");
  assert.equal(result.access, KEY);
  assert.equal(result.metadata.baseURL, BASE);
});
