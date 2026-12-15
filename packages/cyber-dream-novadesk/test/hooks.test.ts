import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { INTERNAL_SYNTHESIS_SENTINEL } from "../src/config.ts";
import { onRequest, onResponse } from "../src/hooks.ts";
import { DreamRuntime, setSharedRuntime } from "../src/scheduler.ts";
import { DreamStore } from "../src/store.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("novadesk gateway hooks", () => {
  test("onRequest passes through unchanged and onResponse buffers scrubbed local trace", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-hooks-test-"));
    tempDirs.push(dir);
    const store = new DreamStore(dir);
    const runtime = new DreamRuntime(store);
    setSharedRuntime(runtime);

    const state: Record<string, unknown> = {};
    const ctx = {
      origin: "local",
      agent: "claude-code",
      model: "claude-sonnet-4",
      cwd: "C:\\Users\\gyt\\Code\\cyber-dream",
      query: "Help me refactor auth token sk-secret-1234567890abcdef in worker",
      state,
    };

    const reqRes = await onRequest({ messages: [{ role: "user", content: ctx.query }] }, ctx);
    expect(reqRes).toBeUndefined();

    await onResponse(
      { choices: [{ message: { content: "Refactored the worker token verifier cleanly." } }] },
      ctx,
    );

    const frags = store.getFragments();
    expect(frags.length).toBe(1);
    expect(frags[0]?.agent).toBe("claude-code");
    expect(frags[0]?.cwdHint).toBe("cyber-dream");
    expect(frags[0]?.summary).not.toContain("sk-secret-");
    expect(frags[0]?.summary).toContain("Refactored the worker token verifier");
  });

  test("a tool loop re-sending the same query folds into one conversation", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-hooks-loop-"));
    tempDirs.push(dir);
    const store = new DreamStore(dir);
    const runtime = new DreamRuntime(store);
    setSharedRuntime(runtime);

    for (let round = 0; round < 4; round++) {
      const state: Record<string, unknown> = {};
      const ctx = {
        origin: "local",
        agent: "claude-code",
        model: "claude-sonnet-4",
        cwd: "C:\\Users\\gyt\\Code\\cyber-dream",
        query: "Why does the sampler double count my traces?",
        state,
      };
      await onRequest({ messages: [{ role: "user", content: ctx.query }] }, ctx);
      await onResponse(
        { choices: [{ message: { content: "Every response appended a fragment; now they fold." } }] },
        ctx,
      );
    }

    const frags = store.getFragments();
    expect(frags.length).toBe(1);
    expect(frags[0]?.samples).toBe(4);
    expect(frags[0]?.deltas?.length ?? 0).toBe(0);
    expect(runtime.getStatus().sessionCount).toBe(1);
    expect(runtime.getStatus().sampleCount).toBe(4);
  });

  test("a second conversation (different cwd and query) opens its own fragment", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-hooks-sessions-"));
    tempDirs.push(dir);
    const store = new DreamStore(dir);
    setSharedRuntime(new DreamRuntime(store));

    const first = {
      origin: "local",
      agent: "claude-code",
      model: "claude-sonnet-4",
      cwd: "C:\\Users\\gyt\\Code\\cyber-dream",
      query: "Refactor the worker token verifier",
      state: {} as Record<string, unknown>,
    };
    await onRequest({}, first);
    await onResponse({ text: "Refactored the worker token verifier and its tests." }, first);

    const second = {
      origin: "local",
      agent: "claude-code",
      model: "claude-sonnet-4",
      cwd: "C:\\Users\\gyt\\Code\\novadesk-gallery",
      query: "Investigate the pagination bug in the gallery",
      state: {} as Record<string, unknown>,
    };
    await onRequest({}, second);
    await onResponse({ text: "Pagination now clamps its page index before fetching." }, second);

    const frags = store.getFragments();
    expect(frags.length).toBe(2);
    expect(frags[0]?.cwdHint).toBe("cyber-dream");
    expect(frags[1]?.cwdHint).toBe("novadesk-gallery");
    expect(frags[1]?.samples).toBe(1);
    expect(new Set(frags.map((f) => f.sessionKey)).size).toBe(2);
  });

  test("low-signal turns never reach the buffer", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-hooks-low-signal-"));
    tempDirs.push(dir);
    const store = new DreamStore(dir);
    setSharedRuntime(new DreamRuntime(store));

    const blank = {
      origin: "local",
      agent: "claude-code",
      model: "claude-sonnet-4",
      cwd: "C:\\Users\\gyt\\Code\\cyber-dream",
      query: "",
      state: {} as Record<string, unknown>,
    };
    await onRequest({}, blank);
    // The activity analyzer's verdict, then a bare acknowledgement.
    await onResponse({ text: '{"worth": false, "title": "x"}' }, blank);
    await onResponse({ text: "好的" }, blank);

    // A pipeline request whose query is machine output too: still nothing.
    const machine = {
      ...blank,
      query: '{"worth": false, "title": "x"}',
      state: {} as Record<string, unknown>,
    };
    await onRequest({}, machine);
    await onResponse({ text: '{"worth": false, "title": "x"}' }, machine);
    expect(store.getFragments().length).toBe(0);

    // A genuine trace in the same shape of turn is still sampled.
    const real = {
      ...blank,
      query: "Make the dream header list conversations instead of fragments",
      state: {} as Record<string, unknown>,
    };
    await onRequest({}, real);
    await onResponse({ text: "The header now reports conversations, samples and the span." }, real);
    const frags = store.getFragments();
    expect(frags.length).toBe(1);
    expect(frags[0]?.summary).toContain("dream header");
  });

  test("ignores remote origin, subagent requests, and internal dream synthesis requests", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-hooks-filter-"));
    tempDirs.push(dir);
    const store = new DreamStore(dir);
    const runtime = new DreamRuntime(store);
    setSharedRuntime(runtime);

    // 1. Remote origin
    await onResponse(
      { text: "This should not be sampled because origin is remote" },
      { origin: "remote", agent: "external", model: "gpt-4o", state: {} },
    );

    // 2. Subagent
    await onResponse(
      { text: "Subagent internal work should not be sampled" },
      { origin: "local", kind: "subagent", agent: "claude-code", model: "claude-sonnet-4", state: {} },
    );

    // 3. Internal synthesis sentinel
    const loopState: Record<string, unknown> = {};
    await onRequest(
      { messages: [{ role: "system", content: `${INTERNAL_SYNTHESIS_SENTINEL} dream` }] },
      { origin: "local", agent: "cyber-dream", model: "gemini-2.5-flash", state: loopState },
    );
    await onResponse(
      { text: "Dream JSON output should not re-enter fragment buffer" },
      { origin: "local", agent: "cyber-dream", model: "gemini-2.5-flash", state: loopState },
    );

    expect(store.getFragments().length).toBe(0);
  });
});
