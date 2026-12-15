// A small area line with no axes, for cards and table rows.
export function Spark({ values, color, className, height = 28 }: { values: number[]; color: string; className?: string; height?: number }) {
  const n = values.length;
  const max = Math.max(0, ...values);
  if (n < 2 || !max) {
    return (
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className} style={{ height }}>
        <line x1={0} x2={100} y1={29} y2={29} className="stroke-border" vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  const pts = values.map((v, i) => [(i / (n - 1)) * 100, 28 - (v / max) * 26] as const);
  const d = pts.map((q, k) => `${k ? "L" : "M"}${q[0].toFixed(2)},${q[1].toFixed(2)}`).join("");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className} style={{ height }}>
      <path d={`${d}L100,30L0,30Z`} fill={color} opacity={0.14} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
