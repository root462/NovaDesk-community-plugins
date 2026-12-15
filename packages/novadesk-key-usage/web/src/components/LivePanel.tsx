// Today as it happens, while live is on: today's tokens rolling up, the
// tokens a minute, the last hour by the minute and the calls coming in.
import { useEffect, useRef, useState } from "react";
import { Flame, Radio } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useCountUp } from "@/lib/anim";
import { useLive } from "@/lib/api";
import { useCtx } from "@/lib/context";
import { labelOf } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, money } from "@shared/format";
import { totalTokens } from "@shared/metrics";

export function LivePanel() {
  const { u, w, f, color } = useCtx();
  const live = useLive(true);
  const [now, setNow] = useState(Date.now());
  const seenAt = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const today = live ? totalTokens(live.today) : 0;
  const rolled = useCountUp(today, 900);
  const calls = useCountUp(live?.today.calls ?? 0, 900);
  const cost = useCountUp(live?.today.cost ?? 0, 900);
  const rate = useCountUp(live?.perMinute ?? 0, 900);

  // a call not seen before flashes in for 3 seconds; the first read only
  // fills the list
  useEffect(() => {
    if (!live) return;
    const first = !seenAt.current;
    seenAt.current ??= new Map();
    for (const c of live.recent) if (!seenAt.current.has(c.id)) seenAt.current.set(c.id, first ? 0 : Date.now());
  }, [live]);
  const isFresh = (id: string) => {
    const at = seenAt.current?.get(id);
    return at === undefined ? seenAt.current != null : now - at < 3000;
  };

  const bars = live?.minutes.tokens ?? new Array(60).fill(0);
  const max = Math.max(1, ...bars);
  const feed = (live?.recent ?? []).slice(0, 7);

  return (
    <Card className="gap-0 overflow-hidden border-primary/30 py-0 animate-in fade-in slide-in-from-top-1">
      <CardContent className="grid gap-4 p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.4fr)]">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            {w.live} · {w.liveToday}
          </div>
          <div className="mt-1 text-3xl font-bold tracking-tight tabular-nums">{compact(rolled, f)}</div>
          <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
            {w.calls(Math.round(calls))} · {money(cost, f)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <Flame className={cn("size-4 self-center", live?.perMinute ? "text-up" : "text-muted-foreground")} />
            <span className="text-xl font-semibold tabular-nums">{compact(rate, f)}</span>
            <span className="truncate text-[11px] text-muted-foreground">{w.livePerMin}</span>
          </div>
          <div className="mt-2 flex h-12 items-end gap-px" title={w.liveLastHour}>
            {bars.map((v, i) => (
              <i key={i} className={cn("block min-w-px flex-1 rounded-t-[1px] transition-[height] duration-500", i === bars.length - 1 ? "bg-up" : "bg-primary/70")} style={{ height: `${v ? Math.max(4, (v / max) * 100) : 2}%`, opacity: v ? 1 : 0.25 }} />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>-60m</span>
            <span>{w.liveLastHour}</span>
            <span>{w.now}</span>
          </div>
        </div>
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
            <Radio className="size-3.5" />
            {w.liveFeed}
          </div>
          {!feed.length ? (
            <div className="py-4 text-center text-xs text-muted-foreground">{live ? w.liveIdle : w.loading}</div>
          ) : (
            <ul className="grid gap-px text-[11.5px]">
              {feed.map((c) => (
                <li key={c.id} className={cn("flex items-center gap-2 rounded px-1.5 py-0.5", isFresh(c.id) && "flash")}>
                  <span className="w-[54px] shrink-0 text-muted-foreground tabular-nums">{w.ago(Math.max(0, Math.round((now - Date.parse(c.t)) / 1000)))}</span>
                  <i className="size-2 shrink-0 rounded-full" style={{ background: color("key", c.key) }} />
                  <span className="min-w-0 flex-1 truncate">{c.key === "none" ? w.noKey : c.keyName || c.key}</span>
                  <span className="hidden max-w-[38%] truncate font-mono text-muted-foreground sm:inline">{labelOf(u, "model", c.model, w)}</span>
                  <b className="w-[52px] shrink-0 text-right font-semibold tabular-nums">{compact(c.input + c.output + c.cacheRead + c.cacheWrite, f)}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
