// The range every panel but the three cards follows: quick presets, and a
// calendar for any two days (shadcn's Calendar in a Popover).
import { useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { enUS, zhCN } from "react-day-picker/locale";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCtx } from "@/lib/context";
import { rangeSpan } from "@/lib/model";
import { cn } from "@/lib/utils";
import type { RangePreset } from "@shared/types";

const QUICK: RangePreset[] = ["today", "7d", "14d", "30d", "90d", "all"];
const MORE: RangePreset[] = ["yesterday", "month", "lastMonth"];

// "2026-12-04" ⇄ a local Date at its midnight (the calendar's own days)
const toDate = (k: string) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const toKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function RangePicker() {
  const { u, w, prefs, setPrefs } = useCtx();
  const preset = prefs.range ?? "today";
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<DateRange | undefined>();
  const today = toDate(u.startDays.today);

  const onOpen = (o: boolean) => {
    if (o) setSel({ from: toDate(u.range.fromDay), to: toDate(u.range.toDay) });
    setOpen(o);
  };
  const apply = () => {
    if (!sel?.from) return;
    const from = toKey(sel.from);
    const to = toKey(sel.to ?? sel.from);
    setPrefs({ range: "custom", rangeFrom: from, rangeTo: to });
    setOpen(false);
  };
  const pick = (p: RangePreset) => {
    setPrefs({ range: p });
    setOpen(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ToggleGroup type="single" variant="outline" size="sm" value={QUICK.includes(preset) ? preset : ""} onValueChange={(v) => v && pick(v as RangePreset)}>
        {QUICK.map((p) => (
          <ToggleGroupItem key={p} value={p}>
            {w[`p_${p}` as const]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Popover open={open} onOpenChange={onOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className={cn("font-normal", !QUICK.includes(preset) && "border-primary/50 bg-primary/10 text-primary")}>
            <CalendarDays />
            <span className="tabular-nums">{rangeSpan(u)}</span>
            <ChevronDown className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto p-0">
          <div className="flex">
            <div className="flex flex-col gap-0.5 border-r p-1.5">
              {[...MORE, ...QUICK].map((p) => (
                <Button key={p} variant={preset === p ? "secondary" : "ghost"} size="sm" className="justify-start" onClick={() => pick(p)}>
                  {w[`p_${p}` as const]}
                </Button>
              ))}
            </div>
            <div>
              <Calendar
                mode="range"
                resetOnSelect
                numberOfMonths={2}
                defaultMonth={sel?.from ? new Date(sel.from.getFullYear(), sel.from.getMonth() - (sel.to && sel.to.getMonth() !== sel.from.getMonth() ? 0 : 1), 1) : today}
                selected={sel}
                onSelect={setSel}
                disabled={{ after: today }}
                locale={w.lang === "zh" ? zhCN : enUS}
                weekStartsOn={1}
              />
              <div className="flex items-center justify-between gap-3 border-t px-3 py-2">
                <span className="text-xs text-muted-foreground tabular-nums">
                  {sel?.from ? `${toKey(sel.from)} – ${toKey(sel.to ?? sel.from)}` : w.pickDays}
                </span>
                <Button size="sm" onClick={apply} disabled={!sel?.from}>
                  {w.apply}
                </Button>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
