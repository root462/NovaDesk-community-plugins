import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import {
  collectFromJsonl,
  createCsvParser,
  parseCsvStream,
  shouldSkipRecord,
} from "../src/collector.mjs";

test("createCsvParser handles quoted commas, doubled quotes across chunk boundaries, and embedded newlines", () => {
  const rows = [];
  const p = createCsvParser((r) => rows.push(r));
  p.pushChunk('a,b,c\r\n"hello, world","quote ""in');
  p.pushChunk('side""","line1\nline2"\n1,2,3');
  p.end();

  assert.deepEqual(rows, [
    ["a", "b", "c"],
    ["hello, world", 'quote "inside"', "line1\nline2"],
    ["1", "2", "3"],
  ]);

  // Escaped quote split right between the two quote chars across chunks
  const rows2 = [];
  const p2 = createCsvParser((r) => rows2.push(r));
  p2.pushChunk('"foo"');
  p2.pushChunk('"bar",baz\n');
  p2.end();
  assert.deepEqual(rows2, [['foo"bar', "baz"]]);
});

test("shouldSkipRecord matches NovaDesk IsRejected and IsProbe", () => {
  assert.equal(shouldSkipRecord({ rejected: "false", provider: "codex", status: "200", source: "" }), false);
  assert.equal(shouldSkipRecord({ rejected: "false", provider: "codex", status: "500", source: "" }), false);
  assert.equal(shouldSkipRecord({ rejected: "false", provider: "", status: "403", source: "" }), true);
  assert.equal(shouldSkipRecord({ rejected: "true", provider: "codex", status: "200", source: "" }), true);
  assert.equal(shouldSkipRecord({ rejected: false, provider: "codex", status: 200, source: "probe" }), true);
  assert.equal(shouldSkipRecord({ rejected: false, provider: "", status: 0, source: "log" }), false);
});

test("parseCsvStream parses BOM, skips leading non-header noise, filters rejected/probe rows", async () => {
  const csv = [
    "some notice before header",
    "\uFEFFtime,provider,input_tokens,output_tokens,cache_write_tokens,cache_read_tokens,cost_usd,status,source,rejected,error_message",
    '2026-12-07T01:00:00+08:00,codex,100,50,10,200,0.0125,200,,false,""',
    '2026-12-07T01:05:00+08:00,,500,0,0,0,0.5,429,,false,"rate limit, retry"',
    '2026-12-07T01:06:00+08:00,codex,10,5,0,0,0.001,200,probe,false,""',
    '2026-12-07T01:07:00+08:00,claude,20,30,0,0,0.002,200,,true,"blocked"',
    '2026-12-07T01:08:00+08:00,claude,300,120,0,400,$0.05,0,log,false,"multi\nline note"',
  ].join("\n");

  const records = [];
  const meta = await parseCsvStream(Readable.from([csv]), (r) => records.push(r));
  assert.equal(meta.totalRows, 5);
  assert.equal(meta.skippedRows, 3);
  assert.equal(meta.acceptedRows, 2);
  assert.deepEqual(records[0], {
    time: "2026-12-07T01:00:00+08:00",
    model: "",
    input: 100,
    output: 50,
    cacheRead: 200,
    cacheWrite: 10,
    cost: 0.0125,
  });
  assert.equal(records[1].cost, 0.05);
  assert.equal(records[1].cacheRead, 400);
});

test("parseCsvStream extracts normalized model, falls back to served_model, and ignores requested_model", async () => {
  const csv = [
    "time,requested_model,provider,model,served_model,input_tokens,output_tokens,cache_write_tokens,cache_read_tokens,cost_usd,status,source,rejected",
    "2026-12-07T01:00:00+08:00,group/secret-route,workbuddy,z-ai/GLM-5.3,GLM-5.3-served,100,20,0,0,0,200,,false",
    "2026-12-07T01:05:00+08:00,group/secret-route,workbuddy,,Step-5,50,10,0,0,0,200,,false",
    "2026-12-07T01:10:00+08:00,group/secret-route,workbuddy,,,30,5,0,0,0,200,,false",
  ].join("\n");
  const records = [];
  await parseCsvStream(Readable.from([csv]), (r) => records.push(r));
  assert.deepEqual(
    records.map((r) => r.model),
    ["glm-5.3", "step-5", ""]
  );
});

test("collectFromJsonl reads valid lines, skips corrupt/probe/rejected lines, marks jsonl-fallback", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-hm-jsonl-"));
  const file = path.join(dir, "usage.jsonl");
  fs.writeFileSync(
    file,
    [
      JSON.stringify({ t: "2026-12-07T01:00:00+08:00", provider: "trae", model: "trae-cn/Kimi-K3", in: 120, out: 80, cache_read: 50, cache_write: 10, status: 200 }),
      "{broken json",
      JSON.stringify({ t: "2026-12-07T01:01:00+08:00", provider: "trae", in: 10, out: 10, status: 200, source: "probe" }),
      JSON.stringify({ t: "2026-12-07T01:02:00+08:00", provider: "", in: 10, out: 10, status: 401 }),
    ].join("\n"),
    "utf8"
  );

  try {
    const out = [];
    const meta = await collectFromJsonl(file, (r) => out.push(r));
    assert.equal(meta.sourceMode, "jsonl-fallback");
    assert.equal(meta.acceptedRows, 1);
    assert.equal(meta.skippedRows, 3);
    assert.deepEqual(out[0], {
      time: "2026-12-07T01:00:00+08:00",
      model: "kimi-k3",
      input: 120,
      output: 80,
      cacheRead: 50,
      cacheWrite: 10,
      cost: 0,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
