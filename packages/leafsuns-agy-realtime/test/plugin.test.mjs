import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import plugin from "../index.mjs";
import { parseTranscriptLines } from "../parser.mjs";
import { startServer } from "../server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, "..");

test("package.json declares novadesk-page contract and existing files", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  assert.equal(pkg.name, "leafsuns-agy-realtime");
  assert.ok(pkg.keywords.includes("novadesk-page"), "keywords must include novadesk-page");
  assert.ok(pkg.novadesk?.page?.file);
  assert.ok(fs.existsSync(path.join(rootDir, pkg.main)));
  assert.ok(fs.existsSync(path.join(rootDir, pkg.novadesk.page.file)));
  assert.ok(fs.existsSync(path.join(rootDir, pkg.novadesk.page.icon)));
  assert.equal(plugin.id, "leafsuns-agy-realtime");
  assert.equal(typeof plugin.server, "function");
});

test("parseTranscriptLines computes context, cache hit rate, turns, and speed cleanly", () => {
  const lines = [
    JSON.stringify({
      step_index: 0,
      type: "USER_INPUT",
      status: "DONE",
      created_at: "2026-11-23T02:00:00Z",
      content: "<USER_REQUEST>\n分析插件性能\n</USER_REQUEST>",
    }),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-11-23T02:00:01Z",
      model: "gemini-4-neon-medium",
      input_tokens: 10000,
      cache_read_tokens: 0,
      output_tokens: 600,
      tool_calls: [{ name: "run_command" }],
    }),
    JSON.stringify({
      step_index: 2,
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-11-23T02:00:11Z",
      content: "ok",
    }),
    JSON.stringify({
      step_index: 3,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-11-23T02:00:12Z",
      model: "gemini-4-neon-medium",
      input_tokens: 2000,
      cache_read_tokens: 10600,
      output_tokens: 300,
    }),
    JSON.stringify({
      step_index: 4,
      type: "USER_INPUT",
      status: "DONE",
      created_at: "2026-11-23T02:05:00Z",
      content: "下一轮",
    }),
    JSON.stringify({
      step_index: 5,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-11-23T02:05:01Z",
      model: "gemini-4-neon-medium",
      input_tokens: 500,
      cache_read_tokens: 12900,
      output_tokens: 450,
    }),
  ];

  const live = new Map([["conv-1:5", 5.0]]);
  const parsed = parseTranscriptLines("conv-1", lines, null, 0, live);
  const d = parsed.detail;

  assert.equal(d.turns.length, 2);
  assert.equal(d.overview.turn_count, 2);
  assert.equal(d.overview.request_count, 3);
  assert.equal(d.overview.latest_context_tokens, 13400);
  assert.ok(Math.abs(d.turns[0].steps[0].tokens_per_sec - 60) < 1e-6);
  assert.equal(d.turns[0].steps[1].tokens_per_sec, null);
  assert.ok(Math.abs(d.turns[1].avg_tokens_per_sec - 90) < 1e-6);
  assert.ok(Math.abs(d.overview.avg_tokens_per_sec - 70) < 1e-6);
  assert.equal(d.dispatch.recent_events.length, 6);
});

test("startServer serves static assets and parsed overview/conversation endpoints", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-rt-test-"));
  const convDir = path.join(tmpDir, "brain", "demo-conv-1", ".system_generated", "logs");
  fs.mkdirSync(convDir, { recursive: true });
  fs.writeFileSync(
    path.join(convDir, "transcript.jsonl"),
    [
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        created_at: "2026-11-23T02:00:00Z",
        content: "hello",
      }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-23T02:00:02Z",
        model: "gemini-4-neon-medium",
        input_tokens: 1200,
        cache_read_tokens: 800,
        output_tokens: 200,
        tool_calls: [{ name: "read_file" }],
      }),
      JSON.stringify({
        step_index: 2,
        type: "GENERIC",
        created_at: "2026-11-23T02:00:06Z",
      }),
    ].join("\n")
  );

  const srv = await startServer({ port: 0, dataDir: tmpDir });
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    for (const p of ["/", "/app.css", "/app.js", "/api/health"]) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, `expected 200 on ${p}`);
    }
    const ovRes = await fetch(base + "/api/overview?period=all");
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.conversations.length, 1);
    assert.equal(ov.conversations[0].conversation_id, "demo-conv-1");
    assert.equal(ov.conversations[0].latest_context_tokens, 2000);
    assert.ok(Math.abs(ov.conversations[0].avg_tokens_per_sec - 50) < 1e-6);

    const detRes = await fetch(base + "/api/conversation/demo-conv-1");
    assert.equal(detRes.status, 200);
    const det = await detRes.json();
    assert.equal(det.turns.length, 1);
    assert.ok(Array.isArray(det.dispatch.recent_events));
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
