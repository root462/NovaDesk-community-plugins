import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { PassThrough, Writable } from "node:stream";
import test from "node:test";

const require = createRequire(import.meta.url);
const { ToolboxEngine } = require("../src/toolbox/engine.js");
const { createServer } = require("../src/toolbox/mcp.js");
const { isPublicAddress, normalizeHost } = require("../src/toolbox/network.js");

async function tempDir() {
  return mkdtemp(path.join(os.tmpdir(), "coffusio-toolbox-"));
}

function makeServer(workspace, options = {}) {
  const messages = [];
  const input = new PassThrough();
  const output = new Writable({ write(chunk, _encoding, callback) {
    for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) messages.push(JSON.parse(line));
    callback();
  } });
  const server = createServer({ workspace, input, output, ...options });
  return { ...server, messages };
}

async function rpc(server, id, method, params = {}) {
  const before = server.messages.length;
  await server.handle({ jsonrpc: "2.0", id, method, params });
  return server.messages.slice(before).find(message => message.id === id);
}

test("toolbox network targets require exact allowlisting and private opt-in", async t => {
  const workspace = await tempDir();
  t.after(() => rm(workspace, { recursive: true, force: true }));

  assert.equal(normalizeHost("[::1]"), "::1");
  assert.throws(() => normalizeHost("https://example.com"), /主机名或 IP/);
  assert.throws(() => normalizeHost("example.com:443"), /主机名或 IP/);
  assert.equal(isPublicAddress("127.0.0.1"), false);
  assert.equal(isPublicAddress("192.168.1.10"), false);
  assert.equal(isPublicAddress("8.8.8.8"), true);

  const disabled = new ToolboxEngine({ workspace });
  await assert.rejects(disabled.execute("resolve_host", { host: "127.0.0.1" }), /not in --allow-host/);
  await assert.rejects(disabled.execute("inspect_http", { url: "http://127.0.0.1:1/" }), /not in --allow-host/);
  assert.ok(!disabled.catalog().tools.some(tool => tool.name === "ida_call"));

  const listed = new ToolboxEngine({ workspace, allowedHosts: ["127.0.0.1"] });
  await assert.rejects(listed.execute("resolve_host", { host: "127.0.0.1" }), /private or reserved/);

  const local = new ToolboxEngine({ workspace, allowedHosts: ["127.0.0.1"], allowPrivateNetwork: true });
  const result = await local.execute("resolve_host", { host: "127.0.0.1" });
  assert.equal(result.host, "127.0.0.1");
  assert.ok(result.addresses.some(address => address.address === "127.0.0.1"));
});

test("HTTP requests pin the allowlisted resolved address and require private opt-in", async t => {
  const workspace = await tempDir();
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const http = createHttpServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<title>local fixture</title><p>ok</p>");
  });
  await new Promise((resolve, reject) => {
    http.once("error", reject);
    http.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise(resolve => http.close(resolve)));
  const address = http.address();
  const url = `http://127.0.0.1:${address.port}/`;

  const scoped = new ToolboxEngine({ workspace, allowedHosts: ["127.0.0.1"] });
  await assert.rejects(scoped.execute("inspect_http", { url }), /private or reserved/);
  const local = new ToolboxEngine({ workspace, allowedHosts: ["127.0.0.1"], allowPrivateNetwork: true });
  const result = await local.execute("inspect_http", { url });
  assert.equal(result.status, 200);
  assert.equal(result.title, "local fixture");
  await assert.rejects(local.execute("inspect_http", { url, method: "POST" }), /--allow-active/);
  await assert.rejects(local.execute("inspect_http", { url, headers: { Host: "other.example" } }), /Host header/);
  const active = new ToolboxEngine({ workspace, allowedHosts: ["127.0.0.1"], allowPrivateNetwork: true, allowActiveMethods: true });
  assert.equal((await active.execute("inspect_http", { url, method: "POST", body: "fixture-only" })).status, 200);
});

test("local artifact tools analyze and patch a copy while preserving the source", async t => {
  const workspace = await tempDir();
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const source = Buffer.from("ORIGINAL-TEST-SAMPLE", "ascii");
  await writeFile(path.join(workspace, "sample.bin"), source);
  const engine = new ToolboxEngine({ workspace });

  const decoded = await engine.execute("decode_text", { text: "4f4b", mode: "hex_decode" });
  assert.equal(decoded.result, "OK");
  const analyzed = await engine.execute("analyze_binary", { file: "sample.bin" });
  assert.equal(analyzed.file, "sample.bin");
  assert.equal(analyzed.bytes, source.length);

  const patch = await engine.execute("patch_bytes", {
    file: "sample.bin",
    expectedSha256: createHash("sha256").update(source).digest("hex"),
    patches: [{ offset: 0, expected: "4f", replace: "4e" }]
  });
  assert.equal(patch.sourceUnchanged, true);
  assert.equal((await readFile(path.join(workspace, "sample.bin"))).toString("ascii"), "ORIGINAL-TEST-SAMPLE");
  assert.equal((await readFile(path.join(workspace, patch.file))).toString("ascii"), "NRIGINAL-TEST-SAMPLE");
  assert.equal(patch.patches.length, 1);

  const outside = path.join(path.dirname(workspace), `outside-${path.basename(workspace)}.bin`);
  await writeFile(outside, Buffer.from("outside"));
  t.after(() => rm(outside, { force: true }));
  await assert.rejects(engine.execute("analyze_binary", { file: `../${path.basename(outside)}` }), /超出当前工作目录/);
});

test("stdio MCP advertises actual tools and hides IDA unless explicitly enabled", async t => {
  const workspace = await tempDir();
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const server = makeServer(workspace);
  const initialized = await rpc(server, 1, "initialize", { protocolVersion: "2024-11-05" });
  assert.equal(initialized.result.serverInfo.name, "coffusio-coldcoffee-toolbox");
  const listed = await rpc(server, 2, "tools/list");
  const names = listed.result.tools.map(tool => tool.name);
  assert.ok(names.includes("analyze_binary"));
  assert.ok(names.includes("start_workflow"));
  assert.ok(names.includes("task_status"));
  assert.ok(names.includes("cancel_task"));
  assert.ok(!names.includes("ida_call"));
  assert.equal(names.length, 22);
  assert.ok(!names.some(name => name.startsWith("relay_")));
  const startSchema = listed.result.tools.find(tool => tool.name === "start_workflow").inputSchema;
  assert.ok(!("useIda" in startSchema.properties));
  assert.ok(!("idaUrl" in startSchema.properties));

  const idaServer = makeServer(workspace, { enableIda: true });
  const idaList = await rpc(idaServer, 3, "tools/list");
  const idaNames = idaList.result.tools.map(tool => tool.name);
  assert.ok(idaNames.includes("ida_connect"));
  assert.ok(idaNames.includes("ida_call"));
  const idaWorkflow = idaList.result.tools.find(tool => tool.name === "start_workflow").inputSchema;
  assert.ok("useIda" in idaWorkflow.properties);
});

test("MCP server requires an explicit workspace", () => {
  assert.throws(() => createServer({ input: new PassThrough(), output: new PassThrough() }), /workspace must be an explicit directory/);
});

test("optional relay validates its endpoint and stays hidden until configured", async () => {
  const { validateBaseUrl, RelayClient, MAX_PROMPT_CHARS } = require('../src/toolbox/relay');
  const allowedHosts = ['relay.example.com'];
  assert.throws(() => validateBaseUrl('http://relay.example.com/v1', { allowedHosts }), /HTTPS/);
  assert.throws(() => validateBaseUrl('https://relay.example.com/v1'), /allow-host/);
  assert.throws(() => validateBaseUrl('https://user:pass@relay.example.com/v1', { allowedHosts }), /credentials/i);
  assert.throws(() => validateBaseUrl('https://relay.example.com/v1?key=abc', { allowedHosts }), /query|fragment/i);
  assert.throws(() => validateBaseUrl('https://10.0.0.5/v1', { allowedHosts: ['10.0.0.5'] }), /private/i);
  assert.throws(() => new RelayClient({ baseUrl: 'https://relay.example.com/v1', apiKey: '' }), /API key/);

  const calls = [];
  const relay = new RelayClient({
    baseUrl: 'https://relay.example.com/v1',
    apiKey: 'test-key',
    model: 'test-model',
    allowedHosts: ['relay.example.com'],
    transport: async (url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === 'GET') return { status: 200, truncated: false, body: JSON.stringify({ data: [{ id: 'test-model' }] }) };
      return {
        status: 200,
        truncated: false,
        body: JSON.stringify({
          model: 'test-model',
          choices: [{ message: { content: 'relayed answer' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        }),
      };
    },
  });

  const status = relay.status();
  assert.equal(status.enabled, true);
  assert.equal(status.defaultModel, 'test-model');
  assert.ok(!JSON.stringify(status).includes('test-key'));

  assert.deepEqual((await relay.listModels()).models, ['test-model']);
  const completion = await relay.complete({ prompt: 'hello' });
  assert.equal(completion.text, 'relayed answer');
  assert.equal(completion.externalRequest, true);
  assert.equal(completion.locallyPersisted, false);
  assert.equal(calls[1].body.model, 'test-model');
  assert.equal(calls[1].body.stream, false);
  await assert.rejects(() => relay.complete({ prompt: 'x'.repeat(MAX_PROMPT_CHARS + 1) }), /prompt/);

  const workspace = await tempDir();
  const baseServer = makeServer(workspace);
  const baseNames = (await rpc(baseServer, 5, 'tools/list')).result.tools.map(tool => tool.name);
  assert.ok(!baseNames.some(name => name.startsWith('relay_')));

  const relayServer = makeServer(workspace, { relay });
  const relayNames = (await rpc(relayServer, 6, 'tools/list')).result.tools.map(tool => tool.name);
  assert.ok(relayNames.includes('relay_status'));
  assert.ok(relayNames.includes('relay_list_models'));
  assert.ok(relayNames.includes('relay_complete'));
  assert.equal(relayNames.length, baseNames.length + 3);

  const statusResult = await rpc(relayServer, 7, 'tools/call', { name: 'relay_status', arguments: {} });
  const statusPayload = JSON.parse(statusResult.result.content[0].text);
  assert.equal(statusPayload.status, 'completed');
  assert.equal(statusPayload.result.defaultModel, 'test-model');
  assert.ok(!JSON.stringify(statusPayload).includes('test-key'));

  const prompts = await rpc(relayServer, 8, 'prompts/list');
  assert.deepEqual(
    prompts.result.prompts.map(prompt => prompt.name),
    ['coffusio-toolbox', 'coffusio-workflow', 'coffusio-binary-triage', 'coffusio-network-triage', 'coffusio-authorized-review'],
  );
  const resources = await rpc(relayServer, 9, 'resources/list');
  const uris = resources.result.resources.map(resource => resource.uri);
  for (const uri of ['coffusio://toolbox/skill', 'coffusio://toolbox/catalog', 'coffusio://toolbox/network-policy', 'coffusio://toolbox/workflows', 'coffusio://toolbox/tasks', 'coffusio://toolbox/relay']) {
    assert.ok(uris.includes(uri), 'missing resource ' + uri);
  }
  const policy = JSON.parse((await rpc(relayServer, 10, 'resources/read', { uri: 'coffusio://toolbox/network-policy' })).result.contents[0].text);
  assert.deepEqual(policy.allowedHosts, []);
  assert.equal(policy.allowPrivateNetwork, false);
  assert.equal(policy.relayEnabled, true);
  const catalog = JSON.parse((await rpc(relayServer, 11, 'resources/read', { uri: 'coffusio://toolbox/catalog' })).result.contents[0].text);
  assert.equal(catalog.version, '0.4.0');
  assert.ok(catalog.tools.some(tool => tool.name === 'relay_complete'));
});
