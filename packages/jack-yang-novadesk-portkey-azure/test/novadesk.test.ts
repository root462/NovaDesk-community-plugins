import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { completed, created, functionCall, message, reasoning, sseBody, textEvents, type ResponsesEvent } from "./wire.ts";

const source = process.env.NOVADESK_SOURCE_DIR;
const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("NovaDesk's actual Bun host: sign-in, discovery, Anthropic SSE/JSON, reasoning, tools and HTTP errors", { skip: !source, timeout: 60000 }, async () => {
  const temp = mkdtempSync(join(tmpdir(), "novadesk-portkey-azure-host-"));
  let events: ResponsesEvent[] = textEvents();
  let status = 200;
  let retryAfter = "0";
  const requests: Array<{ url: string; headers: any; body: any }> = [];
  // Portkey's gateway, as far as this provider sees it: GET /v1/models, and
  // the passthrough route answering Azure's Responses SSE.
  const upstream = createServer(async (req, res) => {
    const parts = [];
    for await (const piece of req) parts.push(piece);
    const raw = Buffer.concat(parts).toString();
    if (req.method === "GET") {
      requests.push({ url: req.url!, headers: req.headers, body: null });
      res.writeHead(200, { "content-type": "application/json" });
      // The provider's deployments, as the gateway lists them.
      res.end(JSON.stringify({ object: "list", data: ["gpt-6.1-sol", "gpt-9-discovered", "text-embedding-3-small"]
        .map((slug) => ({ id: `@azure-test/${slug}`, slug, object: "model" })) }));
      return;
    }
    requests.push({ url: req.url!, headers: req.headers, body: JSON.parse(raw) });
    if (status !== 200) {
      res.writeHead(status, { "content-type": "application/json", "retry-after": retryAfter });
      res.end(JSON.stringify({ error: { code: String(status), message: "Rate limit is exceeded. Try again later." } }));
    } else {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-portkey-trace-id": "trace-host" });
      res.end(sseBody(events));
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const port = (upstream.address() as { port: number }).port;
  const gateway = `http://127.0.0.1:${port}/v1`;
  writeFileSync(join(temp, "auth.json"), "{}");
  const pluginsPath = join(temp, "plugins.json");

  type Host = { child: ReturnType<typeof spawn>; rpc: (method: string, params?: unknown) => Promise<any>; stderr: () => string; stop: () => void };
  function startHost(): Host {
    const child = spawn(process.env.BUN_BIN ?? "bun", [join(source!, "internal/plugin/host.js")], {
      cwd: temp,
      env: { ...process.env, DO_NOT_TRACK: "1", PORTKEY_AZURE_PLUGINS: pluginsPath, PORTKEY_AZURE_CONFIG: join(temp, "no-config.json") },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (data) => { stderr = (stderr + data).slice(-16000); });
    type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; frames: any[]; timer: ReturnType<typeof setTimeout> };
    const pending = new Map<number, Pending>();
    let id = 0;
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      const msg = JSON.parse(line);
      const call = pending.get(msg.id);
      if (!call) return;
      if (msg.event) { call.frames.push(msg); return; }
      clearTimeout(call.timer);
      pending.delete(msg.id);
      if (msg.error) call.reject(new Error(msg.error.message));
      else call.resolve({ result: msg.result, frames: call.frames });
    });
    const stop = () => {
      for (const call of pending.values()) clearTimeout(call.timer);
      pending.clear();
      child.kill();
      lines.close();
    };
    child.on("exit", (code) => {
      for (const call of pending.values()) { clearTimeout(call.timer); call.reject(new Error(`NovaDesk host exited ${code}: ${stderr}`)); }
      pending.clear();
    });
    function rpc(method: string, params: unknown = {}): Promise<any> {
      const key = ++id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(key); reject(new Error(`NovaDesk ${method} timed out: ${stderr}`)); }, 25000);
        pending.set(key, { resolve, reject, frames: [], timer });
        child.stdin.write(JSON.stringify({ id: key, method, params }) + "\n");
      });
    }
    return { child, rpc, stderr: () => stderr, stop };
  }
  const host: Host = startHost();
  const stderr = () => host.stderr();
  const rpc = (method: string, params?: unknown) => host.rpc(method, params);
  const model = "gpt-6.1-sol";
  async function ask(body: Record<string, unknown> = {}, account?: string) {
    const response = await rpc("fetch", {
      provider: "portkey-azure", model, account, npm: "@ai-sdk/anthropic", url: "http://pi.novadesk/v1/messages", method: "POST",
      headers: { "content-type": "application/json" },
      body: Buffer.from(JSON.stringify({ model, max_tokens: 1000, system: "System prompt", messages: [{ role: "user", content: "Hi" }], stream: true, ...body })).toString("base64"),
    });
    const head = response.frames.find((f: any) => f.event === "head");
    const data = Buffer.concat(response.frames.filter((f: any) => f.event === "chunk").map((f: any) => Buffer.from(f.data, "base64"))).toString();
    return { head, data };
  }
  // Replays what novadesk's front end does with a provider's GUI form: one
  // `prompt` round with each answer, then one with the inputs so far.
  async function signInForm(account: string | undefined, answers: { provider: string; apiKey: string; name?: string }) {
    let inputs: Record<string, string> = {};
    const asked: string[] = [];
    let r = (await rpc("prompt", { provider: "portkey-azure", method: 0, inputs })).result;
    while (r?.prompt) {
      const q = r.prompt;
      asked.push(q.message);
      if (asked.length > 4) throw new Error(`the form asked again: ${asked.join(" / ")}`);
      const value = /base URL/i.test(q.message) ? gateway
        : /provider slug/i.test(q.message) ? answers.provider
          : /API key/i.test(q.message) ? answers.apiKey
            : answers.name ?? "";
      inputs = { ...inputs, [q.key]: value };
      await rpc("prompt", { provider: "portkey-azure", method: 0, inputs });
      r = (await rpc("prompt", { provider: "portkey-azure", method: 0, inputs })).result;
    }
    assert.equal(asked.length, 4, asked.join(" / "));
    const authorize = await rpc("authorize", { provider: "portkey-azure", method: 0, inputs, ...(account ? { account } : {}) });
    assert.ok(authorize.result.session, JSON.stringify(authorize.result));
    assert.equal(authorize.result.method, "auto");
    assert.equal(authorize.result.url, "");
    const done = await rpc("callback", { session: authorize.result.session });
    assert.equal(done.result.ok, true, JSON.stringify(done.result));
    return done.result.account as string;
  }
  const chats = () => requests.filter((r) => r.body !== null);
  try {
    const init = await rpc("init", { directory: temp, authPath: join(temp, "auth.json"), piPath: join(source!, "internal/plugin/pi.js"), plugins: [{ spec: root, target: root }] });
    assert.equal(init.result.plugins[0].error, undefined, init.result.plugins[0].error ?? stderr());
    assert.deepEqual(init.result.plugins[0].provides, ["portkey-azure"]);
    const catalog = JSON.parse(readFileSync(join(root, "models.json"), "utf8")).length;
    const { result: providers } = await rpc("providers");
    assert.equal(providers[0].models.length, catalog);
    assert.ok(providers[0].models.find((m: any) => m.id === model).variants.includes("max"));

    const first = await signInForm(undefined, { provider: "@azure-test", apiKey: "first-test-key", name: "Team A" });
    assert.equal(first, "portkey-azure");
    // The signed-in account's provider lists its chat deployments.
    const listed = (await rpc("providers")).result[0].models;
    assert.deepEqual(listed.map((m: any) => m.id), ["gpt-6.1-sol", "gpt-9-discovered"], stderr());
    const listRequest = requests.find((r) => r.body === null)!;
    assert.equal(listRequest.url, "/v1/models");
    assert.equal(listRequest.headers["x-portkey-api-key"], "first-test-key");
    assert.equal(listRequest.headers["x-portkey-fetch-integrated-models"], "true");

    const stream = await ask();
    assert.equal(stream.head.status, 200, stream.data);
    assert.match(stream.head.headers["content-type"], /text\/event-stream/);
    assert.match(stream.data, /message_stop/);
    assert.match(stream.data, /cache_read_input_tokens":3/);
    const sent = chats().at(-1)!;
    assert.equal(sent.url, "/v1/v1/responses?api-version=preview");
    assert.equal(sent.headers["x-portkey-api-key"], "first-test-key");
    assert.equal(sent.headers["x-portkey-provider"], "@azure-test");
    assert.equal(sent.headers["x-portkey-debug"], "false");
    assert.equal(sent.headers["api-key"], undefined);
    assert.equal(sent.headers["authorization"], undefined);
    for (const name of Object.keys(sent.headers)) assert.ok(!name.startsWith("x-portkey-account-"), name);
    assert.equal(sent.body.model, "gpt-6.1-sol");
    assert.equal(sent.body.store, false);
    assert.deepEqual(sent.body.input[0], { role: "developer", content: "System prompt" });

    const json = await ask({ stream: false });
    assert.equal(json.head.status, 200, json.data);
    assert.equal(JSON.parse(json.data).content[0].text, "Hello 世界 🐦");

    // Reasoning with a summary and a tool call: the encrypted reasoning
    // rides Anthropic's thinking signature through the bridge, and comes
    // back as Azure's reasoning item on the next turn.
    events = [...created(), ...reasoning(["Consider this"], "ZW5jLWhvc3Q=", "rs_h", 0), ...functionCall("lookup", '{"q":"value"}', "call_1", "fc_1", 1), completed()];
    const tools = [{ name: "lookup", description: "Look up", input_schema: { type: "object", properties: { q: { type: "string" } } } }];
    const call = await ask({ thinking: { type: "adaptive" }, output_config: { effort: "max" }, tools });
    assert.equal(call.head.status, 200, call.data);
    assert.match(call.data, /thinking_delta/);
    assert.match(call.data, /Consider this/);
    assert.match(call.data, /signature_delta/);
    assert.match(call.data, /tool_use/);
    assert.deepEqual(chats().at(-1)!.body.reasoning, { effort: "max", summary: "auto" });
    assert.deepEqual(chats().at(-1)!.body.include, ["reasoning.encrypted_content"]);
    const frames = call.data.split("\n\n").map((block) => block.split("\n").find((l) => l.startsWith("data:"))?.slice(5)).filter(Boolean).map((d) => JSON.parse(d!));
    const signature = frames.find((f) => f.delta?.type === "signature_delta")!.delta.signature as string;
    const toolUseId = /"tool_use","id":"([^"]+)"/.exec(call.data)![1];
    events = textEvents();
    const followUp = await ask({ tools, thinking: { type: "adaptive" }, output_config: { effort: "max" }, messages: [
      { role: "user", content: "Hi" },
      { role: "assistant", content: [{ type: "thinking", thinking: "Consider this", signature }, { type: "tool_use", id: toolUseId, name: "lookup", input: { q: "value" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: "42" }] },
    ] });
    assert.equal(followUp.head.status, 200, followUp.data);
    const input = chats().at(-1)!.body.input;
    assert.deepEqual(input.find((i: any) => i.type === "reasoning"), { type: "reasoning", id: "rs_h", encrypted_content: "ZW5jLWhvc3Q=", summary: [{ type: "summary_text", text: "Consider this" }] });
    assert.equal(input.find((i: any) => i.type === "function_call").call_id, toolUseId);
    assert.equal(input.find((i: any) => i.type === "function_call_output").call_id, toolUseId);

    // A second account, routed to its own provider.
    const second = await signInForm("new", { provider: "@azure-second", apiKey: "second-test-key" });
    const secondAnswer = await ask({}, second);
    assert.equal(secondAnswer.head.status, 200, secondAnswer.data);
    assert.equal(chats().at(-1)!.headers["x-portkey-api-key"], "second-test-key");
    assert.equal(chats().at(-1)!.headers["x-portkey-provider"], "@azure-second");

    // A 429 that keeps coming: tried twice more on the same account, then
    // novadesk is handed the last one and its Retry-After.
    status = 429;
    let before = chats().length;
    const failure = await ask();
    assert.equal(failure.head.status, 429, failure.data);
    assert.equal(failure.head.headers["retry-after"], "0");
    assert.match(failure.data, /Rate limit is exceeded/);
    assert.equal(chats().length - before, 3);
    retryAfter = "120";
    before = chats().length;
    assert.equal((await ask()).head.status, 429);
    assert.equal(chats().length - before, 1, "no wait of two minutes");
    status = 200;
    retryAfter = "0";

    const auth = JSON.parse(readFileSync(join(temp, "auth.json"), "utf8"));
    assert.equal(auth["portkey-azure"].access, "first-test-key");
    assert.equal(auth["portkey-azure"].accountId, "Team A");
    assert.equal(auth[second].env.PORTKEY_PROVIDER, "@azure-second");
    assert.equal(auth[second].accountId, "API key seco…-key");

    // novadesk's Options, saved to plugins.json under the spec as added, and
    // the host restarted: the switches show on the next request.
    const writeOptions = (options: Record<string, unknown>) =>
      writeFileSync(pluginsPath, JSON.stringify({ plugins: [{ spec: "@jack-yang/novadesk-portkey-azure@latest", options }] }));
    const restart = async () => {
      host.stop();
      Object.assign(host, startHost());
      const loaded = await rpc("init", { directory: temp, authPath: join(temp, "auth.json"), piPath: join(source!, "internal/plugin/pi.js"), plugins: [{ spec: root, target: root }] });
      assert.equal(loaded.result.plugins[0].error, undefined, loaded.result.plugins[0].error ?? stderr());
    };
    const tries = async () => {
      status = 503;
      const start = chats().length;
      await ask();
      status = 200;
      return chats().length - start;
    };
    writeOptions({ log: true, retry: 0 });
    await restart();
    assert.equal((await ask()).head.status, 200);
    assert.equal(chats().at(-1)!.headers["x-portkey-debug"], undefined);
    assert.equal(await tries(), 1);
    writeOptions({ logs: true });
    await restart();
    assert.match(stderr(), /unknown field logs \(known: log, retry\)/);
  } finally {
    host.stop();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    rmSync(temp, { recursive: true, force: true });
  }
});
