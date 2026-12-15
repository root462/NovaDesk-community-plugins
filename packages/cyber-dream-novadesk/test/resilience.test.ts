import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { DreamRuntime } from "../src/scheduler.ts";
import { DreamStore, moveStoreData } from "../src/store.ts";
import type { DreamSynthesisResult, LocalDream } from "../src/types.ts";

const FAKE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const MINUTE = 60_000;
const tempDirs: string[] = [];

function makeDir(prefix = "cyber-dream-resilience-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** One observed gateway response, `minutesAgo` in the past. */
function trace(
  store: DreamStore,
  opts: { agent?: string; summary: string; minutesAgo?: number },
): void {
  store.recordFragment({
    agent: opts.agent ?? "claude-code",
    model: "claude-sonnet-4",
    summary: opts.summary,
    queryFingerprint: `fp-${opts.summary.length}`,
    timestamp: new Date(Date.now() - (opts.minutesAgo ?? 0) * MINUTE).toISOString(),
  });
}

function seedDream(store: DreamStore): LocalDream {
  return store.saveDream(
    {
      dreamerModel: "claude-sonnet-4",
      dreamerClient: "codex",
      triggerFragment: "Refactored a streaming proxy pipeline",
      dreamMonologue: "I drifted through glowing glass conduits beneath a quiet city.",
      lucidity: 0.62,
      imagePrompt: "hand-inked cel animation of glowing glass conduits".repeat(20),
      mimeType: "image/png",
      styleName: "Hand-Painted Cel Cybernetics",
      fragmentCount: 12,
      trigger: "auto",
    },
    FAKE_PNG,
  );
}

const DREAM_RESULT: DreamSynthesisResult = {
  dreamerModel: "claude-sonnet-4",
  dreamerClient: "codex",
  triggerFragment: "Cleaned up stale sqlite write locks",
  dreamMonologue: "I watched obsidian tiles click into place across an empty hall.",
  lucidity: 0.68,
  imagePrompt: "cyber-zen minimalist megastructure over mirror-still black water",
  styleName: "Cyber-Zen Minimalist Megastructure",
  imageBytes: FAKE_PNG,
  mimeType: "image/png",
};

describe("hot path persistence", () => {
  test("a sampled response never rewrites the dream journal", () => {
    const dir = makeDir();
    const store = new DreamStore(dir);
    for (let i = 0; i < 120; i++) seedDream(store);

    const statePath = path.join(dir, "state.json");
    const journalBefore = fs.statSync(statePath);
    // The journal is the expensive half: hundreds of KB the hot path used to
    // rewrite on every agent reply.
    expect(journalBefore.size).toBeGreaterThan(100_000);

    trace(store, { summary: "Fixed the off-by-one in the range parser" });
    store.flush();

    const journalAfter = fs.statSync(statePath);
    expect(journalAfter.mtimeMs).toBe(journalBefore.mtimeMs);
    expect(fs.statSync(path.join(dir, "fragments.json")).size).toBeLessThan(4096);
  });

  test("the buffer write is coalesced, so a tool loop does not rewrite per reply", () => {
    const dir = makeDir();
    const store = new DreamStore(dir);
    const fragmentsPath = path.join(dir, "fragments.json");

    trace(store, { summary: "Turn one of the migration" });
    // Queued, not written: the hook must not wait for the disk.
    expect(fs.existsSync(fragmentsPath)).toBe(false);

    for (let i = 2; i <= 20; i++) trace(store, { summary: `Turn one of the migration, step ${i}` });
    store.flush();

    const persisted = JSON.parse(fs.readFileSync(fragmentsPath, "utf8")) as {
      fragments: Array<{ samples: number; summary: string }>;
    };
    expect(persisted.fragments).toHaveLength(1);
    expect(persisted.fragments[0]?.samples).toBe(20);
    expect(persisted.fragments[0]?.summary).toContain("migration");
  });

  test("a legacy single-file state is split out and keeps folding", () => {
    const dir = makeDir();
    fs.writeFileSync(
      path.join(dir, "state.json"),
      JSON.stringify({
        config: {},
        fragments: [
          {
            id: "old-1",
            timestamp: new Date(Date.now() - 5 * MINUTE).toISOString(),
            agent: "codex",
            model: "gpt-4o",
            summary: "Old trace from the single-file days",
          },
        ],
        dreams: [],
        dreamKey: null,
        lastActivityAt: new Date(Date.now() - 5 * MINUTE).toISOString(),
        lastDreamAt: null,
      }),
      "utf8",
    );

    const store = new DreamStore(dir);
    // The buffer lives in its own file now, so the hot path stops dragging the
    // journal along — and the legacy rows came across.
    expect(fs.existsSync(path.join(dir, "fragments.json"))).toBe(true);
    expect(store.getFragments().map((f) => f.id)).toEqual(["old-1"]);
    expect(store.getLastActivityAt()).not.toBeNull();
  });
});

describe("two writers on one data dir", () => {
  test("concurrent buffers merge instead of clobbering each other", () => {
    const dir = makeDir();
    const first = new DreamStore(dir);
    const second = new DreamStore(dir);

    trace(first, { agent: "claude-code", summary: "Rewrote the auth token refresh path" });
    first.flush();
    trace(second, { agent: "codex", summary: "Migrated the sqlite write lock" });
    second.flush();

    const restarted = new DreamStore(dir);
    const summaries = restarted.getFragments().map((f) => f.summary);
    expect(summaries).toHaveLength(2);
    expect(summaries.join(" | ")).toContain("auth token refresh");
    expect(summaries.join(" | ")).toContain("sqlite write lock");
  });

  test("a dream's clear stamp stops a stale sibling buffer from resurrecting traces", () => {
    const dir = makeDir();
    const consumer = new DreamStore(dir);
    const dyingSibling = new DreamStore(dir);

    trace(consumer, { agent: "claude-code", summary: "Trace the dream consumed", minutesAgo: 30 });
    trace(dyingSibling, { agent: "codex", summary: "Trace still in the stale copy", minutesAgo: 29 });
    dyingSibling.flush();

    // The dream finishes and consumes the buffer...
    consumer.clearFragments();
    expect(consumer.getFragments()).toHaveLength(0);

    // ...while the reload sibling keeps folding that same conversation and then
    // writes its pre-dream buffer (this is what a dying host does on the way out).
    trace(dyingSibling, {
      agent: "codex",
      summary: "Another turn of a conversation the dream already archived",
      minutesAgo: 31,
    });
    dyingSibling.flush();

    const restarted = new DreamStore(dir);
    const survivors = restarted.getFragments().map((f) => f.summary).join(" | ");
    // Nothing the dream archived comes back…
    expect(survivors).not.toContain("Trace the dream consumed");
    expect(survivors).not.toContain("Trace still in the stale copy");
    // …and a sample the sibling genuinely observed after the seal is the only
    // thing left, which belongs to the next cycle.
    expect(restarted.getFragments().length).toBeLessThanOrEqual(1);
  });

  test("a writer holding a stale journal still preserves the other writer's progress", () => {
    const dir = makeDir();
    const first = new DreamStore(dir);
    const approved = seedDream(first);

    // The sibling loaded the journal before the upload settled, so its copy of
    // this dream is still `local`.
    const second = new DreamStore(dir);
    expect(second.listDreams()[0]?.uploadState).toBe("local");

    first.updateDreamUpload(approved.id, { uploadState: "approved", specimenCode: "abc123" });
    // Its own unrelated save must not roll the settled state back.
    const extra = seedDream(second);

    const restarted = new DreamStore(dir);
    const rows = restarted.listDreams();
    expect(rows.map((d) => d.id).sort()).toEqual([approved.id, extra.id].sort());
    const settled = rows.find((d) => d.id === approved.id);
    expect(settled?.uploadState).toBe("approved");
    expect(settled?.specimenCode).toBe("abc123");
  });
});

describe("data directory", () => {
  test("a store born in the fallback directory can be relocated with its images", () => {
    const wrong = makeDir("cyber-dream-home-");
    const right = path.join(makeDir("cyber-dream-plugins-"), "plugins-data", "cyber-dream-novadesk");

    const born = new DreamStore(wrong);
    const dream = seedDream(born);

    moveStoreData(wrong, right);

    const relocated = new DreamStore(right);
    expect(relocated.listDreams().map((d) => d.id)).toEqual([dream.id]);
    expect(fs.existsSync(path.join(right, "images", dream.imageFile))).toBe(true);
    expect(fs.existsSync(path.join(right, "client-token"))).toBe(true);
  });
});

describe("failed synthesis backoff", () => {
  function makeFailingRuntime() {
    const store = new DreamStore(makeDir(), {
      autoDreamEnabled: true,
      autoUploadEnabled: false,
      minFragments: 1,
      minSessions: 1,
      minSpanMinutes: 0,
      idleMinutes: 1,
      maxDreamsPerDay: 5,
    });
    let clock = new Date();
    let calls = 0;
    let failing = true;
    const runtime = new DreamRuntime(store, {
      now: () => clock,
      synthesize: async () => {
        calls++;
        if (failing) throw new Error("image generation exploded");
        return DREAM_RESULT;
      },
      upload: async () => ({ uploadState: "pending" }),
    });
    return {
      store,
      runtime,
      calls: () => calls,
      now: () => clock,
      advance: (ms: number) => {
        clock = new Date(clock.getTime() + ms);
      },
      stopFailing: () => {
        failing = false;
      },
    };
  }

  test("the next automatic attempt waits for the backoff window", async () => {
    const harness = makeFailingRuntime();
    // One idle conversation, well past the idle gate.
    trace(harness.store, { summary: "Refactored the proxy pipeline", minutesAgo: 10 });
    expect(harness.runtime.shouldAutoDream(harness.now()).ready).toBe(true);

    await harness.runtime.tick();
    expect(harness.calls()).toBe(1);
    expect(harness.runtime.getStatus().failureStreak).toBe(1);

    // The buffer still satisfies every gate, so without a retry window the very
    // next tick would burn another prompt.
    const gate = harness.runtime.shouldAutoDream(harness.now());
    expect(gate.ready).toBe(false);
    expect(gate.nextEligibleAt).toBe(new Date(harness.now().getTime() + MINUTE).toISOString());

    await harness.runtime.tick();
    expect(harness.calls()).toBe(1);

    // One minute later the streak doubles the delay.
    harness.advance(MINUTE + 1_000);
    await harness.runtime.tick();
    expect(harness.calls()).toBe(2);
    expect(harness.runtime.getStatus().failureStreak).toBe(2);
    expect(harness.runtime.getStatus().nextRetryAt).toBe(
      new Date(harness.now().getTime() + 2 * MINUTE).toISOString(),
    );
  });

  test("the delay stops growing at half an hour", async () => {
    const harness = makeFailingRuntime();
    trace(harness.store, { summary: "Refactored the proxy pipeline", minutesAgo: 10 });

    for (let round = 0; round < 10; round++) {
      await harness.runtime.tick();
      const retryAt = harness.runtime.getStatus().nextRetryAt;
      expect(retryAt).not.toBeNull();
      const wait = Date.parse(retryAt as string) - harness.now().getTime();
      expect(wait).toBeLessThanOrEqual(30 * MINUTE);
      harness.advance(wait + 1_000);
    }
    expect(harness.calls()).toBe(10);
    expect(harness.runtime.getStatus().failureStreak).toBe(10);
  });

  test("a successful dream clears the backoff", async () => {
    const harness = makeFailingRuntime();
    trace(harness.store, { summary: "Refactored the proxy pipeline", minutesAgo: 10 });

    await harness.runtime.tick();
    expect(harness.runtime.getStatus().failureStreak).toBe(1);

    harness.stopFailing();
    harness.advance(MINUTE + 1_000);
    const dream = await harness.runtime.tick();

    expect(dream).not.toBeNull();
    const status = harness.runtime.getStatus();
    expect(status.failureStreak).toBe(0);
    expect(status.nextRetryAt).toBeNull();
    // The dream consumed the buffer, so there is no next window to report — but
    // the retry gate is gone, which is what this test is about.
    expect(status.fragmentCount).toBe(0);
  });
});
