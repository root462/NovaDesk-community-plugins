// What every panel needs: the data, the words, how numbers are written,
// the chosen metric, and each series' colour (by its place in the month's
// ranking of its dimension, so a key keeps its colour across charts).
import { createContext, useContext } from "react";
import { fmtOf, type Fmt } from "@shared/format";
import type { Dim, Filter, Metric, Prefs, RangeSpec, Row, Usage, YearInfo } from "@shared/types";
import type { Kind } from "@/print/draw";
import { OTHER, PALETTE } from "@/charts/common";
import type { Words } from "./i18n";
import { fmtMetric } from "./model";

export interface Ctx {
  u: Usage;
  w: Words;
  f: Fmt;
  metric: Metric;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  range: RangeSpec;
  loading: boolean;
  year: YearInfo | null;
  live: boolean;
  setLive: (on: boolean) => void;
  openPrint: (kind: Kind) => void;
  openRecap: () => void;
  openTool: (tool: Tool) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  // every key and model, whatever the filter (from the last unfiltered read)
  options: { key: Row[]; model: Row[] };
}

export type Tool = "compare" | "bills" | "shortcuts" | "digest";

export const UsageCtx = createContext<Ctx | null>(null);

export function useCtx(): Ctx & { F: (v: number, axis?: boolean) => string; color: (dim: Dim, id: string) => string } {
  const c = useContext(UsageCtx);
  if (!c) throw new Error("no usage context");
  return {
    ...c,
    F: (v, axis) => fmtMetric(v, c.metric, c.f, axis),
    color: (dim, id) => colorOf(c.u, dim, id),
  };
}

export function colorOf(u: Usage, dim: Dim, id: string): string {
  if (id === "__other") return OTHER;
  const at = (u.dimensions[dim] || []).findIndex((r) => r.id === id);
  if (at >= 0) return PALETTE[at % PALETTE.length];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// The display units: the page's own choice (auto follows NovaDesk's setting).
export function rangeOf(p: Prefs): RangeSpec {
  const preset = p.range ?? "today";
  if (preset === "custom") return p.rangeFrom && p.rangeTo ? { preset, from: p.rangeFrom, to: p.rangeTo } : { preset: "today" };
  return { preset };
}

export function fmtFor(u: Usage, units: Prefs["units"]): Fmt {
  const base = fmtOf(u.display);
  if (units === "zh") return { ...base, chineseUnits: true };
  if (units === "en") return { ...base, chineseUnits: false };
  return base;
}

export const PART_COLORS = {
  input: "var(--part-input)",
  output: "var(--part-output)",
  cacheRead: "var(--part-cache-read)",
  cacheWrite: "var(--part-cache-write)",
} as const;
