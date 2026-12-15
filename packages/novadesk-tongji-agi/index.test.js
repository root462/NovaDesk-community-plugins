import assert from "node:assert/strict";
import test from "node:test";
import { TongjiAgiAuth } from "./index.js";

const BASE = "https://agi.tongji.edu.cn/v1";
const KEY = "unit-test-key";

test("checks each key against Tongji and keeps only its supported chat models", async (t) => {
  const plugin = await TongjiAgiAuth();
  const config = {};
  await plugin.config(config);

  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, BASE + "/models");
    assert.equal(init.headers.authorization, "Bearer " + KEY);
    assert.equal(init.redirect, "error");
    return Response.json({
      data: [
        { id: "Kimi-K3.1-Pro" },
        { id: "Qwen3-Embedding" },
        { id: "Whisper" },
      ],
    });
  });

  const method = plugin.auth.methods[0];
  assert.equal(method.prompts[0].type, "password");
  assert.deepEqual(await method.authorize({ apiKey: " " + KEY + " " }), {
    type: "success",
    key: KEY,
  });

  const available = await plugin.provider.models(config.provider["tongji-agi"], {
    auth: { type: "api", key: KEY },
  });
  assert.deepEqual(Object.keys(available), ["Kimi-K3.1-Pro"]);
  assert.deepEqual(available["Kimi-K3.1-Pro"].modalities.input, ["text", "image"]);
});

test("rejects revoked credentials without returning upstream response contents", async (t) => {
  const plugin = await TongjiAgiAuth();
  t.mock.method(globalThis, "fetch", async () => new Response(KEY, { status: 403 }));

  const rejected = await plugin.auth.methods[0].authorize({ apiKey: KEY });
  assert.equal(rejected.type, "failed");
  assert.ok(!rejected.error.includes(KEY));
  await assert.rejects(
    plugin.provider.models({ models: {} }, { auth: { type: "api", key: KEY } }),
    { signIn: "expired" },
  );
});

test("forwards chat unchanged to Tongji and never sends credentials elsewhere", async (t) => {
  const plugin = await TongjiAgiAuth();
  const loader = await plugin.auth.loader(async () => ({ type: "api", key: KEY }));
  const request = JSON.stringify({ model: "Kimi-K3.1-Pro", messages: [], stream: true });
  const event = "data: [DONE]\n\n";

  const upstream = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, BASE + "/chat/completions");
    assert.equal(init.headers.get("authorization"), "Bearer " + KEY);
    assert.equal(init.redirect, "error");
    assert.equal(init.body, request);
    return new Response(event);
  });

  await assert.rejects(loader.fetch("https://example.invalid/v1/chat/completions"));
  assert.equal(upstream.mock.callCount(), 0);
  const response = await loader.fetch(BASE + "/chat/completions", {
    method: "POST",
    body: request,
  });
  assert.equal(await response.text(), event);
});
