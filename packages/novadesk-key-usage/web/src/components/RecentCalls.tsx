import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCtx } from "@/lib/context";
import { rangeName, rowLabel } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, full, money } from "@shared/format";
import { totalTokens } from "@shared/metrics";

const ALL = "__all";

export function RecentCalls() {
  const { u, w, f, color } = useCtx();
  const [key, setKey] = useState(ALL);
  const list = u.range.recent.filter((c) => key === ALL || c.key === key);
  const zone = u.timeZone;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(u.now));
  const when = (iso: string) => {
    const d = new Date(iso);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(d);
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: day === today ? "2-digit" : undefined }).format(d);
    return day === today ? time : `${Number(day.slice(5, 7))}/${Number(day.slice(8))} ${time}`;
  };

  return (
    <Card className="gap-2">
      <CardHeader className="flex items-center gap-2">
        <CardTitle className="mr-auto">
          {w.recent}
          <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">· {rangeName(u, w)}</span>
        </CardTitle>
        {u.dimensions.key.length > 1 && (
          <CardAction>
            <Select value={key} onValueChange={setKey}>
              <SelectTrigger size="sm" className="w-[180px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{w.allKeys}</SelectItem>
                {u.dimensions.key.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {rowLabel(r, w).name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {/* a fixed height that scrolls at the card's edge, its header kept in view */}
        <div className="-mx-4 max-h-[420px] overflow-auto px-4 [&_[data-slot=table-container]]:overflow-visible">
          <Table className="table-fixed text-[11.5px]">
            <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
              <TableRow>
                <TableHead className="w-[92px]">{w.time}</TableHead>
                <TableHead>{w.key}</TableHead>
                <TableHead className="w-[28%]">{w.model}</TableHead>
                <TableHead className="hidden lg:table-cell">{w.upstream}</TableHead>
                <TableHead className="w-[84px] text-right">{w.tokens}</TableHead>
                <TableHead className="w-[70px] text-right">{w.cost}</TableHead>
                <TableHead className="w-[72px]">{w.status}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((c, i) => {
                const tot = totalTokens(c);
                return (
                  <TableRow key={`${c.t}-${i}`}>
                    <TableCell className="tabular-nums">{when(c.t)}</TableCell>
                    <TableCell>
                      <span className="flex min-w-0 items-center gap-1.5" title={c.key === "none" ? w.noKey : c.key}>
                        <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: color("key", c.key) }} />
                        <span className="truncate">{c.key === "none" ? "—" : c.keyName || c.key}</span>
                      </span>
                    </TableCell>
                    <TableCell className="truncate font-mono" title={c.model}>
                      {c.model.includes("/") ? c.model.slice(c.model.indexOf("/") + 1) : c.model}
                    </TableCell>
                    <TableCell className="hidden truncate text-muted-foreground lg:table-cell" title={c.upstreamName}>
                      {c.upstreamName}
                    </TableCell>
                    <TableCell
                      className="text-right tabular-nums"
                      title={`${w.m_total} ${full(tot)}\n${w.input} ${full(c.input)} · ${w.output} ${full(c.output)}\n${w.cacheRead} ${full(c.cacheRead)} · ${w.cacheWrite} ${full(c.cacheWrite)}`}
                    >
                      {compact(tot, f)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.cost == null ? "—" : money(c.cost, f)}</TableCell>
                    <TableCell>
                      <Badge
                        variant="secondary"
                        className={cn("h-5 px-1.5 text-[10.5px]", c.failed ? "bg-destructive/15 text-destructive" : c.handedOn ? "bg-up/15 text-up" : "bg-down/15 text-down")}
                      >
                        {c.failed ? w.fail : c.handedOn ? w.handed : w.ok}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {!list.length && <p className="py-6 text-center text-xs text-muted-foreground">{w.noData}</p>}
      </CardContent>
    </Card>
  );
}
