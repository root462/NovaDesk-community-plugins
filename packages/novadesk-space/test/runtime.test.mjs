import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "bun:test";
import { SpaceRuntime } from "../src/runtime.mjs";

const definitions = [
  ["list_spaces", "read"],
  ["get_space", "read"],
  ["read_page", "read"],
  ["create_presentation", "write"],
  ["execute_artifact_code", "sensitive"],
].map(([key]) => ({
  name: `chatgpt_space.${key}`,
  description: key,
  inputSchema: { type: "object", properties: key === "create_presentation" ? { space_id: { type: "string" } } : {} },
}));

function result(data, isError = false) {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, text: JSON.stringify(data), isError };
}

async function fixture(overrides = {}) {
  const calls = [];
  let page = 0;
  const client = {
    threadId: "thread_test",
    serverStatus: { authStatus: "bearerToken" },
    async discoverSpaceTools() {
      return [...definitions, {
        name: "chatgpt_space.future_operation", description: "unknown", inputSchema: {},
      }, { name: "github.get_issue", description: "other connector", inputSchema: {} }];
    },
    async callTool(name, args) {
      calls.push({ name, args });
      if (name === "chatgpt_space.list_spaces") {
        page += 1;
        return result(page === 1
          ? { items: [{ id: "space_1", name: "One" }], next_cursor: "next" }
          : { items: [{ id: "space_2", name: "Two" }], next_cursor: null });
      }
      if (name === "chatgpt_space.get_space") return result({ id: args.space_id, name: "Selected" });
      if (name === "chatgpt_space.read_page") return result({ page_id: "page_1" });
      if (name === "chatgpt_space.create_presentation") return result({ page_id: "page_new" });
      return result({});
    },
    async close() {},
  };
  const directory = await mkdtemp(join(tmpdir(), "novadesk-space-runtime-"));
  const runtime = await SpaceRuntime.connect({
    client,
    settings: { selectedSpaceId: "space_selected", access: "read" },
    settingsPath: join(directory, "settings.json"),
    ...overrides,
  });
  return { runtime, calls, client };
}

test("runtime exposes audited tools, blocks writes by default and reports unknown tools", async () => {
  const { runtime } = await fixture();
  assert.equal(runtime.exposedCatalog.length, 5);
  assert.equal(runtime.getStatus().counts.unknown, 1);
  assert.equal(runtime.getStatus().counts.enabled, 3);
  await assert.rejects(runtime.execute("create_presentation", { title: "No" }), /requires the write policy level/);
  await assert.rejects(runtime.execute("future_operation", {}), /no audited policy classification/);
  assert.equal((await runtime.execute("read_page", { page_id: "page_1" })).structuredContent.page_id, "page_1");
});

test("saving selection enables writes immediately and injects only a missing default space", async () => {
  const { runtime, calls } = await fixture();
  await runtime.saveSelection({ spaceId: "space_selected", access: "write" });
  assert.equal(runtime.getStatus().level, "write");
  await runtime.execute("create_presentation", { title: "One", space_id: "" });
  await runtime.execute("create_presentation", { title: "Two", space_id: "space_explicit" });
  const creates = calls.filter((call) => call.name === "chatgpt_space.create_presentation");
  assert.equal(creates[0].args.space_id, "space_selected");
  assert.equal(creates[1].args.space_id, "space_explicit");
  assert.equal(creates[0].args.title, "One");
  await assert.rejects(runtime.execute("execute_artifact_code", { page_id: "page_1" }), /requires the sensitive policy level/);
});

test("Space listing follows cursors and feeds the UI state", async () => {
  const { runtime, calls } = await fixture();
  const state = await runtime.getUiState();
  assert.deepEqual(state.spaces, [{ id: "space_1", name: "One" }, { id: "space_2", name: "Two" }]);
  assert.equal(state.access, "read");
  assert.equal(state.accountLabel, "Current Codex CLI account");
  assert.equal(calls.filter((call) => call.name === "chatgpt_space.list_spaces").length, 2);
  assert.equal((await runtime.testConnection("space_1")).ok, true);
});

test("upstream tool errors remain failures", async () => {
  const { runtime, client } = await fixture();
  client.callTool = async () => result({ message: "denied" }, true);
  await assert.rejects(runtime.execute("read_page", { page_id: "page_1" }), /denied/);
});
