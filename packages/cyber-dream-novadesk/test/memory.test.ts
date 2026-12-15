import { describe, expect, test } from "bun:test";
import {
  bufferSpanMs,
  distinctSessionCount,
  earliestSampleAt,
  isLowSignalTrace,
  normalizeProse,
  queryFingerprint,
  similarity,
  totalSamples,
} from "../src/memory.ts";
import type { MemoryFragment } from "../src/types.ts";

function frag(overrides: Partial<MemoryFragment>): MemoryFragment {
  return {
    id: "f1",
    timestamp: "2026-12-08T10:00:00.000Z",
    agent: "codex",
    model: "gpt-4o",
    summary: "a trace",
    ...overrides,
  };
}

describe("memory sampling helpers", () => {
  test("normalizeProse lowercases, collapses whitespace and drops punctuation but keeps CJK", () => {
    expect(normalizeProse("  Refactored  the Worker — token verifier!! ")).toBe(
      "refactored the worker token verifier",
    );
    expect(normalizeProse("修复了网关的超时处理。")).toBe("修复了网关的超时处理");
    expect(normalizeProse("   ")).toBe("");
  });

  test("isLowSignalTrace rejects machine payloads, pipeline templates and acknowledgements", () => {
    // Empty / whitespace only.
    expect(isLowSignalTrace("")).toBe(true);
    expect(isLowSignalTrace("  \n\t ")).toBe(true);

    // Machine JSON — the agent's own worth verdict, or a bare array result.
    expect(isLowSignalTrace('{"worth": false, "title": "Worker token verifier"}')).toBe(true);
    expect(isLowSignalTrace('[{"title": "x"}]')).toBe(true);

    // Internal pipeline templates.
    expect(isLowSignalTrace("Session sess_9f2c11 resumed for the next turn")).toBe(true);
    expect(isLowSignalTrace('Reply with {"worth": true} when the task is finished')).toBe(true);
    expect(isLowSignalTrace("Duration: 42s | Apps: Code, Terminal, Browser")).toBe(true);

    // Pure acknowledgement.
    expect(isLowSignalTrace("好的")).toBe(true);
    expect(isLowSignalTrace("已修复。")).toBe(true);
    expect(isLowSignalTrace("OK")).toBe(true);
    expect(isLowSignalTrace("完成！")).toBe(true);

    // Nothing but punctuation left.
    expect(isLowSignalTrace("……")).toBe(true);
    expect(isLowSignalTrace("-> ->")).toBe(true);
  });

  test("isLowSignalTrace keeps real prose in either language", () => {
    expect(isLowSignalTrace("Refactored the worker token verifier cleanly.")).toBe(false);
    expect(isLowSignalTrace("我在把会话采样改成语义去重，顺手修了时区边界。")).toBe(false);
    expect(isLowSignalTrace("Investigated the gallery pagination bug end to end")).toBe(false);
    expect(isLowSignalTrace("为什么网关采样会重复计数？")).toBe(false);
  });

  test("queryFingerprint is stable, punctuation/whitespace insensitive and empty for empty input", () => {
    const fingerprint = queryFingerprint("Refactor the worker token verifier!");
    expect(fingerprint).toBe(queryFingerprint("refactor the   worker token verifier"));
    expect(fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(fingerprint).not.toBe(queryFingerprint("Refactor the gallery pagination"));
    // Two long agent prompts that differ only past 120 characters share a prefix.
    expect(queryFingerprint("a".repeat(130))).toBe(queryFingerprint("a".repeat(120) + "b".repeat(10)));
    expect(queryFingerprint("")).toBe("");
    expect(queryFingerprint("   ...   ")).toBe("");
  });

  test("similarity is token Jaccard over normalized prose", () => {
    expect(similarity("Fixed the gateway timeout", "Fixed the gateway timeout.")).toBe(1);
    // Shared function words ("fixed the") keep this above zero, well below the
    // 0.6 duplicate threshold the sampler uses.
    expect(similarity("Fixed the gateway timeout", "Fixed the uploader retry")).toBeLessThan(0.6);
    expect(similarity("", "anything at all")).toBe(0);
    // CJK bigrams: a paraphrase still overlaps, an unrelated sentence does not.
    expect(similarity("修复了网关的超时处理", "网关超时处理已修复")).toBeGreaterThan(0.2);
    expect(similarity("修复了网关的超时处理", "重新排版了梦境日记的卡片")).toBeLessThan(0.1);
  });

  test("distinctSessionCount, totalSamples and bufferSpanMs cope with legacy fragments", () => {
    // Persisted before session keys existed: each fragment stands alone, each
    // counts as one sample, and the span uses the records' own timestamps.
    const legacy: MemoryFragment[] = [
      frag({ id: "a", timestamp: "2026-12-08T10:00:00.000Z" }),
      frag({ id: "b", timestamp: "2026-12-08T11:00:00.000Z" }),
    ];
    expect(distinctSessionCount(legacy)).toBe(2);
    expect(totalSamples(legacy)).toBe(2);
    expect(bufferSpanMs(legacy)).toBe(60 * 60_000);
    expect(earliestSampleAt(legacy)).toBe(Date.parse("2026-12-08T10:00:00.000Z"));

    // A folded conversation counts its samples, not its rows, and its span
    // reaches the last sample folded in rather than the first.
    const folded: MemoryFragment[] = [
      frag({
        id: "a",
        sessionKey: "codex|gpt-4o|-|abcd1234",
        samples: 4,
        timestamp: "2026-12-08T10:00:00.000Z",
        lastSeenAt: "2026-12-08T10:20:00.000Z",
      }),
      frag({ id: "legacy", timestamp: "2026-12-08T11:10:00.000Z" }),
    ];
    expect(distinctSessionCount(folded)).toBe(2);
    expect(totalSamples(folded)).toBe(5);
    expect(bufferSpanMs(folded)).toBe(70 * 60_000);
    expect(bufferSpanMs([folded[0]!])).toBe(0);
    expect(bufferSpanMs([])).toBe(0);
    expect(totalSamples([])).toBe(0);
    expect(distinctSessionCount([])).toBe(0);
    expect(earliestSampleAt([])).toBeNull();
  });
});
