// The recap: the picked range told as a few story pages — the total, the
// favourite model, the busiest day, the latest night, the dearest call and
// a persona — ending on a share card.
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Crown, Flame, Moon, PartyPopper, Sparkles, Sunrise, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useCountUp } from "@/lib/anim";
import { useCtx } from "@/lib/context";
import { badges, busiestDay, busiestHour, forScale, persona, topModelShare } from "@/lib/fun";
import { labelOf, rangeName } from "@/lib/model";
import { cn } from "@/lib/utils";
import { compact, money, pct } from "@shared/format";
import { cacheHitRate, totalTokens } from "@shared/metrics";
import type { RecentCall } from "@shared/types";
import { md } from "@shared/zone";

const BG = [
  "from-indigo-600 to-violet-800",
  "from-fuchsia-600 to-pink-700",
  "from-amber-500 to-orange-700",
  "from-slate-800 to-indigo-950",
  "from-emerald-600 to-teal-800",
  "from-sky-600 to-indigo-800",
  "from-violet-700 to-fuchsia-800",
];
const PAGE_MS = 6500;

function Big({ value, fmt }: { value: number; fmt: (v: number) => string }) {
  const v = useCountUp(value, 1200);
  return <div className="text-6xl font-black tracking-tight tabular-nums">{fmt(v)}</div>;
}

export function Wrapped({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { u, w, f, year, openPrint } = useCtx();
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);

  const t = u.totals.range;
  const tokens = totalTokens(t);
  const h = u.range.highlights;
  const zone = u.timeZone;
  const hhmm = (c: RecentCall) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(c.t));
  const day = (c: RecentCall) => md(new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(c.t)));
  const model = (c: RecentCall) => labelOf(u, "model", c.model, w);
  const fav = topModelShare(u);
  const top3 = u.dimensions.model
    .map((r) => ({ name: r.label, v: totalTokens(r.windows.range) }))
    .filter((m) => m.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);
  const busy = busiestDay(u);
  const hour = busiestHour(u);
  const p = persona(u);
  const [pName, pDesc] = w.persona[p] ?? ["", ""];
  const earned = year ? badges(year.stats, w, f) : null;
  const scale = forScale(t, f, w)[0]?.text ?? "";
  const hourText = hour == null ? "" : `${String(hour).padStart(2, "0")}:00–${String(hour).padStart(2, "0")}:59`;

  const pages: { key: string; body: React.ReactNode }[] = [];
  if (!t.calls && !tokens) {
    pages.push({ key: "empty", body: <Center icon={Sparkles} title={w.wrapTitle(rangeName(u, w))} sub={w.wrapEmpty} /> });
  } else {
    pages.push({
      key: "total",
      body: (
        <div className="grid gap-3">
          <Kicker>{w.wrapTitle(rangeName(u, w))}</Kicker>
          <div className="text-sm opacity-80">{w.wrapTotal}</div>
          <Big value={tokens} fmt={(v) => compact(v, f)} />
          <div className="text-lg font-semibold">Token</div>
          {scale && <div className="text-sm opacity-85">{scale}</div>}
          <div className="text-xs opacity-70">{u.range.fromDay === u.range.toDay ? u.range.fromDay : `${u.range.fromDay} – ${u.range.toDay}`}</div>
        </div>
      ),
    });
    if (fav)
      pages.push({
        key: "fav",
        body: (
          <div className="grid gap-3">
            <Kicker icon={Crown}>{w.wrapFav}</Kicker>
            <div className="font-mono text-4xl font-black break-all">{fav.name}</div>
            <div className="text-sm opacity-85">{w.wrapFavShare(pct(fav.share, 0))}</div>
            <div className="mt-2 grid gap-2">
              {top3.map((m, i) => (
                <div key={m.name} className="grid gap-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-mono">
                      {i + 1}. {m.name}
                    </span>
                    <span className="tabular-nums opacity-80">{compact(m.v, f)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/20">
                    <i className="block h-full rounded-full bg-white transition-[width] duration-1000" style={{ width: `${(m.v / top3[0].v) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ),
      });
    if (busy && u.range.days > 1)
      pages.push({
        key: "busy",
        body: (
          <div className="grid gap-3">
            <Kicker icon={Flame}>{w.wrapBusy}</Kicker>
            <div className="text-5xl font-black tabular-nums">{md(busy.day)}</div>
            <div className="text-2xl font-bold tabular-nums">{compact(busy.tokens, f)} Token</div>
            <div className="text-sm opacity-85">
              {w.calls(busy.calls)} · {money(busy.cost, f)}
              {busy.top ? ` · ${busy.top}` : ""}
            </div>
            {hourText && <div className="text-sm opacity-85">{w.wrapBusyHour(hourText)}</div>}
            {h.streak > 1 && <div className="text-sm opacity-85">{w.wrapStreak(h.streak)}</div>}
          </div>
        ),
      });
    if (h.latest)
      pages.push({
        key: "night",
        body: (
          <div className="grid gap-3">
            <Kicker icon={Moon}>{w.wrapNight}</Kicker>
            <div className="text-6xl font-black tabular-nums">{hhmm(h.latest)}</div>
            <div className="text-sm opacity-85">
              {u.range.days > 1 ? `${day(h.latest)} · ` : ""}
              {w.wrapNightSub(hhmm(h.latest), model(h.latest))}
            </div>
            {h.earliest && h.earliest.t !== h.latest.t && (
              <div className="mt-3 rounded-xl bg-white/10 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold opacity-80">
                  <Sunrise className="size-3.5" />
                  {w.wrapEarly}
                </div>
                <div className="text-sm">{w.wrapEarlySub(hhmm(h.earliest), model(h.earliest))}</div>
              </div>
            )}
          </div>
        ),
      });
    if (h.topCost[0])
      pages.push({
        key: "dear",
        body: (
          <div className="grid gap-3">
            <Kicker icon={Wallet}>{w.wrapDear}</Kicker>
            <div className="text-6xl font-black tabular-nums">{money(h.topCost[0].cost ?? 0, f)}</div>
            <div className="text-sm opacity-85">{w.wrapDearSub(compact(h.topCost[0].input + h.topCost[0].output + h.topCost[0].cacheRead + h.topCost[0].cacheWrite, f), model(h.topCost[0]))}</div>
            <div className="text-xs opacity-70">
              {day(h.topCost[0])} {hhmm(h.topCost[0])} · {h.topCost[0].key === "none" ? w.noKey : h.topCost[0].keyName}
            </div>
          </div>
        ),
      });
    pages.push({
      key: "persona",
      body: (
        <div className="grid gap-3">
          <Kicker icon={Sparkles}>{w.wrapPersona}</Kicker>
          <div className="text-5xl font-black">{pName}</div>
          <div className="text-base opacity-90">{pDesc}</div>
        </div>
      ),
    });
    pages.push({
      key: "end",
      body: (
        <div className="grid gap-4">
          <Kicker icon={PartyPopper}>{w.wrapEnd}</Kicker>
          <div className="grid grid-cols-2 gap-2">
            {[
              [w.m_total, compact(tokens, f)],
              [w.m_calls, t.calls.toLocaleString("en-US")],
              [w.m_cost, money(t.cost, f)],
              [w.cacheHit, pct(cacheHitRate(t), 0)],
              [w.activeDays, `${h.activeDays}`],
              ...(earned ? [[w.badges, w.badgesGot(earned.filter((b) => b.got).length, earned.length)]] : []),
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-white/12 px-3 py-2">
                <div className="text-[11px] opacity-75">{k}</div>
                <div className="truncate text-lg font-bold tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          <Button
            variant="secondary"
            className="bg-white text-slate-900 hover:bg-white/90"
            onClick={(e) => {
              e.stopPropagation();
              onOpenChange(false);
              openPrint("card");
            }}
          >
            <Sparkles />
            {w.wrapShare}
          </Button>
        </div>
      ),
    });
  }

  const n = pages.length;
  const go = (i: number) => setAt(Math.max(0, Math.min(n - 1, i)));
  useEffect(() => {
    if (open) setAt(0);
  }, [open]);
  useEffect(() => {
    if (!open || paused || at >= n - 1) return;
    const id = setTimeout(() => setAt((x) => Math.min(n - 1, x + 1)), PAGE_MS);
    return () => clearTimeout(id);
  }, [open, at, paused, n]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setAt((x) => Math.min(n - 1, x + 1));
      if (e.key === "ArrowLeft") setAt((x) => Math.max(0, x - 1));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [open, n]);

  const page = pages[Math.min(at, n - 1)];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="overflow-hidden border-0 p-0 sm:max-w-[400px]" onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)}>
        <DialogTitle className="sr-only">{w.wrapTitle(rangeName(u, w))}</DialogTitle>
        <DialogDescription className="sr-only">{w.wrapped}</DialogDescription>
        <div className={cn("relative flex h-[560px] max-h-[86vh] flex-col bg-linear-to-br p-6 text-white transition-colors duration-700", BG[at % BG.length])}>
          {/* soft light in a corner */}
          <div className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-white/15 blur-3xl" />
          <div className="relative flex gap-1">
            {pages.map((pg, i) => (
              <button key={pg.key} type="button" onClick={() => go(i)} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25" aria-label={`${i + 1}`}>
                <i
                  key={`${pg.key}-${at}-${paused}`}
                  className={cn("block h-full bg-white", i < at && "w-full", i > at && "w-0")}
                  style={i === at ? { width: at === n - 1 ? "100%" : "0%", animation: paused || at === n - 1 ? undefined : `grow ${PAGE_MS}ms linear forwards` } : undefined}
                />
              </button>
            ))}
          </div>
          <div className="relative mt-3 flex items-center justify-between text-[11px] opacity-80">
            <span>novadesk · {w.title}</span>
            <DialogClose className="rounded-full p-1 hover:bg-white/15" aria-label={w.close}>
              <X className="size-4" />
            </DialogClose>
          </div>
          <div key={page.key} className="relative flex flex-1 flex-col justify-center animate-in fade-in slide-in-from-right-4 duration-500">
            {page.body}
          </div>
          <div className="relative flex items-center justify-between">
            <Button variant="ghost" size="sm" className="text-white hover:bg-white/15 hover:text-white" onClick={() => go(at - 1)} disabled={at === 0}>
              <ChevronLeft />
              {w.wrapPrev}
            </Button>
            <span className="text-xs tabular-nums opacity-70">
              {at + 1} / {n}
            </span>
            <Button variant="ghost" size="sm" className="text-white hover:bg-white/15 hover:text-white" onClick={() => go(at + 1)} disabled={at === n - 1}>
              {w.wrapNext}
              <ChevronRight />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Kicker({ children, icon: Icon }: { children: React.ReactNode; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide uppercase opacity-85">
      {Icon && <Icon className="size-4" />}
      {children}
    </div>
  );
}

function Center({ icon: Icon, title, sub }: { icon: React.ComponentType<{ className?: string }>; title: string; sub: string }) {
  return (
    <div className="grid justify-items-center gap-3 text-center">
      <Icon className="size-10 opacity-80" />
      <div className="text-2xl font-bold">{title}</div>
      <div className="text-sm opacity-80">{sub}</div>
    </div>
  );
}
