import { useState } from "react";
import { cn } from "@/lib/utils";

export interface Slice {
  id: string;
  name: string;
  sub?: string;
  value: number;
  color: string;
}

// A donut with its total in the middle and a list beside it; hovering a
// slice or a row lifts both.
export function Donut({ items, format, center, empty }: { items: Slice[]; format: (v: number) => string; center: string; empty: string }) {
  const [on, setOn] = useState<string | null>(null);
  const live = items.filter((s) => s.value > 0);
  const total = live.reduce((a, b) => a + b.value, 0);
  const size = 160;
  const r = 60;
  const w = 20;
  const c = size / 2;
  let a0 = -Math.PI / 2;
  const focus = on ? live.find((s) => s.id === on) : null;

  return (
    <div className="flex min-h-[176px] items-center gap-5">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle cx={c} cy={c} r={r} fill="none" strokeWidth={w} className="stroke-muted" />
        {live.map((s) => {
          const frac = s.value / total;
          const a1 = a0 + frac * 2 * Math.PI;
          const gap = live.length > 1 ? Math.min(0.02, (a1 - a0) / 4) : 0;
          const b0 = a0 + gap;
          const b1 = a1 - gap;
          a0 = a1;
          const dim = on && on !== s.id ? 0.35 : 1;
          const width = on === s.id ? w + 4 : w;
          if (frac > 0.9999) return <circle key={s.id} cx={c} cy={c} r={r} fill="none" stroke={s.color} strokeWidth={width} opacity={dim} />;
          const p0 = [c + r * Math.cos(b0), c + r * Math.sin(b0)];
          const p1 = [c + r * Math.cos(b1), c + r * Math.sin(b1)];
          return (
            <path
              key={s.id}
              d={`M${p0[0].toFixed(2)},${p0[1].toFixed(2)}A${r},${r} 0 ${b1 - b0 > Math.PI ? 1 : 0} 1 ${p1[0].toFixed(2)},${p1[1].toFixed(2)}`}
              fill="none"
              stroke={s.color}
              strokeWidth={width}
              opacity={dim}
              onPointerEnter={() => setOn(s.id)}
              onPointerLeave={() => setOn(null)}
              className="cursor-default transition-[opacity,stroke-width]"
            />
          );
        })}
        <text x={c} y={c + 2} textAnchor="middle" className="fill-foreground text-[17px] font-semibold tabular-nums">
          {focus ? format(focus.value) : total ? format(total) : "—"}
        </text>
        <text x={c} y={c + 20} textAnchor="middle" className="fill-muted-foreground text-[10.5px]">
          {focus ? `${((focus.value / total) * 100).toFixed(1)}%` : center}
        </text>
      </svg>
      <div className="grid min-w-0 flex-1 gap-1">
        {!live.length && <div className="text-sm text-muted-foreground">{empty}</div>}
        {live.map((s) => (
          <div
            key={s.id}
            onPointerEnter={() => setOn(s.id)}
            onPointerLeave={() => setOn(null)}
            className={cn("grid grid-cols-[10px_minmax(0,1fr)_auto_auto] items-center gap-2 rounded px-1 text-xs", on === s.id && "bg-accent")}
          >
            <i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />
            <span className="truncate" title={s.sub ? `${s.name}\n${s.sub}` : s.name}>
              {s.name}
            </span>
            <span className="text-muted-foreground tabular-nums">{((s.value / total) * 100).toFixed(1)}%</span>
            <span className="min-w-[56px] text-right tabular-nums">{format(s.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
