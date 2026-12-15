// Diagnose session limits with a real, isolated NovaDesk and synthetic upstreams.
// No real provider, key, client config, or client session file is used.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { chatHistory } from "../tests/fixtures.mjs";

const args = process.argv.slice(2);
function argument(name) { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; }
const sourceBinary = argument("--binary");
if (!sourceBinary) throw new Error("Pass --binary <novadesk.exe> [--plugin <directory or .tgz>].");
const pluginSource = resolve(argument("--plugin") ?? fileURLToPath(new URL("../", import.meta.url)));
const sandbox = await mkdtemp(join(tmpdir(), "novadesk-session-probe-"));
const binary = join(sandbox, basename(sourceBinary));
const home = join(sandbox, "home");
await mkdir(home);
await copyFile(sourceBinary, binary);
await writeFile(join(sandbox, ".portable"), "");
const env = { ...process.env, HOME: home, USERPROFILE: home,
  XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
  NOVADESK_NO_ACCOUNTS: "1", DO_NOT_TRACK: "1" };
delete env.CODEX_HOME;
delete env.CLAUDE_CONFIG_DIR;
const exec = promisify(execFile);
async function cli(...argv) {
  return (await exec(binary, argv, { env, windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024 })).stdout;
}
const cases = [
  { id: "history", kind: "history", protocol: "chat", resetSession: false },
  { id: "body-codex", kind: "body", protocol: "chat", resetSession: true },
  { id: "body-claude", kind: "body", protocol: "anthropic", resetSession: true },
  { id: "head-codex", kind: "header", protocol: "chat", resetSession: true },
  { id: "head-claude", kind: "header", protocol: "anthropic", resetSession: true },
];
const calls = [];
const counters = new Map();
function bodySession(body, protocol) {
  return protocol === "anthropic" ? JSON.parse(body.metadata.user_id).session_id : body.session_id;
}
const upstream = createServer(async (req, res) => {
  try {
    const profile = cases.find(candidate => req.url?.startsWith(`/${candidate.id}/`));
    if (!profile) { res.writeHead(404).end(); return; }
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    const replies = body.messages.filter(message => message.role === "assistant").length;
    const bodyId = bodySession(body, profile.protocol);
    const headerId = req.headers[profile.protocol === "anthropic" ? "x-claude-code-session-id" : "session-id"] ?? "absent";
    if (profile.kind === "header" && profile.protocol === "chat") {
      assert.equal(req.headers["thread-id"], "client-header-session");
    }
    const session = profile.kind === "body" ? bodyId : headerId;
    const key = `${profile.id}:${session}`;
    const count = counters.get(key) ?? 0;
    const rejected = profile.kind === "history" ? replies >= 4 : count >= 4;
    calls.push({ provider: profile.id, bodyId, headerId, replies, countBefore: count, rejected });
    res.setHeader("content-type", "application/json");
    if (rejected) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: { message: `Synthetic ${profile.kind} conversation limit reached` } }));
      return;
    }
    counters.set(key, count + 1);
    if (profile.protocol === "anthropic") {
      res.end(JSON.stringify({ id: `msg_${calls.length}`, type: "message", role: "assistant", model: "test-model",
        content: [{ type: "text", text: "OK" }], stop_reason: "end_turn", stop_sequence: null,
        usage: { input_tokens: 12, output_tokens: 1 } }));
    } else {
      res.end(JSON.stringify({ id: `chatcmpl_${calls.length}`, object: "chat.completion", created: 1, model: "test-model",
        choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 } }));
    }
  } catch (error) {
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: error.message } }));
  }
});
upstream.listen(0, "127.0.0.1");
await once(upstream, "listening");
const base = `http://127.0.0.1:${upstream.address().port}`;
const reserve = createServer();
reserve.listen(0, "127.0.0.1");
await once(reserve, "listening");
const address = `127.0.0.1:${reserve.address().port}`;
await new Promise(done => reserve.close(done));
env.NOVADESK_ADDR = address;
let service;
let logs = "";
try {
  const version = (await cli("--version")).trim();
  console.log(`${version}; sandbox ${sandbox}`);
  await cli("accounts", "discovery", "off");
  await cli("settings", "set", "redact", "false");
  for (const profile of cases) {
    const location = profile.protocol === "anthropic" ? `anthropic=${base}/${profile.id}` : `url=${base}/${profile.id}/v1`;
    await cli("provider", "add", profile.id, `id=${profile.id}`, location, "key=session-probe-not-a-real-key", "models=test-model", "list=off");
  }
  let pluginDirectory = pluginSource;
  if (pluginSource.endsWith(".tgz")) {
    const extracted = join(sandbox, "plugin-package");
    await mkdir(extracted);
    const entries = (await exec("tar", ["-tzf", pluginSource], { env, windowsHide: true })).stdout;
    assert.ok(entries.trim().split(/\r?\n/).every(path => path.startsWith("package/") && !path.split("/").includes("..")));
    await exec("tar", ["-xzf", pluginSource, "-C", extracted], { env, windowsHide: true });
    pluginDirectory = join(extracted, "package");
  }
  await cli("plugin", "add", pluginDirectory);
  await cli("plugin", "options", pluginDirectory, JSON.stringify({ enabled: true, rules: cases.map(profile => ({
    providerId: profile.id, mode: "archive", threshold: 4, keepRecent: 1, resetSession: profile.resetSession,
  })) }));
  const installed = JSON.parse(await cli("plugin", "--json"));
  assert.ok(installed.middleware?.[pluginDirectory]?.hooks?.includes("onProvider"));
  assert.ok(!installed.middleware?.[pluginDirectory]?.error);
  service = spawn(binary, ["serve"], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [service.stdout, service.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-200000); });
  const gateway = `http://${address}`;
  const deadline = Date.now() + 30000;
  while (true) {
    if (service.exitCode !== null) throw new Error(`NovaDesk exited: ${logs}`);
    try { await fetch(gateway, { signal: AbortSignal.timeout(1000) }); break; }
    catch { if (Date.now() > deadline) throw new Error(`NovaDesk did not start: ${logs}`); }
    await new Promise(done => setTimeout(done, 150));
  }
  const results = [];
  for (const profile of cases) {
    const total = profile.kind === "header" ? 5 : 11;
    const statuses = [];
    for (let turn = 0; turn < total; turn++) {
      const body = { ...chatHistory(turn), stream: false, model: `${profile.id}/test-model`, session_id: "client-body-session" };
      const headers = { "content-type": "application/json" };
      let path = "/v1/chat/completions";
      if (profile.protocol === "anthropic") {
        path = "/v1/messages";
        body.system = body.messages.shift().content;
        body.max_tokens = 20;
        delete body.tools;
        delete body.tool_choice;
        body.metadata = { user_id: JSON.stringify({ device_id: "synthetic-device", account_uuid: "synthetic-account", session_id: "client-body-session" }) };
        headers["user-agent"] = "claude-cli/2.1.337 (external, cli)";
        headers["x-claude-code-session-id"] = "client-header-session";
      } else {
        headers["user-agent"] = "codex_cli_rs/0.174.0";
        headers.originator = "codex_cli_rs";
        headers["session-id"] = "client-header-session";
        headers["thread-id"] = "client-header-session";
      }
      const response = await fetch(gateway + path, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
      const responseText = await response.text();
      const expected = profile.kind === "header" && turn === 4 ? 400 : 200;
      assert.equal(response.status, expected, `${profile.id} turn ${turn}: ${responseText}\n${logs.slice(-2000)}`);
      statuses.push(response.status);
    }
    const captured = calls.filter(call => call.provider === profile.id);
    assert.equal(captured.length, total, `${profile.id}: every request reached the test upstream once`);
    assert.ok(captured.every(call => call.headerId === "client-header-session"), "client header was forwarded unchanged");
    if (profile.resetSession) {
      assert.notEqual(captured[4].bodyId, "client-body-session");
      if (profile.kind === "body") {
        assert.equal(captured[4].bodyId, captured[5].bodyId);
        assert.notEqual(captured[4].bodyId, captured[7].bodyId);
        assert.notEqual(captured[7].bodyId, captured[10].bodyId);
      }
    }
    const result = { ...profile, requests: total, statuses,
      bodySessions: [...new Set(captured.map(call => call.bodyId))],
      headerSessions: [...new Set(captured.map(call => call.headerId))],
      conclusion: profile.kind === "header" ? "Body rotation does not reset a counter keyed by the forwarded HTTP session header."
        : profile.kind === "body" ? "The original client session continues while upstream body session IDs rotate across three merge boundaries."
          : "History merging keeps structured assistant replies below the synthetic limit." };
    results.push(result);
    console.log(`CONFIRMED ${profile.id}: ${result.conclusion}`);
  }
  const manifest = JSON.parse(await readFile(join(pluginDirectory, "package.json"), "utf8"));
  await writeFile(join(sandbox, "session-probe.json"), JSON.stringify({ verified: true, version, pluginVersion: manifest.version,
    pluginSource, synthetic: true, results, calls }, null, 2));
  console.log(`Evidence: ${join(sandbox, "session-probe.json")}`);
} finally {
  if (service && service.exitCode === null) {
    service.kill();
    await Promise.race([once(service, "exit"), new Promise(done => setTimeout(done, 3000))]);
  }
  upstream.closeAllConnections();
  await new Promise(done => upstream.close(done));
  await writeFile(join(sandbox, "gateway.log"), logs);
}
