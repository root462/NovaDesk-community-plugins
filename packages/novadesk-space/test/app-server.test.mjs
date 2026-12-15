import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { AppServerClient } from "../src/app-server.mjs";

const SPACE_READ = {
  name: "chatgpt_space.read_page",
  description: "Read a Page",
  inputSchema: { type: "object", properties: { page_id: { type: "string" } } },
  outputSchema: { type: "object" },
  annotations: { readOnlyHint: true },
  _meta: { connector_id: "connector_openai_pages" },
};
const SPACE_WRITE = {
  name: "chatgpt_space.execute_artifact_code",
  description: "Execute code",
  inputSchema: { type: "object" },
};

class FakeChild extends EventEmitter {
  constructor(onMessage) {
    super();
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.kills = [];
    this.exited = false;
    this.stdin = new Writable({
      write: (chunk, _encoding, callback) => {
        try {
          onMessage(JSON.parse(chunk.toString()));
          callback();
        } catch (error) {
          callback(error);
        }
      },
    });
  }

  send(message) {
    this.stdout.write(`${JSON.stringify(message)}\n`);
  }

  result(id, result) {
    queueMicrotask(() => this.send({ id, result }));
  }

  error(id, code, message, data) {
    queueMicrotask(() => this.send({ id, error: { code, message, data } }));
  }

  exit(code = 0, signal = null) {
    if (this.exited) return;
    this.exited = true;
    this.emit("exit", code, signal);
    this.emit("close", code, signal);
  }

  kill(signal) {
    this.kills.push(signal);
    queueMicrotask(() => this.exit(0, signal));
    return true;
  }
}

function harness(t, options = {}) {
  const messages = [];
  const child = new FakeChild((message) => {
    messages.push(message);
    if (message.id === undefined) return;
    if (options.ignore?.includes(message.method)) return;
    if (message.method === "mcpServer/tool/call" && options.onCall) {
      options.onCall(message, child);
      return;
    }
    if (message.method === "initialize") return child.result(message.id, { serverInfo: { version: "0.171.0" } });
    if (message.method === "thread/start") return child.result(message.id, { thread: { id: "thread-1" } });
    if (message.method === "mcpServerStatus/list") {
      return child.result(message.id, {
        data: [{
          name: "codex_apps",
          authStatus: "bearerToken",
          runtimeStatus: "connected",
          tools: {
            read: SPACE_READ,
            write: SPACE_WRITE,
            github: { name: "github.list_repos", description: "No", inputSchema: { type: "object" } },
          },
        }],
        nextCursor: null,
      });
    }
    if (message.method === "mcpServer/tool/call") {
      return child.result(message.id, {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { ok: true },
      });
    }
    throw new Error(`Unexpected method: ${message.method}`);
  });
  const spawnRecord = {};
  const env = { PATH: "/fake", PRIVATE_TEST_TOKEN: "not-read-by-client" };
  const client = new AppServerClient({
    spawn(command, args, spawnOptions) {
      Object.assign(spawnRecord, { command, args, spawnOptions });
      return child;
    },
    env,
    timeoutMs: options.timeoutMs ?? 100,
    killTimeoutMs: 5,
  });
  t.after(() => client.close());
  return { client, child, messages, spawnRecord, env };
}

async function started(t, options) {
  const value = harness(t, options);
  await value.client.start();
  return value;
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

function calls(messages) {
  return messages.filter((message) => message.method === "mcpServer/tool/call");
}

test("initializes 0.171 protocol, starts an ephemeral thread, and discovers full Space descriptors", async (t) => {
  const { client, messages, spawnRecord, env } = await started(t);
  assert.equal(spawnRecord.command, "codex");
  assert.deepEqual(spawnRecord.args, ["app-server", "--listen", "stdio://"]);
  assert.equal(spawnRecord.spawnOptions.env, env);
  assert.deepEqual(spawnRecord.spawnOptions.stdio, ["pipe", "pipe", "pipe"]);
  assert.equal(client.threadId, "thread-1");
  assert.deepEqual(messages.slice(0, 3).map((message) => message.method), [
    "initialize", "initialized", "thread/start",
  ]);
  assert.equal(messages[0].id, 1);
  assert.equal(messages[0].params.capabilities.experimentalApi, true);
  assert.equal(messages[1].id, undefined);
  assert.deepEqual(messages[2].params, { ephemeral: true });
  assert.equal(messages.some((message) => message.method === "turn/start"), false);

  const tools = await client.discoverSpaceTools();
  assert.deepEqual(tools, [SPACE_READ, SPACE_WRITE]);
  assert.deepEqual(tools[0], SPACE_READ);
  const discovery = messages.find((message) => message.method === "mcpServerStatus/list");
  assert.deepEqual(discovery.params, {
    threadId: "thread-1", detail: "toolsAndAuthOnly", limit: 100,
  });
  assert.equal(client.serverStatus.runtimeStatus, "connected");
});

test("forwards original tool names and arguments unchanged and normalizes the result", async (t) => {
  const { client, messages } = await started(t);
  await client.discoverSpaceTools();
  const args = {
    page_id: "page-1",
    idempotency_key: "same-key",
    code: "() => 1",
    wait_for_persistence: false,
  };
  const result = await client.callTool(SPACE_WRITE.name, args);
  const call = calls(messages)[0];
  assert.equal(call.id, 4);
  assert.deepEqual(call.params, {
    threadId: "thread-1",
    server: "codex_apps",
    tool: SPACE_WRITE.name,
    arguments: args,
  });
  assert.equal(result.text, "ok");
  assert.deepEqual(result.structuredContent, { ok: true });
  assert.equal(result.isError, false);
  assert.equal(calls(messages).length, 1);
});

test("propagates JSON-RPC code/data and never retries a failed write", async (t) => {
  const { client, messages } = await started(t, {
    onCall(message, child) {
      child.error(message.id, -32042, "commit status unknown", { commit_status: "unknown" });
    },
  });
  await assert.rejects(
    client.callTool("chatgpt_space.create_page", { title: "x", idempotency_key: "k" }),
    (error) => {
      assert.equal(error.code, -32042);
      assert.equal(error.method, "mcpServer/tool/call");
      assert.deepEqual(error.data, { commit_status: "unknown" });
      assert.match(error.message, /commit status unknown/);
      return true;
    },
  );
  assert.equal(calls(messages).length, 1);
});

test("times out pending calls and exposes redacted stderr diagnostics", async (t) => {
  const { client, child } = await started(t, {
    ignore: ["mcpServer/tool/call"], timeoutMs: 20,
  });
  child.stderr.write("OPENAI_API_KEY=sk-super-secret Authorization: Bearer very-secret\n");
  await flush();
  await assert.rejects(client.callTool("chatgpt_space.read_page", { page_id: "p" }), (error) => {
    assert.equal(error.code, "TIMEOUT");
    assert.doesNotMatch(error.message, /sk-super-secret|very-secret/);
    assert.match(error.message, /REDACTED/);
    return true;
  });
  assert.doesNotMatch(client.diagnostics, /sk-super-secret|very-secret/);
});

test("rejects pending and future requests when the child exits", async (t) => {
  const { client, child } = await started(t, { ignore: ["mcpServer/tool/call"] });
  const pending = client.callTool("chatgpt_space.read_page", { page_id: "p" });
  await flush();
  child.exit(7);
  await assert.rejects(pending, /code=7/);
  await assert.rejects(client.request("mcpServerStatus/list"), /exited unexpectedly/);
});

test("serializes inspect and execute per page, releases after errors, and runs other calls concurrently", async (t) => {
  const { client, child, messages } = await started(t, { onCall() {} });
  const first = client.callTool("chatgpt_space.inspect_artifact", { page_id: "p1", code: "first" });
  const second = client.callTool("chatgpt_space.execute_artifact_code", {
    page_id: "p1", idempotency_key: "key", code: "second", wait_for_persistence: false,
  });
  const otherPage = client.callTool("chatgpt_space.inspect_artifact", { page_id: "p2", code: "other" });
  const unrelated = client.callTool("chatgpt_space.read_page", { page_id: "p1" });
  await flush();

  let active = calls(messages);
  assert.equal(active.length, 3);
  assert.equal(active.some((call) => call.params.tool === "chatgpt_space.execute_artifact_code"), false);
  const firstCall = active.find((call) => call.params.arguments.code === "first");
  const otherPageCall = active.find((call) => call.params.arguments.code === "other");
  const unrelatedCall = active.find((call) => call.params.tool === "chatgpt_space.read_page");
  assert.ok(firstCall && otherPageCall && unrelatedCall);
  child.error(firstCall.id, -32000, "inspection failed");
  await assert.rejects(first, /inspection failed/);
  await flush();

  active = calls(messages);
  assert.equal(active.length, 4);
  const executeCall = active.find((call) => call.params.tool === "chatgpt_space.execute_artifact_code");
  assert.ok(executeCall);
  assert.equal(executeCall.params.arguments.wait_for_persistence, false);
  for (const call of [otherPageCall, unrelatedCall, executeCall]) {
    child.result(call.id, { content: [{ type: "text", text: call.params.tool }] });
  }
  const [secondResult, otherResult, unrelatedResult] = await Promise.all([second, otherPage, unrelated]);
  assert.equal(secondResult.text, "chatgpt_space.execute_artifact_code");
  assert.equal(otherResult.text, "chatgpt_space.inspect_artifact");
  assert.equal(unrelatedResult.text, "chatgpt_space.read_page");
  assert.equal(active.filter((call) => call.params.tool === "chatgpt_space.execute_artifact_code").length, 1);
});

test("requires page_id before queuing artifact calls", async (t) => {
  const { client, messages } = await started(t);
  await assert.rejects(client.callTool("chatgpt_space.inspect_artifact", { code: "x" }), /page_id/);
  await assert.rejects(client.callTool("chatgpt_space.execute_artifact_code", {
    page_id: "", idempotency_key: "k", code: "x",
  }), /page_id/);
  assert.equal(calls(messages).length, 0);
});

test("close terminates the child and rejects later requests", async (t) => {
  const { client, child } = await started(t);
  await client.close();
  assert.deepEqual(child.kills, ["SIGTERM"]);
  await assert.rejects(client.request("mcpServerStatus/list"), /closed/);
});
