// "Only": narrows the whole page to one gateway key and/or one model. Not
// kept: every visit shows everything.
import { Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCtx } from "@/lib/context";
import { rowLabel } from "@/lib/model";
import { cn } from "@/lib/utils";

const ALL = "__all";

export function FilterPicker() {
  const { w, filter, setFilter, options } = useCtx();
  const keyRow = options.key.find((r) => r.id === filter.key);
  const models = keyRow ? (keyRow.children ?? []) : options.model;
  const on = Boolean(filter.key || filter.model);
  const pickKey = (v: string) => {
    const key = v === ALL ? undefined : v;
    const row = options.key.find((r) => r.id === key);
    const keep = filter.model && (row ? row.children ?? [] : options.model).some((m) => m.id === filter.model);
    setFilter({ key, model: keep ? filter.model : undefined });
  };
  return (
    <div className={cn("flex items-center gap-1 rounded-md", on && "bg-primary/10 p-0.5 ring-1 ring-primary/40")}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={cn("flex items-center gap-1 px-1 text-xs", on ? "font-semibold text-primary" : "text-muted-foreground")}>
            <Filter className="size-3.5" />
            {w.only}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{w.filterNote}</TooltipContent>
      </Tooltip>
      <Select value={filter.key ?? ALL} onValueChange={pickKey}>
        <SelectTrigger size="sm" className="w-[130px] bg-background" aria-label={w.key}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{w.allKeys}</SelectItem>
          {options.key.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {rowLabel(r, w).name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={filter.model ?? ALL} onValueChange={(v) => setFilter({ ...filter, model: v === ALL ? undefined : v })}>
        <SelectTrigger size="sm" className="w-[140px] bg-background" aria-label={w.model}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{w.allModels}</SelectItem>
          {models.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {on && (
        <Button variant="ghost" size="sm" className="h-[26px] px-1.5 text-primary" onClick={() => setFilter({})}>
          <X />
          {w.clearFilter}
        </Button>
      )}
    </div>
  );
}
