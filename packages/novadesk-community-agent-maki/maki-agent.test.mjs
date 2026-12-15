// Tests for the maki-agent plugin's pure logic: the TOML provider edit, the
// session-usage reader, and the agent descriptor. They run on Node's own
// test runner (`node --test`); bun's test runner accepts the same imports.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { agent, connect } from "./maki.agent.js";
import { setTomlSection, readBridge, sync, paths } from "./sync.mjs";
import { usageSummary, readSessionUsage } from "./maki.mjs";
import { originOf } from "./service.mjs";

// ---- agent descriptor ----

test("the agent descriptor declares maki's identity and files", () => {
  assert.equal(agent.id, "maki");
  assert.equal(agent.bin, "maki");
  assert.equal(agent.prefix, "novadesk/");
  assert.equal(agent.model, "model");
  assert.equal(agent.launch.model, "-m");
  assert.equal(agent.launch.env.NOVADESK_API_KEY, "{key}");
  // mcp/mcpFormat are deliberately absent: novadesk rejects maki's TOML layout.
  assert.equal(agent.library.mcpFormat, undefined);
  assert.equal(agent.library.mcp, undefined);
  assert.ok(agent.library.skills);
  assert.ok(agent.library.instructions);
});

test("connect writes the gateway provider into the bridge, keyed by path", () => {
  const gateway = { v1: "http://127.0.0.1:8787/v1", key: "sk-test" };
  const written = connect({ gateway });
  assert.equal(written["provider.base_url"], gateway.v1);
  assert.equal(written["provider.api_key_env"], "NOVADESK_API_KEY");
  assert.equal(written["provider.protocol"], "openai");
  assert.equal(written["provider.discover_models"], true);
  // The key never enters the bridge; launch.env supplies it.
  assert.equal(JSON.stringify(written).includes(gateway.key), false);
});

// ---- TOML editing ----

test("setTomlSection replaces an existing [novadesk] section", () => {
  const text = "[keep]\nbase_url = \"old\"\n\n[novadesk]\nbase_url = \"stale\"\n";
  const next = setTomlSection(text, "novadesk", { base_url: "http://new", display_name: "NovaDesk" });
  assert.match(next, /\[keep\]\nbase_url = "old"/);
  assert.match(next, /\[novadesk\]\nbase_url = "http:\/\/new"\ndisplay_name = "NovaDesk"\n/);
  assert.doesNotMatch(next, /stale/);
});

test("setTomlSection appends a [novadesk] section when absent", () => {
  const next = setTomlSection("[other]\nx = 1\n", "novadesk", { base_url: "http://x" });
  assert.match(next, /\[other\]\nx = 1\n\n\[novadesk\]\nbase_url = "http:\/\/x"\n/);
});

test("setTomlSection on an empty file writes just the section", () => {
  const next = setTomlSection("", "novadesk", { protocol: "openai" });
  assert.equal(next, '[novadesk]\nprotocol = "openai"\n');
});

// ---- bridge and sync ----

function withTempConfig(fn) {
  const dir = mkdtempSync(join(tmpdir(), "maki-agent-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("sync reads the bridge and writes the model and provider", () => {
  withTempConfig((dir) => {
    const configDir = join(dir, "config");
    const stateDir = join(dir, "state");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(stateDir, { recursive: true });
    const bridgeFile = join(configDir, "novadesk-agent.json");
    writeFileSync(
      bridgeFile,
      JSON.stringify({
        model: "novadesk/gpt-5",
        provider: { base_url: "http://127.0.0.1:8787/v1", api_key_env: "NOVADESK_API_KEY" },
      })
    );

    const env = {
      NOVADESK_MAKI_CONFIG: configDir,
      NOVADESK_MAKI_STATE: stateDir,
    };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      const result = sync({ configFile: bridgeFile });
      assert.equal(result.ok, true);
      assert.equal(readFileSync(join(stateDir, "model"), "utf8").trim(), "novadesk/gpt-5");
      const providers = readFileSync(join(configDir, "providers.toml"), "utf8");
      assert.match(providers, /\[novadesk\]/);
      assert.match(providers, /base_url = "http:\/\/127.0.0.1:8787\/v1"/);
    } finally {
      process.env = saved;
    }
  });
});

test("sync without a bridge reports failure without writing", () => {
  withTempConfig((dir) => {
    const stateDir = join(dir, "state");
    mkdirSync(stateDir, { recursive: true });
    const saved = { ...process.env };
    Object.assign(process.env, { NOVADESK_MAKI_STATE: stateDir });
    try {
      const result = sync({ configFile: join(dir, "missing.json") });
      assert.equal(result.ok, false);
      assert.equal(result.applied, false);
    } finally {
      process.env = saved;
    }
  });
});

// ---- session usage ----

function fakeSession(dir, id, records) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.jsonl`), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

test("readSessionUsage sums token_usage across meta records", () => {
  withTempConfig((dir) => {
    const stateDir = join(dir, "state", "sessions");
    fakeSession(stateDir, "abc", [
      { t: "header", model: "novadesk/gpt-5", cwd: "/x" },
      { t: "msg", d: { role: "user" } },
      { t: "meta", title: "t1", token_usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 1, cache_read_input_tokens: 2 } },
      { t: "meta", token_usage: { input_tokens: 20, output_tokens: 8 } },
    ]);
    const saved = { ...process.env };
    Object.assign(process.env, { NOVADESK_MAKI_STATE: join(dir, "state") });
    try {
      const usage = readSessionUsage("abc");
      assert.equal(usage.title, "t1");
      assert.equal(usage.model, "novadesk/gpt-5");
      assert.equal(usage.input, 30);
      assert.equal(usage.output, 13);
      assert.equal(usage.cacheWrite, 1);
      assert.equal(usage.cacheRead, 2);
    } finally {
      process.env = saved;
    }
  });
});

test("usageSummary aggregates sessions by model", () => {
  withTempConfig((dir) => {
    const sessionsDir = join(dir, "state", "sessions");
    fakeSession(sessionsDir, "s1", [
      { t: "header", model: "novadesk/gpt-5" },
      { t: "meta", token_usage: { input_tokens: 100, output_tokens: 50 } },
    ]);
    fakeSession(sessionsDir, "s2", [
      { t: "header", model: "novadesk/haiku" },
      { t: "meta", token_usage: { input_tokens: 200, output_tokens: 10 } },
    ]);
    const saved = { ...process.env };
    Object.assign(process.env, { NOVADESK_MAKI_STATE: join(dir, "state") });
    try {
      const summary = usageSummary([{ id: "s1" }, { id: "s2" }, { id: "missing" }]);
      assert.equal(summary.total, 2);
      assert.equal(summary.tokens, 360);
      assert.equal(summary.byModel.length, 2);
      // Sorted by total tokens descending: haiku (210) before gpt-5 (150).
      assert.equal(summary.byModel[0].model, "novadesk/haiku");
      assert.equal(summary.byModel[0].tokens, 210);
      assert.equal(summary.byModel[1].tokens, 150);
    } finally {
      process.env = saved;
    }
  });
});

// ---- origin handling ----

test("originOf prefers the uiOrigin a page hands over request headers", () => {
  const url = new URL("http://127.0.0.1:3498/?uiOrigin=https://app.example.com");
  const req = { headers: { origin: "https://evil.example.com" } };
  assert.equal(originOf(req, url), "https://app.example.com");
});

test("originOf falls back to the Origin header and rejects bad values", () => {
  const url = new URL("http://127.0.0.1:3498/");
  assert.equal(originOf({ headers: { origin: "https://app.example.com" } }, url), "https://app.example.com");
  const bad = new URL("http://127.0.0.1:3498/?uiOrigin=ftp://app.example.com");
  assert.equal(originOf({ headers: {} }, bad), null);
  const credentialed = new URL("http://127.0.0.1:3498/?uiOrigin=http://user:pass@evil.example.com");
  assert.equal(originOf({ headers: {} }, credentialed), null);
});

// ---- paths ----

test("paths reports the bridge, providers and model locations", () => {
  const p = paths({});
  assert.match(p.bridge, /novadesk-agent\.json$/);
  assert.match(p.providers, /providers\.toml$/);
  assert.match(p.model, /model$/);
});

// ---- module shape ----

test("the host part default-exports a plugin function", async () => {
  const mod = await import("./index.mjs");
  assert.equal(typeof mod.default, "function");
});
