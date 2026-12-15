import test from "node:test";
import assert from "node:assert/strict";
import plugin from "./index.mjs";

const hooks = await plugin();
const loader = await hooks.auth.loader(async () => ({ type: "api", key: "test-key" }));

test("offers API key authentication only", async () => {
  assert.deepEqual(hooks.auth.methods.map((m) => m.type), ["api"]);
  assert.deepEqual(await hooks.auth.usage(async () => ({ type: "api", key: "AIza-secret-1234" })), { plan: "AIza…1234", windows: [] });
  assert.deepEqual(await hooks.auth.usage(async () => ({ type: "api", key: "short" })), { plan: "••••", windows: [] });
  assert.deepEqual(await hooks.auth.usage(async () => ({})), { windows: [] });
});

test("embedding forwards model, options and key to Google's compatible endpoint", async () => {
  const oldFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async (url, init) => {
    forwarded = { url, ...init, body: JSON.parse(init.body) };
    return Response.json({ data: [{ embedding: [0.1, 0.2] }] });
  };
  try {
    const response = await loader.fetch("https://plugin.invalid/v1/embeddings", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer client-token" },
      body: JSON.stringify({ model: "google-aistudio/gemini-embedding-2", input: ["甲", "乙"], dimensions: 768 }),
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.url, "https://generativelanguage.googleapis.com/v1beta/openai/embeddings");
    assert.equal(forwarded.headers.authorization, "Bearer test-key");
    assert.deepEqual(forwarded.body, { model: "gemini-embedding-2", input: ["甲", "乙"], dimensions: 768 });
  } finally { globalThis.fetch = oldFetch; }
});

test("speech converts Gemini PCM into a correctly sized WAV", async () => {
  const oldFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url, ...init, body: JSON.parse(init.body) };
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: "AQIDBA==" } }] } }] });
  };
  try {
    const response = await loader.fetch("https://plugin.invalid/v1/audio/speech", {
      method: "POST", body: JSON.stringify({ model: "google-aistudio/gemini-2.5-flash-preview-tts", input: "你好", voice: "alloy", response_format: "wav" }),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200);
    assert.match(sent.url, /gemini-2\.5-flash-preview-tts:generateContent$/);
    assert.equal(sent.headers["x-goog-api-key"], "test-key");
    assert.equal(sent.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Kore");
    assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(bytes.readUInt32LE(24), 24000);
    assert.equal(bytes.readUInt32LE(40), 4);
    assert.deepEqual([...bytes.subarray(44)], [1, 2, 3, 4]);
  } finally { globalThis.fetch = oldFetch; }
});

test("rejects unsupported routes and speech formats without contacting Google", async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("unexpected upstream request"); };
  try {
    for (const [path, body] of [
      ["videos", { model: "veo-3" }],
      ["chat/completions", { model: "gemini-embedding-2", messages: [{ role: "user", content: "你好" }] }],
      ["chat/completions", { model: "gemini-2.5-flash-preview-tts", messages: [{ role: "user", content: "你好" }] }],
      ["audio/speech", { model: "gemini-2.5-flash-preview-tts", input: "test", response_format: "mp3" }],
    ]) {
      const response = await loader.fetch(`https://plugin.invalid/v1/${path}`, { method: "POST", body: JSON.stringify(body) });
      assert.equal(response.status, 400);
    }
  } finally { globalThis.fetch = oldFetch; }
});

test("model discovery fails instead of replacing the last catalog with a partial list", async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => ++calls === 1
    ? Response.json({ models: [{ name: "models/gemini-flash", supportedGenerationMethods: ["generateContent"] }], nextPageToken: "next" })
    : Response.json({ error: "temporarily unavailable" }, { status: 503 });
  try {
    await assert.rejects(hooks.provider.models({ models: {} }, { auth: { type: "api", key: "test-key" } }), /HTTP 503/);
  } finally { globalThis.fetch = oldFetch; }
});

test("discovers every page and marks purposes without treating TTS as chat", async () => {
  const oldFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(String(url));
    assert.equal(init.headers["x-goog-api-key"], "test-key");
    if (urls.length === 1) return Response.json({ models: [
      { name: "models/gemini-flash", displayName: "Flash", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 32000, outputTokenLimit: 8000 },
      { name: "models/gemini-embedding-2", supportedGenerationMethods: ["embedContent"] },
      { name: "models/gemini-flash-tts", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-nano-banana-2.1", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.5-transcribe", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.5-transcribe-live", supportedGenerationMethods: ["generateContent"] },
    ], nextPageToken: "page-2" });
    return Response.json({ models: [{ name: "models/veo-3", supportedGenerationMethods: ["predictLongRunning"] }, { name: "models/some-new-model" }] });
  };
  try {
    const found = await hooks.provider.models({ models: {} }, { auth: { type: "api", key: "test-key" } });
    assert.equal(Object.keys(found).length, 8);
    assert.equal(found["gemini-flash"].name, "[对话] Flash");
    assert.match(found["gemini-embedding-2"].name, /^\[向量\]/);
    assert.match(found["gemini-flash-tts"].name, /^\[语音合成\]/);
    assert.match(found["gemini-nano-banana-2.1"].name, /^\[图像\]/);
    assert.match(found["gemini-3.5-transcribe"].name, /^\[语音转录\]/);
    assert.match(found["gemini-3.5-transcribe-live"].name, /^\[实时音视频\]/);
    assert.match(found["veo-3"].name, /^\[视频\]/);
    assert.match(found["some-new-model"].name, /^\[其他\]/);
    assert.match(urls[1], /pageToken=page-2/);
    assert.deepEqual(found["gemini-flash"].limit, { context: 32000, output: 8000 });
  } finally { globalThis.fetch = oldFetch; }
});

test("forwards chat streaming requests and image generation to Google's compatible API", async () => {
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, ...init, body: JSON.parse(init.body) }); return new Response("stream", { headers: { "content-type": "text/event-stream" } }); };
  try {
    for (const [route, model] of [["chat/completions", "gemini-flash"], ["images/generations", "imagen-4"]]) {
      const response = await loader.fetch(`https://plugin.invalid/v1/${route}`, { method: "POST", body: JSON.stringify({ model: `google-aistudio/${model}`, stream: true }) });
      assert.equal(await response.text(), "stream");
    }
    assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    assert.deepEqual(calls[0].body, { model: "gemini-flash", stream: true });
    assert.equal(calls[1].url, "https://generativelanguage.googleapis.com/v1beta/openai/images/generations");
  } finally { globalThis.fetch = oldFetch; }
});

test("preserves upstream embedding errors", async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: { message: "invalid key" } }, { status: 401 });
  try {
    const response = await loader.fetch("https://plugin.invalid/v1/embeddings", { method: "POST", body: JSON.stringify({ model: "gemini-embedding-2", input: "test" }) });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.message, "invalid key");
  } finally { globalThis.fetch = oldFetch; }
});
