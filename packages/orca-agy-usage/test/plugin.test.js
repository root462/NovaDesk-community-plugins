import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { discoverSlots } from "../lib/discover.js";
import { detectOfficialFix, fileContains } from "../lib/fix.js";
import { gatewayBase } from "../lib/novadesk-home.js";
import { readStepModels } from "../lib/model.js";
import { filterUsageLog, isStopped, purgeReported } from "../lib/purge.js";
import { makeRid, RID_RE } from "../lib/rid.js";
import { scanOnce } from "../lib/scan.js";

const HASH = "a".repeat(32);
const HASH_B = "b".repeat(32);
const HASH_C = "c".repeat(32);

function envFor(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, "xdg"),
    ORCA_AGY_USAGE_STOP: path.join(home, "stopped"),
    ORCA_AGY_USAGE_LOG: path.join(home, "usage.jsonl"),
    ORCA_AGY_USAGE_LOG_FILE: path.join(home, "plugin.log"),
    PATH: "",
  };
}

function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeTranscript(slotDir, id, body) {
  const logs = path.join(slotDir, "brain", id, ".system_generated", "logs");
  mkdirp(logs);
  fs.writeFileSync(path.join(logs, "transcript_full.jsonl"), body);
  mkdirp(path.join(slotDir, "conversations"));
}

function slotAt(root, hash, id, body) {
  const dir = path.join(root, hash);
  mkdirp(dir);
  fs.writeFileSync(path.join(dir, "conversation_summaries.db"), "");
  writeTranscript(dir, id, body);
  return dir;
}

function stepLine(step, extra = {}) {
  return JSON.stringify({
    step_index: step,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: "2026-10-14T06:12:41Z",
    input_tokens: 702,
    cache_read_tokens: 300,
    output_tokens: 9,
    content: "do not send this prompt",
    ...extra,
  });
}

function modelsOf(map) {
  return async () => ({ models: map, times: new Map() });
}

function uvarint(n) {
  const bytes = [];
  let x = n;
  while (x > 127) {
    bytes.push((x & 0x7f) | 0x80);
    x = Math.floor(x / 128);
  }
  bytes.push(x);
  return Buffer.from(bytes);
}

function ld(field, payload) {
  const body = Buffer.from(payload);
  return Buffer.concat([uvarint((field << 3) | 2), uvarint(body.length), body]);
}

function vi(field, n) {
  return Buffer.concat([uvarint((field << 3) | 0), uvarint(n)]);
}

test("both userData casings and cross-disk sessions are slots, symlinks once", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  const orca = path.join(env.XDG_CONFIG_HOME, "orca", "agy-sessions");
  const upper = path.join(env.XDG_CONFIG_HOME, "Orca");
  slotAt(orca, HASH, "from-lower", stepLine(1));
  fs.symlinkSync(path.join(env.XDG_CONFIG_HOME, "orca"), upper);
  const other = path.join(home, "disk2");
  slotAt(path.join(other, "sessions"), HASH_C, "cross", stepLine(1));
  const decoy = path.join(home, "decoy", "sessions");
  slotAt(decoy, HASH_B, "ignored", stepLine(1));
  const slots = discoverSlots(env, "linux", [
    ["agy", "acp", "--gemini-dir", other],
    ["node", "server.js", "--gemini-dir", path.join(home, "decoy")],
  ]);
  const ids = slots.map((s) => path.basename(s.real)).sort();
  assert.deepEqual(ids, [HASH, HASH_C].sort());
});

test("separate Orca and orca directories are both kept", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  slotAt(path.join(env.XDG_CONFIG_HOME, "Orca", "agy-sessions"), HASH, "upper", stepLine(1));
  slotAt(path.join(env.XDG_CONFIG_HOME, "orca", "agy-sessions"), HASH_B, "lower", stepLine(1));
  const slots = discoverSlots(env, "linux", []);
  assert.equal(slots.length, 2);
});

test("one conversation step is reported once across two slot paths", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  const body = stepLine(4);
  slotAt(path.join(env.XDG_CONFIG_HOME, "Orca", "agy-sessions"), HASH, "same-chat", body);
  fs.writeFileSync(path.join(env.XDG_CONFIG_HOME, "Orca", "agy-sessions", HASH, "conversations", "same-chat.db"), "");
  const cross = path.join(home, ".gemini", "sessions");
  slotAt(cross, HASH_C, "same-chat", body);
  fs.writeFileSync(path.join(cross, HASH_C, "conversations", "same-chat.db"), "");
  const posted = [];
  await scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    detectFix: () => ({ covered: false, missing: false, bin: "novadesk" }),
    readModels: modelsOf(new Map([[4, "gemini-4-neon"]])),
    post: async (batch) => {
      posted.push(batch);
      return { records: batch.map((row) => ({ rid: row.rid, status: "accepted" })) };
    },
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].length, 1);
  assert.equal(posted[0][0].rid, makeRid("same-chat", 4));
  assert.equal(posted[0][0].model, "gemini-4-neon");
  assert.equal(posted[0][0].req, "gemini-4-neon");
  assert.equal(posted[0][0].served, "gemini-4-neon");
  assert.equal(makeRid("same-chat", 4), makeRid("same-chat", 4));
  assert.notEqual(makeRid("same-chat", 4), makeRid("other-chat", 4));
});

test("reports history in new slots and skips ids NovaDesk already reads", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  const oldRoot = path.join(home, ".gemini", "antigravity-cli");
  writeTranscript(oldRoot, "old-cli", stepLine(1));
  writeTranscript(path.join(home, ".gemini", "antigravity-acp"), "old-acp", stepLine(1));
  const cindy = path.join(
    env.XDG_CONFIG_HOME,
    "Cindy",
    "owners",
    "me",
    "plugin-engine-accounts",
    "_root__cindy-antigravity-acp",
    "agy",
    "acc",
    ".gemini",
    "antigravity-cli",
  );
  writeTranscript(cindy, "old-cindy", stepLine(1));
  const t3 = path.join(home, ".t3", "userdata", "providers", "antigravity", "inst", "antigravity-acp");
  writeTranscript(t3, "old-t3", stepLine(1));

  const sessions = path.join(env.XDG_CONFIG_HOME, "Orca", "agy-sessions");
  const body = [
    JSON.stringify({ source: "USER", step_index: 0, content: "hidden" }),
    stepLine(1),
    stepLine(2, { status: "RUNNING", output_tokens: 1, input_tokens: 1 }),
    JSON.stringify({ source: "MODEL", step_index: 3, content: "no tokens yet" }),
  ].join("\n");
  slotAt(sessions, HASH, "old-cli", body);
  slotAt(sessions, HASH_B, "fresh", body);
  fs.writeFileSync(path.join(sessions, HASH_B, "conversations", "fresh.db"), "");
  const migrating = path.join(sessions, HASH_B, "conversations", "fresh.db.migrating");
  fs.writeFileSync(migrating, "");

  const calls = [];
  const noModel = await scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    detectFix: () => ({ covered: false, missing: false, bin: "novadesk" }),
    readModels: modelsOf(new Map([[1, "gemini-4-argon"]])),
    post: async (batch) => {
      calls.push(batch);
      return { records: batch.map((row) => ({ rid: row.rid, status: "accepted" })) };
    },
  });
  assert.equal(noModel.records.length, 0);
  fs.unlinkSync(migrating);

  const seen = new Set();
  const posted = [];
  const result = await scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    seen,
    detectFix: () => ({ covered: false, missing: false, bin: "novadesk" }),
    readModels: modelsOf(new Map([[1, "gemini-4-argon"]])),
    post: async (batch) => {
      posted.push(batch);
      return { records: batch.map((row) => ({ rid: row.rid, status: "accepted" })) };
    },
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].length, 1);
  const row = posted[0][0];
  assert.equal(row.agent, "agy");
  assert.equal(row.provider, "session-unknown");
  assert.equal(row.model, "gemini-4-argon");
  assert.equal(row.req, "gemini-4-argon");
  assert.equal(row.served, "gemini-4-argon");
  assert.equal(row.status, 200);
  assert.equal(row.session, "fresh");
  assert.equal(row.in, 702);
  assert.equal(row.out, 9);
  assert.equal(row.cache_read, 300);
  assert.equal(row.content, undefined);
  assert.match(row.rid, RID_RE);
  assert.equal(result.accepted, 1);
  const before = fs.readdirSync(oldRoot);
  assert.deepEqual(before.sort(), ["brain", "conversations"].sort());

  const again = await scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    seen,
    detectFix: () => ({ covered: false, missing: false, bin: "novadesk" }),
    readModels: modelsOf(new Map([[1, "gemini-4-argon"]])),
    post: async () => {
      throw new Error("should not post a rid already accepted in this process");
    },
  });
  assert.equal(again.records.length, 0);

  const rerun = [];
  await scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    seen: new Set(),
    detectFix: () => ({ covered: false, missing: false, bin: "novadesk" }),
    readModels: modelsOf(new Map([[1, "gemini-4-argon"]])),
    post: async (batch) => {
      rerun.push(batch);
      return { records: batch.map((item) => ({ rid: item.rid, status: "skipped" })) };
    },
  });
  assert.equal(rerun[0][0].rid, row.rid);
});

test("official fix stops POST and does not touch usage.jsonl", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  slotAt(path.join(env.XDG_CONFIG_HOME, "Orca", "agy-sessions"), HASH, "fresh", stepLine(1));
  const log = path.join(home, "usage.jsonl");
  fs.writeFileSync(log, "{\"rid\":\"keep\",\"source\":\"log\"}\n");
  const before = fs.readFileSync(log);
  const lines = [];
  const result = await scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    log: (_level, message) => lines.push(message),
    detectFix: () => ({ covered: true, missing: false, bin: "/usr/bin/novadesk" }),
    readModels: modelsOf(new Map([[1, "gemini-4-argon"]])),
    post: async () => {
      throw new Error("must not POST after the reader covers agy-sessions");
    },
  });
  assert.equal(result.reason, "official-fix");
  assert.deepEqual(fs.readFileSync(log), before);
  assert.match(lines.join("\n"), /停止提交/);
  assert.match(lines.join("\n"), /没有修改 usage\.jsonl/);
  assert.equal(isStopped(env), false);
});

test("purge deletes only this plugin's reported rows, then blocks POST", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  const ours = makeRid("fresh", 1);
  const foreign = JSON.stringify({
    t: "2026-10-14T06:12:41Z",
    agent: "agy",
    provider: "session-unknown",
    model: "orca-agy:not-a-real-rid",
    source: "reported",
    rid: "vendor-1",
    status: 200,
    in: 1,
    out: 1,
  });
  const fileRow = JSON.stringify({ t: "2026-10-14T06:12:41Z", agent: "agy", provider: "session-unknown", model: "gemini-4-argon", in: 3, out: 4, status: 0 });
  const oursNotReported = JSON.stringify({ source: "session", rid: ours, model: "gemini-4-argon" });
  const ourLine = JSON.stringify({
    t: "2026-10-14T06:12:41Z",
    agent: "agy",
    provider: "session-unknown",
    model: "gemini-4-argon",
    source: "reported",
    rid: ours,
    status: 200,
    in: 702,
    out: 9,
  });
  const original = `${fileRow}\n${foreign}\n${oursNotReported}\n${ourLine}\nnot json\n`;
  fs.writeFileSync(env.ORCA_AGY_USAGE_LOG, original + "partial");
  const result = purgeReported(env);
  assert.equal(result.removed, 1);
  const text = fs.readFileSync(env.ORCA_AGY_USAGE_LOG, "utf8");
  const rows = text.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  assert.equal(rows.some((row) => row.source === "reported" && row.rid === ours), false);
  assert.equal(rows.some((row) => row.source === "session" && row.rid === ours), true);
  assert.equal(rows.some((row) => row.rid === "vendor-1"), true);
  assert.match(text, /not json/);
  assert.match(text, /partial$/);
  assert.match(text, /orca-agy:not-a-real-rid/);
  assert.match(fs.readFileSync(result.stop, "utf8"), /stopped-by=purge/);

  return scanOnce({
    env,
    platform: "linux",
    cmdlines: [],
    detectFix: () => ({ covered: false, missing: false, bin: "novadesk" }),
    post: async () => {
      throw new Error("purge must stop later POSTs");
    },
  }).then((scan) => {
    assert.equal(scan.reason, "purged");
  });
});

test("filter keeps a trailing incomplete line and drops a finished one of ours", () => {
  const ours = makeRid("c", 3);
  const line = JSON.stringify({ source: "reported", rid: ours });
  const kept = filterUsageLog(Buffer.from(`keep\n${line}`));
  assert.equal(kept.removed, 1);
  assert.equal(kept.output.toString("utf8"), "keep\n");
  const tail = filterUsageLog(Buffer.from("keep\n{\"rid\":\"nope\""));
  assert.equal(tail.removed, 0);
  assert.equal(tail.output.toString("utf8"), "keep\n{\"rid\":\"nope\"");
});

test("binary contains agy-sessions only when that literal is present", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const bin = path.join(home, "novadesk");
  fs.writeFileSync(bin, Buffer.concat([Buffer.alloc(300), Buffer.from("prefix-agy-session-suffix")]));
  assert.equal(fileContains(bin, "agy-sessions"), false);
  fs.appendFileSync(bin, " agy-sessions ");
  const found = detectOfficialFix({ ...envFor(home), NOVADESK_BIN: bin, PATH: "" });
  assert.equal(found.covered, true);
  assert.equal(found.bin, fs.realpathSync(bin));
});

test("gateway address follows settings, then NOVADESK_ADDR", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const env = envFor(home);
  mkdirp(path.join(env.XDG_CONFIG_HOME, "novadesk"));
  fs.writeFileSync(path.join(env.XDG_CONFIG_HOME, "novadesk", "settings.json"), JSON.stringify({ port: 4400 }));
  assert.equal(gatewayBase(env), "http://127.0.0.1:4400");
  assert.equal(gatewayBase({ ...env, NOVADESK_ADDR: "0.0.0.0:4500" }), "http://127.0.0.1:4500");
});

test("conversation db model follows NovaDesk's gen_metadata field", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "orca-agy-"));
  const file = path.join(home, "conv.db");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE gen_metadata (idx INTEGER, data BLOB); CREATE TABLE steps (idx INTEGER, metadata BLOB);");
  const blob = ld(1, ld(19, Buffer.from("gemini-4-argon-d")));
  const meta = ld(20, vi(3, 0));
  db.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)").run(0, blob);
  db.prepare("INSERT INTO steps (idx, metadata) VALUES (?, ?)").run(1, meta);
  db.close();
  const { models } = await readStepModels(file);
  assert.equal(models.get(1), "gemini-4-argon");
});

test("package entry loads without starting a scan", async () => {
  const plugin = (await import("../index.js")).default;
  assert.equal(typeof plugin, "function");
  const out = execFileSync(process.execPath, ["--experimental-sqlite", "--check", "index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  assert.equal(out, "");
});
