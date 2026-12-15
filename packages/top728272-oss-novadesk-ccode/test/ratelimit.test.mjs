import assert from "node:assert/strict";
import test from "node:test";

import { createLimiter } from "../src/ratelimit.mjs";

const flush = () => new Promise((resolve) => setImmediate(resolve));

function createClock(start = 1_700_000_000_000) {
  let time = start;
  let seq = 0;
  const timers = [];
  return {
    now: () => time,
    timers: {
      setTimeout: (fn, ms) => {
        seq += 1;
        timers.push({ id: seq, at: time + Math.max(0, ms || 0), fn });
        return seq;
      },
      clearTimeout: (id) => {
        const index = timers.findIndex((timer) => timer.id === id);
        if (index >= 0) timers.splice(index, 1);
      },
    },
    async advance(ms) {
      const target = time + ms;
      for (;;) {
        const due = timers
          .filter((timer) => timer.at <= target)
          .sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        time = due.at;
        due.fn();
        await flush();
      }
      time = target;
      await flush();
    },
  };
}

function harness(overrides = {}) {
  const clock = createClock();
  const limiter = createLimiter({
    requestsPerMinute: 10,
    concurrent: 2,
    windowMs: 60_000,
    backoffMs: 61_000,
    now: clock.now,
    timers: clock.timers,
    ...overrides,
  });
  return { clock, limiter };
}

test("concurrency gate holds the extra request until a slot frees", async () => {
  const { limiter } = harness({ concurrent: 2 });
  const first = await limiter.acquire();
  const second = await limiter.acquire();
  assert.equal(limiter.snapshot().active, 2);
  assert.equal(limiter.snapshot().slotsFree, 0);

  let third = null;
  limiter.acquire().then((release) => {
    third = release;
  });
  await flush();
  assert.equal(third, null);
  assert.equal(limiter.snapshot().waiting, 1);

  first();
  await flush();
  assert.equal(typeof third, "function");
  assert.equal(limiter.snapshot().active, 2);
  second();
  third();
  assert.equal(limiter.snapshot().active, 0);
});

test("a release is idempotent", async () => {
  const { limiter } = harness({ concurrent: 2 });
  const release = await limiter.acquire();
  release();
  release();
  release();
  assert.equal(limiter.snapshot().active, 0);
  const again = await limiter.acquire();
  assert.equal(limiter.snapshot().active, 1);
  again();
});

test("sliding window frees the oldest start exactly one window later", async () => {
  const { clock, limiter } = harness({
    requestsPerMinute: 3,
    concurrent: 10,
    windowMs: 1000,
  });
  const releases = [];
  for (let i = 0; i < 3; i += 1) releases.push(await limiter.acquire());
  const snap = limiter.snapshot();
  assert.equal(snap.windowUsed, 3);
  assert.equal(snap.windowFree, 0);
  assert.equal(snap.resetAt, clock.now() + 1000);

  let granted = null;
  limiter.acquire().then((release) => {
    granted = release;
  });
  await flush();
  assert.equal(granted, null);

  await clock.advance(999);
  assert.equal(granted, null);
  await clock.advance(1);
  assert.equal(typeof granted, "function");
  assert.equal(limiter.snapshot().windowUsed, 1);
  releases.forEach((release) => release());
  granted();
});

test("window count does not depend on how long a request runs", async () => {
  const { clock, limiter } = harness({
    requestsPerMinute: 2,
    concurrent: 10,
    windowMs: 1000,
  });
  const first = await limiter.acquire();
  const second = await limiter.acquire();
  await clock.advance(500);
  first();
  second();
  assert.equal(limiter.snapshot().active, 0);
  assert.equal(limiter.snapshot().windowUsed, 2);

  let granted = null;
  limiter.acquire().then((release) => {
    granted = release;
  });
  await flush();
  assert.equal(granted, null);
  await clock.advance(500);
  assert.equal(typeof granted, "function");
  granted();
});

test("429 backoff blocks new dispatches until retry-after elapses", async () => {
  const { clock, limiter } = harness();
  limiter.noteRateLimit(5000);
  const snap = limiter.snapshot();
  assert.equal(snap.backoffMsLeft, 5000);

  let granted = null;
  limiter.acquire().then((release) => {
    granted = release;
  });
  await flush();
  assert.equal(granted, null);

  await clock.advance(4999);
  assert.equal(granted, null);
  await clock.advance(1);
  assert.equal(typeof granted, "function");
  granted();
});

test("429 without retry-after uses the fallback backoff", async () => {
  const { clock, limiter } = harness({ backoffMs: 61_000 });
  limiter.noteRateLimit(0);
  assert.equal(limiter.snapshot().backoffMsLeft, 61_000);

  let granted = null;
  limiter.acquire().then((release) => {
    granted = release;
  });
  await flush();
  await clock.advance(60_999);
  assert.equal(granted, null);
  await clock.advance(1);
  assert.equal(typeof granted, "function");
  granted();
});

test("an aborted waiter leaves the queue without consuming a slot", async () => {
  const { limiter } = harness({ concurrent: 1 });
  const held = await limiter.acquire();
  const controller = new AbortController();
  const pending = limiter.acquire({ signal: controller.signal });
  await flush();
  assert.equal(limiter.snapshot().waiting, 1);

  controller.abort();
  await assert.rejects(pending, (err) => err.name === "AbortError");
  assert.equal(limiter.snapshot().waiting, 0);
  assert.equal(limiter.snapshot().active, 1);
  held();
});

test("raising the concurrency cap releases queued waiters immediately", async () => {
  const { limiter } = harness({ concurrent: 1 });
  const held = await limiter.acquire();
  let granted = null;
  limiter.acquire().then((release) => {
    granted = release;
  });
  await flush();
  assert.equal(granted, null);

  limiter.update({ concurrent: 2 });
  await flush();
  assert.equal(typeof granted, "function");
  assert.equal(limiter.snapshot().active, 2);
  held();
  granted();
});

test("update keeps the live window and only changes the caps", async () => {
  const { limiter } = harness({ requestsPerMinute: 10 });
  const release = await limiter.acquire();
  limiter.update({ requestsPerMinute: 30, concurrent: 4 });
  const snap = limiter.snapshot();
  assert.equal(snap.requestsPerMinute, 30);
  assert.equal(snap.concurrent, 4);
  assert.equal(snap.windowUsed, 1);
  release();
});
