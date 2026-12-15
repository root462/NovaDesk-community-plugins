import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const binary = process.env.NOVADESK_VERIFY_BINARY;
const bun = process.env.NOVADESK_VERIFY_BUN;
if (!binary || !bun) throw new Error("Set NOVADESK_VERIFY_BINARY and NOVADESK_VERIFY_BUN to existing executables.");
const root = await mkdtemp(join(tmpdir(), "novadesk-save-xingchi-100-host-"));
const configRoot = join(root, "config");
const config = join(configRoot, "novadesk");
await mkdir(join(root, "home"), { recursive: true });
await mkdir(config, { recursive: true });
const env = {
  ...process.env,
  HOME: join(root, "home"), USERPROFILE: join(root, "home"),
  XDG_CONFIG_HOME: configRoot, XDG_CACHE_HOME: join(root, "cache"),
  XDG_DATA_HOME: join(root, "data"), CODEX_HOME: join(root, "home", ".codex"),
  CLAUDE_CONFIG_DIR: join(root, "home", ".claude"), NOVADESK_BUN: bun,
  NOVADESK_NO_ACCOUNTS: "1", NOVADESK_PLUGIN_MARKET: "off"
};

function cli(args) {
  const result = spawnSync(binary, args, { cwd: root, env, encoding: "utf8", timeout: 30000 });
  if (result.status !== 0) throw new Error(`NovaDesk ${args[0]} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

const received = [];
const checks = [];
let gateway;
let logs = "";
let mockError;
let responseIndex = 0;
const server = createServer(async (req, res) => {
  try {
    const provider = req.url.split("/")[1];
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "test-model", object: "model" }] }));
      return;
    }
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    received.push({ provider, body });
    const response = {
      id: `resp_isolated_${++responseIndex}`, object: "response", status: "completed",
      created_at: Math.floor(Date.now() / 1000), model: body.model,
      output: [{ id: `msg_${responseIndex}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "OK", annotations: [] }] }],
      usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 }
    };
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event("response.created", { response: { ...response, status: "in_progress", output: [], usage: null } });
      event("response.output_text.delta", { item_id: `msg_${responseIndex}`, output_index: 0, content_index: 0, delta: "OK" });
      event("response.completed", { response });
      res.end();
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(response));
    }
  } catch (error) {
    mockError = error;
    res.writeHead(500);
    res.end("Isolated mock failed");
  }
});

async function listen(server) {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return server.address().port;
}

const report = { startedAt: new Date().toISOString(), kind: "isolated NovaDesk with local mock providers", root, checks };
try {
  const mockPort = await listen(server);
  const portProbe = createServer();
  const gatewayPort = await listen(portProbe);
  await new Promise((resolve) => portProbe.close(resolve));
  env.NOVADESK_ADDR = `127.0.0.1:${gatewayPort}`;

  // Validate the files users will install, rather than importing the source tree.
  const pack = spawnSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", root], {
    cwd: packageRoot, env: { ...env, npm_config_cache: join(root, "npm-cache") }, encoding: "utf8", timeout: 30000
  });
  assert.equal(pack.status, 0, pack.stderr);
  const packed = JSON.parse(pack.stdout)[0];
  const archive = join(root, packed.filename);
  const unpack = spawnSync("tar", ["-xzf", archive, "-C", root], { encoding: "utf8" });
  assert.equal(unpack.status, 0, unpack.stderr);
  const installed = join(root, "package");
  report.package = { filename: packed.filename, files: packed.files.map((file) => file.path), integrity: packed.integrity };
  assert.ok(packed.files.every((file) => /^(?:src\/[^/]+\.js|test\/guard\.test\.js|scripts\/verify-novadesk\.mjs|README(?:\.zh-CN)?\.md|LICENSE|CHANGELOG\.md|package\.json|examples\/(?:options|xingchi\.options|xingchi\.routing-group)\.json|docs\/(?:PUBLISHING\.zh-CN|VERIFICATION)\.md)$/.test(file.path)));
  const packedTests = spawnSync(process.execPath, ["--test", join(installed, "test/guard.test.js")], { cwd: installed, env, encoding: "utf8", timeout: 30000 });
  assert.equal(packedTests.status, 0, packedTests.stdout + packedTests.stderr);
  report.packageTests = { success: true, runner: "node --test", summary: packedTests.stdout.split("\n").filter((line) => /^# (tests|pass|fail|skipped) /.test(line)) };
  report.novadeskVersion = cli(["--version"]).trim();
  cli(["plugin", "add", installed]);
  const loaded = JSON.parse(cli(["plugin", "--json"]));
  assert.equal(loaded.loaded[0].error, undefined);
  assert.deepEqual(loaded.middleware[installed].hooks, ["onRequest", "onProvider", "onEvent", "onResponse"]);
  assert.equal(loaded.middleware[installed].failures, 0);
  report.load = loaded;
  await writeFile(join(config, "providers.json"), JSON.stringify({
    noAutoGroups: true,
    providers: ["primary", "rescue", "other"].map((id) => ({ id, name: `Isolated ${id}`, key: "fixture-not-a-secret", responses: `http://127.0.0.1:${mockPort}/${id}`, baseAPI: "responses", models: ["test-model"] })),
    groups: [{ id: "context-guard-isolated-test", name: "Isolated test", members: ["primary/test-model", "rescue/test-model"], routing: "order", affinity: "off", rules: [{ use: "rescue/test-model", compact: true }] }]
  }));
  await writeFile(join(config, "settings.json"), JSON.stringify({ proxy: "direct", stats: false, groupPatience: -1 }));
  gateway = spawn(binary, ["serve"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  gateway.stdout.on("data", (chunk) => { logs += chunk; });
  gateway.stderr.on("data", (chunk) => { logs += chunk; });
  gateway.on("error", (error) => { logs += String(error); });
  const url = `http://127.0.0.1:${gatewayPort}`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { const response = await fetch(url, { signal: AbortSignal.timeout(500) }); if (response.ok) { ready = true; break; } } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, logs);

  const model = "group/context-guard-isolated-test";
  const preamble = "Another language model started to solve this problem and produced a summary of its thinking process.";
  const prompt = "You are performing a CONTEXT CHECKPOINT COMPACTION.";
  async function send(name, { window = "first", agent = "codex", target = model, text = "Continue.", stream = false, expectedProvider = "primary", expectedTotal = 12 } = {}) {
    const before = received.length;
    const response = await fetch(`${url}/v1/responses`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer novadesk-${agent}`, "user-agent": `${agent}_cli_rs/context-guard-isolated-test` },
      body: JSON.stringify({ model: target, stream, prompt_cache_key: "isolated-thread", client_metadata: { "x-codex-window-id": window }, input: [{ role: "user", content: text }] }),
      signal: AbortSignal.timeout(15000)
    });
    const raw = await response.text();
    assert.equal(response.status, 200, `${name}: ${raw}`);
    let reply;
    if (stream) {
      const events = raw.split("\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)));
      reply = events.find((event) => event.type === "response.completed")?.response;
    } else reply = JSON.parse(raw);
    assert.ok(reply, `${name}: no completed response`);
    assert.equal(reply.usage.total_tokens, expectedTotal, name);
    assert.equal(reply.usage.input_tokens, 10, name);
    assert.equal(reply.usage.output_tokens, 2, name);
    const tries = received.slice(before);
    assert.equal(tries.length, 1, `${name}: more than one provider attempt`);
    assert.equal(tries[0].provider, expectedProvider, name);
    assert.equal(JSON.stringify(tries[0].body).includes("x-novadesk-context-guard"), false, name);
    assert.equal(tries[0].body.input.at(-1).content, text, `${name}: provider text differs`);
    checks.push({ name, http: response.status, provider: tries[0].provider, totalTokens: reply.usage.total_tokens, signal: reply.usage.x_novadesk_context_guard || null });
  }
  await send("default options leave the request inert");
  await assert.rejects(readFile(join(config, "plugins/context-guard/state.json")), { code: "ENOENT" });
  cli(["plugin", "options", installed, JSON.stringify({ enabled: true, agents: ["codex"], protocols: ["responses"], models: [model], roundLimit: 2, overflowAt: 3, overflowModel: "rescue/test-model", contextWindowTokens: 1000, compactionRatio: 0.9 })]);
  // The gateway reloads plugin options at most one second after another process writes them.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await send("first window request 1");
  await send("first window streaming threshold", { stream: true, expectedTotal: 901 });
  await send("first compaction prompt routes to rescue without counting", { text: `${prompt} Summarize.`, expectedProvider: "rescue" });
  const summary = `${preamble}\nTask summary quotes: ${prompt} Continue the original work.`;
  await send("first recovery goes directly to primary with exact restored summary", { window: "second", text: summary });
  await send("second window JSON threshold", { window: "second", expectedTotal: 901 });
  await send("second compaction route is excluded from counting", { window: "second", text: `${prompt} Summarize again.`, expectedProvider: "rescue" });
  await send("second recovery goes directly to primary", { window: "third", text: summary });
  await send("requests after second recovery still go to primary", { window: "third", expectedTotal: 901 });
  await send("late window starts normally", { window: "late" });
  await send("late window gets a compaction signal", { window: "late", expectedTotal: 901 });
  await send("optional overflow rescue", { window: "late", expectedProvider: "rescue", expectedTotal: 901 });
  await send("overflow does not make a fresh window sticky", { window: "after-rescue", text: summary });
  for (let i = 0; i < 3; i++) await send(`unrelated model ${i + 1}`, { target: "other/test-model", expectedProvider: "other" });
  for (let i = 0; i < 3; i++) await send(`unrelated agent ${i + 1}`, { agent: "opencode", window: "unrelated-agent" });
  const state = JSON.parse(await readFile(join(config, "plugins/context-guard/state.json"), "utf8"));
  assert.deepEqual(Object.values(state.windows).map((entry) => entry.requests).sort(), [1, 2, 2, 2, 3]);
  assert.ok(Object.keys(state.windows).every((key) => /^[a-f0-9]{64}$/.test(key)));
  assert.equal(JSON.stringify(state).includes(summary), false);
  report.counterWindows = Object.values(state.windows);
  // NovaDesk bills the upstream's real input/output, outside the client signal.
  const usage = (await readFile(join(config, "usage.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(usage.length, checks.length);
  assert.ok(usage.every((row) => row.in === 10 && row.out === 2 && row.status === 200));
  report.recordedUsage = { rows: usage.length, inputPerRequest: 10, outputPerRequest: 2, everyStatus: 200 };
  assert.equal(mockError, undefined);
  assert.equal(/context-guard.*(?:failed|TypeError|ReferenceError)|middleware:.*(?:failed|TypeError|ReferenceError)/i.test(logs), false, logs);
  report.success = true;
} catch (error) {
  report.success = false;
  report.error = String(error.stack || error);
  process.exitCode = 1;
} finally {
  if (gateway && gateway.exitCode === null) {
    gateway.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => gateway.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 5000))]);
    if (gateway.exitCode === null && gateway.signalCode === null) gateway.kill("SIGKILL");
  }
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  report.finishedAt = new Date().toISOString();
  report.sourceSha256 = createHash("sha256").update(await readFile(join(packageRoot, "src/guard.middleware.js"))).digest("hex");
  const evidence = resolve(packageRoot, "..", "novadesk-save-xingchi-100-validation");
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "isolated-host-report.json"), JSON.stringify(report, null, 2) + "\n");
  await writeFile(join(evidence, "isolated-host.log"), logs);
  console.log(JSON.stringify({ success: report.success, checks: checks.length, error: report.error, root, evidence }, null, 2));
}
