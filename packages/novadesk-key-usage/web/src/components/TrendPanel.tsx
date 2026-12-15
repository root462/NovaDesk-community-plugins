import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { LineChart } from "@/charts/LineChart";
import { OTHER } from "@/charts/common";
import { PART_COLORS, useCtx } from "@/lib/context";
import { prevName, rangeSpan, trendModel, type SplitBy } from "@/lib/model";
import { isTokenMetric } from "@shared/metrics";

export function TrendPanel() {
  const { u, w, metric, prefs, setPrefs, F, color } = useCtx();
  let by: SplitBy = prefs.trendBy ?? "total";
  if (by === "parts" && !isTokenMetric(metric)) by = "total";
  const cum = prefs.trendCum ?? false;
  const m = trendModel(u, { by, metric, w, cumulative: cum, budget: prefs.budget });
  const unit = { hour: u.range.step === 1 ? w.gHour : w.gHours(u.range.step), day: w.gDay, week: w.gWeek }[u.range.granularity];

  const series = m.series.map((s) => ({
    ...s,
    color:
      s.role === "part"
        ? PART_COLORS[s.id as keyof typeof PART_COLORS]
        : by === "total" || by === "parts"
          ? s.role === "total"
            ? "var(--primary)"
            : s.role === "forecast"
              ? "var(--chart-3)"
              : "var(--chart-other)"
          : s.other
            ? OTHER
            : color(by, s.id),
    name: s.role === "prev" ? prevName(u, w) || w.prevSpan : s.name,
  }));

  return (
    <Card className="gap-2">
      <CardHeader className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <CardTitle>{w.trend}</CardTitle>
          <CardDescription className="mt-1 text-[11px] tabular-nums">
            {rangeSpan(u)} · {unit}
          </CardDescription>
        </div>
        <CardAction className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Switch id="cum" checked={cum} onCheckedChange={(v) => setPrefs({ trendCum: v })} className="scale-90" />
            <Label htmlFor="cum" className="text-muted-foreground">
              {w.cumulative}
            </Label>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">{w.splitBy}</span>
            <Select value={by} onValueChange={(v) => setPrefs({ trendBy: v as SplitBy })}>
              <SelectTrigger size="sm" className="w-[118px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="total">{w.total}</SelectItem>
                {isTokenMetric(metric) && <SelectItem value="parts">{w.byParts}</SelectItem>}
                <SelectItem value="key">{w.byKey}</SelectItem>
                <SelectItem value="model">{w.byModel}</SelectItem>
                <SelectItem value="upstream">{w.byUpstream}</SelectItem>
                <SelectItem value="agent">{w.byAgent}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        <LineChart
          {...m}
          series={series}
          guides={m.guides.map((g) => ({ ...g, color: "var(--destructive)" }))}
          format={F}
          height={230}
          totalName={w.total}
          empty={w.noData}
          resetKey={`${u.range.fromDay}|${u.range.toDay}|${by}|${metric}|${cum}`}
        />
      </CardContent>
    </Card>
  );
}
