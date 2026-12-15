import type { Metric, Part, Series, Totals } from "./types";

// Every token: what was read (fresh input and the cached prompt) and written.
export function totalTokens(t: Pick<Totals, "input" | "output" | "cacheRead" | "cacheWrite">): number {
  return (t.input || 0) + (t.output || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0);
}

export function ioTokens(t: Pick<Totals, "input" | "output">): number {
  return (t.input || 0) + (t.output || 0);
}

export function metricOf(t: Totals | undefined, m: Metric): number {
  if (!t) return 0;
  switch (m) {
    case "total": return totalTokens(t);
    case "io": return ioTokens(t);
    case "calls": return t.calls || 0;
    case "cost": return t.cost || 0;
  }
}

// A series' values for a metric, point by point.
export function seriesOf(s: Series | undefined, m: Metric | Part, n?: number): number[] {
  if (!s) return new Array(n ?? 0).fill(0);
  switch (m) {
    case "total": return s.input.map((v, i) => v + s.output[i] + s.cacheRead[i] + s.cacheWrite[i]);
    case "io": return s.input.map((v, i) => v + s.output[i]);
    case "calls": return s.calls;
    case "cost": return s.cost;
    default: return s[m];
  }
}

// How much of the prompt came from the cache: of everything the model
// read (fresh input, cache reads and cache writes), the cache reads.
export function cacheHitRate(t: Totals): number | null {
  const prompt = (t.input || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0);
  return prompt > 0 ? t.cacheRead / prompt : null;
}

export function isTokenMetric(m: Metric): boolean {
  return m === "total" || m === "io";
}
