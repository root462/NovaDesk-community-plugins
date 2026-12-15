import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("network adapter enforces model, count and domain filters before sending", async () => {
  const original = globalThis.fetch;
  const oldTrace = process.env.COMMANDCODE_SEARCH_TRACE;
  const oldPolicy = process.env.COMMANDCODE_SEARCH_POLICY;
  const root = await mkdtemp(join(tmpdir(), "search-network-"));
  const calls = [];
  const trace = join(root, "network.jsonl");
  process.env.COMMANDCODE_SEARCH_TRACE = trace;
  process.env.COMMANDCODE_SEARCH_POLICY = JSON.stringify({ maxSearches: 1, allowed_domains: ["example.com"] });
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input;
    const body = JSON.parse(input instanceof Request ? await input.clone().text() : init.body);
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    assert.equal(headers.has("content-length"), false);
    calls.push(body);
    if (url.endsWith("/alpha/generate")) return new Response(JSON.stringify({
      type: "tool-call", toolName: body.params.messages?.[0] ?? "web_search",
    }) + "\n");
    return Response.json({ results: [{ title: "Example", url: "https://example.com", snippet: "A result" }] });
  };
  try {
    await import("../src/network-trace.mjs");
    await assert.rejects(fetch("https://api.commandcode.ai/alpha/generate", {
      body: JSON.stringify({ params: { model: "wrong" } }),
    }), /another model/);
    const generation = { params: { model: "deepseek/deepseek-v4.1-flash",
      tools: [{ name: "web_search" }, { name: "search_tools" }, { name: "shell_command" }] } };
    await fetch("https://api.commandcode.ai/alpha/generate", {
      body: JSON.stringify(generation), headers: { "content-length": "9999" },
    });
    assert.deepEqual(calls[0].params.tools.map((tool) => tool.name), ["web_search", "search_tools"]);
    await assert.rejects(fetch("https://api.commandcode.ai/alpha/generate", {
      body: JSON.stringify({ ...generation, model: "deepseek/deepseek-v4.1-flash" }),
    }), /top-level/);
    await assert.rejects(fetch("https://api.commandcode.ai/alpha/generate", {
      body: JSON.stringify({ params: { ...generation.params, messages: ["shell_command"] } }),
    }), /non-search tool/);
    const url = "https://api.commandcode.ai/alpha/web-search";
    await fetch(new Request(url, { method: "POST", body: JSON.stringify({ query: "test", blocked_domains: ["other.com"] }) }));
    assert.deepEqual(calls.at(-1).allowed_domains, ["example.com"]);
    assert.equal(calls.at(-1).blocked_domains, undefined);
    await assert.rejects(fetch(url, { body: JSON.stringify({ query: "second" }) }), /limit/);
    assert.equal(calls.length, 3);
    const records = (await readFile(trace, "utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(records.at(-1).status, 200);
  } finally {
    globalThis.fetch = original;
    if (oldTrace === undefined) delete process.env.COMMANDCODE_SEARCH_TRACE;
    else process.env.COMMANDCODE_SEARCH_TRACE = oldTrace;
    if (oldPolicy === undefined) delete process.env.COMMANDCODE_SEARCH_POLICY;
    else process.env.COMMANDCODE_SEARCH_POLICY = oldPolicy;
    await rm(root, { recursive: true, force: true });
  }
});
