// The bar under the three cards: the range picker, and the picked range's
// numbers at a glance against the span before it. It sticks to the top as
// the page scrolls, since every panel below follows it.
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FilterPicker } from "@/components/FilterPicker";
import { RangePicker } from "@/components/RangePicker";
import { useCtx } from "@/lib/context";
import { delta, deltaText, prevName, rangeName } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, money, pct } from "@shared/format";
import { cacheHitRate, metricOf } from "@shared/metrics";

export function RangeBar() {
  const { u, w, f, metric, F, loading } = useCtx();
  const t = u.totals.range;
  const p = u.prev.range;
  const d = u.range.prev ? delta(metricOf(t, metric), metricOf(p, metric)) : null;
  const stat = (label: string, value: string) => (
    <span className="whitespace-nowrap">
      <span className="text-muted-foreground">{label} </span>
      <b className="font-semibold tabular-nums">{value}</b>
    </span>
  );
  return (
    <div className="sticky top-0 z-30 -mx-4 border-b bg-background/85 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">{w.range}</span>
          <RangePicker />
          <FilterPicker />
          <Loader2 className={cn("size-3.5 animate-spin text-muted-foreground", !loading && "invisible")} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{rangeName(u, w)}</span>
            <b className="text-sm font-semibold tabular-nums">{F(metricOf(t, metric))}</b>
            {d && (
              <Badge
                variant="secondary"
                title={`${prevName(u, w)}: ${F(metricOf(p, metric))}`}
                className={cn("tabular-nums", d.kind === "up" && "bg-up/15 text-up", d.kind === "down" && "bg-down/15 text-down", d.kind === "new" && "bg-primary/15 text-primary")}
              >
                {deltaText(d, w)}
              </Badge>
            )}
          </span>
          {stat(w.m_calls, t.calls.toLocaleString("en-US"))}
          {stat(w.m_cost, money(t.cost, f))}
          {stat(w.cacheHit, pct(cacheHitRate(t), 0))}
          {metric !== "total" && stat(w.m_total, compact(metricOf(t, "total"), f))}
        </div>
      </div>
    </div>
  );
}
