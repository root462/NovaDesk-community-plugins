import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { cases } from "./cases.mjs";

const executable = process.argv[2];
assert.ok(executable, "Usage: node tests/novadesk-e2e.mjs /absolute/path/to/novadesk");
assert.ok(executable.startsWith("/"), "Use an absolute executable path");
const plugin = resolve(dirname(fileURLToPath(import.meta.url)), "../tool-image-compat.middleware.js");
const home = await mkdtemp(join(tmpdir(), "novadesk-image-compat-e2e-"));
const config = join(home, "config", "novadesk");
const captured = [];
let gateway;
let gatewayExit;
let log = "";

function loneImage(output) {
  if (!Array.isArray(output)) return false;
  const images = output.filter((part) => part.type === "input_image");
  return images.length === 1 && output.every((part) => part.type === "input_image"
    || (part.type === "input_text" && typeof part.text === "string" && part.text.trim() === ""));
}

const upstream = http.createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    captured.push(body);
    if (body.input.some((item) => (item.type === "function_call_output" || item.type === "custom_tool_call_output")
      && loneImage(item.output))) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: { type: "validation_error", message: "OpenCode Go: Validation failed: input/2/output: must be string; input/2/output: must be array; input/2/output: must match a schema in anyOf" } }));
      return;
    }

    const reply = {
      id: "resp_fixture", object: "response", status: "completed", model: "fixture-image-model",
      output: [{ type: "message", id: "msg_fixture", role: "assistant", status: "completed", content: [{ type: "output_text", text: "done", annotations: [] }] }],
      usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
    };
    if (body.stream) {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      const events = [
        { type: "response.created", response: { ...reply, status: "in_progress", output: [] } },
        { type: "response.output_text.delta", item_id: "msg_fixture", output_index: 0, content_index: 0, delta: "done" },
        { type: "response.output_item.done", output_index: 0, item: reply.output[0] },
        { type: "response.completed", response: reply },
      ];
      response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
    } else {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(reply));
    }
  } catch (error) {
    response.writeHead(500, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: { message: String(error) } }));
  }
});

try {
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const reservation = http.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((done) => reservation.close(done));

  await mkdir(config, { recursive: true });
  const programs = join(home, "bin");
  await mkdir(programs);
  await writeFile(join(programs, "security"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await writeFile(join(config, "settings.json"), JSON.stringify({
    noAutoUpdate: true, redactModelOff: true, gatewayMode: "on",
    modelImages: { "fixture/fixture-image-model": true },
  }));
  await writeFile(join(config, "providers.json"), JSON.stringify({
    providers: [{ id: "fixture", name: "Local fixture", key: "fixture-only", responses: `http://127.0.0.1:${upstream.address().port}/v1`, models: ["fixture-image-model"], passErrors: true }],
    noAutoGroups: true,
  }));
  await writeFile(join(config, "plugins.json"), JSON.stringify({ plugins: [] }));

  gateway = spawn(executable, ["serve"], {
    cwd: home,
    env: {
      HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, "config"),
      XDG_CACHE_HOME: join(home, "cache"), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state"),
      APPDATA: join(home, "appdata"), LOCALAPPDATA: join(home, "localappdata"), CODEX_HOME: join(home, "codex"),
      PATH: `${programs}:/usr/bin:/bin`, DO_NOT_TRACK: "1", NOVADESK_NO_ACCOUNTS: "1", NOVADESK_ADDR: `127.0.0.1:${port}`,
      HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "localhost,127.0.0.1,::1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  gatewayExit = once(gateway, "exit");
  gateway.stdout.on("data", (chunk) => { log += chunk; });
  gateway.stderr.on("data", (chunk) => { log += chunk; });
  const address = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (gateway.exitCode !== null) throw new Error(`Isolated gateway exited: ${log}`);
    try {
      const response = await fetch(`${address}/v1/models`, { signal: AbortSignal.timeout(500) });
      await response.text();
      if (response.ok) { ready = true; break; }
    } catch {}
    await sleep(100);
  }
  assert.ok(ready, `Isolated gateway did not become ready: ${log}`);

  async function send(fixture, stream) {
    const body = structuredClone(fixture.input);
    body.model = "fixture/fixture-image-model";
    body.stream = stream;
    const response = await fetch(`${address}/v1/responses`, {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer novadesk", "User-Agent": "novadesk/fixture", "X-NovaDesk-Agent": "codex", "X-NovaDesk-Hops": "1" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  }

  const baseline = await send(cases[0], false);
  assert.equal(baseline.status, 400, `Baseline should reproduce the refusal: ${baseline.text}`);
  assert.match(baseline.text, /must be string/);
  assert.ok(loneImage(captured.at(-1).input.find((item) => item.type === "function_call_output").output));
  console.log("PASS baseline: plugin absent -> upstream schema refusal (HTTP 400)");

  await writeFile(join(config, "plugins.json"), JSON.stringify({ plugins: [{ spec: plugin }] }));
  await sleep(1200);
  const fixtures = cases.filter((fixture) => fixture.expected !== undefined || ["existing compatibility note unchanged", "two images unchanged", "existing text before image unchanged", "ordinary user image left unchanged"].includes(fixture.name))
    .filter((fixture) => fixture.name !== "malformed items ignored while valid image patched");
  let passes = 0;
  for (const fixture of fixtures) {
    for (const stream of [false, true]) {
      const before = captured.length;
      const response = await send(fixture, stream);
      assert.equal(response.status, 200, `${fixture.name}: ${response.text}\n${log}`);
      assert.match(response.text, /done/);
      assert.equal(captured.length - before, 1, "Expected one upstream attempt, without a repair retry");
      assert.deepStrictEqual(captured.at(-1).input, (fixture.expected ?? fixture.input).input);
      passes += 1;
    }
  }
  console.log(`PASS ${passes} installed-engine HTTP cases: forwarded Responses, streaming/JSON, exact image/history preservation, one upstream attempt`);

  await writeFile(join(config, "plugins.json"), JSON.stringify({ plugins: [{ spec: plugin, off: true }] }));
  await sleep(1200);
  const disabled = await send(cases[0], false);
  assert.equal(disabled.status, 400, `Disabled plugin should stop rewriting: ${disabled.text}`);
  console.log("PASS hot disable: same gateway -> original HTTP 400, without restart");
} finally {
  if (gateway && gateway.exitCode === null) {
    gateway.kill("SIGTERM");
    await Promise.race([gatewayExit, sleep(5000)]);
    if (gateway.exitCode === null && gateway.signalCode === null) {
      gateway.kill("SIGKILL");
      await gatewayExit;
    }
  }
  upstream.closeAllConnections();
  await new Promise((done) => upstream.close(done));
  await rm(home, { recursive: true, force: true });
}
