// The tools behind the toolbar: two spans or two items side by side, a
// month's bill for every key, the keyboard shortcuts, and the daily digest.
import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spark } from "@/charts/Spark";
import { fetchUsage, getDigest, previewDigest, testDigest } from "@/lib/api";
import { useCtx, type Tool } from "@/lib/context";
import { delta, deltaText, prevName, rangeName, rowLabel } from "@/lib/model";
import { childCount, facts, shifts, type Facts } from "@/lib/tools";
import { cn } from "@/lib/utils";
import { printout } from "@/print/data";
import { drawBill } from "@/print/draw";
import { download, savePng } from "@/print/save";
import { compact, full, money, pct } from "@shared/format";
import { seriesOf, totalTokens } from "@shared/metrics";
import type { DigestStatus, Dim, RangePreset, RangeSpec, Usage } from "@shared/types";

export function Tools({ tool, onClose }: { tool: Tool | null; onClose: () => void }) {
  const close = (o: boolean) => !o && onClose();
  return (
    <>
      <CompareDialog open={tool === "compare"} onOpenChange={close} />
      <BillsDialog open={tool === "bills"} onOpenChange={close} />
      <ShortcutsDialog open={tool === "shortcuts"} onOpenChange={close} />
      <DigestDialog open={tool === "digest"} onOpenChange={close} />
    </>
  );
}

// ---- compare -------------------------------------------------------------------

type FactKey = keyof Facts;
const FACTS: { id: FactKey; rate?: boolean }[] = [
  { id: "tokens" },
  { id: "calls" },
  { id: "cost" },
  { id: "hit", rate: true },
  { id: "errorRate", rate: true },
  { id: "perCall" },
  { id: "costPerCall" },
  { id: "perM" },
  { id: "outShare", rate: true },
];
const SPANS: RangePreset[] = ["today", "yesterday", "7d", "14d", "30d", "90d", "month", "lastMonth"];

function CompareDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { u, w, f, filter, color } = useCtx();
  const [tab, setTab] = useState<"spans" | "items">("spans");
  const [b, setB] = useState<"prev" | RangePreset>("prev");
  const [other, setOther] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
  const [dim, setDim] = useState<"key" | "model">("key");
  const live = u.dimensions[dim].filter((r) => totalTokens(r.windows.range) > 0);
  const [ia, setIa] = useState("");
  const [ib, setIb] = useState("");

  useEffect(() => {
    if (!open || b === "prev") {
      setOther(null);
      return;
    }
    let gone = false;
    setBusy(true);
    fetchUsage({ preset: b } as RangeSpec, filter)
      .then((d) => !gone && setOther(d))
      .catch(() => !gone && setOther(null))
      .finally(() => !gone && setBusy(false));
    return () => {
      gone = true;
    };
  }, [open, b, filter]);

  const names: Record<FactKey, string> = { tokens: w.m_total, calls: w.m_calls, cost: w.m_cost, hit: w.cacheHitRate, errorRate: w.errorRate, perCall: w.cmpPerCall, costPerCall: w.cmpCostCall, perM: w.cmpPerM, outShare: w.cmpOut };
  const show = (k: FactKey, v: number | null) => (v == null ? "—" : k === "cost" || k === "costPerCall" || k === "perM" ? money(v, f) : k === "calls" ? full(v) : k === "tokens" || k === "perCall" ? compact(v, f) : pct(v, k === "errorRate" ? 2 : 1));
  const change = (k: FactKey, a: number | null, bb: number | null, rate?: boolean) => {
    if (a == null || bb == null) return { text: "—", tone: "" };
    if (rate) {
      const d = (a - bb) * 100;
      return { text: `${d >= 0 ? "+" : ""}${d.toFixed(1)} pt`, tone: Math.abs(d) < 0.05 ? "" : d > 0 ? "text-up" : "text-down" };
    }
    const d = delta(a, bb);
    return { text: deltaText(d, w) || "—", tone: d?.kind === "up" ? "text-up" : d?.kind === "down" ? "text-down" : d?.kind === "new" ? "text-primary" : "" };
  };

  // two spans
  const fa = facts(u.totals.range);
  const fb = b === "prev" ? facts(u.prev.range) : other ? facts(other.totals.range) : null;
  const bName = b === "prev" ? prevName(u, w) || w.cmpPrev : w[`p_${b}` as const];
  const movers = (d: Dim) => (b === "prev" ? shifts(u.dimensions[d], u.dimensions[d], "total", w, "prev") : other ? shifts(u.dimensions[d], other.dimensions[d], "total", w) : []).slice(0, 6);

  // two items: the top two until picked
  const ra = live.find((r) => r.id === ia) ?? live[0];
  const rb = live.find((r) => r.id === ib && r.id !== ra?.id) ?? live.find((r) => r.id !== ra?.id);
  const upto = Math.min(u.range.buckets.length, u.range.nowIndex + 1);
  const sa = ra ? seriesOf(u.range.by[dim][ra.id], "total").slice(0, upto) : [];
  const sb = rb ? seriesOf(u.range.by[dim][rb.id], "total").slice(0, upto) : [];
  const peak = Math.max(1, ...sa, ...sb);
  const scaled = (s: number[]) => s.map((v) => v / peak);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{w.compare}</DialogTitle>
          <DialogDescription>{w.compareHint}</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as "spans" | "items")}>
          <TabsList>
            <TabsTrigger value="spans">{w.cmpSpans}</TabsTrigger>
            <TabsTrigger value="items">{w.cmpItems}</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="-mx-6 min-h-0 flex-1 overflow-auto px-6">
          {tab === "spans" ? (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-md bg-primary/10 px-2 py-1 font-semibold text-primary">
                  {w.cmpA}：{rangeName(u, w)}
                </span>
                <span className="text-muted-foreground">vs</span>
                <span className="font-semibold">{w.cmpB}：</span>
                <Select value={b} onValueChange={(v) => setB(v as "prev" | RangePreset)}>
                  <SelectTrigger size="sm" className="w-[170px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="prev">{w.cmpPrev}</SelectItem>
                    {SPANS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {w[`p_${p}` as const]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
              </div>
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="border-b text-[11px] text-muted-foreground">
                    <th className="py-1.5 text-left font-medium" />
                    <th className="py-1.5 text-right font-medium">{rangeName(u, w)}</th>
                    <th className="py-1.5 text-right font-medium">{bName}</th>
                    <th className="py-1.5 text-right font-medium">{w.cmpChange}</th>
                  </tr>
                </thead>
                <tbody>
                  {FACTS.map(({ id, rate }) => {
                    const c = change(id, fa[id], fb?.[id] ?? null, rate);
                    return (
                      <tr key={id} className="border-b last:border-0">
                        <td className="py-1.5 text-muted-foreground">{names[id]}</td>
                        <td className="py-1.5 text-right font-semibold tabular-nums">{show(id, fa[id])}</td>
                        <td className="py-1.5 text-right tabular-nums">{fb ? show(id, fb[id]) : "…"}</td>
                        <td className={cn("py-1.5 text-right font-medium tabular-nums", c.tone)}>{c.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="grid gap-4 md:grid-cols-2">
                {(["key", "model"] as const).map((d) => (
                  <div key={d}>
                    <div className="mb-1 text-[11px] font-semibold text-muted-foreground">
                      {w.cmpMovers} · {d === "key" ? w.byKey : w.byModel}
                    </div>
                    {movers(d).map((m) => (
                      <div key={m.id} className="flex items-center gap-2 border-b py-1 text-[11.5px] last:border-0">
                        <i className="size-2 shrink-0 rounded-full" style={{ background: color(d, m.id) }} />
                        <span className="min-w-0 flex-1 truncate">{d === "key" && m.id === "none" ? w.noKey : m.name}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {compact(m.b, f)} → {compact(m.a, f)}
                        </span>
                        <b className={cn("w-16 text-right font-semibold tabular-nums", m.diff > 0 ? "text-up" : m.diff < 0 ? "text-down" : "")}>
                          {m.ratio == null ? w.newly : `${m.diff >= 0 ? "+" : "−"}${compact(Math.abs(m.diff), f)}`}
                        </b>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Tabs value={dim} onValueChange={(v) => setDim(v as "key" | "model")}>
                  <TabsList>
                    <TabsTrigger value="key">{w.byKey}</TabsTrigger>
                    <TabsTrigger value="model">{w.byModel}</TabsTrigger>
                  </TabsList>
                </Tabs>
                {[
                  [ra?.id ?? "", setIa, w.cmpA],
                  [rb?.id ?? "", setIb, w.cmpB],
                ].map(([v, set, label]) => (
                  <span key={label as string} className="flex items-center gap-1">
                    <b>{label as string}</b>
                    <Select value={v as string} onValueChange={set as (x: string) => void}>
                      <SelectTrigger size="sm" className="w-[170px]">
                        <SelectValue placeholder={w.cmpPick} />
                      </SelectTrigger>
                      <SelectContent>
                        {live.map((r) => (
                          <SelectItem key={r.id} value={r.id}>
                            {rowLabel(r, w).name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </span>
                ))}
                <span className="text-muted-foreground">· {rangeName(u, w)}</span>
              </div>
              {ra && rb ? (
                <>
                  <div className="relative h-20 rounded-lg border p-2">
                    <Spark values={scaled(sa)} color={color(dim, ra.id)} className="absolute inset-x-2 bottom-2 w-[calc(100%-1rem)]" height={64} />
                    <Spark values={scaled(sb)} color={color(dim, rb.id)} className="absolute inset-x-2 bottom-2 w-[calc(100%-1rem)]" height={64} />
                  </div>
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="border-b text-[11px] text-muted-foreground">
                        <th className="py-1.5 text-left font-medium" />
                        {[ra, rb].map((r) => (
                          <th key={r.id} className="py-1.5 text-right font-medium">
                            <span className="inline-flex items-center gap-1.5">
                              <i className="size-2 rounded-full" style={{ background: color(dim, r.id) }} />
                              {rowLabel(r, w).name}
                            </span>
                          </th>
                        ))}
                        <th className="py-1.5 text-right font-medium">
                          {w.cmpA} vs {w.cmpB}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {FACTS.map(({ id, rate }) => {
                        const a = facts(ra.windows.range)[id];
                        const bb = facts(rb.windows.range)[id];
                        const c = change(id, a, bb, rate);
                        return (
                          <tr key={id} className="border-b">
                            <td className="py-1.5 text-muted-foreground">{names[id]}</td>
                            <td className="py-1.5 text-right font-semibold tabular-nums">{show(id, a)}</td>
                            <td className="py-1.5 text-right font-semibold tabular-nums">{show(id, bb)}</td>
                            <td className={cn("py-1.5 text-right font-medium tabular-nums", c.tone)}>{c.text}</td>
                          </tr>
                        );
                      })}
                      <tr>
                        <td className="py-1.5 text-muted-foreground">{dim === "key" ? w.cmpModelsUsed : w.cmpKeysUsing}</td>
                        <td className="py-1.5 text-right tabular-nums">{childCount(ra)}</td>
                        <td className="py-1.5 text-right tabular-nums">{childCount(rb)}</td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : (
                <div className="py-10 text-center text-xs text-muted-foreground">{live.length < 2 ? w.noData : w.cmpPick}</div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- bills by key ------------------------------------------------------------------

function monthSpec(ym: string, today: string): RangeSpec {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { preset: "custom", from: `${ym}-01`, to: last < today ? last : today };
}

function BillsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { u, w, f } = useCtx();
  const months = useMemo(() => {
    const [y, m] = u.startDays.month.split("-").map(Number);
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      return d.toISOString().slice(0, 7);
    });
  }, [u.startDays.month]);
  const [ym, setYm] = useState(months[0]);
  const [data, setData] = useState<Usage | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const spec = monthSpec(ym, u.startDays.today);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    setData(null);
    setMsg("");
    fetchUsage({ preset: "custom", from: spec.from, to: spec.to })
      .then((d) => !gone && setData(d))
      .catch((e: Error) => !gone && setMsg(`${w.failed}: ${e.message}`));
    return () => {
      gone = true;
    };
  }, [open, spec.from, spec.to, w]);

  const keys = (data?.dimensions.key ?? []).filter((r) => r.windows.range.calls > 0 || totalTokens(r.windows.range) > 0);
  const accent = () => {
    const probe = document.createElement("i");
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || "#4f46e5";
    document.body.append(probe);
    const c = getComputedStyle(probe).color || "#4f46e5";
    probe.remove();
    return c;
  };

  const makeAll = async () => {
    setBusy(true);
    try {
      await document.fonts?.ready;
      const color = accent();
      for (let i = 0; i < keys.length; i += 1) {
        setMsg(w.billsMaking(i + 1, keys.length));
        const r = keys[i];
        const name = rowLabel(r, w).name;
        const d = await fetchUsage(spec, { key: r.id });
        const c = drawBill(printout(d, w, f, name), f, w, color);
        await savePng(c, `novadesk-bill-${ym}-${name.replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 40)}`, w);
      }
      setMsg(w.billsDone(keys.length));
    } catch (e) {
      setMsg(`${w.failed}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const csv = () => {
    const head = ["month", "key_id", "key_name", "total_tokens", "input", "output", "cache_read", "cache_write", "calls", "errors", "cost_usd"];
    const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [head.join(","), ...keys.map((r) => { const t = r.windows.range; return [ym, r.id, rowLabel(r, w).name, totalTokens(t), t.input, t.output, t.cacheRead, t.cacheWrite, t.calls, t.errors, t.cost.toFixed(6)].map(cell).join(","); })];
    download(new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" }), `novadesk-bills-${ym}.csv`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{w.bills}</DialogTitle>
          <DialogDescription>{w.billsHint}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{w.billsMonth}</span>
          <Select value={ym} onValueChange={setYm}>
            <SelectTrigger size="sm" className="w-[130px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {months.map((m) => (
                <SelectItem key={m} value={m}>
                  {w.monthName(Number(m.slice(0, 4)), Number(m.slice(5, 7)))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">{data ? w.billsKeys(keys.length) : <Loader2 className="size-3.5 animate-spin" />}</span>
          <div className="ml-auto flex gap-1.5">
            <Button variant="outline" size="sm" onClick={csv} disabled={!keys.length || busy}>
              <Download />
              {w.billsCsv}
            </Button>
            <Button size="sm" onClick={() => void makeAll()} disabled={!keys.length || busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Download />}
              {w.billsMake}
            </Button>
          </div>
        </div>
        {msg && <div className="text-xs text-muted-foreground">{msg}</div>}
        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-background">
              <tr className="border-b text-[11px] text-muted-foreground">
                <th className="px-3 py-1.5 text-left font-medium">{w.key}</th>
                <th className="px-3 py-1.5 text-right font-medium">{w.m_total}</th>
                <th className="px-3 py-1.5 text-right font-medium">{w.m_calls}</th>
                <th className="px-3 py-1.5 text-right font-medium">{w.byErrors}</th>
                <th className="px-3 py-1.5 text-right font-medium">{w.m_cost}</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="truncate px-3 py-1.5">{rowLabel(r, w).name}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{compact(totalTokens(r.windows.range), f)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{full(r.windows.range.calls)}</td>
                  <td className={cn("px-3 py-1.5 text-right tabular-nums", r.windows.range.errors > 0 && "text-destructive")}>{full(r.windows.range.errors)}</td>
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{money(r.windows.range.cost, f)}</td>
                </tr>
              ))}
              {data && !keys.length && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-muted-foreground">
                    {w.noData}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- shortcuts ---------------------------------------------------------------------

export const SHORTCUTS: { keys: string[]; label: (w: ReturnType<typeof useCtx>["w"]) => string }[] = [
  { keys: ["1", "–", "7"], label: (w) => w.sc_ranges },
  { keys: ["P"], label: (w) => w.sc_print },
  { keys: ["L"], label: (w) => w.sc_live },
  { keys: ["R"], label: (w) => w.sc_recap },
  { keys: ["C"], label: (w) => w.sc_compare },
  { keys: ["/"], label: (w) => w.sc_filter },
  { keys: ["?"], label: (w) => w.sc_help },
];

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { w } = useCtx();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{w.shortcuts}</DialogTitle>
          <DialogDescription className="sr-only">{w.shortcuts}</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2 text-xs">
          {SHORTCUTS.map((s) => (
            <li key={s.keys.join("")} className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">{s.label(w)}</span>
              <span className="flex shrink-0 gap-1">
                {s.keys.map((k) =>
                  k === "–" ? (
                    <span key={k} className="text-muted-foreground">
                      –
                    </span>
                  ) : (
                    <kbd key={k} className="min-w-6 rounded border bg-muted px-1.5 py-0.5 text-center font-mono text-[11px] shadow-[0_1px_0_var(--border)]">
                      {k}
                    </kbd>
                  ),
                )}
              </span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

// ---- daily digest ---------------------------------------------------------------------

const PLATFORMS: Record<string, string> = { feishu: "飞书 / Lark", slack: "Slack", wecom: "企业微信 WeCom", dingtalk: "钉钉 DingTalk", discord: "Discord", generic: "Webhook" };

function DigestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { w } = useCtx();
  const [st, setSt] = useState<DigestStatus | null>(null);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setMsg("");
    setText("");
    void getDigest().then(setSt);
  }, [open]);
  const preview = async () => {
    try {
      setText((await previewDigest()).text);
    } catch (e) {
      setMsg(`${w.failed}: ${(e as Error).message}`);
    }
  };
  const send = async () => {
    setBusy(true);
    try {
      const r = await testDigest();
      setMsg(r.ok ? w.digestSent : `${w.failed}: ${r.error ?? ""}`);
      void getDigest().then(setSt);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{w.digest}</DialogTitle>
          <DialogDescription>{st?.configured ? w.digestOn(PLATFORMS[st.platform] ?? st.platform, st.time) : w.digestOff}</DialogDescription>
        </DialogHeader>
        {st?.configured && (
          <div className="text-xs text-muted-foreground">
            {st.lastSent ? w.digestLast(st.lastSent) : w.digestNever}
            {st.lastError && <div className="mt-1 text-destructive">{st.lastError}</div>}
          </div>
        )}
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" onClick={() => void preview()}>
            {w.digestPreview}
          </Button>
          {st?.configured && (
            <Button size="sm" onClick={() => void send()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Send />}
              {w.digestSend}
            </Button>
          )}
          {msg && <span className="self-center text-xs text-muted-foreground">{msg}</span>}
        </div>
        {text && <pre className="max-h-64 overflow-auto rounded-md border bg-muted p-3 text-[11.5px] leading-relaxed whitespace-pre-wrap">{text}</pre>}
      </DialogContent>
    </Dialog>
  );
}
