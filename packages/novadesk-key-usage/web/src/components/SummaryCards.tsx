import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PartsBar } from "@/charts/PartsBar";
import { Spark } from "@/charts/Spark";
import { PART_COLORS, useCtx } from "@/lib/context";
import { delta, deltaText, monthForecast } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, full, money, pct } from "@shared/format";
import { cacheHitRate, isTokenMetric, metricOf, seriesOf } from "@shared/metrics";
import { WINDOWS, type Win } from "@shared/types";
import { md } from "@shared/zone";

export function SummaryCards() {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {WINDOWS.map((w) => (
        <WinCard key={w} win={w} />
      ))}
    </div>
  );
}

function WinCard({ win }: { win: Win }) {
  const { u, w, f, metric, F, prefs } = useCtx();
  const t = u.totals[win];
  const prev = u.prev[win];
  const vs = { today: w.vsToday, week: w.vsWeek, month: w.vsMonth }[win];
  const d = delta(metricOf(t, metric), metricOf(prev, metric));
  const span = win === "today" ? md(u.startDays.today) : `${md(u.startDays[win])} – ${md(u.startDays.today)}`;
  const keys = u.dimensions.key.filter((r) => r.kind === "key" && r.windows[win].calls > 0).length;
  const models = u.dimensions.model.filter((r) => r.windows[win].calls > 0).length;
  const hit = cacheHitRate(t);

  // today by the hour, the 7 days by 4 hours, the month by the day
  const H = u.cards.hourly;
  const nowIdx = Math.floor((Date.parse(u.now) - Date.parse(H.start)) / 3_600_000);
  const hourly = seriesOf(H.total, metric);
  let spark: number[];
  if (win === "today") spark = hourly.slice(H.todayIndex, nowIdx + 1);
  else if (win === "week") {
    const h = hourly.slice(0, nowIdx + 1);
    spark = Array.from({ length: Math.ceil(h.length / 4) }, (_, i) => h.slice(i * 4, i * 4 + 4).reduce((a, b) => a + b, 0));
  } else spark = seriesOf(u.cards.daily.total, metric);

  const fc = win === "month" ? monthForecast(u, metric) : null;
  const budget = metric === "total" ? prefs.budget?.tokens : metric === "cost" ? prefs.budget?.cost : 0;

  return (
    <Card className="gap-0 py-0">
      <CardContent className="flex flex-col gap-0.5 px-3.5 py-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="font-medium text-foreground/80">{w[win]}</span>
          <span className="tabular-nums">{span}</span>
        </div>
        <div className="flex items-baseline gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-2xl leading-8 font-semibold tracking-tight tabular-nums">
                {F(metricOf(t, metric))}
                {metric === "cost" && t.unpriced ? "*" : ""}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {isTokenMetric(metric) ? `${full(metricOf(t, metric))} Token · ${metric === "total" ? w.m_total_hint : w.m_io_hint}` : metric === "cost" && t.unpriced ? w.unpriced(t.unpriced) : full(metricOf(t, metric))}
            </TooltipContent>
          </Tooltip>
          {d && (
            <Badge
              variant="secondary"
              title={`${vs}: ${F(metricOf(prev, metric))}`}
              className={cn("tabular-nums", d.kind === "up" && "bg-up/15 text-up", d.kind === "down" && "bg-down/15 text-down", d.kind === "new" && "bg-primary/15 text-primary")}
            >
              {deltaText(d, w)}
            </Badge>
          )}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {vs} {F(metricOf(prev, metric))}
        </div>

        {/* what the total is made of */}
        <div className="mt-1.5">
          <PartsBar
            parts={[
              { id: "cacheRead", name: w.cacheRead, value: t.cacheRead, color: PART_COLORS.cacheRead },
              { id: "input", name: w.input, value: t.input, color: PART_COLORS.input },
              { id: "output", name: w.output, value: t.output, color: PART_COLORS.output },
              { id: "cacheWrite", name: w.cacheWrite, value: t.cacheWrite, color: PART_COLORS.cacheWrite },
            ]}
            format={(v) => compact(v, f)}
            height={6}
          />
          <div className="mt-1 grid grid-cols-2 gap-x-3 text-[11px]">
            <Part color={PART_COLORS.input} name={w.input} value={compact(t.input, f)} />
            <Part color={PART_COLORS.output} name={w.output} value={compact(t.output, f)} />
            <Part color={PART_COLORS.cacheRead} name={w.cacheRead} value={compact(t.cacheRead, f)} />
            <Part color={PART_COLORS.cacheWrite} name={w.cacheWrite} value={compact(t.cacheWrite, f)} />
          </div>
        </div>

        <div className="mt-1 text-[11px] text-muted-foreground">
          {w.calls(t.calls)} · {money(t.cost, f)}
          {hit != null && ` · ${w.cacheHit} ${pct(hit, 0)}`}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {w.keys(keys)} · {w.models(models)}
          {t.errors ? ` · ${w.errors(t.errors)}` : ""}
        </div>

        <Spark values={spark} color="var(--primary)" className="mt-1.5 w-full" height={26} />

        {fc && fc.value > 0 && (
          <div className="mt-1 text-[11px]">
            {w.forecast} <b className="font-semibold">{F(fc.value)}</b>
            {fc.thin && <span className="text-muted-foreground">（{w.forecastThin}）</span>}
          </div>
        )}
        {fc && budget && budget > 0 ? (
          <div className="mt-1.5">
            <div className="relative">
              <Progress value={Math.min(100, (fc.sofar / budget) * 100)} className={cn("h-1.5", fc.value / budget > 1 && "[&>*]:bg-destructive", fc.value / budget > 0.85 && fc.value / budget <= 1 && "[&>*]:bg-up")} />
              <i className="absolute -top-1 h-3.5 w-0.5 bg-foreground/60" style={{ left: `${Math.min(100, (fc.value / budget) * 100)}%` }} />
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {w.budgetUsed} {pct(fc.sofar / budget, 0)} · {w.budgetPace} {pct(fc.value / budget, 0)} / {F(budget)}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Part({ color, name, value }: { color: string; name: string; value: string }) {
  return (
    <div className="flex items-center gap-1.5 truncate">
      <i className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: color }} />
      <span className="text-muted-foreground">{name}</span>
      <span className="ml-auto tabular-nums">{value}</span>
    </div>
  );
}
