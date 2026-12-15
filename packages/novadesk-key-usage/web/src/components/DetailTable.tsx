// The table: every gateway key (or model, upstream account, agent) with
// today, the last 7 days, this month and the picked range side by side; the
// range's column says how it moved against the span before. Rows expand
// into their second level.
import { Fragment, useState } from "react";
import { ArrowDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Spark } from "@/charts/Spark";
import { useCtx } from "@/lib/context";
import { delta, deltaText, filterRows, liveRows, prevName, rangeName, rowLabel, sortRows, sparkValues } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, full, money } from "@shared/format";
import { metricOf, totalTokens } from "@shared/metrics";
import { DIMS, WINDOWS, type Dim, type RangePreset, type Row, type Totals, type WinKey } from "@shared/types";

// a fixed window the picked range already is (today, 7 days, this month)
// is not shown twice
const SAME: Partial<Record<RangePreset, WinKey>> = { today: "today", "7d": "week", month: "month" };

export function DetailTable() {
  const { u, w, metric, prefs, setPrefs, color } = useCtx();
  const dim: Dim = prefs.dim ?? "key";
  const COLS: WinKey[] = ["range", ...WINDOWS.filter((c) => c !== SAME[u.range.preset])];
  const sortWin: WinKey = COLS.includes(prefs.sortWin ?? "range") ? (prefs.sortWin ?? "range") : "range";
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  const rows = sortRows(filterRows(liveRows(u.dimensions[dim]), q), metric, sortWin);
  const max = Object.fromEntries(COLS.map((c) => [c, Math.max(0, ...rows.map((r) => metricOf(r.windows[c], metric)))])) as Record<WinKey, number>;
  const tabs: Record<Dim, string> = { key: w.byKey, model: w.byModel, upstream: w.byUpstream, agent: w.byAgent };
  const head = (c: WinKey) => (c === "range" ? rangeName(u, w) : w[c]);

  const toggle = (id: string) => {
    const next = new Set(all ? rows.map((r) => r.id) : open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAll(false);
    setOpen(next);
  };

  return (
    <Card className="gap-2">
      <CardHeader className="flex flex-wrap items-center gap-2">
        <Tabs
          value={dim}
          onValueChange={(v) => {
            setOpen(new Set());
            setAll(false);
            setPrefs({ dim: v as Dim });
          }}
          className="mr-auto"
        >
          <TabsList>
            {DIMS.map((d) => (
              <TabsTrigger key={d} value={d}>
                {tabs[d]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Input id="detail-filter" value={q} onChange={(e) => setQ(e.target.value)} placeholder={w.search} className="w-40" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setAll(!all);
            setOpen(new Set());
          }}
        >
          {all ? w.collapse : w.expand}
        </Button>
      </CardHeader>
      <CardContent>
        {dim === "key" && <p className="mb-1.5 text-[11px] text-muted-foreground">{w.keyNote}</p>}
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[26%]">{w.name}</TableHead>
              {COLS.map((c) => (
                <TableHead key={c} className={cn(c === "range" && "bg-primary/5")}>
                  <button type="button" onClick={() => setPrefs({ sortWin: c })} className={cn("inline-flex max-w-full items-center gap-1 truncate", sortWin === c && "font-semibold text-foreground")}>
                    <span className="truncate">{head(c)}</span>
                    {sortWin === c && <ArrowDown className="size-3 shrink-0" />}
                  </button>
                </TableHead>
              ))}
              <TableHead className="hidden w-[92px] md:table-cell">{w.last14}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const isOpen = all || open.has(r.id) || Boolean(r.forcedOpen);
              const kids = sortRows(liveRows(r.children ?? []), metric, sortWin);
              const kmax = Object.fromEntries(COLS.map((c) => [c, Math.max(0, ...kids.map((k) => metricOf(k.windows[c], metric)))])) as Record<WinKey, number>;
              const l = rowLabel(r, w);
              return (
                <Fragment key={r.id}>
                  <TableRow className="cursor-pointer" onClick={() => kids.length && toggle(r.id)}>
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90", !kids.length && "invisible")} />
                        <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: color(dim, r.id) }} />
                        <div className="min-w-0" title={`${l.name}${l.sub ? `\n${l.sub}` : ""}`}>
                          <div className="truncate text-[13px]">{l.name}</div>
                          {l.sub && <div className="truncate text-[10.5px] text-muted-foreground">{l.sub}</div>}
                        </div>
                        {kids.length > 0 && (
                          <Badge variant="outline" className="h-4 px-1 text-[10px]">
                            {kids.length}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    {COLS.map((c) => (
                      <TableCell key={c} className={cn(c === "range" && "bg-primary/5")}>
                        <Cell t={r.windows[c]} max={max[c]} prev={c === "range" && u.range.prev ? r.prev : undefined} />
                      </TableCell>
                    ))}
                    <TableCell className="hidden md:table-cell">
                      <Spark values={sparkValues(u, dim, r.id, metric)} color={color(dim, r.id)} className="w-full" height={22} />
                    </TableCell>
                  </TableRow>
                  {isOpen &&
                    kids.map((k) => {
                      const kl = rowLabel(k as Row, w);
                      return (
                        <TableRow key={`${r.id}/${k.id}`} className="bg-muted/40 hover:bg-muted/60">
                          <TableCell className="pl-8">
                            <div className="min-w-0" title={`${kl.name}${kl.sub ? `\n${kl.sub}` : ""}`}>
                              <div className="truncate font-mono text-[11.5px]">{kl.name}</div>
                              {kl.sub && <div className="truncate text-[10.5px] text-muted-foreground">{kl.sub}</div>}
                            </div>
                          </TableCell>
                          {COLS.map((c) => (
                            <TableCell key={c} className={cn(c === "range" && "bg-primary/5")}>
                              <Cell t={k.windows[c]} max={kmax[c]} small prev={c === "range" && u.range.prev ? k.prev : undefined} />
                            </TableCell>
                          ))}
                          <TableCell className="hidden md:table-cell" />
                        </TableRow>
                      );
                    })}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
        {!rows.length && <p className="py-6 text-center text-xs text-muted-foreground">{u.dimensions[dim].length ? w.noMatch : w.empty}</p>}
      </CardContent>
    </Card>
  );
}

function Cell({ t, max, small, prev }: { t: Totals; max: number; small?: boolean; prev?: Totals }) {
  const { u, w, f, metric, F } = useCtx();
  const v = metricOf(t, metric);
  const d = prev ? delta(v, metricOf(prev, metric)) : null;
  if (!v && !t.calls) return <span className="text-muted-foreground">—</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="min-w-0">
          <div className={cn("flex items-baseline gap-1 tabular-nums", small ? "text-[11.5px]" : "text-[13px] font-medium")}>
            <span>{F(v)}</span>
            {d && d.kind !== "flat" && <span className={cn("text-[10px] font-normal", d.kind === "up" ? "text-up" : d.kind === "down" ? "text-down" : "text-primary")}>{deltaText(d, w)}</span>}
          </div>
          {!small && (
            <div className="truncate text-[10.5px] text-muted-foreground tabular-nums">
              {metric === "calls" ? `${compact(totalTokens(t), f)} · ${money(t.cost, f)}` : metric === "cost" ? `${compact(totalTokens(t), f)} · ${w.calls(t.calls)}` : `${w.calls(t.calls)} · ${money(t.cost, f)}`}
            </div>
          )}
          <div className="mt-0.5 h-[3px] overflow-hidden rounded-full bg-primary/15">
            <i className="block h-full rounded-full bg-primary" style={{ width: `${v && max ? Math.max(2, (v / max) * 100) : 0}%` }} />
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent className="grid gap-0.5 text-xs tabular-nums">
        <div className="font-medium">
          {w.m_total}: {full(totalTokens(t))}
        </div>
        <div>
          {w.input} {full(t.input)} · {w.output} {full(t.output)}
        </div>
        <div>
          {w.cacheRead} {full(t.cacheRead)} · {w.cacheWrite} {full(t.cacheWrite)}
        </div>
        <div>
          {w.calls(t.calls)}
          {t.errors ? ` · ${w.errors(t.errors)}` : ""} · {money(t.cost, f)}
          {t.unpriced ? ` (${w.unpriced(t.unpriced)})` : ""}
        </div>
        {prev && (
          <div className="text-muted-foreground">
            {prevName(u, w)}: {F(metricOf(prev, metric))}
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
