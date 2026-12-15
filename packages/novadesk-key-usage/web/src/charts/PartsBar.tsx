import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface Part {
  id: string;
  name: string;
  value: number;
  color: string;
}

// One bar split into the parts a total is made of (input, output, cache
// read, cache write), each with its share: what a single number hides.
export function PartsBar({ parts, format, height = 10 }: { parts: Part[]; format: (v: number) => string; height?: number }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="flex w-full overflow-hidden rounded-full bg-muted" style={{ height }}>
      {total > 0 &&
        parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <Tooltip key={p.id}>
              <TooltipTrigger asChild>
                <i className="block h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.value / total) * 100}%`, minWidth: 2, background: p.color }} />
              </TooltipTrigger>
              <TooltipContent>
                {p.name}: {format(p.value)} · {((p.value / total) * 100).toFixed(1)}%
              </TooltipContent>
            </Tooltip>
          ))}
    </div>
  );
}
