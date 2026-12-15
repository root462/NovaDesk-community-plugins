import assert from "node:assert/strict";
import test from "node:test";

import { nextCursor, normalizePoolMode, selectIndex } from "../src/pool.mjs";

function snap(overrides = {}) {
  return {
    windowFree: 30,
    slotsFree: 4,
    resetAt: 0,
    backoffMsLeft: 0,
    ...overrides,
  };
}

test("normalizePoolMode accepts the documented spellings", () => {
  assert.equal(normalizePoolMode("off"), "off");
  assert.equal(normalizePoolMode("round-robin"), "round-robin");
  assert.equal(normalizePoolMode("round_robin"), "round-robin");
  assert.equal(normalizePoolMode("roundrobin"), "round-robin");
  assert.equal(normalizePoolMode("rr"), "round-robin");
  assert.equal(normalizePoolMode("least-used"), "least-used");
  assert.equal(normalizePoolMode("least_used"), "least-used");
  assert.equal(normalizePoolMode("leastused"), "least-used");
  assert.equal(normalizePoolMode(""), "off");
  assert.equal(normalizePoolMode("nonsense"), "off");
  assert.equal(normalizePoolMode(undefined), "off");
});

test("no accounts selects nothing", () => {
  assert.equal(selectIndex([], { mode: "round-robin", cursor: 0 }), -1);
  assert.equal(selectIndex([], { mode: "least-used", cursor: 0 }), -1);
});

test("off mode always uses the default account", () => {
  const snapshots = [snap(), snap({ slotsFree: 0 }), snap()];
  assert.equal(selectIndex(snapshots, { mode: "off", cursor: 0 }), 0);
  assert.equal(selectIndex(snapshots, { mode: "off", cursor: 7 }), 0);
});

test("round-robin cycles every account in order", () => {
  const snapshots = [snap(), snap(), snap()];
  const seen = [];
  let cursor = 0;
  for (let i = 0; i < 7; i += 1) {
    seen.push(selectIndex(snapshots, { mode: "round-robin", cursor }));
    cursor = nextCursor(cursor, snapshots.length);
  }
  assert.deepEqual(seen, [0, 1, 2, 0, 1, 2, 0]);
});

test("round-robin survives a shrinking account list", () => {
  const snapshots = [snap(), snap()];
  assert.equal(selectIndex(snapshots, { mode: "round-robin", cursor: 5 }), 1);
});

test("least-used prefers free concurrency slots over a fuller window", () => {
  const snapshots = [
    snap({ windowFree: 30, slotsFree: 0 }),
    snap({ windowFree: 1, slotsFree: 3 }),
  ];
  assert.equal(selectIndex(snapshots, { mode: "least-used", cursor: 0 }), 1);
});

test("least-used prefers the larger free window when slots are equal", () => {
  const snapshots = [
    snap({ windowFree: 4, slotsFree: 2 }),
    snap({ windowFree: 19, slotsFree: 2 }),
    snap({ windowFree: 9, slotsFree: 2 }),
  ];
  assert.equal(selectIndex(snapshots, { mode: "least-used", cursor: 0 }), 1);
});

test("least-used breaks ties on the earliest window reset", () => {
  const snapshots = [
    snap({ windowFree: 9, slotsFree: 2, resetAt: 9000 }),
    snap({ windowFree: 9, slotsFree: 2, resetAt: 3000 }),
  ];
  assert.equal(selectIndex(snapshots, { mode: "least-used", cursor: 0 }), 1);
});

test("least-used keeps the lowest index when everything ties", () => {
  const snapshots = [snap(), snap(), snap()];
  assert.equal(selectIndex(snapshots, { mode: "least-used", cursor: 0 }), 0);
});

test("least-used avoids an account that is backing off", () => {
  const snapshots = [
    snap({ windowFree: 30, slotsFree: 4, backoffMsLeft: 40_000 }),
    snap({ windowFree: 1, slotsFree: 1, backoffMsLeft: 0 }),
  ];
  assert.equal(selectIndex(snapshots, { mode: "least-used", cursor: 0 }), 1);
});
