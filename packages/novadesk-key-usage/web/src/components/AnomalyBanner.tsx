// What needs a look, at the top of the page until dismissed: a key or model
// far busier today than it usually is by now, a key near or over its
// month's budget, a key at or past its last day, an upstream failing many
// of today's calls.
import { useState } from "react";
import { CalendarClock, CircleX, TrendingUp, Wallet, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCtx } from "@/lib/context";
import { rowLabel } from "@/lib/model";
import { budgetAlerts, expiryAlerts, upstreamAlerts, type Alert } from "@/lib/tools";
import { cn } from "@/lib/utils";
import { compact } from "@shared/format";

export function AnomalyBanner() {
  const { u, w, f, prefs, options } = useCtx();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const anomalies: Alert[] = (u.anomalies ?? []).map((a) => {
    const name = rowLabel(a, w).name;
    const ratio = a.usual ? `${(a.today / a.usual).toFixed(a.today / a.usual >= 10 ? 0 : 1)}×` : "";
    return { id: `${a.dim}:${a.id}`, kind: "anomaly", level: "warn", tag: a.dim === "key" ? w.key : w.model, text: a.usual ? w.anomaly(name, compact(a.today, f), ratio) : w.anomalyNew(name, compact(a.today, f)) };
  });
  const list = [...expiryAlerts(u, prefs, w, options.key), ...budgetAlerts(u, prefs, w), ...upstreamAlerts(u, w), ...anomalies].filter((a) => !gone.has(a.id));
  if (!list.length) return null;
  return (
    <div className="grid gap-1.5">
      {list.map((a) => {
        const Icon = a.kind === "expiry" ? CalendarClock : a.kind === "budget" ? Wallet : a.kind === "errors" ? CircleX : TrendingUp;
        const bad = a.level === "bad";
        return (
          <div
            key={a.id}
            className={cn("flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs animate-in fade-in slide-in-from-top-1", bad ? "border-destructive/30 bg-destructive/10" : "border-up/30 bg-up/10")}
          >
            <Icon className={cn("size-3.5 shrink-0", bad ? "text-destructive" : "text-up")} />
            <Badge variant="outline" className={cn("shrink-0", bad ? "border-destructive/40 text-destructive" : "border-up/40 text-up")}>
              {a.tag}
            </Badge>
            <span className="min-w-0 flex-1 truncate">{a.text}</span>
            <Button variant="ghost" size="icon-sm" className="size-6" onClick={() => setGone(new Set([...gone, a.id]))} aria-label={w.dismiss} title={w.dismiss}>
              <X />
            </Button>
          </div>
        );
      })}
    </div>
  );
}
