import test from "node:test";
import assert from "node:assert/strict";
import { probeModel, normalizeModel } from "../lib/gateway.mjs";

function streamResponse(chunks, status = 200) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status, headers: { "content-type": "text/event-stream" } });
}

test("normalizes NovaDesk model fields", () => {
  const model = normalizeModel({ id: "acme/fast", display_name: "Fast", context_length: 1000, modalities: { input: ["text", "image"] } });
  assert.deepEqual(model, { id: "acme/fast", name: "Fast", provider: "acme", owner: "", reasoning: false, context: 1000, output: 0, images: true });
});

test("reads streamed text across chunk boundaries and measures TTFT", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => streamResponse([
    'data: {"choices":[{"delta":{"content":"O',
    'K"}}]}\n\ndata: [DONE]\n\n',
  ]);
  const result = await probeModel("acme/fast", { gateway: "http://local.test" });
  assert.equal(result.preview, "OK");
  assert.ok(Number.isFinite(result.firstTokenMs));
  assert.ok(result.totalMs >= result.firstTokenMs);
});

test("keeps upstream HTTP status for error classification", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response("quota exhausted", { status: 429 });
  await assert.rejects(probeModel("acme/slow", { gateway: "http://local.test" }), (error) => {
    assert.equal(error.status, 429);
    assert.match(error.message, /quota exhausted/);
    return true;
  });
});

test("abort reaches the upstream request signal", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const controller = new AbortController();
  globalThis.fetch = async (_url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const pending = probeModel("acme/stuck", { gateway: "http://local.test", signal: controller.signal, timeoutMs: 10000 });
  controller.abort(new Error("cancelled"));
  await assert.rejects(pending, /cancelled/);
});
