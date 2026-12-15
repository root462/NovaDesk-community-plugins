import { useState } from "react";

// Weekday × hour, Monday first. values[weekday * 24 + hour], weekday 0 = Sunday.
export function Heatmap({ values, days, format, label }: { values: number[]; days: string[]; format: (v: number) => string; label: (row: number, hour: number) => string }) {
  const [on, setOn] = useState<{ row: number; h: number } | null>(null);
  const max = Math.max(0, ...values);
  const v = (row: number, h: number) => values[((row + 1) % 7) * 24 + h] || 0;
  return (
    <div>
      <div className="grid grid-cols-[36px_repeat(24,minmax(0,1fr))] items-center gap-[3px]">
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="text-[10px] text-muted-foreground">
            {h % 3 === 0 ? h : ""}
          </div>
        ))}
        {days.map((d, row) => (
          <Row key={d} name={d}>
            {Array.from({ length: 24 }, (_, h) => {
              const x = v(row, h);
              return (
                <div
                  key={h}
                  onPointerEnter={() => setOn({ row, h })}
                  onPointerLeave={() => setOn(null)}
                  className="aspect-square max-h-[22px] overflow-hidden rounded-[4px] bg-muted outline-offset-1 hover:outline hover:outline-1 hover:outline-foreground"
                >
                  <i className="block h-full w-full bg-primary" style={{ opacity: x > 0 && max > 0 ? 0.12 + 0.88 * Math.sqrt(x / max) : 0 }} />
                </div>
              );
            })}
          </Row>
        ))}
      </div>
      <div className="mt-2 flex h-5 items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{on ? `${label(on.row, on.h)} · ${format(v(on.row, on.h))}` : ""}</span>
        <span className="flex shrink-0 items-center gap-1">
          {[0.12, 0.35, 0.6, 1].map((o) => (
            <i key={o} className="h-2.5 w-2.5 rounded-[3px] bg-primary" style={{ opacity: o }} />
          ))}
        </span>
      </div>
    </div>
  );
}

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <div className="text-[11px] text-muted-foreground">{name}</div>
      {children}
    </>
  );
}
