import test from "node:test";
import assert from "node:assert/strict";
import { createHealthRunner, classifyError, cleanError } from "../lib/health.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function finished(runner) {
  for (let i = 0; i < 100; i++) {
    const run = runner.snapshot();
    if (run && !["running", "stopping"].includes(run.status)) return run;
    await wait(10);
  }
  throw new Error("runner did not finish");
}

test("runs at requested concurrency and records both latency values", async () => {
  let active = 0;
  let peak = 0;
  const runner = createHealthRunner({
    probe: async (model) => {
      active++;
      peak = Math.max(peak, active);
      await wait(20);
      active--;
      return { firstTokenMs: 12, preview: "OK" };
    },
  });
  runner.start(["a/1", "a/2", "a/3", "a/4"], { concurrency: 2, timeoutMs: 5000 });
  const run = await finished(runner);
  assert.equal(run.status, "completed");
  assert.equal(run.completed, 4);
  assert.equal(peak, 2);
  assert.ok(run.results.every((item) => item.status === "ok" && item.firstTokenMs === 12 && item.totalMs >= 15));
});

test("stop aborts active probes and marks queued models cancelled", async () => {
  let cancelled = 0;
  const runner = createHealthRunner({
    probe: (_model, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => { cancelled++; reject(new Error("aborted")); }, { once: true });
    }),
  });
  runner.start(["a/1", "a/2", "a/3", "a/4"], { concurrency: 2 });
  await wait(15);
  assert.equal(runner.stop(), true);
  const run = await finished(runner);
  assert.equal(run.status, "cancelled");
  assert.equal(cancelled, 2);
  assert.equal(run.results.filter((item) => item.status === "cancelled").length, 4);
  assert.equal(runner.stop(), false);
});

test("one failed probe does not cancel other models", async () => {
  const runner = createHealthRunner({
    probe: async (model) => {
      if (model === "a/bad") throw Object.assign(new Error("bad credentials"), { status: 401 });
      return { firstTokenMs: 5, preview: "OK" };
    },
  });
  runner.start(["a/bad", "a/good"], { concurrency: 1 });
  const run = await finished(runner);
  assert.equal(run.results[0].status, "auth");
  assert.equal(run.results[1].status, "ok");
});

test("a second simultaneous run is rejected", async () => {
  const runner = createHealthRunner({ probe: () => wait(30).then(() => ({ firstTokenMs: 1 })) });
  runner.start(["a/1"]);
  assert.throws(() => runner.start(["a/2"]), /已有一次体检/);
  await finished(runner);
  const next = runner.start(["a/2"]);
  assert.equal(next.total, 1);
  await finished(runner);
});

test("stop keeps the run locked until active workers settle", async () => {
  let rejectProbe;
  const runner = createHealthRunner({
    probe: () => new Promise((resolve, reject) => {
      if (rejectProbe) return resolve({ firstTokenMs: 1 });
      rejectProbe = reject;
    }),
  });
  runner.start(["a/model"]);
  await new Promise((resolve) => setImmediate(resolve));
  runner.stop();
  assert.throws(() => runner.start(["b/model"]), { code: "RUNNING" });
  rejectProbe(Object.assign(new Error("aborted"), { name: "AbortError" }));
  await finished(runner);
  assert.equal(runner.snapshot().status, "cancelled");
  assert.doesNotThrow(() => runner.start(["b/model"]));
  await finished(runner);
});

test("error classification is stable and secrets are redacted", () => {
  assert.equal(classifyError(Object.assign(new Error(), { status: 429 })).status, "rate_limit");
  assert.equal(classifyError(Object.assign(new Error(), { status: 404 })).status, "unavailable");
  assert.equal(classifyError(new Error("socket timed out")).status, "timeout");
  assert.equal(classifyError(new Error("network"), true).status, "cancelled");
  const cleaned = cleanError(new Error("Authorization: Bearer secretvalue\nsk-abcdefghijklmnop"));
  assert.ok(!cleaned.includes("secretvalue"));
  assert.ok(!cleaned.includes("abcdefghijklmnop"));
});
