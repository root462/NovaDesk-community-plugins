// How the upstream accounts and models are holding up: their errors, and
// the calls that failed.
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Spark } from "@/charts/Spark";
import { useCtx } from "@/lib/context";
import { labelOf, rangeName, rowLabel } from "@/lib/model";
import { cn } from "@/lib/utils";
import { pct } from "@shared/format";
import { md } from "@shared/zone";

const Sub = ({ children }: { children: React.ReactNode }) => <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">· {children}</span>;

const rateTone = (r: number) => (r >= 0.1 ? "text-destructive" : r >= 0.02 ? "text-up" : "text-down");
const dotTone = (r: number) => (r >= 0.1 ? "bg-destructive" : r >= 0.02 ? "bg-up" : "bg-down");

export function HealthPanel() {
  const { u, w, prefs, setPrefs } = useCtx();
  const dim = prefs.healthBy ?? "upstream";
  const rows = u.dimensions[dim]
    .filter((r) => r.windows.range.calls > 0)
    .map((r) => ({ r, rate: r.windows.range.errors / r.windows.range.calls }))
    .sort((a, b) => b.rate - a.rate || b.r.windows.range.calls - a.r.windows.range.calls);
  const upto = Math.min(u.range.buckets.length, u.range.nowIndex + 1);
  const failed = u.range.highlights?.failed ?? [];
  const zone = u.timeZone;
  const today = u.startDays.today;
  const when = (iso: string) => {
    const d = new Date(iso);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(d);
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(d);
    return day === today ? time : `${md(day)} ${time}`;
  };
  return (
    <Card className="gap-2">
      <CardHeader className="flex flex-wrap items-center gap-2">
        <CardTitle className="mr-auto">
          {w.healthPanel}
          <Sub>{rangeName(u, w)}</Sub>
        </CardTitle>
        <CardAction>
          <ToggleGroup type="single" variant="outline" size="sm" value={dim} onValueChange={(v) => v && setPrefs({ healthBy: v as "upstream" | "model" })}>
            <ToggleGroupItem value="upstream">{w.byUpstream}</ToggleGroupItem>
            <ToggleGroupItem value="model">{w.byModel}</ToggleGroupItem>
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent className="grid max-h-[320px] items-start gap-3 overflow-auto md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div>
          <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_52px_44px_56px_64px] gap-2 border-b bg-card pb-1 text-[11px] text-muted-foreground">
            <span>{w.name}</span>
            <span className="text-right">{w.m_calls}</span>
            <span className="text-right">{w.fail}</span>
            <span className="text-right">{w.errorRateShort}</span>
            <span />
          </div>
          {!rows.length && <div className="py-6 text-center text-xs text-muted-foreground">{w.noCalls}</div>}
          {rows.map(({ r, rate }) => {
            const s = u.range.by[dim][r.id];
            const errs = (s?.errors ?? []).slice(0, upto);
            const label = rowLabel(r, w);
            return (
              <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_52px_44px_56px_64px] items-center gap-2 border-b py-1.5 text-[11.5px] last:border-0">
                <span className="flex min-w-0 items-center gap-1.5">
                  <i className={cn("size-2 shrink-0 rounded-full", dotTone(rate))} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{label.name}</span>
                    {label.sub && <span className="block truncate text-[10.5px] text-muted-foreground">{label.sub}</span>}
                  </span>
                </span>
                <span className="text-right tabular-nums">{r.windows.range.calls.toLocaleString("en-US")}</span>
                <span className="text-right tabular-nums">{r.windows.range.errors}</span>
                <b className={cn("text-right font-semibold tabular-nums", rateTone(rate))}>{pct(rate, rate && rate < 0.01 ? 2 : 1)}</b>
                <Spark values={errs} color="var(--destructive)" className="w-full" height={18} />
              </div>
            );
          })}
        </div>
        {/* a short list stays in view while the table scrolls */}
        <div className="min-w-0 md:sticky md:top-0">
          <div className="sticky top-0 z-10 border-b bg-card pb-1 text-[11px] font-semibold text-muted-foreground">{w.failedCalls}</div>
          {!failed.length ? (
            <div className="py-6 text-center text-xs text-muted-foreground">{w.noFailures}</div>
          ) : (
            <ul className="grid gap-px pt-1 text-[11.5px]">
              {failed.map((c, i) => (
                <li key={`${c.t}${i}`} className="grid grid-cols-[64px_minmax(0,1fr)] gap-2 rounded px-1 py-1 hover:bg-muted/60">
                  <span className="text-muted-foreground tabular-nums">{when(c.t)}</span>
                  <span className="min-w-0">
                    <span className="block truncate">
                      <span className="font-medium">{c.key === "none" ? w.noKey : c.keyName || c.key}</span>
                      <span className="text-muted-foreground"> · {labelOf(u, "model", c.model, w)}</span>
                    </span>
                    <span className="block truncate text-[10.5px] text-muted-foreground">{c.upstreamName}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
