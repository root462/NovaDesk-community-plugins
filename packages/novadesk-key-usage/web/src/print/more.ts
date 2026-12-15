// The boarding pass, the health report, the certificate and the desk
// calendar, drawn on a canvas like the receipt (draw.ts).
import { compact, money, pct, type Fmt } from "@shared/format";
import { md } from "@shared/zone";
import type { Words } from "@/lib/i18n";
import type { Line, Printout } from "./data";
import { barcode, canvas, fit, font, MONO, twice } from "./draw";

const SERIF = `"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, "Times New Roman", serif`;

type Ctx = CanvasRenderingContext2D;
interface TextOpts {
  weight?: number;
  color?: string;
  align?: CanvasTextAlign;
  mono?: boolean;
  family?: string;
  max?: number;
}

function say(ctx: Ctx, s: string, x: number, y: number, size: number, o: TextOpts = {}) {
  font(ctx, size, { weight: o.weight, mono: o.mono, family: o.family });
  ctx.fillStyle = o.color ?? "#18181b";
  ctx.textAlign = o.align ?? "left";
  ctx.fillText(o.max ? fit(ctx, s, o.max) : s, x, y);
  ctx.textAlign = "left";
}

const NO_START = /^[，。、；：！？）」』》〉”’,.;:!?)\]]/;

// Break text into lines of at most `max` px: Chinese at any character,
// other scripts at spaces.
function wrap(ctx: Ctx, text: string, max: number): string[] {
  const bits = text.match(/[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]|[^\s\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]+\s*|\s+/g) ?? [];
  const lines: string[] = [];
  let cur = "";
  for (const b of bits) {
    // a closing mark stays at the end of its line, never starts one
    if (cur && !NO_START.test(b) && ctx.measureText(cur + b).width > max) {
      lines.push(cur.trimEnd());
      cur = b.trimStart();
    } else cur += b;
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines;
}

// "x (y)", or "x（y）" in Chinese
const paren = (w: Words, x: string, y: string) => (w.lang === "zh" ? `${x}（${y}）` : `${x} (${y})`);

function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

// "claude-opus-5" → "CO5", "gpt-6.1" → "G61", "deepseek-v4" → "DV4"
export function code(name: string): string {
  const parts = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  if (!parts.length) return "???";
  let c = parts.slice(0, 3).map((p) => p[0]).join("");
  const last = parts[Math.min(parts.length, 3) - 1];
  for (let i = 1; c.length < 3 && i < last.length; i += 1) c += last[i];
  return c.padEnd(3, "X");
}

const dayOf = (k: string) => new Date(`${k}T00:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const addD = (k: string, n: number) => keyOf(new Date(dayOf(k).getTime() + n * 86_400_000));
const mon0 = (k: string) => (dayOf(k).getUTCDay() + 6) % 7;

// ---- the boarding pass -------------------------------------------------------

const PASSES = 3;

export function drawPass(d: Printout, f: Fmt, w: Words, accent: string): HTMLCanvasElement {
  const W = 620;
  const lines = d.lines.slice(0, PASSES);
  const PH = 236;
  const GAP = 18;
  const more = d.lines.length - lines.length;
  const H = 24 + Math.max(1, lines.length) * (PH + GAP) + (more > 0 ? 18 : 0) + 6;
  const { c, ctx } = canvas(W, H);
  const BG = "#e9edf3";
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  if (!lines.length) {
    say(ctx, w.noData, W / 2, H / 2, 14, { align: "center", color: "#71717a" });
    return c;
  }
  const L = 22;
  const R = W - 22;
  const stubX = R - 168;
  lines.forEach((l, i) => {
    const y0 = 24 + i * (PH + GAP);
    // the ticket, with notches where it tears
    ctx.save();
    ctx.shadowColor = "rgba(15,23,42,.12)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = "#ffffff";
    rounded(ctx, L, y0, R - L, PH, 16);
    ctx.fill();
    ctx.restore();
    ctx.save();
    rounded(ctx, L, y0, R - L, PH, 16);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.fillRect(L, y0, R - L, 44);
    ctx.restore();
    ctx.fillStyle = BG;
    for (const yy of [y0, y0 + PH]) {
      ctx.beginPath();
      ctx.arc(stubX, yy, 11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = "#cbd5e1";
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(stubX, y0 + 54);
    ctx.lineTo(stubX, y0 + PH - 14);
    ctx.stroke();
    ctx.setLineDash([]);

    say(ctx, w.passAirline, L + 18, y0 + 28, 13, { weight: 800, color: "#ffffff", max: stubX - L - 150 });
    say(ctx, w.passBoarding, stubX - 14, y0 + 28, 11, { weight: 700, color: "rgba(255,255,255,.85)", align: "right" });
    say(ctx, l.name, stubX + 16, y0 + 28, 12, { weight: 700, color: "#ffffff", max: R - stubX - 30 });

    const top = l.children[0]?.name ?? "—";
    const perCall = l.calls ? l.cost / l.calls : 0;
    const cls = perCall >= 0.25 ? w.passFirst : perCall >= 0.05 ? w.passBusiness : w.passEconomy;
    const seat = `${((d.hour ?? 9) + i) % 30 + 1}${"ACDF"[i % 4]}`;
    const flight = `MG ${String(1000 + (l.calls % 9000))}`;
    const gate = `G${(l.tokens % 24) + 1}`;
    const date = d.fromDay === d.toDay ? md(d.fromDay) : `${md(d.fromDay)}–${md(d.toDay)}`;

    // from the gateway to the favourite model
    const ry = y0 + 100;
    const mx = L + 18;
    const toX = stubX - 22;
    say(ctx, w.passFrom, mx, y0 + 66, 10, { color: "#94a3b8", weight: 600 });
    say(ctx, w.passTo, toX, y0 + 66, 10, { color: "#94a3b8", weight: 600, align: "right" });
    say(ctx, "MGP", mx, ry, 34, { weight: 800, mono: true });
    say(ctx, code(top), toX, ry, 34, { weight: 800, mono: true, align: "right" });
    say(ctx, w.passGateway, mx, ry + 18, 11, { color: "#64748b" });
    say(ctx, top, toX, ry + 18, 11, { color: "#64748b", align: "right", max: 150 });
    const a0 = mx + 96;
    const a1 = toX - 106;
    ctx.strokeStyle = "#cbd5e1";
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(a0, ry - 11);
    ctx.lineTo(a1, ry - 11);
    ctx.stroke();
    ctx.setLineDash([]);
    plane(ctx, (a0 + a1) / 2, ry - 11, accent);

    const fields: [string, string][] = [
      [w.passPassenger, l.name],
      [w.passFlight, flight],
      [w.passDate, date],
      [w.passClass, cls],
      [w.passSeat, seat],
      [w.passGate, gate],
      [w.passLastCall, l.last],
      [w.passMiles, compact(l.tokens, f)],
    ];
    const colW = (stubX - L - 36) / 4;
    fields.forEach(([k, v], j) => {
      const x = mx + (j % 4) * colW;
      const y = y0 + 152 + Math.floor(j / 4) * 40;
      say(ctx, k, x, y, 9.5, { color: "#94a3b8", weight: 600, max: colW - 8 });
      say(ctx, v, x, y + 17, 13.5, { weight: 700, max: colW - 8, mono: j > 0 && j !== 3 });
    });

    // the stub
    const sx = stubX + 16;
    const sw = R - sx - 14;
    say(ctx, w.passFlight, sx, y0 + 70, 9.5, { color: "#94a3b8", weight: 600 });
    say(ctx, flight, sx, y0 + 87, 13, { weight: 700, mono: true });
    say(ctx, w.passSeat, sx + sw / 2 + 6, y0 + 70, 9.5, { color: "#94a3b8", weight: 600 });
    say(ctx, seat, sx + sw / 2 + 6, y0 + 87, 13, { weight: 700, mono: true });
    say(ctx, w.passMiles, sx, y0 + 114, 9.5, { color: "#94a3b8", weight: 600, max: sw });
    say(ctx, compact(l.tokens, f), sx, y0 + 142, 24, { weight: 800, color: accent, max: sw });
    say(ctx, `${w.calls(l.calls)} · ${money(l.cost, f)}`, sx, y0 + 160, 10.5, { color: "#64748b", max: sw });
    barcode(ctx, sx, y0 + 174, sw, 34, `${d.number}${l.name}`);
    say(ctx, `${d.number}-${i + 1}`, sx + sw / 2, y0 + 222, 9, { color: "#94a3b8", align: "center", mono: true });
  });
  if (more > 0) say(ctx, w.passMore(more), W / 2, H - 14, 11, { color: "#64748b", align: "center" });
  return c;
}

function plane(ctx: Ctx, x: number, y: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  // body, wings and tail, nose to the right
  ctx.moveTo(10, 0);
  ctx.lineTo(6, -1.6);
  ctx.lineTo(-1, -1.6);
  ctx.lineTo(-5, -8);
  ctx.lineTo(-8, -8);
  ctx.lineTo(-5, -1.6);
  ctx.lineTo(-8, -1.6);
  ctx.lineTo(-10, -4.5);
  ctx.lineTo(-11.5, -4.5);
  ctx.lineTo(-10.5, 0);
  ctx.lineTo(-11.5, 4.5);
  ctx.lineTo(-10, 4.5);
  ctx.lineTo(-8, 1.6);
  ctx.lineTo(-5, 1.6);
  ctx.lineTo(-8, 8);
  ctx.lineTo(-5, 8);
  ctx.lineTo(-1, 1.6);
  ctx.lineTo(6, 1.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ---- the health report ---------------------------------------------------------

const GRADE_COLORS = ["#dc2626", "#d97706", "#0d9488", "#16a34a"];

export function drawHealth(d: Printout, f: Fmt, w: Words, accent: string): HTMLCanvasElement {
  const W = 560;
  const INK = "#1e293b";
  const MUTED = "#64748b";
  const LINE = "#e2e8f0";
  const h = d.health;
  return twice(W, ({ ctx }, measuring) => {
    const L = 36;
    const R = W - 36;
    let y = 0;
    const t = (s: string, x: number, size: number, o: TextOpts = {}) => {
      if (!measuring) say(ctx, s, x, y, size, { color: INK, ...o });
    };
    const rule = (color = LINE, width = 1) => {
      if (measuring) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(L, y);
      ctx.lineTo(R, y);
      ctx.stroke();
    };
    if (!measuring) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, 100000);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, W, 5);
    }
    y = 40;
    // a cross for the clinic
    if (!measuring) {
      ctx.fillStyle = accent;
      ctx.fillRect(L, y - 13, 16, 5);
      ctx.fillRect(L + 5.5, y - 18.5, 5, 16);
    }
    t(w.healthCenter, L + 24, 12, { weight: 700, color: accent });
    y += 32;
    t(w.healthTitle, L, 24, { weight: 800 });

    // the score, a ring at the right
    if (!measuring) {
      const cx = R - 44;
      const cy = 66;
      const col = GRADE_COLORS[h.grade];
      ctx.lineWidth = 7;
      ctx.strokeStyle = "#f1f5f9";
      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = col;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(cx, cy, 34, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * h.score) / 100);
      ctx.stroke();
      ctx.lineCap = "butt";
      say(ctx, String(h.score), cx, cy + 6, 22, { weight: 800, align: "center", color: col });
      say(ctx, w.healthScore, cx, cy + 52, 10, { align: "center", color: MUTED });
      say(ctx, w.healthGrades[h.grade], cx, cy + 66, 11, { align: "center", color: col, weight: 700 });
    }
    y += 26;
    const facts: [string, string][] = [
      [w.healthPatient, d.only || w.allKeys],
      [w.healthPeriod, paren(w, d.period, d.title)],
      [w.healthDate, `${d.issued} · ${d.zone}`],
      [w.healthNo, d.number],
    ];
    facts.forEach(([k, v], i) => {
      const x = i % 2 ? L + 200 : L;
      t(k, x, 10, { color: MUTED });
      y += 15;
      t(v, x, 12, { weight: 600, max: i % 2 ? R - x - 110 : 190 });
      y -= 15;
      if (i % 2) y += 36;
    });
    y += 10;

    // the table
    const c1 = L + 200;
    const c2 = L + 320;
    const c3 = R;
    rule(INK, 1.5);
    y += 18;
    t(w.healthItem, L, 10.5, { color: MUTED, weight: 600 });
    t(w.healthResult, c1, 10.5, { color: MUTED, weight: 600, align: "right" });
    t(w.healthRef, c2, 10.5, { color: MUTED, weight: 600 });
    t(w.healthFlag, c3, 10.5, { color: MUTED, weight: 600, align: "right" });
    y += 10;
    rule();
    const names: Record<string, string> = { cache: w.h_cache, error: w.h_error, perCall: w.h_perCall, costCall: w.h_costCall, output: w.h_output, swing: w.h_swing, night: w.h_night, active: w.h_active };
    for (const it of h.items) {
      y += 24;
      const bad = it.flag !== "ok";
      t(names[it.id], L, 12.5, { max: c1 - L - 70 });
      t(`${it.value}${bad ? (it.flag === "high" ? " ↑" : " ↓") : ""}`, c1, 12.5, { align: "right", mono: true, weight: bad ? 800 : 500, color: bad ? "#dc2626" : INK });
      t(it.ref, c2, 11.5, { color: MUTED, mono: true });
      const flag = it.flag === "ok" ? w.h_ok : it.flag === "high" ? w.h_high : w.h_low;
      t(flag, c3, 11.5, { align: "right", weight: 700, color: bad ? "#dc2626" : "#16a34a" });
      y += 10;
      rule();
    }
    y += 30;
    t(w.healthAdvice, L, 13, { weight: 700 });
    font(ctx, 12);
    h.advice.forEach((a, i) => {
      const ls = wrap(ctx, a, R - L - 22);
      ls.forEach((ln, j) => {
        y += 20;
        if (j === 0) t(`${i + 1}.`, L, 12, { color: accent, weight: 700 });
        t(ln, L + 18, 12, { color: INK });
      });
    });
    y += 34;
    t(w.healthSign, R, 11, { align: "right", color: MUTED });
    // a round stamp left of the signature
    font(ctx, 11);
    const signW = ctx.measureText(w.healthSign).width;
    if (!measuring) {
      ctx.save();
      ctx.translate(R - signW - 40, y - 4);
      ctx.rotate(-0.25);
      ctx.strokeStyle = "rgba(220,38,38,.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.stroke();
      say(ctx, w.lang === "zh" ? "已检" : "CHECKED", 0, w.lang === "zh" ? 5 : 3, w.lang === "zh" ? 15 : 8.5, { align: "center", weight: 800, color: "rgba(220,38,38,.75)" });
      ctx.restore();
    }
    y += 26;
    t(w.healthNote, L, 10, { color: MUTED, max: R - L });
    return y + 30;
  });
}

// ---- the certificate ------------------------------------------------------------

export function drawAward(d: Printout, f: Fmt, w: Words): HTMLCanvasElement {
  const W = 620;
  const RED = "#b91c1c";
  const GOLD = "#b8860b";
  const INK = "#3f2a14";
  const PAPER = "#fffaf0";
  const zh = w.lang === "zh";
  const top: Line | undefined = d.lines[0];
  return twice(W, ({ ctx }, measuring) => {
    let y = 0;
    const t = (s: string, x: number, size: number, o: TextOpts = {}) => {
      if (!measuring) say(ctx, s, x, y, size, { color: INK, family: SERIF, ...o });
    };
    const L = 70;
    const R = W - 70;
    y = 92;
    t(w.awardTitle, W / 2, zh ? 44 : 30, { align: "center", weight: 900, color: RED });
    y += 54;
    if (!top) {
      t(w.noData, W / 2, 16, { align: "center" });
      y += 40;
    } else {
      t(zh ? `${w.awardTo}：` : w.awardTo, L, 15, {});
      y += 44;
      t(top.name, W / 2, 30, { align: "center", weight: 800, max: R - L });
      if (!measuring) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(L + 40, y + 10);
        ctx.lineTo(R - 40, y + 10);
        ctx.stroke();
      }
      y += 46;
      font(ctx, 15, { family: SERIF });
      const indent = zh ? "　　" : "";
      for (const ln of wrap(ctx, indent + w.awardBody(d.title, w.awardTop, compact(d.tokens, f)), R - L)) {
        t(ln, L, 15, {});
        y += 28;
      }
      t(`${indent}${w.awardEnd}`, L, 15, {});
      y += 40;
      if (d.mentions.length) {
        t(`— ${w.awardMentions} —`, W / 2, 12.5, { align: "center", weight: 700, color: GOLD });
        for (const m of d.mentions) {
          y += 22;
          const v = m.metric === "hit" ? pct(m.amount, 0) : m.metric === "calls" ? w.calls(m.amount) : m.metric === "share" ? pct(m.amount, 0) : `${money(m.amount, f)} / 1M`;
          t(`${m.title}`, W / 2 - 12, 12.5, { align: "right", weight: 700, color: RED });
          t(paren(w, m.name, v), W / 2 + 4, 12.5, { max: R - W / 2 - 4 });
        }
        y += 14;
      }
    }
    y += 40;
    const sealY = y;
    t(w.awardSeal, R, 13, { align: "right", weight: 700 });
    y += 22;
    t(d.issued.slice(0, 10), R, 12.5, { align: "right", mono: true, family: MONO });
    const H = y + 56;
    if (!measuring) {
      // the paper and its double border go under the text drawn so far
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.strokeStyle = RED;
      ctx.lineWidth = 2;
      ctx.strokeRect(30, 30, W - 60, H - 60);
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 6;
      ctx.strokeRect(16, 16, W - 32, H - 32);
      // corner flourishes
      ctx.fillStyle = GOLD;
      for (const [cx, cy] of [[30, 30], [W - 30, 30], [30, H - 30], [W - 30, H - 30]]) {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 9);
        ctx.lineTo(cx + 9, cy);
        ctx.lineTo(cx, cy + 9);
        ctx.lineTo(cx - 9, cy);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      seal(ctx, R - 60, sealY - 4, w.awardSeal, RED);
    }
    return H;
  });
}

// A round red seal with its text along the rim and a star in the middle.
function seal(ctx: Ctx, x: number, y: number, text: string, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.12);
  ctx.globalAlpha = 0.82;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 38, 0, Math.PI * 2);
  ctx.stroke();
  // the star
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 ? 6 : 15;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  // the rim text, over the top half and down the sides
  const chars = [...text];
  const r = 29;
  font(ctx, chars.length > 12 ? 8.5 : 10, { weight: 700, family: SERIF });
  const widths = chars.map((ch) => ctx.measureText(ch).width + 1.2);
  const total = widths.reduce((a, b) => a + b, 0);
  const span = Math.min(Math.PI * 1.5, total / r);
  const k = span / total;
  ctx.textAlign = "center";
  let a = -Math.PI / 2 - span / 2;
  chars.forEach((ch, i) => {
    const mid = a + (widths[i] * k) / 2;
    a += widths[i] * k;
    ctx.save();
    ctx.rotate(mid + Math.PI / 2);
    ctx.fillText(ch, 0, -r + 2);
    ctx.restore();
  });
  ctx.textAlign = "left";
  ctx.restore();
}

// ---- the desk calendar ------------------------------------------------------------

export function drawCalendar(d: Printout, f: Fmt, w: Words, accent: string): HTMLCanvasElement {
  const W = 600;
  const INK = "#1f2937";
  const MUTED = "#6b7280";
  const by = new Map(d.daily.map((x) => [x.day, x]));
  // a month's page when the range sits in one month, else the weeks it
  // spans (the last six at most)
  const sameMonth = d.fromDay.slice(0, 7) === d.toDay.slice(0, 7);
  let first: string;
  let last: string;
  if (sameMonth) {
    const m1 = `${d.toDay.slice(0, 7)}-01`;
    first = addD(m1, -mon0(m1));
    const next = keyOf(new Date(Date.UTC(Number(d.toDay.slice(0, 4)), Number(d.toDay.slice(5, 7)), 1)));
    const end = addD(next, -1);
    last = addD(end, 6 - mon0(end));
  } else {
    const from = d.fromDay > addD(d.toDay, -41) ? d.fromDay : addD(d.toDay, -41);
    first = addD(from, -mon0(from));
    last = addD(d.toDay, 6 - mon0(d.toDay));
  }
  const days: string[] = [];
  for (let k = first; k <= last; k = addD(k, 1)) days.push(k);
  const weeks = Math.ceil(days.length / 7);
  const L = 28;
  const R = W - 28;
  const cw = (R - L) / 7;
  const ch = 70;
  const gridY = 168;
  const H = gridY + weeks * ch + 96;
  const { c, ctx } = canvas(W, H);

  ctx.fillStyle = "#f3f4f6";
  ctx.fillRect(0, 0, W, H);
  // the page
  ctx.fillStyle = "#ffffff";
  rounded(ctx, 14, 26, W - 28, H - 40, 14);
  ctx.fill();
  // the header band and the binder rings
  ctx.save();
  rounded(ctx, 14, 26, W - 28, H - 40, 14);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(14, 26, W - 28, 92);
  ctx.restore();
  for (let i = 0; i < 9; i += 1) {
    const x = 50 + (i * (W - 100)) / 8;
    ctx.fillStyle = "#d1d5db";
    rounded(ctx, x - 4, 10, 8, 30, 4);
    ctx.fill();
    ctx.fillStyle = "#9ca3af";
    ctx.beginPath();
    ctx.arc(x, 36, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const [y1, m1] = d.toDay.split("-").map(Number);
  say(ctx, w.calTitle, L + 6, 66, 12, { weight: 700, color: "rgba(255,255,255,.85)" });
  say(ctx, sameMonth ? w.monthName(y1, m1) : `${d.fromDay} – ${d.toDay}`, L + 6, 100, 26, { weight: 800, color: "#ffffff" });
  say(ctx, d.only || d.title, R - 6, 100, 12, { align: "right", color: "rgba(255,255,255,.9)", max: 220 });
  say(ctx, compact(d.tokens, f), R - 6, 72, 20, { align: "right", weight: 800, color: "#ffffff" });

  w.heatDays.forEach((n, i) => say(ctx, n, L + i * cw + cw / 2, gridY - 14, 11, { align: "center", color: i >= 5 ? "#ef4444" : MUTED, weight: 600 }));
  const max = Math.max(1, ...d.daily.map((x) => x.tokens));
  const peak = d.daily.reduce<{ day: string; tokens: number } | null>((a, x) => (x.tokens > 0 && (!a || x.tokens > a.tokens) ? x : a), null);
  days.forEach((k, i) => {
    const x = L + (i % 7) * cw;
    const y = gridY + Math.floor(i / 7) * ch;
    const inRange = k >= d.fromDay && k <= d.toDay;
    const s = by.get(k);
    const future = k > d.today;
    // the cell
    ctx.fillStyle = "#f9fafb";
    rounded(ctx, x + 2, y + 2, cw - 4, ch - 4, 8);
    ctx.fill();
    if (inRange && s && s.tokens > 0) {
      ctx.save();
      ctx.globalAlpha = 0.1 + 0.75 * Math.sqrt(s.tokens / max);
      ctx.fillStyle = accent;
      rounded(ctx, x + 2, y + 2, cw - 4, ch - 4, 8);
      ctx.fill();
      ctx.restore();
    }
    const strong = inRange && s && s.tokens / max > 0.45;
    const fg = strong ? "#ffffff" : INK;
    const dim = !inRange || future;
    say(ctx, String(Number(k.slice(8))), x + 10, y + 19, 12, { weight: 700, color: dim ? "#d1d5db" : fg });
    if (k === d.today) {
      ctx.strokeStyle = strong ? "#ffffff" : accent;
      ctx.lineWidth = 2;
      rounded(ctx, x + 3, y + 3, cw - 6, ch - 6, 7);
      ctx.stroke();
    }
    if (inRange && s && s.tokens > 0) {
      say(ctx, compact(s.tokens, f), x + cw - 9, y + 42, 14, { align: "right", weight: 800, color: fg, max: cw - 16 });
      say(ctx, s.top, x + cw - 9, y + 58, 9, { align: "right", color: strong ? "rgba(255,255,255,.85)" : MUTED, max: cw - 16, mono: true });
    }
    if (peak && k === peak.day) say(ctx, "★", x + cw - 10, y + 19, 12, { align: "right", color: strong ? "#fde047" : "#f59e0b" });
  });

  const fy = gridY + weeks * ch + 30;
  const active = d.daily.filter((x) => x.calls > 0).length;
  const facts = [
    `${w.m_total} ${compact(d.tokens, f)}`,
    `${w.activeDays} ${active}`,
    peak ? `★ ${w.calPeak} ${md(peak.day)} · ${compact(peak.tokens, f)}` : "",
  ].filter(Boolean);
  say(ctx, facts.join("   "), L + 4, fy, 12, { weight: 600, color: INK, max: R - L });
  say(ctx, w.calLegend, L + 4, fy + 22, 10.5, { color: MUTED, max: R - L - 120 });
  say(ctx, `${d.number} · ${d.issued}`, R - 4, fy + 22, 10, { color: "#9ca3af", align: "right", family: MONO });
  return c;
}

