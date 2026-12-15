// The token mix, the share donut, the time-of-day heatmap and the insights,
// all over the picked range.
import { useState } from "react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Donut } from "@/charts/Donut";
import { Heatmap } from "@/charts/Heatmap";
import { OTHER } from "@/charts/common";
import { PART_COLORS, useCtx } from "@/lib/context";
import { insights, rangeName, shareItems } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, full, pct } from "@shared/format";
import { cacheHitRate, seriesOf, totalTokens } from "@shared/metrics";
import type { Dim } from "@shared/types";

const Sub = ({ children }: { children: React.ReactNode }) => <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">· {children}</span>;

export function SharePanel() {
  const { u, w, metric, F, color } = useCtx();
  const [dim, setDim] = useState<Dim>("key");
  const items = shareItems(u, dim, metric, w).map((s) => ({ ...s, color: s.other ? OTHER : color(dim, s.id) }));
  return (
    <Card className="gap-2">
      <CardHeader className="flex flex-wrap items-center gap-2">
        <CardTitle className="mr-auto">
          {w.share}
          <Sub>{rangeName(u, w)}</Sub>
        </CardTitle>
        <CardAction>
          <ToggleGroup type="single" variant="outline" size="sm" value={dim} onValueChange={(v) => v && setDim(v as Dim)}>
            <ToggleGroupItem value="key">{w.shareKey}</ToggleGroupItem>
            <ToggleGroupItem value="model">{w.shareModel}</ToggleGroupItem>
            <ToggleGroupItem value="upstream">{w.byUpstream}</ToggleGroupItem>
            <ToggleGroupItem value="agent">{w.byAgent}</ToggleGroupItem>
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent>
        <Donut items={items} format={(v) => F(v)} center={w[`m_${metric}` as const]} empty={w.noData} />
      </CardContent>
    </Card>
  );
}

// The four parts of the range's total: big numbers, shares, and the mix of
// each of its points as stacked columns.
export function MixPanel() {
  const { u, w, f } = useCtx();
  const t = u.totals.range;
  const total = totalTokens(t);
  const parts = [
    { id: "cacheRead", name: w.cacheRead, value: t.cacheRead, color: PART_COLORS.cacheRead },
    { id: "input", name: w.input, value: t.input, color: PART_COLORS.input },
    { id: "output", name: w.output, value: t.output, color: PART_COLORS.output },
    { id: "cacheWrite", name: w.cacheWrite, value: t.cacheWrite, color: PART_COLORS.cacheWrite },
  ] as const;
  const hit = cacheHitRate(t);
  const R = u.range;
  const upto = Math.min(R.buckets.length, R.nowIndex + 1);
  const cols = R.buckets.slice(0, upto).map((b, i) => ({ b, parts: parts.map((p) => ({ ...p, value: R.total[p.id][i] })) }));
  const colMax = Math.max(1, ...cols.map((c) => c.parts.reduce((a, p) => a + p.value, 0)));

  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle>
          {w.mix}
          <Sub>{rangeName(u, w)}</Sub>
        </CardTitle>
        <CardDescription className="text-[11px]">{w.mixHint}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {parts.map((p) => (
            <div key={p.id} className="rounded-lg border px-2.5 py-2" title={`${full(p.value)} Token`}>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <i className="h-2 w-2 rounded-[2px]" style={{ background: p.color }} />
                {p.name}
              </div>
              <div className="text-base font-semibold tabular-nums">{compact(p.value, f)}</div>
              <div className="text-[11px] text-muted-foreground tabular-nums">{total ? pct(p.value / total) : "—"}</div>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>
            {w.total} <b className="text-foreground tabular-nums">{compact(total, f)}</b> · {w.m_io} <b className="text-foreground tabular-nums">{compact(t.input + t.output, f)}</b>
          </span>
          <span>
            {w.cacheHit} <b className="text-foreground tabular-nums">{pct(hit)}</b>
          </span>
        </div>
        <div>
          <div className={cn("flex h-20 items-end", cols.length > 60 ? "gap-px" : "gap-0.5")}>
            {cols.map(({ b, parts: ps }) => {
              const s = ps.reduce((a, p) => a + p.value, 0);
              return (
                <div key={b.start} className="flex h-full min-w-px flex-1 flex-col justify-end" title={`${b.label}\n${ps.map((p) => `${p.name}: ${compact(p.value, f)}`).join("\n")}`}>
                  <div className="flex w-full flex-col-reverse overflow-hidden rounded-t-[2px]" style={{ height: `${(s / colMax) * 100}%`, minHeight: s ? 1 : 0 }}>
                    {ps.map((p) => (
                      <i key={p.id} className="block w-full" style={{ height: `${s ? (p.value / s) * 100 : 0}%`, background: p.color }} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{R.buckets[0]?.label.split(" ")[0]}</span>
            <span>{R.buckets[upto - 1]?.label.split(" – ").at(-1)}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function HeatPanel() {
  const { u, w, F, metric } = useCtx();
  const v = seriesOf(u.range.heat, metric);
  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle>
          {w.heat}
          <Sub>{rangeName(u, w)}</Sub>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Heatmap values={v} days={w.heatDays} format={(x) => F(x)} label={(row, h) => `${w.heatDays[row]} ${String(h).padStart(2, "0")}:00`} />
      </CardContent>
    </Card>
  );
}

export function InsightsPanel() {
  const { u, w, metric, f } = useCtx();
  const list = insights(u, metric, f, w);
  return (
    <section>
      <h2 className="mb-1.5 text-[13px] font-semibold">
        {w.insights}
        <Sub>{rangeName(u, w)}</Sub>
      </h2>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {list.map((it) => (
          <Card key={it.id} className="gap-0 py-0">
            <CardContent className="px-3 py-2">
              <div className="truncate text-[11px] text-muted-foreground">{it.label}</div>
              <div className={cn("truncate text-sm font-semibold", it.tone === "up" && "text-up", it.tone === "down" && "text-destructive")} title={it.value}>
                {it.value}
              </div>
              {it.sub && <div className="truncate text-[11px] text-muted-foreground tabular-nums">{it.sub}</div>}
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
