// A line (or stacked area) chart in SVG: a hover crosshair with a tooltip,
// a legend that hides series, horizontal guides (a budget) and vertical
// markers (now, the month's start). Lines may break (null) and be dashed.
import { useMemo, useState, type PointerEvent } from "react";
import { Legend, Tip, ticks, useHidden, useWidth, type TipRow } from "./common";

export interface LineSeries {
  id: string;
  name: string;
  color: string;
  values: (number | null)[];
  dashed?: boolean;
  area?: boolean;
  total?: number;
}

export interface LineChartProps {
  labels: string[];
  ticks: { i: number; text: string }[];
  series: LineSeries[];
  guides?: { id: string; name: string; color: string; value: number }[];
  markers?: { i: number; text?: string }[];
  format: (v: number, axis?: boolean) => string;
  height?: number;
  stacked?: boolean; // areas on top of each other, a total in the tooltip
  totalName?: string;
  keepOrder?: boolean;
  empty?: string;
  resetKey: string;
}

const PAD = { l: 58, r: 14, t: 14, b: 26 };

export function LineChart(p: LineChartProps) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hidden, toggle] = useHidden(p.resetKey);
  const [hover, setHover] = useState<number | null>(null);
  const H = p.height ?? 240;
  const n = p.labels.length;
  const width = Math.max(300, W || 640);
  const iw = width - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;

  const shown = p.series.filter((s) => !hidden.has(s.id));
  const guides = (p.guides ?? []).filter((g) => !hidden.has(g.id));

  // stacked: each series sits on the ones before it
  const stacks = useMemo(() => {
    if (!p.stacked) return null;
    const base = new Array<number>(n).fill(0);
    return shown.map((s) => {
      const lo = base.slice();
      const hi = s.values.map((v, i) => (base[i] += v ?? 0));
      return { s, lo, hi };
    });
  }, [p.stacked, shown, n]);

  let max = 0;
  if (stacks) for (const st of stacks) for (const v of st.hi) max = Math.max(max, v);
  else for (const s of shown) for (const v of s.values) if (v != null && v > max) max = v;
  for (const g of guides) max = Math.max(max, g.value);
  const { top, values: grid } = ticks(max);

  const x = (i: number) => PAD.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => PAD.t + ih - (v / top) * ih;

  const path = (vals: (number | null)[]) => {
    const segs: [number, number][][] = [];
    let cur: [number, number][] | null = null;
    vals.forEach((v, i) => {
      if (v == null) return void (cur = null);
      if (!cur) segs.push((cur = []));
      cur.push([x(i), y(v)]);
    });
    return segs;
  };
  const d = (seg: [number, number][]) => seg.map((q, k) => `${k ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join("");

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const i = n <= 1 ? 0 : Math.round(((e.clientX - r.left - PAD.l) / iw) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  // x labels that don't run into each other
  const xt: { i: number; text: string }[] = [];
  let lastX = -Infinity;
  for (const tk of p.ticks) {
    if (x(tk.i) - lastX < 40) continue;
    lastX = x(tk.i);
    xt.push(tk);
  }

  let tip: TipRow[] = [];
  if (hover != null) {
    const rows = shown
      .map((s) => ({ s, v: s.values[hover] }))
      .filter((r): r is { s: LineSeries; v: number } => r.v != null);
    if (!p.keepOrder && !p.stacked) rows.sort((a, b) => b.v - a.v);
    tip = rows.map(({ s, v }) => ({ color: s.color, name: s.name, value: p.format(v), dashed: s.dashed }));
    if (p.stacked && rows.length > 1) {
      tip = tip.reverse();
      tip.push({ color: "transparent", name: p.totalName ?? "Total", value: p.format(rows.reduce((a, r) => a + r.v, 0)), strong: true });
    }
  }

  const legend = [
    ...p.series.map((s) => ({ id: s.id, name: s.name, color: s.color, dashed: s.dashed, value: s.total != null ? p.format(s.total) : undefined })),
    ...(p.guides ?? []).map((g) => ({ id: g.id, name: g.name, color: g.color, dashed: true, value: p.format(g.value) })),
  ];

  return (
    <div>
      <div ref={ref} className="relative">
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} className="block overflow-visible">
          {grid.map((v, k) => (
            <g key={k}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeDasharray={k ? "2 3" : undefined} />
              <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[10.5px] tabular-nums">
                {p.format(v, true)}
              </text>
            </g>
          ))}
          {xt.map((tk) => (
            <text key={tk.i} x={x(tk.i)} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[10.5px]">
              {tk.text}
            </text>
          ))}
          {(p.markers ?? []).map((m, k) => (
            <g key={k}>
              <line x1={x(m.i)} x2={x(m.i)} y1={PAD.t} y2={PAD.t + ih} className="stroke-muted-foreground/50" strokeDasharray="3 3" />
              {m.text && (
                <text x={x(m.i) + 4} y={PAD.t + 9} className="fill-muted-foreground text-[10.5px]">
                  {m.text}
                </text>
              )}
            </g>
          ))}
          {guides.map((g) => (
            <g key={g.id}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y(g.value)} y2={y(g.value)} stroke={g.color} strokeWidth={1.4} strokeDasharray="6 4" />
              <text x={width - PAD.r} y={y(g.value) - 5} textAnchor="end" fill={g.color} className="text-[10.5px]">
                {g.name} {p.format(g.value)}
              </text>
            </g>
          ))}

          {stacks
            ? stacks.map(({ s, lo, hi }) => {
                const top = hi.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
                const bottom = lo.map((v, i) => [x(i), y(v)] as const).reverse().map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`).join("");
                return (
                  <g key={s.id}>
                    <path d={`${top}${bottom}Z`} fill={s.color} opacity={0.5} />
                    <path d={top} fill="none" stroke={s.color} strokeWidth={1.5} />
                  </g>
                );
              })
            : shown.map((s) =>
                path(s.values).map((seg, k) => (
                  <g key={`${s.id}-${k}`}>
                    {s.area && seg.length > 1 && <path d={`${d(seg)}L${seg.at(-1)![0].toFixed(1)},${y(0)}L${seg[0][0].toFixed(1)},${y(0)}Z`} fill={s.color} opacity={0.12} />}
                    <path d={d(seg)} fill="none" stroke={s.color} strokeWidth={s.dashed ? 1.6 : 2} strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
                    {seg.length === 1 && <circle cx={seg[0][0]} cy={seg[0][1]} r={2.5} fill={s.color} />}
                  </g>
                )),
              )}

          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} className="stroke-muted-foreground" />
              {(stacks ? stacks.map(({ s, hi }) => ({ s, v: hi[hover] as number | null })) : shown.map((s) => ({ s, v: s.values[hover] })))
                .filter((r) => r.v != null)
                .map(({ s, v }) => (
                  <circle key={s.id} cx={x(hover)} cy={y(v as number)} r={3.5} fill={s.color} className="stroke-card" strokeWidth={2} />
                ))}
            </g>
          )}
          <rect x={PAD.l - 6} y={0} width={iw + 12} height={H} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
        </svg>
        {hover != null && <Tip x={x(hover)} y={PAD.t} width={width} title={p.labels[hover]} rows={tip} />}
        {!max && p.empty && <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">{p.empty}</div>}
      </div>
      <Legend items={legend} hidden={hidden} onToggle={toggle} />
    </div>
  );
}
