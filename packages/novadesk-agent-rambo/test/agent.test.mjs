import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { agent, connect } from "../agents/rambo-macos.mjs";
import { agent as windowsAgent } from "../agents/rambo-windows.mjs";
import { agent as linuxAgent } from "../agents/rambo-linux.mjs";
import {
  _internal,
  parseBridge,
  pathsFor,
  syncOnce
} from "../src/config-sync.mjs";
import { buildModelCatalog } from "../src/model-catalog.mjs";
import {
  captureOwnedConfig,
  mergeRamboConfig,
  restoreOwnedConfig
} from "../src/toml.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const agentIcon = "https://raw.githubusercontent.com/jiawei666/novadesk-agent-rambo/v0.1.8/assets/rambo.png";
const bridgeValue = {
  managedBy: "novadesk",
  baseURL: "http://127.0.0.1:4312/v1",
  apiKey: "novadesk-test-key",
  model: "provider/model"
};
const auth = {
  command: "/bin/cat",
  args: ["/tmp/novadesk-token"]
};

function readPngAlpha(png) {
  const chunks = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IDAT") chunks.push(data);
    offset += length + 12;
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(png[24], 8);
  assert.equal(png[25], 6);
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  const raw = inflateSync(Buffer.concat(chunks));
  const pixels = Array.from({ length: height }, () => Buffer.alloc(stride));
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const source = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? pixels[y][x - bytesPerPixel] : 0;
      const above = y ? pixels[y - 1][x] : 0;
      const upperLeft = y && x >= bytesPerPixel ? pixels[y - 1][x - bytesPerPixel] : 0;
      let predictor;
      if (filter === 0) predictor = 0;
      else if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else {
        const estimate = left + above - upperLeft;
        const leftDistance = Math.abs(estimate - left);
        const aboveDistance = Math.abs(estimate - above);
        const upperLeftDistance = Math.abs(estimate - upperLeft);
        predictor = leftDistance <= aboveDistance && leftDistance <= upperLeftDistance
          ? left
          : aboveDistance <= upperLeftDistance ? above : upperLeft;
      }
      pixels[y][x] = (source[x] + predictor) & 0xff;
    }
  }
  return (x, y) => pixels[y][x * bytesPerPixel + 3];
}

function svgIcon(pkg) {
  assert.match(pkg.novadesk.icon, /^data:image\/svg\+xml;base64,/u);
  return Buffer.from(pkg.novadesk.icon.split(",", 2)[1], "base64").toString("utf8");
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "novadesk-agent-rambo-"));
  const stateDirectory = join(directory, "state");
  mkdirSync(stateDirectory, { recursive: true });
  return {
    directory,
    paths: {
      bridgePath: join(stateDirectory, "bridge.json"),
      statePath: join(stateDirectory, "owned-config.json"),
      tokenPath: join(stateDirectory, "token"),
      stateDirectory,
      catalogPath: join(stateDirectory, "models.json"),
      catalogMetaPath: join(stateDirectory, "models-meta.json"),
      targetPath: join(directory, "Rambo", "codex-home", "config.toml"),
      platform: "darwin"
    }
  };
}

function gatewayCatalogResponse() {
  return {
    object: "list",
    data: [
      {
        id: "provider/model",
        display_name: "Provider Model",
        max_input_tokens: 200000,
        supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }],
        modalities: { input: ["text", "image"] },
        supported_parameters: ["tools", "reasoning"],
        service_tiers: [{ id: "priority", name: "Fast", description: "Faster" }]
      },
      {
        id: "provider/model-alt",
        display_name: "Provider Model Alt",
        max_input_tokens: 100000
      }
    ]
  };
}

function catalogFetch(payload = gatewayCatalogResponse()) {
  return async (url, options) => {
    assert.equal(String(url), "http://127.0.0.1:4312/v1/models");
    assert.equal(options.headers.authorization, `Bearer ${bridgeValue.apiKey}`);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
}

test("package publishes both rounded icon entry points and v0.1.8 metadata", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const logo = readFileSync(join(root, "assets/rambo.png"));
  const svg = svgIcon(pkg);
  assert.ok(pkg.keywords.includes("novadesk-plugin"));
  assert.ok(pkg.keywords.includes("novadesk-agent"));
  assert.equal(pkg.version, "0.1.8");
  assert.equal(pkg.main, "./main.mjs");
  assert.equal(pkg.novadesk.agent, "./agents/rambo-macos.mjs");
  assert.match(svg, /viewBox="0 0 24 24"/u);
  assert.match(svg, /<rect[^>]*width="24"[^>]*height="24"[^>]*rx="7\.636"/u);
  assert.match(svg, /clip-path="url\(#r\)"/u);
  assert.match(svg, /href="data:image\/png;base64,/u);
  assert.doesNotMatch(svg, /https?:\/\/(?!www\.w3\.org\/2000\/svg(?=["'\s]))/u);
  assert.ok(existsSync(join(root, pkg.novadesk.agent)));
  assert.ok(existsSync(join(root, pkg.main)));
  assert.deepEqual([...logo.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(logo.readUInt32BE(16) >= 112);
  assert.equal(logo.readUInt32BE(16), logo.readUInt32BE(20));
  assert.equal(logo[24], 8);
  assert.ok([2, 6].includes(logo[25]));
  const alpha = readPngAlpha(logo);
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(logo.readUInt32BE(16) - 1, 0), 0);
  assert.equal(alpha(0, logo.readUInt32BE(20) - 1), 0);
  assert.equal(alpha(logo.readUInt32BE(16) - 1, logo.readUInt32BE(20) - 1), 0);
  assert.equal(alpha(logo.readUInt32BE(16) / 2, logo.readUInt32BE(20) / 2), 255);
});

test("Agent descriptors use NovaDesk private state and keep Rambo free of bridge files", () => {
  assert.equal(agent.id, "rambo");
  assert.equal(agent.icon, agentIcon);
  assert.equal(agent.dir, "/Applications/Rambo.app");
  assert.equal(agent.config, "~/.config/novadesk/agent-state/rambo/bridge.json");
  assert.equal(agent.model, "model");
  assert.equal("library" in agent, false);
  assert.equal(windowsAgent.dir, "$LOCALAPPDATA/Programs/Rambo");
  assert.equal(windowsAgent.config, "$APPDATA/novadesk/agent-state/rambo/bridge.json");
  assert.equal(linuxAgent.dir, "~/.config/Rambo");
  assert.equal(linuxAgent.config, "~/.config/novadesk/agent-state/rambo/bridge.json");
});

test("Agent files load in NovaDesk's script engine and return only the bridge payload", () => {
  for (const file of ["rambo-macos.mjs", "rambo-windows.mjs", "rambo-linux.mjs"]) {
    const source = readFileSync(join(root, "agents", file), "utf8");
    assert.doesNotMatch(source, /\b(?:URL|import\.meta|process|Buffer|require)\b/u);
    const sandbox = vm.createContext({});
    new vm.Script(
      source
        .replaceAll("export const agent = ", "agent = ")
        .replaceAll("export function connect(", "connect = function (")
    ).runInContext(sandbox);
    assert.equal(sandbox.agent.id, "rambo");
    assert.equal(sandbox.agent.icon, agentIcon);
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.connect({ gateway: {
      v1: "http://127.0.0.1:4312/v1",
      key: "novadesk-test-key"
    } }))), {
      baseURL: "http://127.0.0.1:4312/v1",
      apiKey: "novadesk-test-key",
      managedBy: "novadesk"
    });
  }
  assert.deepEqual(connect({ gateway: {
    v1: "http://127.0.0.1:4312/v1",
    key: "novadesk-test-key"
  } }), {
    baseURL: "http://127.0.0.1:4312/v1",
    apiKey: "novadesk-test-key",
    managedBy: "novadesk"
  });
});

test("platform paths and auth commands keep the key outside Rambo TOML", () => {
  const mac = pathsFor({
    platform: "darwin",
    home: "/Users/ada",
    environment: {}
  });
  assert.equal(mac.bridgePath, "/Users/ada/.config/novadesk/agent-state/rambo/bridge.json");
  assert.equal(mac.catalogPath, "/Users/ada/.config/novadesk/agent-state/rambo/models.json");
  assert.equal(
    mac.catalogMetaPath,
    "/Users/ada/.config/novadesk/agent-state/rambo/models-meta.json"
  );
  assert.equal(
    mac.targetPath,
    "/Users/ada/Library/Application Support/Rambo/codex-home/config.toml"
  );
  const windows = pathsFor({
    platform: "win32",
    home: "C:\\Users\\Ada",
    environment: { APPDATA: "C:\\Users\\Ada\\AppData\\Roaming" }
  });
  assert.equal(
    windows.targetPath,
    "C:\\Users\\Ada\\AppData\\Roaming\\Rambo\\codex-home\\config.toml"
  );
  assert.deepEqual(_internal.credentialCommand(windows), {
    command: "cmd.exe",
    args: [
      "/d",
      "/c",
      "type",
      "C:\\Users\\Ada\\AppData\\Roaming\\novadesk\\agent-state\\rambo\\token"
    ]
  });
});

test("bridge parsing accepts loopback HTTP and rejects unsafe URLs or values", () => {
  assert.deepEqual(parseBridge(bridgeValue), {
    baseUrl: "http://127.0.0.1:4312/v1",
    apiKey: "novadesk-test-key",
    model: "provider/model"
  });
  for (const baseURL of [
    "http://gateway.example/v1",
    "https://user:pass@gateway.example/v1",
    "https://gateway.example/v1?token=secret",
    "https://gateway.example/private"
  ]) {
    assert.throws(() => parseBridge({ ...bridgeValue, baseURL }));
  }
  assert.throws(() => parseBridge({ ...bridgeValue, apiKey: "secret\nforged" }));
  assert.equal(parseBridge({ ...bridgeValue, managedBy: "other" }), null);
});

test("gateway catalog conversion supplies Codex reasoning and capability metadata", () => {
  const catalog = buildModelCatalog(gatewayCatalogResponse(), "provider/model");
  assert.equal(catalog.models.length, 2);
  assert.deepEqual(catalog.models.map(model => model.slug), [
    "provider/model",
    "provider/model-alt"
  ]);
  assert.equal(catalog.models[0].description, "Provider Model");
  assert.equal(catalog.models[0].context_window, 200000);
  assert.equal(catalog.models[0].max_context_window, 200000);
  assert.deepEqual(catalog.models[0].input_modalities, ["text", "image"]);
  assert.deepEqual(catalog.models[0].supported_reasoning_levels, [
    { effort: "low", description: "Fast responses with lighter reasoning" },
    { effort: "high", description: "Greater reasoning depth for complex problems" }
  ]);
  assert.deepEqual(catalog.models[0].service_tiers, [{
    id: "priority",
    name: "Fast",
    description: "Faster"
  }]);

  const fallback = buildModelCatalog({ data: [] }, "provider/missing");
  assert.deepEqual(fallback.models.map(model => model.slug), ["provider/missing"]);
});

test("TOML merge owns model, provider, and auth fields while preserving unrelated config", () => {
  const original = `# keep this comment
model = "old-model" # keep trailing comment
model_provider = "openai"
approval_policy = "read-only"
model_catalog_json = "/old/catalog.json"

[model_providers.novadesk]
name = "Old NovaDesk"
experimental_bearer_token = "old-secret"

[model_providers.novadesk.auth]
command = "/old/helper"

[other]
enabled = true
`;
  const merged = mergeRamboConfig(original, {
    model: "new-model",
    baseUrl: "https://novadesk.example/v1"
  }, auth, "/tmp/novadesk-models.json");
  assert.match(merged, /^# keep this comment\nmodel = "new-model"\nmodel_provider = "novadesk"/u);
  assert.match(merged, /model_catalog_json = "\/tmp\/novadesk-models\.json"/u);
  assert.match(merged, /approval_policy = "read-only"/u);
  assert.match(merged, /\[model_providers\.novadesk\]/u);
  assert.match(merged, /base_url = "https:\/\/novadesk\.example\/v1"/u);
  assert.match(merged, /\[model_providers\.novadesk\.auth\]\ncommand = "\/bin\/cat"/u);
  assert.match(merged, /args = \["\/tmp\/novadesk-token"\]/u);
  assert.match(merged, /\[other\]\nenabled = true/u);
  assert.equal(merged.includes("old-secret"), false);
  assert.equal(merged.includes("old-model"), false);

  const snapshot = captureOwnedConfig(original);
  const current = merged.replace('approval_policy = "read-only"', 'approval_policy = "never"');
  const restored = restoreOwnedConfig(current, snapshot);
  assert.match(restored, /model = "old-model" # keep trailing comment/u);
  assert.match(restored, /model_provider = "openai"/u);
  assert.match(restored, /model_catalog_json = "\/old\/catalog\.json"/u);
  assert.match(restored, /approval_policy = "never"/u);
  assert.match(restored, /\[model_providers\.novadesk\]\nname = "Old NovaDesk"/u);
  assert.equal(restored.includes("new-model"), false);
});

test("sync writes command auth, preserves unrelated edits, and restores owned fields", async () => {
  const { directory, paths } = fixture();
  try {
    mkdirSync(dirname(paths.targetPath), { recursive: true });
    writeFileSync(paths.targetPath, `model = "native-model"
model_provider = "openai"
approval_policy = "read-only"
model_catalog_json = "/old/catalog.json"

[other]
value = "keep"
`, { mode: 0o640 });
    writeFileSync(paths.bridgePath, JSON.stringify(bridgeValue));

    assert.equal(await syncOnce(paths, { fetchImpl: catalogFetch() }), "connected");
    const connected = readFileSync(paths.targetPath, "utf8");
    assert.match(connected, /model = "provider\/model"/u);
    assert.match(connected, /model_provider = "novadesk"/u);
    assert.ok(connected.includes(`model_catalog_json = "${paths.catalogPath}"`));
    assert.match(connected, /\[model_providers\.novadesk\.auth\]/u);
    assert.ok(connected.includes(`args = ["${paths.tokenPath}"]`));
    assert.equal(connected.includes(bridgeValue.apiKey), false);
    assert.equal(readFileSync(paths.tokenPath, "utf8"), bridgeValue.apiKey);
    assert.equal(statSync(paths.tokenPath).mode & 0o777, 0o600);
    const catalog = JSON.parse(readFileSync(paths.catalogPath, "utf8"));
    assert.deepEqual(catalog.models.map(model => model.slug), [
      "provider/model",
      "provider/model-alt"
    ]);
    assert.equal(catalog.models[0].display_name, "Provider Model");
    assert.equal(catalog.models[0].context_window, 200000);
    assert.deepEqual(catalog.models[0].input_modalities, ["text", "image"]);

    writeFileSync(paths.targetPath, connected.replace(
      'approval_policy = "read-only"',
      'approval_policy = "never"'
    ));
    chmodSync(paths.targetPath, 0o640);
    assert.equal(await syncOnce(paths, { fetchImpl: catalogFetch() }), "connected");
    rmSync(paths.bridgePath);
    assert.equal(await syncOnce(paths), "restored");

    const restored = readFileSync(paths.targetPath, "utf8");
    assert.match(restored, /model = "native-model"/u);
    assert.match(restored, /model_provider = "openai"/u);
    assert.match(restored, /approval_policy = "never"/u);
    assert.match(restored, /model_catalog_json = "\/old\/catalog\.json"/u);
    assert.match(restored, /\[other\]\nvalue = "keep"/u);
    assert.doesNotMatch(restored, /\[model_providers\.novadesk/u);
    assert.equal(statSync(paths.targetPath).mode & 0o777, 0o640);
    assert.equal(existsSync(paths.tokenPath), false);
    assert.equal(existsSync(paths.statePath), false);
    assert.equal(existsSync(paths.catalogPath), false);
    assert.equal(existsSync(paths.catalogMetaPath), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an existing v2 snapshot gains model catalog ownership without losing its restore data", async () => {
  const { directory, paths } = fixture();
  try {
    mkdirSync(dirname(paths.targetPath), { recursive: true });
    writeFileSync(paths.targetPath, `model = "provider/model"
model_provider = "novadesk"

[model_providers.novadesk]
name = "NovaDesk"
`);
    writeFileSync(paths.statePath, JSON.stringify({
      schema: "novadesk-agent-rambo.owned-config.v2",
      targetExisted: true,
      mode: 0o640,
      owned: {
        model: 'model = "native-model"',
        modelProvider: 'model_provider = "openai"',
        providerSections: []
      }
    }));
    writeFileSync(paths.bridgePath, JSON.stringify(bridgeValue));

    assert.equal(await syncOnce(paths, { fetchImpl: catalogFetch() }), "connected");
    const migrated = JSON.parse(readFileSync(paths.statePath, "utf8"));
    assert.equal(migrated.schema, "novadesk-agent-rambo.owned-config.v3");
    assert.equal(migrated.owned.modelCatalogJson, null);
    assert.equal(migrated.owned.model, 'model = "native-model"');

    rmSync(paths.bridgePath);
    assert.equal(await syncOnce(paths), "restored");
    const restored = readFileSync(paths.targetPath, "utf8");
    assert.match(restored, /model = "native-model"/u);
    assert.match(restored, /model_provider = "openai"/u);
    assert.doesNotMatch(restored, /model_catalog_json/u);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("catalog polling respects the refresh interval and retries after it expires", async () => {
  const { directory, paths } = fixture();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify(gatewayCatalogResponse()), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  try {
    writeFileSync(paths.bridgePath, JSON.stringify(bridgeValue));
    assert.equal(await syncOnce(paths, { fetchImpl, now: () => 10_000 }), "connected");
    assert.equal(calls, 1);
    assert.equal(await syncOnce(paths, { fetchImpl, now: () => 20_000 }), "connected");
    assert.equal(calls, 1);
    assert.equal(await syncOnce(paths, {
      fetchImpl,
      now: () => 10_000 + _internal.CATALOG_REFRESH_INTERVAL_MS
    }), "connected");
    assert.equal(calls, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("sync removes a generated config when no original file existed", async () => {
  const { directory, paths } = fixture();
  try {
    writeFileSync(paths.bridgePath, JSON.stringify(bridgeValue));
    assert.equal(await syncOnce(paths, { fetchImpl: catalogFetch() }), "connected");
    assert.ok(existsSync(paths.targetPath));
    assert.ok(existsSync(paths.tokenPath));
    assert.ok(existsSync(paths.catalogPath));
    rmSync(paths.bridgePath);
    assert.equal(await syncOnce(paths), "restored");
    assert.equal(existsSync(paths.targetPath), false);
    assert.equal(existsSync(paths.tokenPath), false);
    assert.equal(existsSync(paths.catalogPath), false);
    assert.equal(existsSync(paths.catalogMetaPath), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
