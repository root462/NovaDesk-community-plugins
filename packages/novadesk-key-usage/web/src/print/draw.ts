// Draws the receipt, the bill and the share card on a canvas, so they are
// a PNG to save or copy without any library. Each is drawn at twice its
// size for a sharp picture.
import { compact, full, money, pct, type Fmt } from "@shared/format";
import type { Words } from "@/lib/i18n";
import type { Printout } from "./data";
import { drawAward, drawCalendar, drawHealth, drawPass } from "./more";

export type Kind = "receipt" | "bill" | "card" | "pass" | "health" | "award" | "calendar";

export const SCALE = 2;
export const SANS = `-apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif`;
export const MONO = `ui-monospace, "SF Mono", Menlo, "PingFang SC", monospace`;

export interface Pen {
  ctx: CanvasRenderingContext2D;
  W: number;
}

export function canvas(W: number, H: number): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const c = document.createElement("canvas");
  c.width = W * SCALE;
  c.height = H * SCALE;
  const ctx = c.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = "alphabetic";
  return { c, ctx };
}

export function font(ctx: CanvasRenderingContext2D, size: number, opts: { mono?: boolean; weight?: number; family?: string } = {}) {
  ctx.font = `${opts.weight ?? 400} ${size}px ${opts.family ?? (opts.mono ? MONO : SANS)}`;
}

// Cut a string to fit `max` px, with an ellipsis.
export function fit(ctx: CanvasRenderingContext2D, s: string, max: number): string {
  if (ctx.measureText(s).width <= max) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(s.slice(0, mid) + "…").width <= max) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo) + "…";
}

// Draw twice: once to measure the height, once for real.
export function twice(W: number, paint: (p: Pen, measuring: boolean) => number): HTMLCanvasElement {
  const probe = canvas(W, 10);
  const H = Math.ceil(paint({ ctx: probe.ctx, W }, true));
  const { c, ctx } = canvas(W, H);
  paint({ ctx, W }, false);
  return c;
}

// ---- the receipt -------------------------------------------------------------

export function barcode(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: string) {
  let s = 0;
  for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32);
  let cx = x;
  ctx.fillStyle = "#1a1a1a";
  while (cx < x + w) {
    const bar = 1 + Math.floor(rnd() * 3);
    const gap = 1 + Math.floor(rnd() * 2.4);
    if (cx + bar > x + w) break;
    ctx.fillRect(cx, y, bar, h);
    cx += bar + gap;
  }
}

function zigzag(ctx: CanvasRenderingContext2D, W: number, y: number, up: boolean, fill: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  const t = 7;
  ctx.moveTo(0, y);
  for (let x = 0; x <= W; x += t * 2) {
    ctx.lineTo(x + t, up ? y - t : y + t);
    ctx.lineTo(x + t * 2, y);
  }
  ctx.lineTo(W, up ? y + 1 : y - 1);
  ctx.lineTo(0, up ? y + 1 : y - 1);
  ctx.closePath();
  ctx.fill();
}

export function drawReceipt(d: Printout, f: Fmt, w: Words): HTMLCanvasElement {
  const W = 380;
  const PAPER = "#fbfaf5";
  const INK = "#1f1f1f";
  const FADED = "#6b6b6b";
  return twice(W, ({ ctx }, measuring) => {
    const L = 26;
    const R = W - 26;
    let y = 22;
    const H = 11.5;
    if (!measuring) {
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 10, W, 100000);
      zigzag(ctx, W, 10, true, PAPER);
    }
    const center = (s: string, size: number, opts: { weight?: number; mono?: boolean; color?: string } = {}) => {
      font(ctx, size, opts);
      ctx.fillStyle = opts.color ?? INK;
      ctx.textAlign = "center";
      if (!measuring) ctx.fillText(s, W / 2, y);
      ctx.textAlign = "left";
      y += size + 6;
    };
    const row = (l: string, r: string, opts: { weight?: number; size?: number; color?: string; indent?: number } = {}) => {
      const size = opts.size ?? H;
      font(ctx, size, { mono: true, weight: opts.weight });
      ctx.fillStyle = opts.color ?? INK;
      const rw = ctx.measureText(r).width;
      const left = fit(ctx, l, R - L - (opts.indent ?? 0) - rw - 12);
      if (!measuring) {
        ctx.fillText(left, L + (opts.indent ?? 0), y);
        ctx.textAlign = "right";
        ctx.fillText(r, R, y);
        ctx.textAlign = "left";
      }
      y += size + 6;
    };
    const dashes = () => {
      if (!measuring) {
        ctx.strokeStyle = "#9a9a9a";
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(L, y - 4);
        ctx.lineTo(R, y - 4);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      y += 8;
    };

    y += 12;
    center("✦ NOVADESK ✦", 12, { mono: true, weight: 700, color: FADED });
    y += 8;
    center(w.receiptTitle, 21, { weight: 800 });
    center(d.title, 12, { color: FADED });
    if (d.only) center(`${w.printFilter} ${d.only}`, 11, { color: FADED });
    y += 2;
    row(`${w.receiptNo} ${d.number}`, d.issued, { size: 10.5, color: FADED });
    row(`${w.receiptCashier}: novadesk-key-usage`, d.zone, { size: 10.5, color: FADED });
    row(d.period, w.nDays(d.periodDays), { size: 10.5, color: FADED });
    dashes();

    // one item per key, its models under it
    for (const l of d.lines) {
      row(l.name, compact(l.tokens, f), { weight: 700 });
      row(`  ${w.calls(l.calls)}`, money(l.cost, f), { size: 10.5, color: FADED });
      for (const c of l.children.slice(0, 4)) row(`  · ${c.name}`, compact(c.tokens, f), { size: 10.5, color: FADED, indent: 6 });
      if (l.children.length > 4) row(`  · +${l.children.length - 4}`, "", { size: 10.5, color: FADED, indent: 6 });
      y += 2;
    }
    if (!d.lines.length) center(w.noData, 12, { color: FADED });
    dashes();

    const t = d.totals;
    row(`${w.receiptItems}`, String(d.lines.length));
    row(w.input, compact(t.input, f));
    row(w.output, compact(t.output, f));
    row(w.cacheRead, compact(t.cacheRead, f));
    row(w.cacheWrite, compact(t.cacheWrite, f));
    row(w.m_calls, full(t.calls));
    dashes();
    row(w.receiptSubtotal, `${compact(d.tokens, f)} Token`);
    y += 4;
    row(w.receiptTotal, money(t.cost, f), { size: 19, weight: 800 });
    row(w.receiptPaid, `${compact(d.tokens, f)} Token`, { size: 10.5, color: FADED });
    if (d.cacheSaved > 0) row(`${w.receiptCached} (${w.cacheHit} ${pct(d.hit, 0)})`, `≈ ${money(d.cacheSaved, f)}`, { size: 10.5, color: FADED });
    dashes();

    // the range's shape in ASCII-ish bars
    if (d.series.length > 1) {
      const max = Math.max(...d.series);
      const n = Math.min(d.series.length, 46);
      const step = d.series.length / n;
      const bw = (R - L) / n;
      const h = 34;
      if (!measuring) {
        ctx.fillStyle = INK;
        for (let i = 0; i < n; i += 1) {
          const v = d.series.slice(Math.floor(i * step), Math.floor((i + 1) * step) || Math.floor(i * step) + 1).reduce((a, b) => a + b, 0) / Math.max(1, step);
          const bh = max ? Math.max(1, (v / max) * h) : 1;
          ctx.fillRect(L + i * bw + 0.5, y + h - bh, Math.max(1, bw - 1.5), bh);
        }
      }
      y += h + 18;
      if (d.peak) row(`${w.cardPeak} ${d.peak.label}`, compact(d.peak.tokens, f), { size: 10, color: FADED });
      y += 2;
    }

    if (!measuring) barcode(ctx, L + 20, y, R - L - 40, 40, d.number + d.period);
    y += 52;
    center(d.number.split("").join(" "), 10, { mono: true, color: FADED });
    y += 4;
    center(`★ ${w.receiptThanks} ★`, 12, { weight: 700 });
    center(w.receiptKeep, 10, { color: FADED });
    y += 12;
    if (!measuring) zigzag(ctx, W, y, false, PAPER);
    return y + 12;
  });
}

// ---- the bill ----------------------------------------------------------------

export function drawBill(d: Printout, f: Fmt, w: Words, accent: string): HTMLCanvasElement {
  const W = 760;
  const INK = "#18181b";
  const MUTED = "#71717a";
  const LINE = "#e4e4e7";
  const paren = (x: string) => (w.lang === "zh" ? `（${x}）` : ` (${x})`);
  return twice(W, ({ ctx }, measuring) => {
    const L = 48;
    const R = W - 48;
    let y = 0;
    const text = (s: string, x: number, size: number, opts: { weight?: number; color?: string; align?: CanvasTextAlign; mono?: boolean; max?: number } = {}) => {
      font(ctx, size, { weight: opts.weight, mono: opts.mono });
      ctx.fillStyle = opts.color ?? INK;
      ctx.textAlign = opts.align ?? "left";
      if (!measuring) ctx.fillText(opts.max ? fit(ctx, s, opts.max) : s, x, y);
      ctx.textAlign = "left";
    };
    const rule = (color = LINE, width = 1) => {
      if (!measuring) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(L, y);
        ctx.lineTo(R, y);
        ctx.stroke();
      }
    };

    if (!measuring) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, 100000);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, W, 6);
    }
    y = 42;
    text("novadesk", L, 13, { weight: 700, color: accent });
    y += 32;
    text(w.billTitle, L, 26, { weight: 700 });
    text(`${w.billNo} ${d.number}`, R, 12, { color: MUTED, align: "right" });
    y += 26;
    text(`${w.title} · novadesk-key-usage`, L, 12, { color: MUTED });
    y += 26;

    // the facts, in two columns
    const facts: [string, string][] = [
      [w.billTo, d.only || "NovaDesk gateway"],
      [w.billPeriod, `${d.period}${paren(d.title)}`],
      [w.billIssued, `${d.issued} · ${d.zone}`],
      [w.m_total, `${full(d.tokens)} Token`],
    ];
    facts.forEach(([k, v], i) => {
      const x = i % 2 ? (L + R) / 2 + 10 : L;
      if (i % 2 === 0 && i) y += 38;
      text(k, x, 11, { color: MUTED });
      y += 17;
      text(v, x, 13.5, { weight: 600, max: (R - L) / 2 - 20 });
      y -= 17;
    });
    y += 52;

    // the table: key, then its models
    const cols = { qty: R - 250, calls: R - 130, amt: R };
    rule(INK, 1.5);
    y += 20;
    text(w.billItem, L, 11.5, { weight: 600, color: MUTED });
    text(w.billQty, cols.qty, 11.5, { weight: 600, color: MUTED, align: "right" });
    text(w.billCalls, cols.calls, 11.5, { weight: 600, color: MUTED, align: "right" });
    text(w.billAmount, cols.amt, 11.5, { weight: 600, color: MUTED, align: "right" });
    y += 12;
    rule();
    for (const l of d.lines) {
      y += 22;
      text(l.name, L, 13.5, { weight: 600, max: cols.qty - L - 120 });
      text(full(l.tokens), cols.qty, 13, { align: "right", mono: true });
      text(full(l.calls), cols.calls, 13, { align: "right", mono: true });
      text(money(l.cost, f), cols.amt, 13.5, { weight: 600, align: "right", mono: true });
      y += 16;
      const p = l.parts;
      text(`${w.input} ${compact(p.input, f)} · ${w.output} ${compact(p.output, f)} · ${w.cacheRead} ${compact(p.cacheRead, f)} · ${w.cacheWrite} ${compact(p.cacheWrite, f)}`, L, 10.5, { color: MUTED, max: cols.qty - L - 40 });
      for (const c of l.children.slice(0, 6)) {
        y += 18;
        text(`└ ${c.name}`, L + 12, 11.5, { color: MUTED, mono: true, max: cols.qty - L - 140 });
        text(full(c.tokens), cols.qty, 11.5, { color: MUTED, align: "right", mono: true });
        text(full(c.calls), cols.calls, 11.5, { color: MUTED, align: "right", mono: true });
        text(money(c.cost, f), cols.amt, 11.5, { color: MUTED, align: "right", mono: true });
      }
      if (l.children.length > 6) {
        y += 18;
        text(`└ +${l.children.length - 6}`, L + 12, 11.5, { color: MUTED });
      }
      y += 12;
      rule();
    }
    if (!d.lines.length) {
      y += 30;
      text(w.noData, L, 13, { color: MUTED });
      y += 12;
      rule();
    }

    // totals, right-aligned
    const tl = R - 320;
    const tot = (k: string, v: string, big = false) => {
      y += big ? 30 : 22;
      text(k, tl, big ? 14 : 12, { color: big ? INK : MUTED, weight: big ? 700 : 400, max: R - tl - 90 });
      text(v, R, big ? 20 : 12.5, { align: "right", weight: big ? 800 : 500, mono: !big });
    };
    tot(w.billSubtotal, money(d.totals.cost, f));
    tot(w.m_calls, full(d.totals.calls));
    y += 12;
    if (!measuring) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tl, y);
      ctx.lineTo(R, y);
      ctx.stroke();
    }
    tot(w.billTotal, money(d.totals.cost, f), true);
    if (d.cacheSaved > 0) tot(`${w.receiptCached}${paren(`${w.cacheHit} ${pct(d.hit, 0)}`)}`, `≈ ${money(d.cacheSaved, f)}`);

    // the PAID stamp
    if (!measuring) {
      ctx.save();
      ctx.translate(L + 120, y - 20);
      ctx.rotate(-0.18);
      ctx.strokeStyle = "rgba(22,163,74,.75)";
      ctx.fillStyle = "rgba(22,163,74,.75)";
      ctx.lineWidth = 3;
      ctx.strokeRect(-70, -26, 140, 44);
      font(ctx, 24, { weight: 800 });
      ctx.textAlign = "center";
      ctx.fillText(w.billPaid, 0, 5);
      ctx.restore();
    }
    y += 44;
    text(w.billNote, L, 10.5, { color: MUTED, max: R - L });
    y += 16;
    text(`Generated by novadesk-key-usage · ${d.issued}`, L, 10.5, { color: MUTED });
    return y + 40;
  });
}

// ---- the share card -----------------------------------------------------------

export function drawCard(d: Printout, f: Fmt, w: Words, dark: boolean): HTMLCanvasElement {
  const W = 640;
  const H = 820;
  const { c, ctx } = canvas(W, H);
  const BG1 = dark ? "#1e1b4b" : "#eef2ff";
  const BG2 = dark ? "#0f172a" : "#fdf4ff";
  const INK = dark ? "#f8fafc" : "#111827";
  const MUTED = dark ? "#a5b4fc" : "#6366f1";
  const SOFT = dark ? "rgba(255,255,255,.07)" : "rgba(255,255,255,.75)";
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, BG1);
  g.addColorStop(1, BG2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // soft blobs
  for (const [x, y, r, col] of [
    [W * 0.85, 90, 180, dark ? "rgba(129,140,248,.25)" : "rgba(165,180,252,.55)"],
    [80, H - 120, 220, dark ? "rgba(236,72,153,.18)" : "rgba(251,207,232,.6)"],
  ] as const) {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, col.replace(/[\d.]+\)$/, "0)"));
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }
  const L = 44;
  const R = W - 44;
  const text = (s: string, x: number, y: number, size: number, opts: { weight?: number; color?: string; align?: CanvasTextAlign; mono?: boolean; max?: number } = {}) => {
    font(ctx, size, { weight: opts.weight, mono: opts.mono });
    ctx.fillStyle = opts.color ?? INK;
    ctx.textAlign = opts.align ?? "left";
    ctx.fillText(opts.max ? fit(ctx, s, opts.max) : s, x, y);
    ctx.textAlign = "left";
  };
  const panel = (x: number, y: number, w2: number, h: number) => {
    ctx.fillStyle = SOFT;
    ctx.beginPath();
    ctx.roundRect(x, y, w2, h, 18);
    ctx.fill();
  };

  text(w.cardTag.toUpperCase(), L, 70, 13, { weight: 700, color: MUTED });
  text(d.title, L, 104, 30, { weight: 800 });
  text(d.only ? `${d.period} · ${d.only}` : d.period, L, 130, 13, { color: MUTED, mono: true, max: R - L });

  // the big number
  text(compact(d.tokens, f), L, 224, 80, { weight: 900 });
  text("Token", L + ctx.measureText(compact(d.tokens, f)).width + 12, 224, 22, { weight: 700, color: MUTED });
  // ~ 100k-word novel ≈ 130k tokens
  const books = d.tokens / 130_000;
  text(w.cardEquiv(books >= 100 ? Math.round(books).toLocaleString("en-US") : books.toFixed(1)), L, 256, 14, { color: MUTED });

  // the trend
  const ty = 290;
  panel(L - 12, ty, R - L + 24, 170);
  const s = d.series;
  if (s.length > 1) {
    const max = Math.max(...s) || 1;
    const x0 = L + 8;
    const x1 = R - 8;
    const y0 = ty + 150;
    const y1 = ty + 26;
    const X = (i: number) => x0 + (i / (s.length - 1)) * (x1 - x0);
    const Y = (v: number) => y0 - (v / max) * (y0 - y1);
    const lg = ctx.createLinearGradient(0, y1, 0, y0);
    lg.addColorStop(0, dark ? "rgba(129,140,248,.55)" : "rgba(99,102,241,.35)");
    lg.addColorStop(1, "rgba(99,102,241,0)");
    ctx.beginPath();
    ctx.moveTo(X(0), y0);
    s.forEach((v, i) => ctx.lineTo(X(i), Y(v)));
    ctx.lineTo(X(s.length - 1), y0);
    ctx.closePath();
    ctx.fillStyle = lg;
    ctx.fill();
    ctx.beginPath();
    s.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
    ctx.strokeStyle = dark ? "#a5b4fc" : "#6366f1";
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.stroke();
    const pi = s.indexOf(Math.max(...s));
    ctx.fillStyle = dark ? "#f0abfc" : "#db2777";
    ctx.beginPath();
    ctx.arc(X(pi), Y(s[pi]), 5, 0, Math.PI * 2);
    ctx.fill();
    if (d.peak) text(`${w.cardPeak} ${compact(d.peak.tokens, f)}`, Math.min(X(pi) + 10, R - 90), Math.max(Y(s[pi]) + 4, y1 + 4), 12, { weight: 700, color: dark ? "#f0abfc" : "#db2777" });
  }

  // four stats
  const sy = 488;
  const stats: [string, string][] = [
    [w.m_calls, full(d.totals.calls)],
    [w.m_cost, money(d.totals.cost, f)],
    [w.cacheHit, pct(d.hit, 0)],
    [w.output, compact(d.totals.output, f)],
  ];
  const sw = (R - L + 24 - 3 * 12) / 4;
  stats.forEach(([k, v], i) => {
    const x = L - 12 + i * (sw + 12);
    panel(x, sy, sw, 76);
    text(k, x + 14, sy + 28, 12, { color: MUTED });
    text(v, x + 14, sy + 58, 22, { weight: 800, max: sw - 24 });
  });

  // top keys and models
  const ky = 600;
  panel(L - 12, ky, (R - L) / 2 - 2, 170);
  panel((L + R) / 2 + 2, ky, (R - L) / 2 + 10, 170);
  text(w.cardTopKeys, L + 6, ky + 30, 13, { weight: 700, color: MUTED });
  text(w.cardTopModels, (L + R) / 2 + 20, ky + 30, 13, { weight: 700, color: MUTED });
  const colors = ["#6366f1", "#14b8a6", "#f59e0b", "#ec4899"];
  d.lines.slice(0, 4).forEach((l, i) => {
    const y = ky + 60 + i * 28;
    ctx.fillStyle = colors[i];
    ctx.beginPath();
    ctx.arc(L + 12, y - 5, 5, 0, Math.PI * 2);
    ctx.fill();
    text(l.name, L + 26, y, 14, { weight: 600, max: (R - L) / 2 - 110 });
    text(compact(l.tokens, f), (L + R) / 2 - 22, y, 13, { align: "right", color: MUTED, mono: true });
  });
  d.models.slice(0, 4).forEach((m, i) => {
    const y = ky + 60 + i * 28;
    const x = (L + R) / 2 + 20;
    text(m.name, x, y, 13.5, { weight: 600, mono: true, max: (R - L) / 2 - 90 });
    text(pct(m.share, 0), R - 4, y, 13, { align: "right", color: MUTED, mono: true });
  });

  text("novadesk · Key usage", L, H - 22, 12, { color: MUTED, weight: 600 });
  text(d.issued, R, H - 22, 12, { color: MUTED, align: "right", mono: true });
  return c;
}

export function draw(kind: Kind, d: Printout, f: Fmt, w: Words, opts: { accent: string; dark: boolean }): HTMLCanvasElement {
  switch (kind) {
    case "receipt": return drawReceipt(d, f, w);
    case "bill": return drawBill(d, f, w, opts.accent);
    case "card": return drawCard(d, f, w, opts.dark);
    case "pass": return drawPass(d, f, w, opts.accent);
    case "health": return drawHealth(d, f, w, opts.accent);
    case "award": return drawAward(d, f, w);
    case "calendar": return drawCalendar(d, f, w, opts.accent);
  }
}
