import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { api, runtimeFromEnv, snapshotFrom } from "../daemon.mjs";
import { assistantTextFrom, contentText, turnFrom, userTextFrom } from "../hooks.mjs";

test("explicit remote daemon config", () => {
  assert.equal(runtimeFromEnv({}), null);
  assert.deepEqual(runtimeFromEnv({ RAGE_API_URL: "http://rage:8787", RAGE_API_TOKEN: "t" }), {
    baseUrl: "http://rage:8787",
    token: "t",
    remote: true,
  });
  assert.throws(() => runtimeFromEnv({ RAGE_API_URL: "http://rage:8787" }), /RAGE_API_TOKEN/);
  assert.throws(
    () => runtimeFromEnv({ RAGE_API_URL: "ftp://rage:8787", RAGE_API_TOKEN: "t" }),
    /http/,
  );
  assert.throws(
    () => runtimeFromEnv({ RAGE_API_URL: "http://rage:8787/api", RAGE_API_TOKEN: "t" }),
    /origin/,
  );
});

test("remote daemon API sends the configured token", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200);
      res.end("{}");
      return;
    }
    if (req.url?.startsWith("/api/status")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, url: req.url, header: req.headers["x-rage-token"] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : null;
  assert.ok(port);

  const oldUrl = process.env.RAGE_API_URL;
  const oldToken = process.env.RAGE_API_TOKEN;
  process.env.RAGE_API_URL = `http://127.0.0.1:${port}`;
  process.env.RAGE_API_TOKEN = "test-token";
  try {
    const data = await api("/api/status");
    assert.equal(data.ok, true);
    assert.match(data.url, /token=test-token/);
    assert.equal(data.header, "test-token");
  } finally {
    if (oldUrl === undefined) delete process.env.RAGE_API_URL;
    else process.env.RAGE_API_URL = oldUrl;
    if (oldToken === undefined) delete process.env.RAGE_API_TOKEN;
    else process.env.RAGE_API_TOKEN = oldToken;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("chat request last user message", () => {
  const body = {
    messages: [
      { role: "system", content: "rules" },
      { role: "user", content: "第一句" },
      { role: "assistant", content: "回答" },
      { role: "user", content: [{ type: "text", text: "你又搞错了" }] },
    ],
  };
  assert.equal(userTextFrom(body), "你又搞错了");
});

test("anthropic request content blocks", () => {
  const body = {
    messages: [
      { role: "user", content: "先这样" },
      { role: "user", content: [{ type: "text", text: "你读没读过 design.md？" }] },
    ],
  };
  assert.equal(userTextFrom(body), "你读没读过 design.md？");
});

test("responses and gemini request shapes", () => {
  assert.equal(
    userTextFrom({ input: [{ role: "user", content: [{ type: "input_text", text: "为什么又错了" }] }] }),
    "为什么又错了",
  );
  assert.equal(
    userTextFrom({ contents: [{ role: "user", parts: [{ text: "答非所问" }] }] }),
    "答非所问",
  );
  assert.equal(userTextFrom({ input: "纯文本输入" }), "纯文本输入");
});

test("tool continuations are not human turns", () => {
  assert.equal(
    userTextFrom({
      messages: [
        { role: "user", content: "改导出按钮" },
        { role: "assistant", content: [{ type: "tool_use", id: "t", name: "read", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "file contents" }] },
      ],
    }),
    "",
  );
  assert.equal(
    userTextFrom({
      messages: [
        { role: "user", content: "改导出按钮" },
        { role: "tool", content: "file contents" },
      ],
    }),
    "",
  );
  assert.equal(
    userTextFrom({
      input: [
        { type: "message", role: "user", content: "改导出按钮" },
        { type: "function_call_output", call_id: "t", output: "file contents" },
      ],
    }),
    "",
  );
});

test("harness notices are not human turns", () => {
  assert.equal(userTextFrom({ messages: [{ role: "user", content: "<severity>8</severity>" }] }), "");
  assert.equal(
    userTextFrom({
      messages: [
        {
          role: "user",
          content:
            "<tools-used-before-summary>x</tools-used-before-summary> <transcript>{\"user\":\"Background\"}</transcript>",
        },
      ],
    }),
    "",
  );
  assert.equal(
    userTextFrom({
      messages: [{ role: "user", content: "The file /tmp/a has been updated successfully" }],
    }),
    "",
  );
  assert.equal(
    userTextFrom({ messages: [{ role: "user", content: "<system-reminder>rules</system-reminder> 帮我修导出按钮" }] }),
    "帮我修导出按钮",
  );
});

test("assistant internal blocks are not replies", () => {
  assert.equal(assistantTextFrom({ content: [{ type: "thinking", thinking: "hmm" }] }), "");
  assert.equal(assistantTextFrom({ content: "<severity>15</severity>" }), "");
  assert.equal(
    assistantTextFrom({
      content: [
        { type: "thinking", thinking: "hmm" },
        { type: "text", text: "已经改好。" },
      ],
    }),
    "已经改好。",
  );
});

test("assistant reply shapes", () => {
  assert.equal(
    assistantTextFrom({ content: [{ type: "text", text: "我改。" }] }),
    "我改。",
  );
  assert.equal(
    assistantTextFrom({ choices: [{ message: { content: "好的" } }] }),
    "好的",
  );
  assert.equal(assistantTextFrom({ output_text: "完成" }), "完成");
  assert.equal(
    assistantTextFrom({ output: [{ content: [{ type: "output_text", text: "结果" }] }] }),
    "结果",
  );
  assert.equal(
    assistantTextFrom({ candidates: [{ content: { parts: [{ text: "答案" }] } }] }),
    "答案",
  );
});

test("contentText keeps text parts only", () => {
  assert.equal(contentText([{ type: "text", text: "a" }, { type: "image" }, "b"]), "a\nb");
  assert.equal(contentText("x"), "x");
  assert.equal(contentText(null), "");
});

test("turnFrom accepts a clean local turn and rejects continuations", () => {
  const clean = {
    success: true,
    origin: "local",
    kind: "",
    model: "gpt-test",
    agent: "claude",
    protocol: "chat",
    session: "s1",
    request: { messages: [{ role: "user", content: "你又搞错了" }] },
  };
  const payload = turnFrom({ choices: [{ message: { content: "抱歉，我重来。" } }] }, clean);
  assert.equal(payload.user_text, "你又搞错了");
  assert.equal(payload.assistant_text, "抱歉，我重来。");
  assert.equal(payload.model, "gpt-test");

  const continuation = {
    ...clean,
    request: {
      messages: [
        { role: "user", content: "你又搞错了" },
        { role: "user", content: [{ type: "tool_result", content: "file" }] },
      ],
    },
  };
  assert.equal(turnFrom({ choices: [{ message: { content: "我改。" } }] }, continuation), null);
  assert.equal(
    turnFrom({ choices: [{ message: { content: "我改。" } }] }, { ...clean, origin: "remote" }),
    null,
  );
});

test("snapshot keeps the sidebar fields and hides full text", () => {
  const summary = {
    index: 82.4,
    index_mode: "percentile",
    latest_week: "2026-12-07",
    latest_week_rate: 10.7,
    baseline: 3.5,
    events: 168,
    human_messages: 3127,
    rate: 5.37,
    today_events: 14,
    last_hour_events: 1,
    sparkline: [1, 2, 3],
    models: [
      { model: "gpt-6.2-sol", rate: 10.6, messages: 635, min_met: true, source_label: "Codex", trigger: "标点" },
      { model: "b", rate: 9, messages: 62, min_met: false, source_label: "Claude Code", trigger: "返工" },
      { model: "c", rate: 8, messages: 50, min_met: true, source_label: "Codex", trigger: "质疑" },
      { model: "d", rate: 7, messages: 60, min_met: true, source_label: "Codex", trigger: "质疑" },
    ],
    latest_case: { id: "x", ts: "2026-12-12T12:00:00Z", model: "m", source_label: "Codex", score: 0.9, text: "FULL", excerpt: "片段" },
    sources: [{ label: "Codex" }, { label: "Claude Code" }],
  };
  const snapshot = snapshotFrom(summary, { last_scan: { finished_at: "2026-12-12T12:00:00Z" } });
  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.index, 82);
  assert.equal(snapshot.models.length, 3);
  assert.equal(snapshot.latest_case.excerpt, "片段");
  assert.equal(snapshot.latest_case.text, undefined);
  assert.deepEqual(snapshot.sources, ["Codex", "Claude Code"]);
});
