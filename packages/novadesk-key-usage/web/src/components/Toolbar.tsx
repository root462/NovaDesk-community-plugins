import { useState } from "react";
import { ArrowLeftRight, Check, Download, FileStack, Keyboard, PartyPopper, Printer, RefreshCw, Send, Settings2, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { exportCSV } from "@/lib/api";
import { KINDS } from "@/print/kinds";
import { useCtx } from "@/lib/context";
import { cn } from "@/lib/utils";
import { compact, money, parseAmount } from "@shared/format";
import { daysLeft } from "@shared/expiry";
import { totalTokens } from "@shared/metrics";
import { rowLabel } from "@/lib/model";
import { METRICS, type Metric, type Prefs } from "@shared/types";

export function Toolbar({ onRefresh }: { onRefresh: () => void }) {
  const { u, w, metric, prefs, setPrefs, range, loading, live, setLive, openPrint, openRecap, openTool, filter } = useCtx();
  const [budget, setBudget] = useState(false);
  const [csv, setCsv] = useState<string | null>(null);
  const hints: Partial<Record<Metric, string>> = { total: w.m_total_hint, io: w.m_io_hint };
  const auto = u.display.chineseUnits ? w.unitsZh : w.unitsEn;

  const doExport = async () => {
    const text = await exportCSV(prefs.dim ?? "key", range, filter);
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }));
      a.download = `novadesk-key-usage-${prefs.dim ?? "key"}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.append(a);
      a.click();
      a.remove();
    } catch {
      // the sandbox may refuse downloads: the dialog shows the text
    }
    setCsv(text);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Tabs value={metric} onValueChange={(v) => setPrefs({ metric: v as Metric })}>
        <TabsList>
          {METRICS.map((m) => (
            <Tooltip key={m}>
              <TooltipTrigger asChild>
                <TabsTrigger value={m}>{w[`m_${m}` as const]}</TabsTrigger>
              </TooltipTrigger>
              {hints[m] && <TooltipContent className="max-w-xs">{hints[m]}</TooltipContent>}
            </Tooltip>
          ))}
        </TabsList>
      </Tabs>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant={live ? "default" : "outline"} size="sm" onClick={() => setLive(!live)} aria-pressed={live}>
            <span className="relative flex size-2">
              {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-75" />}
              <span className={cn("relative inline-flex size-2 rounded-full", live ? "bg-current" : "bg-muted-foreground/50")} />
            </span>
            {w.live}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{w.liveHint}</TooltipContent>
      </Tooltip>
      <Button variant="outline" size="sm" onClick={openRecap}>
        <PartyPopper />
        {w.wrapped}
      </Button>
      <Button variant="outline" size="sm" onClick={() => openTool("compare")}>
        <ArrowLeftRight />
        {w.compare}
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm">
            <Printer />
            {w.print}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {KINDS.map(({ kind, icon: Icon, label }) => (
            <DropdownMenuItem key={kind} onSelect={() => openPrint(kind)}>
              <Icon />
              {label(w)}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openTool("bills")}>
            <FileStack />
            {w.bills}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void doExport()}>
            <Download />
            {w.export}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label={w.settings}>
            <Settings2 />
            {w.settings}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuLabel>{w.units}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={prefs.units ?? "auto"} onValueChange={(v) => setPrefs({ units: v as Prefs["units"] })}>
            <DropdownMenuRadioItem value="auto">
              {w.unitsAuto}
              <span className="ml-auto text-xs text-muted-foreground">{auto}</span>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="en">{w.unitsEn}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="zh">{w.unitsZh}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openTool("digest")}>
            <Send />
            {w.digest}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openTool("shortcuts")}>
            <Keyboard />
            {w.shortcuts}
            <span className="ml-auto text-xs text-muted-foreground">?</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button variant="outline" size="sm" onClick={() => setBudget(true)}>
        <Wallet />
        {w.budgetAndExpiry}
      </Button>
      <Button variant="outline" size="icon-sm" onClick={onRefresh} disabled={loading} title={w.refresh} aria-label={w.refresh}>
        <RefreshCw className={cn(loading && "animate-spin")} />
      </Button>

      <BudgetDialog open={budget} onOpenChange={setBudget} />
      <Dialog open={csv != null} onOpenChange={(o) => !o && setCsv(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{w.export}</DialogTitle>
            <DialogDescription>{w.exportHint}</DialogDescription>
          </DialogHeader>
          <textarea readOnly value={csv ?? ""} spellCheck={false} className="h-64 w-full resize-y rounded-md border bg-muted p-2 font-mono text-[11px]" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCsv(null)}>
              {w.close}
            </Button>
            <CopyButton text={csv ?? ""} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const { w } = useCtx();
  const [done, setDone] = useState(false);
  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const ta = document.querySelector<HTMLTextAreaElement>("textarea[readonly]");
      ta?.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
    }
    setDone(ok);
  };
  return (
    <Button onClick={() => void copy()}>
      {done && <Check />}
      {done ? w.copied : w.copy}
    </Button>
  );
}

// No <form>: NovaDesk's frame is sandboxed without allow-forms, where a submit
// never fires. Save on the button, and on Enter in any field.
function BudgetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { w, f, prefs, setPrefs, options } = useCtx();
  const { u } = useCtx();
  const [tab, setTab] = useState<"all" | "key" | "expiry">("all");
  const [expiry, setExpiry] = useState<Record<string, string>>({});
  const [tokens, setTokens] = useState("");
  const [cost, setCost] = useState("");
  const [perKey, setPerKey] = useState<Record<string, { tokens: string; cost: string }>>({});
  const [bad, setBad] = useState(false);
  const onOpen = (o: boolean) => {
    if (o) {
      setTokens(prefs.budget?.tokens ? String(prefs.budget.tokens) : "");
      setCost(prefs.budget?.cost ? String(prefs.budget.cost) : "");
      setPerKey(Object.fromEntries(Object.entries(prefs.keyBudgets ?? {}).map(([id, b]) => [id, { tokens: b.tokens ? String(b.tokens) : "", cost: b.cost ? String(b.cost) : "" }])));
      setExpiry({ ...(prefs.keyExpiry ?? {}) });
      setBad(false);
    }
    onOpenChange(o);
  };
  const save = () => {
    const t = parseAmount(tokens);
    const c = parseAmount(cost);
    const kb: NonNullable<Prefs["keyBudgets"]> = {};
    let wrong = Number.isNaN(t) || Number.isNaN(c);
    for (const [id, v] of Object.entries(perKey)) {
      const kt = parseAmount(v.tokens);
      const kc = parseAmount(v.cost);
      if (Number.isNaN(kt) || Number.isNaN(kc)) wrong = true;
      else if (kt > 0 || kc > 0) kb[id] = { ...(kt > 0 ? { tokens: kt } : {}), ...(kc > 0 ? { cost: kc } : {}) };
    }
    if (wrong) return setBad(true);
    const ke = Object.fromEntries(Object.entries(expiry).filter(([, d]) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
    setPrefs({ budget: { ...(t > 0 ? { tokens: t } : {}), ...(c > 0 ? { cost: c } : {}) }, keyBudgets: kb, keyExpiry: ke });
    onOpenChange(false);
  };
  const enter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    }
  };
  // every gateway key seen, and any with an expiry that no longer shows up
  const keyRows = options.key.filter((r) => r.kind !== "none");
  const gone = Object.keys(expiry).filter((id) => !keyRows.some((r) => r.id === id));
  const setOne = (id: string, part: "tokens" | "cost", v: string) => setPerKey({ ...perKey, [id]: { ...(perKey[id] ?? { tokens: "", cost: "" }), [part]: v } });
  return (
    <Dialog open={open} onOpenChange={onOpen}>
      <DialogContent className={cn(tab === "all" ? "sm:max-w-md" : "sm:max-w-2xl")} onOpenAutoFocus={() => onOpen(true)}>
        <DialogHeader>
          <DialogTitle>{tab === "expiry" ? w.budgetAndExpiry : w.budgetTitle}</DialogTitle>
          <DialogDescription>{tab === "all" ? w.budgetHint : tab === "key" ? w.budgetByKeyHint : w.expiryHint}</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as "all" | "key" | "expiry")}>
          <TabsList>
            <TabsTrigger value="all">{w.budgetAll}</TabsTrigger>
            <TabsTrigger value="key">{w.budgetByKey}</TabsTrigger>
            <TabsTrigger value="expiry">{w.expiryTab}</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab === "all" ? (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="b-tokens">{w.budgetTokens}</Label>
              <Input id="b-tokens" value={tokens} onChange={(e) => setTokens(e.target.value)} onKeyDown={enter} inputMode="decimal" autoComplete="off" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="b-cost">{w.budgetCost}</Label>
              <Input id="b-cost" value={cost} onChange={(e) => setCost(e.target.value)} onKeyDown={enter} inputMode="decimal" autoComplete="off" />
            </div>
          </div>
        ) : tab === "expiry" ? (
          <div className="max-h-[50vh] overflow-auto rounded-md border">
            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_160px_96px_28px] gap-2 border-b bg-background px-3 py-1.5 text-[11px] text-muted-foreground">
              <span>{w.key}</span>
              <span>{w.expiryDate}</span>
              <span className="text-right">{w.expiryLeft}</span>
              <span />
            </div>
            {[...keyRows.map((r) => ({ id: r.id, name: rowLabel(r, w).name })), ...gone.map((id) => ({ id, name: id }))].map(({ id, name }) => {
              const d = expiry[id] ?? "";
              const n = d ? daysLeft(d, u.startDays.today) : null;
              return (
                <div key={id} className="grid grid-cols-[minmax(0,1fr)_160px_96px_28px] items-center gap-2 border-b px-3 py-1.5 last:border-0">
                  <span className="truncate text-xs font-medium" title={id}>
                    {name}
                  </span>
                  <Input type="date" className="h-7 text-xs tabular-nums" value={d} onChange={(e) => setExpiry({ ...expiry, [id]: e.target.value })} onKeyDown={enter} aria-label={`${name} ${w.expiryDate}`} />
                  <span className={cn("text-right text-[11px] tabular-nums", n == null ? "text-muted-foreground" : n < 0 ? "font-semibold text-destructive" : n <= 7 ? "text-up" : "text-muted-foreground")}>
                    {n == null ? w.expiryNone : n < 0 ? w.expiredTag : n === 0 ? w.expiresToday : w.daysLeft(n)}
                  </span>
                  {d ? (
                    <Button variant="ghost" size="icon-sm" className="size-6" aria-label={`${w.clear} ${name}`} title={w.clear} onClick={() => setExpiry(Object.fromEntries(Object.entries(expiry).filter(([k]) => k !== id)))}>
                      <X />
                    </Button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="max-h-[50vh] overflow-auto rounded-md border">
            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_120px_130px_110px] gap-2 border-b bg-background px-3 py-1.5 text-[11px] text-muted-foreground">
              <span>{w.key}</span>
              <span className="text-right">{w.budgetMonthUsed}</span>
              <span>{w.budgetTokens.split(/[（(]/)[0]}</span>
              <span>{w.budgetCost}</span>
            </div>
            {options.key.map((r) => (
              <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_120px_130px_110px] items-center gap-2 border-b px-3 py-1.5 last:border-0">
                <span className="truncate text-xs font-medium" title={r.id}>
                  {rowLabel(r, w).name}
                </span>
                <span className="text-right text-[11px] text-muted-foreground tabular-nums">
                  {compact(totalTokens(r.windows.month), f)} · {money(r.windows.month.cost, f)}
                </span>
                <Input className="h-7 text-xs" placeholder="—" value={perKey[r.id]?.tokens ?? ""} onChange={(e) => setOne(r.id, "tokens", e.target.value)} onKeyDown={enter} inputMode="decimal" autoComplete="off" aria-label={`${rowLabel(r, w).name} ${w.budgetTokens}`} />
                <Input className="h-7 text-xs" placeholder="—" value={perKey[r.id]?.cost ?? ""} onChange={(e) => setOne(r.id, "cost", e.target.value)} onKeyDown={enter} inputMode="decimal" autoComplete="off" aria-label={`${rowLabel(r, w).name} ${w.budgetCost}`} />
              </div>
            ))}
          </div>
        )}
        {bad && <p className="text-sm text-destructive">{w.budgetBad}</p>}
        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              if (tab === "all") {
                setTokens("");
                setCost("");
              } else if (tab === "key") setPerKey({});
              else setExpiry({});
            }}
          >
            {w.clear}
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {w.cancel}
            </Button>
            <Button id="b-save" onClick={save}>
              {w.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
