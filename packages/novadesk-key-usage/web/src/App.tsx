import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AnomalyBanner } from "@/components/AnomalyBanner";
import { HealthPanel } from "@/components/CarePanels";
import { Loading } from "@/components/Loading";
import { DetailTable } from "@/components/DetailTable";
import { KeyBoard } from "@/components/FunPanels";
import { LivePanel } from "@/components/LivePanel";
import { HeatPanel, InsightsPanel, MixPanel, SharePanel } from "@/components/Panels";
import { RangeBar } from "@/components/RangeBar";
import { RecentCalls } from "@/components/RecentCalls";
import { SummaryCards } from "@/components/SummaryCards";
import { Toolbar } from "@/components/Toolbar";
import { Tools } from "@/components/Tools";
import { TrendPanel } from "@/components/TrendPanel";
import { Wrapped } from "@/components/Wrapped";
import { BOOT_LANG, getPrefs, savePrefs, useUsage, useYear } from "@/lib/api";
import { fmtFor, rangeOf, useCtx, UsageCtx } from "@/lib/context";
import { words } from "@/lib/i18n";
import type { Kind } from "@/print/draw";
import { PrintDialog } from "@/print/PrintDialog";
import type { Filter, Prefs, RangePreset, Row } from "@shared/types";
import type { Tool } from "@/lib/context";

export function App() {
  const [prefs, setPrefsState] = useState<Prefs | null>(null);
  const range = useMemo(() => (prefs ? rangeOf(prefs) : null), [prefs]);
  const live = prefs?.live ?? false;
  const [filter, setFilter] = useState<Filter>({});
  const { data, error, loading, reload } = useUsage(range, live ? 15_000 : 60_000, filter);
  const options = useRef<{ key: Row[]; model: Row[] }>({ key: [], model: [] });
  if (data && !data.filter) options.current = { key: data.dimensions.key, model: data.dimensions.model };
  const [tool, setTool] = useState<Tool | null>(null);
  const year = useYear();
  const [lang, setLang] = useState(BOOT_LANG);
  const [print, setPrint] = useState<Kind | null>(null);
  const [recap, setRecap] = useState(false);

  useEffect(() => {
    void getPrefs().then((p) => setPrefsState((cur) => ({ ...p, ...(cur ?? {}) })));
    // NovaDesk's window tells the frame when the theme or language changes
    window.novadesk?.onTheme?.((t) => {
      if (t?.lang) setLang(t.lang);
      if (typeof t?.dark === "boolean") {
        document.documentElement.classList.toggle("dark", t.dark);
        document.documentElement.dataset.theme = t.dark ? "dark" : "light";
      }
      for (const [k, v] of Object.entries(t?.tokens ?? {})) if (typeof v === "string") document.documentElement.style.setProperty(`--novadesk-${k}`, v);
    });
  }, []);

  const setPrefs = (p: Partial<Prefs>) => {
    setPrefsState((cur) => {
      const next = { ...(cur ?? {}), ...p };
      savePrefs(next);
      return next;
    });
  };

  // the window's language when NovaDesk has one set, else the launcher's
  const w = words(data?.display.lang || lang);
  useEffect(() => {
    document.title = w.title;
    document.documentElement.lang = w === words("zh") ? "zh-CN" : "en";
  }, [w]);

  const ctx = useMemo(
    () =>
      data && prefs && range
        ? {
            u: data,
            w,
            f: fmtFor(data, prefs.units),
            metric: prefs.metric ?? "total",
            prefs,
            setPrefs,
            range,
            loading,
            year,
            live,
            setLive: (on: boolean) => setPrefs({ live: on }),
            openPrint: setPrint,
            openRecap: () => setRecap(true),
            openTool: setTool,
            filter,
            setFilter,
            options: options.current,
          }
        : null,
    [data, w, prefs, range, loading, year, live, filter],
  );

  return (
    <TooltipProvider delayDuration={150}>
      <main className="mx-auto flex max-w-[1320px] flex-col gap-3 p-4">
        {!ctx ? (
          <Loading w={w} error={error} onRetry={reload} />
        ) : (
          <UsageCtx.Provider value={ctx}>
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h1 className="text-lg leading-6 font-semibold tracking-tight">{w.title}</h1>
                <p className="text-xs text-muted-foreground">{w.subtitle}</p>
              </div>
              <Toolbar onRefresh={reload} />
            </header>
            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
                <AlertCircle className="size-3.5" />
                {w.failed}: {error}
              </div>
            )}
            <AnomalyBanner />
            {live && <LivePanel />}
            <SummaryCards />
            <RangeBar />
            <TrendPanel />
            <div className="grid gap-3 lg:grid-cols-2">
              <MixPanel />
              <SharePanel />
            </div>
            <InsightsPanel />
            <KeyBoard />
            <HealthPanel />
            <DetailTable />
            <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <RecentCalls />
              <HeatPanel />
            </div>
            <Footer />
            <PrintDialog open={print != null} onOpenChange={(o) => !o && setPrint(null)} initial={print ?? "receipt"} />
            <Wrapped open={recap} onOpenChange={setRecap} />
            <Tools tool={tool} onClose={() => setTool(null)} />
            <Shortcuts />
          </UsageCtx.Provider>
        )}
      </main>
    </TooltipProvider>
  );
}

function Footer() {
  const { u, w } = useCtx();
  const from = { cli: w.fromNovaDesk, file: w.fromNovaDesk, none: w.fromSystem, plugin: w.fromPlugin, system: w.fromSystem }[u.display.from.timeZone] ?? "";
  return (
    <footer className="flex flex-wrap justify-between gap-2 pb-2 text-[11px] text-muted-foreground">
      <span>
        {u.source.kind === "cli" ? w.sourceCli : w.sourceLedger} · {w.tz} {u.timeZone}（{from}）
      </span>
      <span>
        {w.updated} {new Date(u.generatedAt).toLocaleTimeString()}
        {u.stale ? ` · ${w.stale}` : ""} · v{u.version}
      </span>
    </footer>
  );
}

// 1–7 pick a range, P prints, L turns live on or off, R recaps, C compares,
// / filters the details table, ? lists them. Not while typing, nor with a
// dialog open.
const KEYS: RangePreset[] = ["today", "7d", "14d", "30d", "90d", "month", "all"];

function Shortcuts() {
  const { setPrefs, live, setLive, openPrint, openRecap, openTool } = useCtx();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector("[role=dialog], [role=menu], [role=listbox]")) return;
      const k = e.key.toLowerCase();
      const n = Number(e.key);
      if (n >= 1 && n <= KEYS.length) setPrefs({ range: KEYS[n - 1] });
      else if (k === "p") openPrint("receipt");
      else if (k === "l") setLive(!live);
      else if (k === "r") openRecap();
      else if (k === "c") openTool("compare");
      else if (e.key === "?") openTool("shortcuts");
      else if (e.key === "/") document.getElementById("detail-filter")?.focus();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [setPrefs, live, setLive, openPrint, openRecap, openTool]);
  return null;
}
