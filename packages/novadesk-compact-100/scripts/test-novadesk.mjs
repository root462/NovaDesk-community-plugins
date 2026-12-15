// Real NovaDesk + moejs acceptance, with a temporary portable installation.
// Usage: node scripts/test-novadesk.mjs --binary C:/path/to/novadesk.exe [--plugin C:/path/to/plugin.tgz]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, copyFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chatHistory } from "../tests/fixtures.mjs";
import { probeClaude, probeCodex } from "./client-probes.mjs";

const argument = process.argv.indexOf("--binary");
const sourceBinary = argument >= 0 ? process.argv[argument + 1] : process.env.NOVADESK_TEST_BINARY;
if (!sourceBinary) throw new Error("Pass --binary <novadesk executable> or set NOVADESK_TEST_BINARY. The executable is copied into an isolated portable sandbox.");
const root = fileURLToPath(new URL("../", import.meta.url));
const pluginArgument = process.argv.indexOf("--plugin");
const pluginSource = resolve(pluginArgument >= 0 ? process.argv[pluginArgument + 1] : root);
const sandbox = await mkdtemp(join(tmpdir(), "novadesk-compact-acceptance-"));
const binary = join(sandbox, basename(sourceBinary));
await copyFile(sourceBinary, binary);
await writeFile(join(sandbox, ".portable"), "");
await mkdir(join(sandbox, "home"));
const env = { ...process.env, HOME: join(sandbox, "home"), USERPROFILE: join(sandbox, "home"),
  XDG_CONFIG_HOME: join(sandbox, "home", ".config"), XDG_CACHE_HOME: join(sandbox, "home", ".cache"),
  NOVADESK_NO_ACCOUNTS: "1", DO_NOT_TRACK: "1" };
delete env.CODEX_HOME;
delete env.CLAUDE_CONFIG_DIR;
const exec = promisify(execFile);
async function cli(...args) {
  return (await exec(binary, args, { env, windowsHide: true, timeout: 120000, maxBuffer: 2 * 1024 * 1024 })).stdout;
}
const received = [];
const passed = [];
let replyLimit = 4;
let failLimited = false;
let probingClient;
const clientRequests = [];
function clientReply(body) {
  if (!probingClient) return "OK";
  const items = body.input ?? body.messages ?? [];
  const text = JSON.stringify([body.system, items.at(-1)]);
  const compact = text.includes("Your task is to create a detailed summary of the conversation so far") ||
    text.includes("Your task is to create a detailed summary of the RECENT portion of the conversation") ||
    text.includes("Your task is to create a detailed summary of this conversation.") ||
    text.includes("CONTEXT CHECKPOINT COMPACTION") || text.includes("You are a helpful AI assistant tasked with summarizing conversations.");
  clientRequests.push({ client: probingClient, compact, replies: items.filter(item => item.role === "assistant").length });
  return compact ? "<summary>Acceptance test: keep replying OK to synthetic user turns. No files changed; workspace is the same. Continue the current task.</summary>" : "OK";
}
const upstream = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const body = text ? JSON.parse(text) : {};
  res.setHeader("content-type", "application/json");
  if (req.url?.endsWith("/models")) {
    res.end(JSON.stringify({ data: [{ id: "test-model", object: "model" }] }));
    return;
  }
  received.push({ path: req.url, body });
  if (req.url?.startsWith("/native-claude/")) {
    const answer = clientReply(body);
    const message = { id: `msg_${received.length}`, type: "message", role: "assistant", model: "test-model", content: [{ type: "text", text: answer }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 12, output_tokens: 3, cache_creation_input_tokens: 4, cache_read_input_tokens: 5 } };
    if (!body.stream) res.end(JSON.stringify(message));
    else {
      res.setHeader("content-type", "text/event-stream");
      const events = [
        { type: "message_start", message: { ...message, content: [], stop_reason: null, usage: { ...message.usage, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: answer } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ];
      res.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
    }
    return;
  }
  if (req.url?.startsWith("/native-codex/")) {
    const answer = clientReply(body);
    const response = { id: `resp_${received.length}`, object: "response", status: "completed", created_at: 1, model: "test-model",
      output: [{ id: `msg_${received.length}`, type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text: answer, annotations: [] }] }],
      usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 } };
    if (!body.stream) res.end(JSON.stringify(response));
    else {
      res.setHeader("content-type", "text/event-stream");
      const events = [{ type: "response.created", response: { ...response, status: "in_progress", output: [], usage: null } },
        { type: "response.output_item.added", output_index: 0, item: { ...response.output[0], content: [], status: "in_progress" } },
        { type: "response.output_text.delta", item_id: response.output[0].id, output_index: 0, content_index: 0, delta: answer },
        { type: "response.output_item.done", output_index: 0, item: response.output[0] }, { type: "response.completed", response }];
      res.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
    }
    return;
  }
  const limited = req.url?.startsWith("/limited/");
  const replies = body.messages?.filter(item => item.role === "assistant").length ?? 0;
  if (limited && failLimited) {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: { message: "temporary upstream unavailable" } }));
    return;
  }
  if (limited && replies >= replyLimit) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: { message: "conversation reached its model reply limit" } }));
    return;
  }
  if (body.stream) {
    res.setHeader("content-type", "text/event-stream");
    res.end('data: {"id":"chatcmpl-test","object":"chat.completion.chunk","model":"test-model","choices":[{"index":0,"delta":{"content":"OK"}}]}\n\ndata: {"id":"chatcmpl-test","object":"chat.completion.chunk","model":"test-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":1,"total_tokens":13}}\n\ndata: [DONE]\n\n');
  } else {
    res.end(JSON.stringify({ id: "chatcmpl-test", object: "chat.completion", created: 1, model: "test-model",
      choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 } }));
  }
});
upstream.listen(0, "127.0.0.1");
await once(upstream, "listening");
const base = `http://127.0.0.1:${upstream.address().port}`;
const reserve = createServer();
reserve.listen(0, "127.0.0.1");
await once(reserve, "listening");
const address = `127.0.0.1:${reserve.address().port}`;
await new Promise(resolve => reserve.close(resolve));
env.NOVADESK_ADDR = address;
let service;
let logs = "";
const rule = { providerId: "limited", threshold: 4, keepRecent: 1, mode: "archive", resetSession: true };
try {
  console.log((await cli("--version")).trim());
  console.log(`Portable sandbox: ${sandbox}`);
  await cli("accounts", "discovery", "off");
  await cli("settings", "set", "redact", "false");
  const namedKey = "local-acceptance-gateway-key";
  await cli("gateway-key", "add", "Acceptance client", "--key", namedKey);
  for (const id of ["limited", "unlimited"]) {
    await cli("provider", "add", id, `id=${id}`, `url=${base}/${id}/v1`, "key=local-test-key", "models=test-model", "list=off");
  }
  await cli("provider", "add", "native-claude", "id=native-claude", `anthropic=${base}/native-claude`, "key=local-test-key", "models=test-model", "list=off");
  await cli("provider", "add", "native-codex", "id=native-codex", `responses=${base}/native-codex/v1`, "key=local-test-key", "models=test-model", "list=off");
  await cli("group", "add", "acceptance-fallback", "models=limited/test-model,unlimited/test-model", "routing=order", "stays=off");
  await cli("group", "add", "acceptance-route-codex", "models=native-codex/test-model,limited/test-model", "routing=order", "stays=off");
  await cli("group", "add", "acceptance-route-claude", "models=native-claude/test-model,limited/test-model", "routing=order", "stays=off");
  let pluginDirectory = pluginSource;
  if (pluginSource.endsWith(".tgz")) {
    const extracted = join(sandbox, "plugin-package");
    await mkdir(extracted);
    const { stdout: entries } = await exec("tar", ["-tzf", pluginSource], { env, windowsHide: true });
    assert.ok(entries.trim().split(/\r?\n/).every(path => path.startsWith("package/") && !path.split("/").includes("..")),
      "expected an npm package archive with no parent traversal");
    await exec("tar", ["-xzf", pluginSource, "-C", extracted], { env, windowsHide: true });
    pluginDirectory = join(extracted, "package");
  }
  await cli("plugin", "add", pluginDirectory);
  const installList = await cli("plugin", "--json");
  await writeFile(join(sandbox, "installed-plugins.json"), installList);
  const installed = JSON.parse(installList);
  assert.ok(!installed.middleware?.[pluginDirectory]?.error, "middleware loads without an error");
  assert.ok(installed.middleware?.[pluginDirectory]?.hooks?.includes("onProvider"), "provider middleware is registered");
  const options = { enabled: true, rules: [rule] };
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  service = spawn(binary, ["serve"], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  service.stdout.on("data", chunk => { logs = (logs + chunk.toString()).slice(-200000); });
  service.stderr.on("data", chunk => { logs = (logs + chunk.toString()).slice(-200000); });
  const gateway = `http://${address}`;
  const start = Date.now();
  while (true) {
    if (service.exitCode !== null) throw new Error(`NovaDesk exited: ${logs}`);
    try { await fetch(gateway, { signal: AbortSignal.timeout(1000) }); break; } catch {
      if (Date.now() - start > 30000) throw new Error(`Gateway did not start: ${logs}`);
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  async function send(provider, rounds = 4, stream = false, protocol = "chat", extra = {}) {
    const body = { ...chatHistory(rounds), model: provider.startsWith("group/") ? provider : `${provider}/test-model`, stream, session_id: "local-session" };
    let path = "/v1/chat/completions";
    if (protocol === "anthropic") {
      path = "/v1/messages";
      body.system = body.messages.shift().content;
      body.max_tokens = 20;
      body.tools = [{ name: "read_file", input_schema: { type: "object" } }];
      body.tool_choice = { type: "auto" };
    } else if (protocol === "responses") {
      path = "/v1/responses";
      body.input = body.messages;
      delete body.messages;
      body.tools = [{ type: "function", name: "read_file", parameters: { type: "object" } }];
    } else if (protocol === "gemini") {
      path = `/v1beta/models/${provider}/test-model:generateContent`;
      body.systemInstruction = { parts: [{ text: body.messages.shift().content }] };
      body.contents = body.messages.map(item => ({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: item.content }] }));
      delete body.messages;
      delete body.tools;
      delete body.tool_choice;
    }
    extra.mutate?.(body);
    const response = await fetch(gateway + path, { method: "POST", headers: { "content-type": "application/json", "x-novadesk-session": "acceptance-session", ...extra.headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const text = await response.text();
    assert.equal(response.status, 200, `${protocol} request failed: ${text}\n${logs.slice(-4000)}`);
    return { text, sent: received.at(-1)?.body };
  }
  const short = await send("limited", 3);
  assert.equal(short.sent.messages.filter(item => item.role === "assistant").length, 3);
  passed.push("below-threshold history unchanged");
  for (const protocol of ["chat", "anthropic", "responses", "gemini"]) {
    const compacted = await send("limited", 4, false, protocol);
    assert.equal(compacted.sent.messages.filter(item => item.role === "assistant").length, 1, `${protocol}: actual upstream received compacted history`);
    assert.ok(JSON.stringify(compacted.sent).includes("Reply 1:"), `${protocol}: historical text retained`);
    passed.push(`${protocol}: selected supplier full-history checkpoint`);
    console.log(`PASS ${protocol}: selected supplier receives one recent reply plus full checkpoint.`);
  }
  const unselected = await send("unlimited");
  assert.equal(unselected.sent.messages.filter(item => item.role === "assistant").length, 4);
  assert.ok(!JSON.stringify(unselected.sent).includes("NovaDesk conversation checkpoint"));
  passed.push("non-target supplier unchanged");
  const streamed = await send("limited", 4, true);
  assert.ok(streamed.text.includes("[DONE]"));
  assert.ok(streamed.text.includes("OK"));
  passed.push("live streaming preserved");
  console.log("PASS non-target supplier, below-threshold requests and live streaming.");
  const configuredRule = options.rules[0];
  options.rules[0] = { providerId: "limited", mode: "archive", threshold: 2 };
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  await new Promise(resolve => setTimeout(resolve, 1100));
  const minimal = await send("limited", 2);
  assert.equal(minimal.sent.messages.filter(item => item.role === "assistant").length, 1);
  assert.ok(JSON.stringify(minimal.sent).includes("Reply 1:"));
  passed.push("minimal mode/threshold rule manages retention at a two-reply threshold");
  options.rules[0] = configuredRule;
  options.rules[0].threshold = 90;
  options.rules[0].keepRecent = 6;
  replyLimit = 100;
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  await new Promise(resolve => setTimeout(resolve, 1100));
  for (const [rounds, retained] of [[90, 6], [100, 16], [174, 6]]) {
    const full = await send("limited", rounds);
    assert.equal(full.sent.messages.filter(item => item.role === "assistant").length, retained);
    assert.ok(JSON.stringify(full.sent).includes("src/file-1.ts"));
    passed.push(`100-reply limit: ${rounds} replies become ${retained}`);
  }
  console.log("PASS 100-reply supplier: 90→6, 100→16, 174→6; the original goal and file paths remain.");
  options.rules[0].threshold = 4;
  options.rules[0].keepRecent = 1;
  replyLimit = 4;
  options.rules[0].mode = "native";
  options.rules.push({ ...rule, providerId: "native-claude" }, { ...rule, providerId: "native-codex" });
  replyLimit = 10000;
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  // NovaDesk checks configuration stamps once a second.
  await new Promise(resolve => setTimeout(resolve, 1100));
  const clients = [
    { agent: "codex", protocol: "responses", provider: "native-codex", ua: "codex_cli_rs/0.163.0", key: "total_tokens", end: "response.completed" },
    { agent: "claude", protocol: "anthropic", provider: "native-claude", ua: "claude-cli/2.1.337 (external, cli)", key: "input_tokens", end: "message_delta" },
  ];
  const events = text => text.split(/\r?\n/).filter(line => line.startsWith("data: {")).map(line => JSON.parse(line.slice(6)));
  function usage(result, client, stream) {
    if (!stream) return JSON.parse(result.text).usage;
    const end = events(result.text).find(event => event.type === client.end);
    return end?.response?.usage ?? end?.usage;
  }
  for (const client of clients) {
    const headers = { "user-agent": client.ua, authorization: `Bearer ${namedKey}` };
    for (const provider of [client.provider, "limited"]) for (const stream of [false, true]) {
      const result = await send(provider, 3, stream, client.protocol, { headers });
      assert.equal(usage(result, client, stream)?.[client.key], 2000000, `${client.agent} native signal through ${provider}: ${result.text}\n${logs.slice(-2000)}`);
      assert.ok(!JSON.stringify(result.sent).includes("NovaDesk conversation checkpoint"));
      assert.ok(!Object.keys(result.sent).some(key => key.startsWith("__novadesk")));
      passed.push(`${client.agent}: ${stream ? "SSE" : "JSON"} signal through ${provider}, original history retained`);
    }
    const low = await send(client.provider, 2, false, client.protocol, { headers });
    assert.equal(usage(low, client, false)[client.key], client.agent === "codex" ? 15 : 12);
    passed.push(`${client.agent}: below-threshold usage unchanged`);
    const forwarded = await send(client.provider, 3, true, client.protocol, { headers: {
      authorization: `Bearer ${namedKey}`, "user-agent": "novadesk/0.1.5726", "x-novadesk-agent": client.agent,
      "x-novadesk-via": "acceptance-workstation", "x-novadesk-via-chain": "acceptance-workstation,relay", "x-novadesk-hops": "2",
    } });
    assert.equal(usage(forwarded, client, true)[client.key], 2000000, `${client.agent} forwarded caller: ${forwarded.text}`);
    passed.push(`${client.agent}: multi-hop original caller recognized`);
    const compact = await send(client.provider, 4, true, client.protocol, { headers, mutate(body) {
      const key = client.agent === "codex" ? "input" : "messages";
      body[key].push({ role: "user", content: client.agent === "codex"
        ? "You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary."
        : "CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.\n\nYour task is to create a detailed summary of the conversation so far" });
    } });
    assert.notEqual(usage(compact, client, true)[client.key], 2000000);
    const resumed = await send(client.provider, 0, true, client.protocol, { headers });
    assert.notEqual(usage(resumed, client, true)[client.key], 2000000);
    passed.push(`${client.agent}: compact request excluded; short post-compact history resets counting`);
    if (client.agent === "claude") {
      for (const prompt of ["Your task is to create a detailed summary of the RECENT portion of the conversation",
        "Your task is to create a detailed summary of this conversation."]) {
        const partial = await send(client.provider, 4, true, client.protocol, { headers, mutate(body) {
          body.messages.push({ role: "user", content: [{ type: "text", text: `CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.\n\n${prompt}` }] });
        } });
        assert.notEqual(usage(partial, client, true).input_tokens, 2000000);
        assert.equal(partial.sent.messages.filter(item => item.role === "assistant").length, 4);
        passed.push(`Claude partial compact excluded in native mode: ${prompt}`);
      }
    }
    const excluded = await send("unlimited", 3, true, client.protocol, { headers });
    assert.notEqual(usage(excluded, client, true)[client.key], 2000000);
    passed.push(`${client.agent}: non-target supplier usage unchanged`);
    const unknown = await send(client.provider, 4, true, client.protocol);
    assert.notEqual(usage(unknown, client, true)[client.key], 2000000);
    passed.push(`${client.agent}: unknown client is passed through in native mode`);
  }
  console.log("PASS Codex + Claude Code: JSON/SSE, converted protocols, remote keys, multi-hop callers, native compact exclusion and recovery.");
  failLimited = true;
  const before = received.length;
  const fallbackResult = await send("group/acceptance-fallback", 3, true, "responses", { headers: { "user-agent": clients[0].ua } });
  const attempts = received.slice(before);
  assert.ok(attempts.some(attempt => attempt.path.startsWith("/limited/") && attempt.body.messages.filter(item => item.role === "assistant").length === 3));
  const fallback = attempts.find(attempt => attempt.path.startsWith("/unlimited/"));
  assert.equal(fallback.body.messages.filter(item => item.role === "assistant").length, 3);
  assert.notEqual(usage(fallbackResult, clients[0], true).total_tokens, 2000000);
  passed.push("actual provider fallback clears the previous supplier's native response signal");
  console.log("PASS native plan cleared on actual provider fallback.");
  const supplierRules = options.rules;
  options.rules = [
    { providerId: "group/acceptance-fallback", mode: "native", threshold: 4 },
    { providerId: "group/acceptance-route-codex", mode: "native", threshold: 4 },
    { providerId: "group/acceptance-route-claude", mode: "native", threshold: 4 },
  ];
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  await new Promise(resolve => setTimeout(resolve, 1100));
  const routeFallback = await send("group/acceptance-fallback", 3, true, "responses", { headers: { "user-agent": clients[0].ua } });
  assert.equal(usage(routeFallback, clients[0], true).total_tokens, 2000000);
  passed.push("explicit route rule signals on the successful fallback even when the primary fails");
  for (const client of clients) {
    const route = `group/acceptance-route-${client.agent}`;
    const headers = { authorization: `Bearer ${namedKey}`, "user-agent": "novadesk/0.1.5673", "x-novadesk-agent": client.agent,
      "x-novadesk-via": "acceptance-workstation", "x-novadesk-hops": "1" };
    for (const stream of [false, true]) {
      const result = await send(route, 3, stream, client.protocol, { headers });
      assert.equal(usage(result, client, stream)[client.key], 2000000);
      assert.ok(!JSON.stringify(result.sent).includes("NovaDesk conversation checkpoint"));
      passed.push(`${client.agent}: explicit route signals on an unconfigured primary, ${stream ? "SSE" : "JSON"}, forwarded caller`);
    }
    const direct = await send(client.provider, 3, true, client.protocol, { headers });
    assert.notEqual(usage(direct, client, true)[client.key], 2000000);
    const compact = await send(route, 4, true, client.protocol, { headers, mutate(body) {
      const key = client.agent === "codex" ? "input" : "messages";
      body[key].push({ role: "user", content: client.agent === "codex"
        ? "You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary."
        : "Your task is to create a detailed summary of the RECENT portion of the conversation" });
    } });
    assert.notEqual(usage(compact, client, true)[client.key], 2000000);
    const short = await send(route, 0, true, client.protocol, { headers });
    assert.notEqual(usage(short, client, true)[client.key], 2000000);
    passed.push(`${client.agent}: route protection excludes direct calls, compaction and shortened recovery history`);
  }
  options.rules = supplierRules;
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  await new Promise(resolve => setTimeout(resolve, 1100));
  console.log("PASS explicit native route protection: primary, fallback, remote callers, compact exclusion and recovery for Codex + Claude Code.");
  failLimited = false;
  const claudeRule = options.rules.find(rule => rule.providerId === "native-claude");
  claudeRule.mode = "archive";
  await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
  await new Promise(resolve => setTimeout(resolve, 1100));
  for (const prompt of ["Your task is to create a detailed summary of the RECENT portion of the conversation",
    "Your task is to create a detailed summary of this conversation."]) {
    const partial = await send("native-claude", 4, true, "anthropic", { headers: { "user-agent": clients[1].ua }, mutate(body) {
      body.messages.push({ role: "user", content: [{ type: "text", text: `CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.\n\n${prompt}` }] });
    } });
    assert.equal(partial.sent.messages.filter(item => item.role === "assistant").length, 4);
    assert.ok(!JSON.stringify(partial.sent).includes("NovaDesk conversation checkpoint"));
    passed.push(`Claude partial compact excluded in archive mode: ${prompt}`);
  }
  claudeRule.mode = "native";
  const clientResults = [];
  for (const [flag, client, probe] of [["--claude", "claude", probeClaude], ["--codex", "codex", probeCodex]]) {
    const index = process.argv.indexOf(flag);
    if (index < 0) continue;
    for (const rule of options.rules) rule.threshold = 6;
    await cli("plugin", "options", pluginDirectory, JSON.stringify(options));
    await new Promise(resolve => setTimeout(resolve, 1100));
    probingClient = client;
    const result = await probe({ binary: process.argv[index + 1], gateway, sandbox });
    const requests = clientRequests.filter(request => request.client === client);
    await writeFile(join(result.directory, "requests.json"), JSON.stringify(requests, null, 2));
    const firstCompact = requests.findIndex(request => request.compact);
    assert.ok(firstCompact >= 0, `${result.version} never requested native compaction: ${JSON.stringify(requests)}`);
    assert.ok(requests.filter(request => request.compact).length >= 2, "client repeats native compaction in a later cycle");
    assert.ok(requests.slice(firstCompact + 1).some(request => !request.compact && request.replies < 5), "client resumed normal requests with shorter history");
    clientResults.push({ ...result, requests });
    passed.push(`${result.version}: real client emitted native compaction and resumed with shortened history`);
    console.log(`PASS real ${result.version}: native compaction request and resumed history, ${requests.length} requests.`);
    probingClient = undefined;
  }
  await writeFile(join(sandbox, "acceptance.json"), JSON.stringify({ passed: true, version: (await cli("--version")).trim(),
    pluginSource, protocols: ["chat", "anthropic", "responses", "gemini"], checks: passed.length, cases: passed, clientResults }, null, 2));
  console.log(`PASS all ${passed.length} portable NovaDesk acceptance checks.`);
} finally {
  if (service && service.exitCode === null) {
    service.kill();
    await Promise.race([once(service, "exit"), new Promise(resolve => setTimeout(resolve, 3000))]);
  }
  upstream.closeAllConnections();
  await new Promise(resolve => upstream.close(resolve));
  await writeFile(join(sandbox, "gateway.log"), logs);
}
