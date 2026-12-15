// What the charts share: a container that measures its width, nice axis
// steps, the palette (shadcn's --chart-* variables, so light and dark both
// hold), and the tooltip and legend drawn as plain React.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const PALETTE = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)", "var(--chart-7)", "var(--chart-8)"];
export const OTHER = "var(--chart-other)";

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function niceStep(max: number, count: number): number {
  if (!(max > 0)) return 1;
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

export function ticks(max: number, count = 4): { top: number; values: number[] } {
  const step = niceStep(max, count);
  const top = Math.max(step, Math.ceil(max / step - 1e-9) * step);
  const values: number[] = [];
  for (let v = 0; v <= top + step * 1e-6; v += step) values.push(v);
  return { top, values };
}

export interface TipRow {
  color: string;
  name: string;
  value: string;
  dashed?: boolean;
  strong?: boolean;
}

export function Tip({ x, y, width, title, rows, foot }: { x: number; y: number; width: number; title: string; rows: TipRow[]; foot?: ReactNode }) {
  const w = 236;
  const left = x + 14 + w > width ? Math.max(0, x - w - 14) : x + 14;
  return (
    <div
      className="pointer-events-none absolute z-20 w-[236px] rounded-lg border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-lg"
      style={{ left, top: y }}
    >
      <div className="mb-1 font-medium">{title}</div>
      {rows.map((r, i) => (
        <div key={i} className={cn("grid grid-cols-[10px_minmax(0,1fr)_auto] items-center gap-1.5 leading-5", r.strong && "mt-0.5 border-t pt-0.5 font-medium")}>
          <i className={cn("h-2.5 w-2.5 rounded-[3px]", r.dashed && "h-[3px] rounded-none")} style={{ background: r.color }} />
          <span className="truncate text-muted-foreground">{r.name}</span>
          <b className="font-semibold tabular-nums">{r.value}</b>
        </div>
      ))}
      {rows.length === 0 && <div className="text-muted-foreground">—</div>}
      {foot && <div className="mt-1 text-muted-foreground">{foot}</div>}
    </div>
  );
}

export interface LegendItem {
  id: string;
  name: string;
  color: string;
  dashed?: boolean;
  value?: string;
}

export function Legend({ items, hidden, onToggle }: { items: LegendItem[]; hidden: Set<string>; onToggle?: (id: string) => void }) {
  if (items.length < 2) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-x-1.5 gap-y-1">
      {items.map((it) => {
        const off = hidden.has(it.id);
        return (
          <button
            key={it.id}
            type="button"
            title={it.name}
            onClick={() => onToggle?.(it.id)}
            className={cn("inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-xs hover:border-border", off && "opacity-40")}
          >
            <i className={cn("h-2.5 w-2.5 shrink-0 rounded-[3px]", it.dashed && "h-[3px] w-3 rounded-none")} style={{ background: it.color }} />
            <span className={cn("truncate", off && "line-through")}>{it.name}</span>
            {it.value && <em className="not-italic text-muted-foreground tabular-nums">{it.value}</em>}
          </button>
        );
      })}
    </div>
  );
}

export function useHidden(resetKey: string): [Set<string>, (id: string) => void] {
  const [state, setState] = useState<{ key: string; set: Set<string> }>({ key: resetKey, set: new Set() });
  const set = state.key === resetKey ? state.set : new Set<string>();
  const toggle = (id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setState({ key: resetKey, set: next });
  };
  return [set, toggle];
}
