import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { tmpdir } from "node:os"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { test } from "node:test"
import { handoff, readTranscript } from "../scripts/codex-handoff.mjs"
import { createLimitStore, limitScope } from "../turn-limits.mjs"

test("Codex transcript 回合只统计有效用户请求并保留最终回复", async () => {
  const id = "12345678-1111-4111-8111-123456789abc"
  const records = [
    { type: "session_meta", payload: { id, model_provider: "novadesk" } },
    { type: "turn_context", payload: { effort: "high" } },
    { type: "event_msg", payload: { type: "item_completed", thread_id: id, turn_id: "one", item: { type: "UserMessage", content: [{ type: "text", text: "Implement feature" }] } } },
    { type: "event_msg", payload: { type: "item_completed", thread_id: id, turn_id: "one", item: { type: "AgentMessage", phase: "final_answer", content: [{ type: "text", text: "Done" }] } } },
    { type: "event_msg", payload: { type: "item_completed", thread_id: id, turn_id: "two", item: { type: "UserMessage", content: [{ type: "text", text: "<system-update>status</system-update>" }] } } },
    { type: "event_msg", payload: { type: "item_completed", thread_id: id, turn_id: "three", item: { type: "UserMessage", content: [{ type: "text", text: "Fix the edge case" }] } } },
  ]
  const transcript = await readTranscript(createInterface({ input: Readable.from(records.map(record => JSON.stringify(record) + "\n")) }), id)
  assert.equal(transcript.provider, "novadesk")
  assert.equal(transcript.effort, "high")
  assert.equal(transcript.count, 2)
  assert.equal(transcript.context.recentTurns[0].assistant, "Done")
})

test("off-route, non-Stop and preview hook avoid creating threads", async t => {
  const directory = await mkdtemp(join(tmpdir(), "chatflowsai-handoff-"))
  t.after(async () => {
    assert.equal(dirname(await realpath(directory)), await realpath(tmpdir()))
    await rm(directory, { recursive: true, force: true })
  })
  const event = { hook_event_name: "Stop", session_id: "12345678-1111-4111-8111-123456789abc", model: "other/gpt", cwd: directory, transcript_path: join(directory, "missing") }
  assert.deepEqual(await handoff(event, { mode: "auto", project: "--all-projects", directory }), {})
  assert.deepEqual(await handoff({ ...event, model: "chatflowsai/gpt" }, { mode: "off", project: "--all-projects", directory }), {})
})

test("观察到上限后才触发续接，记录每个来源账号的有效阈值", async t => {
  const directory = await mkdtemp(join(tmpdir(), "chatflowsai-handoff-cache-"))
  t.after(async () => {
    assert.equal(dirname(await realpath(directory)), await realpath(tmpdir()))
    await rm(directory, { recursive: true, force: true })
  })
  const key = "test-api-key"
  const scope = limitScope("https://ai.chatflowsai.com/v1", key, "gpt-6.1-sol", "user")
  await createLimitStore(directory).remember(scope, "user", 20)
  await writeFile(join(directory, "plugin-auth.json"), JSON.stringify({ chatflowsai: { key, metadata: {} } }))
  const id = "12345678-1111-4111-8111-123456789abc"
  const transcriptPath = join(directory, "transcript.jsonl")
  await writeFile(transcriptPath, [
    { type: "session_meta", payload: { id, model_provider: "novadesk" } },
    ...Array.from({ length: 14 }, (_, index) => ({ type: "event_msg", payload: { type: "item_completed", thread_id: id,
      turn_id: String(index), item: { type: "UserMessage", content: [{ text: `request ${index}` }] } } })),
  ].map(record => JSON.stringify(record)).join("\n"))
  const event = { hook_event_name: "Stop", session_id: id, model: "chatflowsai/gpt-6.1-sol", cwd: directory, transcript_path: transcriptPath }
  const result = await handoff(event, { mode: "preview", project: "--all-projects", directory })
  assert.match(result.systemMessage, /15 回合/)
  assert.equal(await import("node:fs/promises").then(fs => fs.readdir(join(directory, "chatflowsai-handoff")).catch(() => [] )).then(files => files.length), 0)
})

test("自动续接走真实子进程协议，仅创建一次并保持只读权限与原路由", async t => {
  const directory = await mkdtemp(join(tmpdir(), "chatflowsai-handoff-process-"))
  t.after(async () => {
    assert.equal(dirname(await realpath(directory)), await realpath(tmpdir()))
    await rm(directory, { recursive: true, force: true })
  })
  const oldId = "12345678-1111-4111-8111-123456789abc"
  const newId = "87654321-1111-4111-8111-cba987654321"
  const transcript = join(directory, "transcript.jsonl")
  await writeFile(transcript, [
    { type: "session_meta", payload: { id: oldId, model_provider: "novadesk" } },
    ...Array.from({ length: 3 }, (_, index) => ({ type: "event_msg", payload: { type: "item_completed", thread_id: oldId, turn_id: String(index),
      item: { type: "UserMessage", content: [{ text: `task ${index}` }] } } })),
  ].map(record => JSON.stringify(record)).join("\n"))
  await writeFile(join(directory, "plugin-auth.json"), JSON.stringify({ chatflowsai: { key: "local-test-key" } }))
  await createLimitStore(directory).remember(limitScope("https://ai.chatflowsai.com/v1", "local-test-key", "gpt-6.1-sol", "user"), "user", 7)
  const processScript = join(directory, "app-server.mjs")
  await writeFile(processScript, `import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const send = value => console.log(JSON.stringify(value));
createInterface({input:process.stdin}).on('line', line => {
 const request=JSON.parse(line);
 appendFileSync(process.argv[2],line+'\\n');
 if(request.id===undefined)return;
 if(request.method==='thread/start'){send({id:request.id,result:{thread:{id:'${newId}'},model:request.params.model,modelProvider:request.params.modelProvider}});return;}
 if(request.method==='turn/start') {send({id:request.id,result:{turn:{id:'summary'}}});send({method:'turn/completed',params:{threadId:'${newId}',turn:{id:'summary',status:'completed'}}});return;}
 send({id:request.id,result:{}});
});`)
  const log = join(directory, "requests.jsonl")
  const event = { hook_event_name: "Stop", session_id: oldId, model: "chatflowsai/gpt-6.1-sol", cwd: directory, transcript_path: transcript }
  const args = { mode: "auto", project: "--all-projects", directory, command: process.execPath, serverArgs: [processScript, log] }
  const result = await handoff(event, args)
  assert.match(result.systemMessage, new RegExp(newId))
  const requests = (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line))
  const started = requests.find(request => request.method === "thread/start").params
  assert.equal(started.sandbox, "read-only")
  assert.equal(started.approvalPolicy, "never")
  assert.equal(started.modelProvider, "novadesk")
  assert.equal(started.cwd, directory)
  const marker = JSON.parse(await readFile(join(directory, "chatflowsai-handoff", oldId + ".json"), "utf8"))
  assert.equal(marker.threadId, newId)
  assert.deepEqual(await handoff(event, args), {})
  assert.equal((await readFile(log, "utf8")).split('"thread/start"').length - 1, 1)
})
