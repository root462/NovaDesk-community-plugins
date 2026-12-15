// Server-rendered page. Behind an access proxy the page frame cannot fetch()
// and module scripts are unsafe, so everything is rendered here: inline CSS,
// inline SVG, and plain links / GET forms for every interaction. One small inline script
// (src/nav.mjs) only keeps the scroll position and shows a loading skeleton while the next
// page comes; without it every link and form still works.
import { VERSION } from "./config.mjs";
import { BIRD_DEFS, NAV_CSS, NAV_JS } from "./nav.mjs";
import { pickLang, translator } from "./i18n.mjs";

// [key, days back]; "today" starts at local midnight, "custom" uses ?from=&to= (local dates).
export const RANGES = [
  ["today", null], ["24h", 1], ["7d", 7], ["30d", 30], ["90d", 90], ["1y", 365], ["all", null], ["custom", null],
];
const HOURLY = new Set(["today", "24h"]);
export const VIEWS = ["overview", "requests", "sessions"];
const SORTS = ["tokens", "cost", "calls", "recent"];
export const PAGE_SIZES = [20, 50, 100];
export const PAGE_SIZE = { requests: 20, sessions: 20 };
// Short lists (machines, agents, models, providers, speed) show this many; the rest unfold in place.
export const FOLD_AT = 8;
const HEAT_METRICS = ["tokens", "calls", "cost"];
const HEAT_CLS = { tokens: "ht", calls: "hn", cost: "hc" };
const HEAT_BG = [null, "color-mix(in srgb,var(--accent) 28%,var(--line-2))", "color-mix(in srgb,var(--accent) 50%,var(--line-2))", "color-mix(in srgb,var(--accent) 74%,var(--line-2))", "var(--accent)"];
export const HEAT_DAYS = 371;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => DATE_RE.test(s || "") && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const nf = new Intl.NumberFormat("en-US");
const fmtInt = (n) => nf.format(Math.round(Number(n) || 0));
const fmtCost = (n) => `$${(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/**
 * A token count as a short number, by novadesk's own rule (fmtN in its app.js): 133M, or in
 * Chinese with the 万/亿 units 1.33 亿 and 68.1 万 (億 and 萬 in Traditional).
 */
export function tokFormat(lang, chineseUnits) {
  if (chineseUnits && hasChineseUnits(lang)) {
    const [yi, wan] = lang === "zh-TW" ? ["億", "萬"] : ["亿", "万"];
    return (n) => {
      n = Number(n) || 0;
      if (n >= 1e8) return `${+(n / 1e8).toFixed(2)} ${yi}`;
      if (n >= 1e4) return `${+(n / 1e4).toFixed(1)} ${wan}`;
      return String(n);
    };
  }
  return (n) => {
    n = Number(n) || 0;
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e7) return `${Math.round(n / 1e6)}M`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e5) return `${Math.round(n / 1e3)}K`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(n);
  };
}
/** 万 and 亿 are Chinese's alone: in English a count is always K, M and B. */
const hasChineseUnits = (lang) => lang === "zh" || lang === "zh-TW";

export function parseQuery(params) {
  let range = RANGES.some(([k]) => k === params.get("range")) ? params.get("range") : "today";
  let from = validDate(params.get("from")) ? params.get("from") : "";
  let to = validDate(params.get("to")) ? params.get("to") : "";
  if (range !== "custom") from = to = "";
  else if (!from && !to) range = "today";
  else if (from && to && from > to) [from, to] = [to, from];
  const computer = /^[a-z0-9:._-]{1,80}$/i.test(params.get("m") || "") ? params.get("m") : "";
  const model = (params.get("model") || "").slice(0, 200);
  const theme = ["dark", "light"].includes(params.get("theme")) ? params.get("theme") : "";
  const view = VIEWS.includes(params.get("v")) ? params.get("v") : "overview";
  const agent = /^[a-z0-9._-]{1,60}$/i.test(params.get("a") || "") ? params.get("a") : "";
  const hm = HEAT_METRICS.includes(params.get("hm")) ? params.get("hm") : "tokens";
  const search = (params.get("s") || "").trim().slice(0, 100);
  const page = Math.min(10000, Math.max(0, Math.floor(Number(params.get("p")) || 0)));
  const sort = SORTS.includes(params.get("ss")) ? params.get("ss") : "tokens";
  const size = PAGE_SIZES.includes(Number(params.get("n"))) ? Number(params.get("n")) : 0;
  // Token totals with cache reads and writes (?tc=1) or without (?tc=0); null = the saved choice.
  const cache = params.get("tc") === "1" ? true : params.get("tc") === "0" ? false : null;
  // Token units picked on this click (?u=zh / ?u=en); null = the saved choice, else novadesk's setting.
  const units = ["zh", "en"].includes(params.get("u")) ? params.get("u") : null;
  return { view, range, from, to, computer, model, agent, search, page, sort, size, hm, cache, units, theme, tk: serializeTokens(parseTokens(params.get("tk"))), back: parseBack(params.get("back")), lang: pickLang(params.get("lang")) };
}

/**
 * The plugin's launcher page (page/index.html under novadesk), handed over by page/boot.js as
 * "?back=…" so the dashboard can link to the setup screen. Only an http(s) URL to an
 * index.html, without credentials, query or fragment, passes.
 */
export function parseBack(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 1000) return "";
  try {
    const u = new URL(raw);
    if (/^(?:javascript|data|blob|file|about|vbscript):$/i.test(u.protocol) || u.username || u.password || !u.pathname.endsWith("/index.html")) return "";
    u.search = "";
    u.hash = "";
    return u.href;
  } catch {
    return "";
  }
}

/**
 * novadesk's Windows window serves its pages from http://wails.localhost, which only its
 * own frames can open: this page comes straight from 127.0.0.1 there (novadesk.service is
 * "" in the app window), so a link back to the launcher goes out to the network and is
 * refused. The Settings button then opens a page of ours that says how to get there.
 */
export function backUnreachable(back) {
  try {
    return new URL(back).hostname === "wails.localhost";
  } catch {
    return false;
  }
}

/** Query that keeps the page's look and the way back across our own pages. */
export function keepQuery(q) {
  const p = new URLSearchParams();
  if (q.theme) p.set("theme", q.theme);
  if (q.tk) p.set("tk", q.tk);
  if (q.back) p.set("back", q.back);
  if (q.lang) p.set("lang", q.lang);
  return p.toString();
}

export const settingsHref = (q) => (!q.back ? "" : backUnreachable(q.back) ? `settings?${keepQuery(q)}` : `${q.back}?setup=1`);

// novadesk window theme tokens, handed over by page/boot.js as "?tk=bg:1a1a1e,fg:ededf1,…".
// Only known keys and hex colours pass, so nothing but a colour reaches the CSS.
export const TOKEN_KEYS = ["bg", "fg", "fg-2", "line", "card", "muted", "accent", "accent-soft", "accent-fg", "green", "amber", "red"];
/**
 * The first thing in <head>: the page's color scheme and background, so the blank moment
 * between pages is the page's own color. WebKit (novadesk for Mac) paints that moment white
 * in the sandboxed frame until the big <style> below has arrived and applied.
 */
export function earlyPaint(theme, tokens) {
  const scheme = theme === "dark" ? "dark" : theme === "light" ? "light" : "light dark";
  const bg = tokens.bg
    ? `html{background:${tokens.bg}}`
    : theme === "dark" ? "html{background:#1a1a1e}"
    : theme === "light" ? "html{background:#ffffff}"
    : "html{background:#ffffff}@media (prefers-color-scheme:dark){html{background:#1a1a1e}}";
  return `<meta name="color-scheme" content="${scheme}"><style>${bg}</style>`;
}

export function parseTokens(raw) {
  const out = {};
  for (const part of String(raw || "").slice(0, 600).split(",")) {
    const i = part.indexOf(":");
    const k = part.slice(0, i);
    const v = part.slice(i + 1).toLowerCase();
    if (i > 0 && TOKEN_KEYS.includes(k) && /^[0-9a-f]{3,8}$/.test(v)) out[k] = `#${v}`;
  }
  return out;
}
const serializeTokens = (t) => Object.entries(t).map(([k, v]) => `${k}:${v.slice(1)}`).join(",");

/** Offset of timeZone from UTC at ms, in ms (host zone when timeZone is empty). */
function zoneOffset(ms, timeZone) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || undefined, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

/** UTC ms of local midnight starting day "YYYY-MM-DD" in timeZone. */
export function zonedMidnight(day, timeZone) {
  const guess = Date.parse(`${day}T00:00:00Z`);
  let t = guess - zoneOffset(guess, timeZone);
  t = guess - zoneOffset(t, timeZone); // settle across a DST change
  return t;
}

const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** { since, until } in ms for the query's range (null = open end). */
export function rangeBounds(q, timeZone, now = Date.now()) {
  if (q.range === "today") return { since: zonedMidnight(dayKeyFn(timeZone)(now), timeZone), until: null };
  if (q.range === "custom") {
    return { since: q.from ? zonedMidnight(q.from, timeZone) : null, until: q.to ? zonedMidnight(nextDay(q.to), timeZone) : null };
  }
  const days = RANGES.find(([k]) => k === q.range)?.[1];
  return { since: days == null ? null : now - days * 86400000, until: null };
}

/** Kept for callers that only know a range key. */
export function sinceFor(range, now = Date.now(), timeZone = "") {
  return rangeBounds({ range }, timeZone, now).since;
}

/** Page language: the "language" option if set, else novadesk's (?lang=), else English. */
export const pageLang = (q, options = {}) => pickLang(options.language) || q.lang || "en";

// Any link that changes something other than the page starts at page 0.
function href(q, patch = {}) {
  const p = new URLSearchParams();
  const m = { ...q, page: 0, ...patch };
  if (m.view && m.view !== "overview") p.set("v", m.view);
  if (m.range && m.range !== "today") p.set("range", m.range);
  if (m.range === "custom") {
    if (m.from) p.set("from", m.from);
    if (m.to) p.set("to", m.to);
  }
  if (m.computer) p.set("m", m.computer);
  if (m.model) p.set("model", m.model);
  if (m.agent) p.set("a", m.agent);
  if (m.hm && m.hm !== "tokens") p.set("hm", m.hm);
  if (m.search) p.set("s", m.search);
  if (m.page) p.set("p", String(m.page));
  if (m.sort && m.sort !== "tokens") p.set("ss", m.sort);
  if (m.size) p.set("n", String(m.size));
  if (m.cache) p.set("tc", "1");
  // Only the units switch itself sets ?u=: it is saved on that click, so other links don't repeat it.
  if (patch.units) p.set("u", patch.units);
  if (m.theme) p.set("theme", m.theme);
  if (m.tk) p.set("tk", m.tk);
  if (m.back) p.set("back", m.back);
  if (m.lang) p.set("lang", m.lang);
  if (m.sync) p.set("sync", "1");
  const s = p.toString();
  return s ? `?${s}` : "?";
}

function dayKeyFn(timeZone) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" });
  return (ms) => f.format(new Date(ms));
}

export function foldDays(buckets, timeZone) {
  const key = dayKeyFn(timeZone);
  const days = new Map();
  for (const b of buckets) {
    const d = key(Number(b.b) * 900000);
    const cur = days.get(d) || { day: d, calls: 0, cost: 0 };
    cur.calls += Number(b.calls) || 0;
    cur.cost += Number(b.cost) || 0;
    days.set(d, cur);
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** Fill gaps so the chart has one bar per day between first and last. */
function fillDays(days) {
  if (days.length < 2) return days;
  const out = [];
  const byDay = new Map(days.map((d) => [d.day, d]));
  const start = Date.parse(`${days[0].day}T00:00:00Z`);
  const end = Date.parse(`${days[days.length - 1].day}T00:00:00Z`);
  for (let t = start; t <= end && out.length < 5000; t += 86400000) {
    const k = new Date(t).toISOString().slice(0, 10);
    out.push(byDay.get(k) || { day: k, calls: 0, cost: 0 });
  }
  return out;
}

function niceMax(v) {
  if (v <= 0) return 1;
  const e = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * e).find((m) => m >= v);
}

/** One slot per hour from since to now, labelled in timeZone (for "today" and "24h"). */
export function foldHours(buckets, since, now, timeZone) {
  const H = 3600000;
  const start = Math.floor(since / H) * H;
  const n = Math.max(1, Math.min(48, Math.floor((now - start) / H) + 1));
  const lab = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || undefined, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = dayKeyFn(timeZone);
  const slots = Array.from({ length: n }, (_, i) => ({ t: start + i * H, calls: 0, cost: 0 }));
  for (const b of buckets) {
    const i = Math.floor((Number(b.b) * 900000 - start) / H);
    if (i >= 0 && i < n) { slots[i].calls += Number(b.calls) || 0; slots[i].cost += Number(b.cost) || 0; }
  }
  return slots.map((x) => ({ label: lab.format(new Date(x.t)), tip: `${day(x.t)} ${lab.format(new Date(x.t))}`, calls: x.calls, cost: x.cost }));
}

function chart(slots, t, title) {
  if (!slots.length) return `<div class="empty">${esc(t("noCalls"))}</div>`;
  const max = niceMax(Math.max(...slots.map((d) => d.cost)));
  // Gap between bars as a share of each slot, like the old SVG chart.
  const g = slots.length <= 60 ? 11 : slots.length <= 160 ? 6 : 0;
  const bars = slots.map((d) => {
    const h = d.cost > 0 ? Math.max(1.5, (d.cost / max) * 100) : 0;
    const tip = `${d.tip}\n${fmtCost(d.cost)} · ${t("callsN", { n: fmtInt(d.calls) })}`;
    return `<i${h ? "" : ' class="z"'} style="--h:${h.toFixed(1)}%" tabindex="-1" data-tip="${esc(tip)}"></i>`;
  }).join("");
  return `<div class="chart-head"><span>${esc(title)}</span><span>${fmtCost(max)}</span></div>
<div class="chart" role="img" aria-label="${esc(title)}" style="--w:${100 - g}%">${bars}</div>
<div class="axis"><span>${esc(slots[0].label)}</span><span>${esc(slots[Math.floor(slots.length / 2)].label)}</span><span>${esc(slots[slots.length - 1].label)}</span></div>`;
}

function ago(ms, now, t) {
  if (!ms) return "—";
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 90) return t("justNow");
  if (s < 5400) return t("minAgo", { n: Math.round(s / 60) });
  if (s < 172800) return t("hAgo", { n: Math.round(s / 3600) });
  return t("dAgo", { n: Math.round(s / 86400) });
}

function fmtTime(ms, timeZone) {
  if (!ms) return "—";
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
}

/** Fold hourly rows ({h, calls, cost, tokens}) into totals per local date ("YYYY-MM-DD" in timeZone). */
export function foldHeatDays(hourly, timeZone) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" });
  const days = new Map();
  for (const r of hourly || []) {
    const d = f.format(new Date(Number(r.h) * 3600000));
    const c = days.get(d) || { calls: 0, cost: 0, tokens: 0 };
    c.calls += Number(r.calls) || 0;
    c.cost += Number(r.cost) || 0;
    c.tokens += Number(r.tokens) || 0;
    days.set(d, c);
  }
  return days;
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The last 53 weeks as a weekday × week grid, one cell per day, like novadesk's usage heatmap. */
function dayHeatmap(days, { q, t, T, lang, tz, now, fmtTok }) {
  const today = Date.parse(fmtTime(now, tz).slice(0, 10) + "T00:00:00Z");
  const back = today - (HEAT_DAYS - 7) * 86400000;
  const start = back - ((new Date(back).getUTCDay() + 6) % 7) * 86400000; // that week's Monday
  // Every cell carries its level for all three metrics; radio buttons + CSS pick which one colours the grid,
  // so switching metric doesn't reload the page (a reload jumped back to the top).
  const level = Object.fromEntries(HEAT_METRICS.map((m) => {
    const nz = [...days.entries()].filter(([d, c]) => d >= isoDay(start) && c[m] > 0).map(([, c]) => c[m]).sort((a, b) => a - b);
    const cut = [0.25, 0.5, 0.75].map((p) => nz[Math.floor(p * nz.length)] ?? Infinity);
    return [m, (v) => (!(v > 0) ? 0 : v < cut[0] ? 1 : v < cut[1] ? 2 : v < cut[2] ? 3 : 4)];
  }));
  const dateF = new Intl.DateTimeFormat(lang, { timeZone: "UTC", year: "numeric", month: "long", day: "numeric", weekday: "short" });
  const monF = new Intl.DateTimeFormat(lang, { timeZone: "UTC", month: "short" });
  const wdF = new Intl.DateTimeFormat(lang, { timeZone: "UTC", weekday: "short" });
  const weeks = Math.floor((today - start) / 604800000) + 1;
  // Every row gets a label cell (odd rows blank) so the sticky weekday column is solid while weeks scroll under it.
  let out = [0, 1, 2, 3, 4, 5, 6].map((r) => `<span class="wd" style="grid-area:${r + 2}/1">${r % 2 ? "" : esc(wdF.format(new Date(start + r * 86400000)))}</span>`).join("");
  const months = [];
  for (let ms = start, i = 0; ms <= today; ms += 86400000, i++) {
    const d = isoDay(ms), col = Math.floor(i / 7) + 2, c = days.get(d);
    if (d.endsWith("-01") || i === 0) months.push([col, ms]);
    const tip = `${dateF.format(new Date(ms))}\n${t("heatDayTip", { t: fmtTok(c?.tokens || 0), n: fmtInt(c?.calls || 0), c: fmtCost(c?.cost || 0) })}`;
    out += `<i class="${HEAT_METRICS.map((m) => `${HEAT_CLS[m]}${level[m](c?.[m] || 0)}`).join(" ")}" style="grid-area:${(i % 7) + 2}/${col}" tabindex="-1" data-tip="${esc(tip)}"></i>`;
  }
  // A month label sits over the week it starts in and runs to the next label; drop one that would be cramped.
  const labels = months.filter(([col], k) => (months[k + 1] ? months[k + 1][0] : weeks + 2) - col >= 2);
  out += labels.map(([col, ms], k) => `<span class="mo" style="grid-area:1/${col}/2/${labels[k + 1] ? labels[k + 1][0] : weeks + 2}">${esc(monF.format(new Date(ms)))}</span>`).join("");
  const radios = HEAT_METRICS.map((m) => `<input type="radio" class="hmr" name="hm" id="hm-${m}"${m === q.hm ? " checked" : ""}>`).join("");
  const seg = HEAT_METRICS.map((m) => `<label for="hm-${m}">${T(`hm.${m}`)}</label>`).join("");
  return `${radios}<div class="heat-head"><div><div class="ht">${T("heatTitle")}</div><div class="hs">${T("heatSub", { n: weeks })}</div></div><nav class="seg">${seg}</nav></div>
<div class="heat-scroll"><div class="heat-grid" role="img" aria-label="${T("heatTitle")}" style="--wk:${weeks}">${out}</div></div>
<div class="heat-legend">${T("less")}${[0, 1, 2, 3, 4].map((l) => `<i class="l${l}"></i>`).join("")}${T("more")}</div>`;
}

function fmtDur(ms) {
  const m = Math.round((Number(ms) || 0) / 60000);
  if (m < 1) return "<1m";
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

function fmtMs(ms) {
  ms = Number(ms) || 0;
  if (!ms) return "—";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}

/** Cards on a phone, a table elsewhere: the table scrolls sideways when it does not fit. */
const tw = (inner) => `<div class="card tw">${inner}</div>`;
/**
 * A table whose rows past FOLD_AT sit in a hidden <tbody class="more">, unfolded in place by a
 * checkbox + CSS (no reload, no script). rows: array of <tr> strings.
 */
export function foldTable(id, head, rows, empty, T, cls = "card") {
  const shown = rows.slice(0, FOLD_AT).join("") || empty;
  const rest = rows.slice(FOLD_AT);
  if (!rest.length) return `<div class="${cls}"><table>${head}<tbody>${shown}</tbody></table></div>`;
  return `<div class="fold"><input type="checkbox" class="mor" id="more-${id}"><div class="${cls}"><table>${head}<tbody>${shown}</tbody><tbody class="more">${rest.join("")}</tbody></table></div>
<label class="morel" for="more-${id}"><span class="all">${T("showAll", { n: rows.length })} ▾</span><span class="less">${T("showLess")} ▴</span></label></div>`;
}

/**
 * The upload map at the top of the overview, after novadesk's routing view. Data really
 * travels: each computer's reporter pushes its days to the Git archive repo, and this
 * computer's aggregator pulls the repo into its own archive. So: computer cards → the
 * Git repo → this archive. A wire whose computer uploaded within `windowMs` flows and a
 * novadesk flies it; an older one keeps its last line, still; one that never uploaded is
 * faint. A novadesk perches on the repo and idles. SVG + CSS + SMIL, no script: the page
 * is drawn once per load, so it updates on a reload or a Sync.
 */
export const FLOW = { cardH: 46, gap: 8, hubH: 78, wire: 112 };
// novadesk's flying novadesk (routing plugin, MIT): facing right, origin at the beak tip.
const FLIER = '<g class="fl-wing far"><path d="M-14.5 -3.4C-16.5 -9.5 -14.2 -15 -8.6 -18.6C-9.4 -12.6 -9.6 -7.4 -9.2 -3.2Z"/></g>'
  + '<path class="fl-b" d="M-31.5 3.1L-18.6 -1.8L-17.4 1.2L-30.8 4.6Z"/>'
  + '<ellipse class="fl-b" cx="-12.2" cy="-1.4" rx="7.6" ry="3.9"/><ellipse class="fl-belly" cx="-12.8" cy="0.4" rx="4.3" ry="1.6"/>'
  + '<circle class="fl-b" cx="-4.9" cy="-3.7" r="3.1"/><path class="fl-b" d="M-2.3 -4.8L1.4 -3.3L-2.3 -2.2Z"/>'
  + '<g class="fl-wing near"><path d="M-15.6 -3.2C-17.8 -10.2 -15.2 -16.4 -8.4 -20.4C-9.3 -13.6 -9.4 -7.8 -8.8 -2.8Z"/><path class="bar" d="M-14.6 -5.6C-15.4 -10.4 -13.8 -14.4 -10.4 -17.2"/></g>';
// One flight along `d` (raised into an arc), then a rest: fly 55% of `dur`, gone the rest.
function flight(d, dur, begin) {
  const b = `begin="${begin}s" dur="${dur}s" repeatCount="indefinite"`;
  return `<g class="fl-fly" opacity="0"><animateMotion ${b} path="${d}" keyPoints="0;1;1" keyTimes="0;.55;1" calcMode="linear"/>`
    + `<animate attributeName="opacity" ${b} values="0;1;1;0;0" keyTimes="0;.06;.5;.56;1"/><g transform="scale(.74)">${FLIER}</g></g>`;
}
const PERCH = '<svg class="fl-perch" viewBox="0 0 44 44" aria-hidden="true"><g class="pb"><use href="#bird" clip-path="url(#bird-body)"/><g class="tail"><use href="#bird" clip-path="url(#bird-tail)"/></g><g class="wing"><use href="#bird" clip-path="url(#bird-wing)"/></g></g></svg>';
const GIT = '<svg class="fl-git" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="3.5" r="1.8"/><circle cx="4" cy="12.5" r="1.8"/><circle cx="12" cy="5.5" r="1.8"/><path d="M4 5.3v5.4M12 7.3c0 3-8 1.6-8 3.4"/></svg>';
export function flowMap({ health, byComputer = [], now, t, T, label, windowMs, selfName = "", repo = "", pulledAt = null, everyMin = 10 }) {
  if (!repo) return "";
  const calls = new Map(byComputer.map((r) => [r.computer, r.calls]));
  const seen = (h) => h.lastPush || null;
  const all = health.filter((h) => !h.computer.startsWith("via:") && (h.reporting || h.self))
    .map((h) => ({ h, at: seen(h) }))
    .sort((a, b) => (b.at || 0) - (a.at || 0) || (calls.get(b.h.computer) || 0) - (calls.get(a.h.computer) || 0));
  if (!all.length) return "";
  const state = (at) => (!at ? "none" : now - at <= windowMs ? "live" : "kept");
  const shown = all.slice(0, FOLD_AT), rest = all.length - shown.length;
  const { cardH, gap, hubH, wire } = FLOW;
  const n = shown.length + (rest ? 1 : 0);
  const total = n * cardH + (n - 1) * gap;
  const rowH = Math.max(total, hubH), off = (rowH - total) / 2, yh = rowH / 2;
  const y = (i) => off + i * (cardH + gap) + cardH / 2;
  const nLive = all.filter((x) => state(x.at) === "live").length;
  const cards = shown.map((x) => {
    const st = state(x.at), c = calls.get(x.h.computer) || 0;
    return `<div class="fl-src ${st}"><b><span class="dot${st === "live" ? " ok" : x.h.stale ? " stale" : ""}"></span>${esc(label(x.h.computer))}${x.h.self ? ` <i>${T("flowSelf")}</i>` : ""}</b><small>${x.at ? T("flowPushed", { t: esc(ago(x.at, now, t)) }) : T("flowNever")}${c ? ` · ${T("flowCalls", { n: fmtInt(c) })}` : ""}</small></div>`;
  }).join("") + (rest ? `<div class="fl-src more"><small>${T("flowMore", { n: rest })}</small></div>` : "");
  let wires = "", fly = "", k = 0;
  shown.forEach((x, i) => {
    const st = state(x.at);
    const d = `M0 ${y(i)} C${wire / 2} ${y(i)} ${wire / 2} ${yh} ${wire} ${yh}`;
    wires += `<path class="${st}" d="${d}"/>`;
    if (st === "live") {
      const arc = `M4 ${y(i)} C${wire * 0.4} ${y(i) - 22} ${wire * 0.62} ${yh - 22} ${wire - 6} ${yh - 2}`;
      fly += flight(arc, 3.2, -((k++ * 1.15) % 3.2).toFixed(2));
    }
  });
  const left = `<svg class="fl-wires" width="${wire}" height="${rowH}" viewBox="0 0 ${wire} ${rowH}" aria-hidden="true">${wires}${fly}</svg>`;
  const outSt = !pulledAt ? "none" : nLive && now - pulledAt <= windowMs ? "live" : "kept";
  const outD = `M0 ${yh} L${wire} ${yh}`;
  const right = `<svg class="fl-wires fl-out" width="${wire}" height="${rowH}" viewBox="0 0 ${wire} ${rowH}" aria-hidden="true"><path class="${outSt}" d="${outD}"/>${outSt === "live" ? flight(`M6 ${yh} C${wire * 0.35} ${yh - 24} ${wire * 0.65} ${yh - 24} ${wire - 4} ${yh - 2}`, 4.2, -1.6) : ""}</svg>`;
  const repoName = repo.split("/").pop();
  return `<section class="flow${nLive ? " busy" : ""}" aria-label="${T("flowAria", { a: nLive, n: all.length })}"><div class="fl-stage" style="--fl-h:${rowH}px">
<div class="fl-srcs">${cards}</div>${left}
<div class="fl-hub">${PERCH}<b>${GIT}${T("flowHub")}</b><small>${esc(repoName)}</small></div>${right}
<div class="fl-sum"><b>${T("flowLocal")}${selfName ? ` · ${esc(selfName)}` : ""}</b><small>${pulledAt ? T("flowPulled", { t: esc(ago(pulledAt, now, t)) }) : T("flowNever")}</small><small>${T("flowActive", { a: nLive, n: all.length })}</small></div>
</div><div class="fl-note">${T("flowNote", { m: Math.round(windowMs / 60000), i: everyMin })}</div></section>`;
}

/** Per-machine health from the store's metadata. */
export function machineHealth(meta, { staleHours, now, selfId }) {
  const names = new Map(meta.devices.map((d) => [d.computer, d]));
  const seen = new Map(meta.lastSeen.map((s) => [s.computer, s]));
  const ids = new Set([...names.keys(), ...seen.keys()]);
  const out = [];
  for (const id of ids) {
    const d = names.get(id) || {};
    const s = seen.get(id) || {};
    const pushAt = d.meta && Date.parse(d.meta.lastPushAt);
    const reporting = Number.isFinite(pushAt);
    const stale = reporting && now - pushAt > staleHours * 3600000;
    out.push({ computer: id, name: d.name || (id.startsWith("via:") ? id.slice(4) : ""), self: id === selfId, lastCall: s.last || null, firstCall: s.first || null, calls: s.calls || 0, lastPush: reporting ? pushAt : null, reporting, stale });
  }
  return out;
}

function shareBar(v, max) {
  const w = max > 0 ? Math.max(1, Math.round((v / max) * 100)) : 0;
  return `<span class="share"><i style="width:${w}%"></i></span>`;
}

const STYLE = `
:root{color-scheme:light dark;
--bg:#ffffff;--fg:#1d1d22;--fg-2:#45454d;--line:#e6e6ea;--line-2:#efeff2;--card:#f7f7f9;--muted:#6b6b76;--accent:#5b5fd6;--accent-soft:#ececfb;--accent-fg:#ffffff;--green:#1f9d55;--amber:#b7791f;--red:#d1453b;
--font:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;--code:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){
--bg:#1a1a1e;--fg:#ededf1;--fg-2:#b9b9c1;--line:#333339;--line-2:#2c2c32;--card:#232327;--muted:#9c9ca6;--accent:#a5b4fc;--accent-soft:#2b2c47;--accent-fg:#14142a;--green:#6fd99b;--amber:#f2b544;--red:#f28b82}}
:root[data-theme=dark]{color-scheme:dark;
--bg:#1a1a1e;--fg:#ededf1;--fg-2:#b9b9c1;--line:#333339;--line-2:#2c2c32;--card:#232327;--muted:#9c9ca6;--accent:#a5b4fc;--accent-soft:#2b2c47;--accent-fg:#14142a;--green:#6fd99b;--amber:#f2b544;--red:#f28b82}
:root[data-theme=light]{color-scheme:light}
*{box-sizing:border-box}
@view-transition{navigation:auto}
html{background:var(--bg)}
body{margin:0;padding:14px 18px 28px;font:13px/1.45 var(--font);color:var(--fg);background:var(--bg);-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
.muted{color:var(--muted)}
.top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.top .sp{flex:1}
.seg{display:inline-flex;padding:2px;border-radius:8px;background:color-mix(in srgb,var(--fg) 4%,transparent);box-shadow:inset 0 0 0 .5px var(--line)}
.seg a{padding:3px 10px;border-radius:6px;color:var(--muted);font-size:12.5px}
.seg a:hover{color:var(--fg)}
.seg a.on{background:color-mix(in srgb,var(--fg) 14%,transparent);color:var(--fg);box-shadow:inset 0 .5px 0 rgba(255,255,255,.08),0 1px 2px rgba(0,0,0,.25)}
.btn{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:6px;background:color-mix(in srgb,var(--fg) 6%,transparent);color:var(--fg-2);font-size:12.5px}
.btn:hover{background:color-mix(in srgb,var(--fg) 10%,transparent);color:var(--fg)}
details.menu{position:relative}
details.menu summary{list-style:none;cursor:pointer}
details.menu summary::-webkit-details-marker{display:none}
details.menu .pop{position:absolute;z-index:5;right:0;top:calc(100% + 4px);min-width:220px;max-height:360px;overflow:auto;padding:4px;border-radius:10px;background:var(--card);box-shadow:0 12px 32px rgba(0,0,0,.35),0 0 0 .5px var(--line)}
details.menu .pop a{display:flex;justify-content:space-between;gap:12px;padding:5px 8px;border-radius:6px;color:var(--fg-2)}
details.menu .pop a span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
details.menu .pop a:hover{background:color-mix(in srgb,var(--fg) 7%,transparent);color:var(--fg)}
details.menu .pop a.on{background:var(--accent-soft);color:var(--accent)}
.meta{font-size:12px;color:var(--muted);margin:-4px 0 12px}
.meta b{color:var(--fg-2);font-weight:500}
.chip{display:inline-flex;align-items:center;gap:6px;padding:2px 4px 2px 9px;border-radius:6px;background:var(--accent-soft);color:var(--accent);font-size:12px;margin-left:6px}
.chip a{padding:0 5px;border-radius:4px}
.chip a:hover{background:color-mix(in srgb,var(--accent) 20%,transparent)}
.card{background:var(--card);border-radius:10px;box-shadow:0 0 0 .5px var(--line);margin-bottom:12px;position:relative}
[data-tip]{cursor:pointer;outline:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
[data-tip]:hover::after,[data-tip]:focus::after,[data-tip]:active::after{content:attr(data-tip);position:absolute;z-index:5;top:8px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 24px);white-space:pre-line;text-align:center;font-style:normal;
  font-size:12px;line-height:1.45;color:var(--fg);background:var(--card);border-radius:8px;padding:6px 10px;box-shadow:0 0 0 .5px var(--line),0 6px 20px rgba(0,0,0,.28);pointer-events:none;font-variant-numeric:tabular-nums}
.pad{padding:12px 14px}
.stats{display:grid;grid-template-columns:repeat(4,1fr)}
.stats>div{padding:12px 14px;border-left:1px solid var(--line)}
.stats>div:first-child{border-left:0}
.stats b{display:block;font-size:22px;font-weight:600;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.stats .k{font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--fg-2);margin-top:2px}
.stats .s{font-size:11.5px;color:var(--muted);margin-top:2px}
.tkm{display:inline-block}
.tkm summary.k{cursor:pointer;display:inline-block;padding:1px 4px;margin-left:-4px;border-radius:5px}
.tkm summary.k:hover,.tkm[open] summary.k{background:color-mix(in srgb,var(--fg) 9%,transparent);color:var(--fg)}
details.menu.tkm .pop{left:0;right:auto;min-width:240px}
.tkm .ph{padding:4px 8px 6px;font-size:11.5px;color:var(--muted)}
details.menu.tkm .pop a span{white-space:normal;display:flex;flex-direction:column;gap:2px}
.tkm .pop a b{font-size:13px;font-weight:600;color:var(--fg)}
.tkm .pop a small{font-size:11.5px;color:var(--muted);padding-left:1.2em}
details.menu.tkm .pop a.on{background:color-mix(in srgb,var(--fg) 8%,transparent)}
.tkm .ph.un{margin-top:4px;padding-top:8px;border-top:.5px solid var(--line)}
.tkm .pop .seg{display:flex;margin:0 4px 4px}
details.menu.tkm .pop .seg a{flex:1;justify-content:center;padding:3px 10px;white-space:nowrap;color:var(--muted)}
details.menu.tkm .pop .seg a.on{background:color-mix(in srgb,var(--fg) 14%,transparent);color:var(--fg)}
@media (max-width:640px){.stats{grid-template-columns:repeat(2,1fr)}.stats>div:nth-child(3){border-left:0}.stats>div:nth-child(n+3){border-top:1px solid var(--line)}}
.chart-head{display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:6px}
.chart{display:flex;align-items:stretch;height:160px;background:linear-gradient(var(--line-2),var(--line-2)) 0 0/100% 1px no-repeat,linear-gradient(var(--line-2),var(--line-2)) 0 50%/100% 1px no-repeat}
.chart i{flex:1 1 0;min-width:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}
.chart i::before{content:"";display:block;width:var(--w);height:var(--h);min-height:1px;border-radius:3px 3px 0 0;background:var(--accent)}
.chart i.z::before{background:var(--line)}
.chart i:hover::before,.chart i:focus::before,.chart i:active::before{background:color-mix(in srgb,var(--accent) 70%,var(--fg))}
.axis{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:6px}
.sec{display:flex;align-items:baseline;justify-content:space-between;margin:18px 2px 8px;font-size:12px;color:var(--muted)}
.sec h2{margin:0;font-size:12.5px;font-weight:600;color:var(--fg-2)}
table{width:100%;border-collapse:collapse}
th{font-size:11.5px;font-weight:500;color:var(--muted);text-align:left;padding:8px 12px;border-bottom:1px solid var(--line)}
td{padding:7px 12px;border-bottom:1px solid var(--line-2);vertical-align:middle}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:color-mix(in srgb,var(--fg) 3%,transparent)}
.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.name{display:flex;align-items:center;gap:8px}
.name a:hover{color:var(--accent)}
.id{font:11px var(--code);color:var(--muted)}
.dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--muted);opacity:.5}
.flow{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px 10px;margin:0 0 14px}
.fl-stage{display:grid;grid-template-columns:minmax(0,190px) 112px minmax(104px,150px) 112px minmax(0,1fr);align-items:center;min-height:var(--fl-h)}
.fl-srcs{display:grid;gap:8px;min-width:0}
.fl-src,.fl-hub,.fl-sum{position:relative;box-sizing:border-box;background:var(--bg);border:1px solid var(--line);border-radius:10px;min-width:0}
.fl-src{height:46px;padding:5px 10px;display:flex;flex-direction:column;justify-content:center}
.fl-src b,.fl-sum b,.fl-hub b{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:6px}
.fl-src b i{font-style:normal;font-weight:400;font-size:11px;color:var(--muted)}
.fl-src small,.fl-hub small,.fl-sum small{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fl-src.none{opacity:.6}
.fl-src.more{border-style:dashed;align-items:center}
.fl-hub{height:78px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;border-color:var(--fg);box-shadow:0 0 0 4px var(--line-2);text-align:center;padding:10px 8px 4px}
.fl-hub b{justify-content:center;max-width:100%}
.fl-git{width:13px;height:13px;flex:none;fill:currentColor;stroke:currentColor;stroke-width:1.4}
.fl-git path{fill:none}
.fl-sum{padding:10px 12px;display:flex;flex-direction:column;gap:2px;justify-self:start;min-width:170px;max-width:100%}
.fl-wires{display:block;overflow:visible}
.fl-wires path{fill:none;stroke-width:1.5}
.fl-wires path.live{stroke:var(--amber);stroke-dasharray:3 5;animation:fl-flow .7s linear infinite}
.fl-wires path.kept{stroke:var(--amber);stroke-dasharray:3 5;opacity:.45}
.fl-wires path.none{stroke:var(--line);stroke-dasharray:2 6;opacity:.6}
@keyframes fl-flow{to{stroke-dashoffset:-8}}
.fl-fly{color:var(--fg)}
.fl-fly .fl-b,.fl-fly .fl-wing path:first-child{fill:currentColor}
.fl-fly .fl-wing.far{opacity:.45}
.fl-fly .fl-belly{fill:var(--card)}
.fl-fly .fl-wing .bar{fill:none;stroke:var(--card);stroke-width:1.3;stroke-linecap:round}
.fl-fly .fl-wing{transform-box:fill-box;transform-origin:50% 100%;animation:fl-flap .42s cubic-bezier(.45,0,.3,1) infinite}
.fl-fly .fl-wing.far{animation-delay:-.03s}
@keyframes fl-flap{0%,100%{transform:scaleY(1)}55%{transform:scaleY(-.62) skewX(-8deg)}}
.fl-perch{position:absolute;top:-19px;left:50%;width:24px;height:24px;margin-left:-12px;color:var(--fg);fill:currentColor;overflow:visible}
.fl-perch .tail{transform-box:view-box;transform-origin:14px 22px;animation:fl-tail 5s ease-in-out infinite}
.fl-perch .wing{transform-box:view-box;transform-origin:30px 19.8px;animation:fl-ruffle 7s ease-in-out infinite}
.fl-perch .pb{transform-box:view-box;transform-origin:22px 40px;animation:fl-idle 5s ease-in-out infinite}
@keyframes fl-tail{0%,12%,22%,100%{transform:rotate(0)}15%{transform:rotate(14deg)}18%{transform:rotate(-4deg)}}
@keyframes fl-ruffle{0%,70%,80%,100%{transform:rotate(0)}74%{transform:rotate(-16deg)}77%{transform:rotate(-6deg)}}
@keyframes fl-idle{0%,40%,100%{transform:none}45%{transform:rotate(9deg) translateY(1px)}50%{transform:rotate(0)}55%{transform:rotate(9deg) translateY(1px)}60%{transform:none}84%{transform:scale(1.06,.9)}88%{transform:translateY(-4px)}92%{transform:none}}
.fl-note{margin-top:8px;font-size:11px;color:var(--muted)}
[data-bird=off] :is(.fl-fly,.fl-perch){display:none}
[data-motion=reduce] .fl-wires path.live{animation:none}[data-motion=reduce] .fl-fly{display:none}[data-motion=reduce] .fl-perch *{animation:none}
@media (prefers-reduced-motion:reduce){.fl-wires path.live{animation:none}.fl-fly{display:none}.fl-perch *{animation:none}}
@media (max-width:640px){.fl-stage{grid-template-columns:minmax(0,1fr) 72px minmax(96px,124px)}.fl-out,.fl-sum{display:none}}
.dot.ok{background:var(--green);opacity:1}.dot.stale{background:var(--amber);opacity:1}.dot.via{background:transparent;box-shadow:inset 0 0 0 1.5px var(--muted)}
.tag{font-size:10.5px;padding:0 6px;border-radius:4px;background:color-mix(in srgb,var(--fg) 7%,transparent);color:var(--muted)}
.tag.warn{background:color-mix(in srgb,var(--amber) 18%,transparent);color:var(--amber)}
.share{display:inline-block;width:64px;height:4px;border-radius:2px;background:var(--line-2);vertical-align:middle;margin-left:10px;overflow:hidden}
.share i{display:block;height:100%;background:var(--accent);border-radius:2px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}
.grid2 .card{margin:0}
.grid2>div{min-width:0}
.grid2 td:first-child{overflow-wrap:anywhere}
.note{padding:8px 12px;border-radius:8px;margin-bottom:10px;font-size:12.5px;background:var(--accent-soft);color:var(--accent)}
.note.bad{background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)}
.empty{padding:28px 0;text-align:center;color:var(--muted)}
.foot{margin-top:16px;font-size:11.5px;color:var(--muted)}
.seg details.menu summary{padding:3px 10px;border-radius:6px;color:var(--muted);font-size:12.5px}
.seg details.menu summary:hover{color:var(--fg)}
.seg details.menu.on summary{background:color-mix(in srgb,var(--fg) 14%,transparent);color:var(--fg)}
details.menu form.pop{left:0;right:auto;display:grid;grid-template-columns:auto 1fr;gap:8px 10px;align-items:center;padding:10px 12px;min-width:240px;font-size:12.5px;color:var(--fg-2)}
form.pop input[type=date]{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:3px 6px}
form.pop button{grid-column:1/-1;justify-self:end;font:inherit;border:0;border-radius:6px;padding:4px 12px;background:var(--accent);color:var(--accent-fg);cursor:pointer}
.tabs a{padding:4px 14px;font-size:13px}
.filters{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.filters .menu summary.btn{white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
.filters details.menu .pop{left:0;right:auto}
form.search{display:inline-flex;gap:6px}
form.search input{font:inherit;font-size:12.5px;color:var(--fg);background:var(--card);border:0;box-shadow:0 0 0 .5px var(--line);border-radius:6px;padding:4px 9px;width:240px}
form.search button{font:inherit;font-size:12.5px;border:0;border-radius:6px;padding:3px 10px;background:color-mix(in srgb,var(--fg) 6%,transparent);color:var(--fg-2);cursor:pointer}
.rmenu{display:none}
.heat-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:10px}
.heat-head .ht{font-size:13px;font-weight:600;color:var(--fg)}
.heat-head .hs{font-size:11.5px;color:var(--muted);margin-top:2px}
.heat-scroll{overflow-x:auto;overflow-y:hidden;direction:rtl}
.heat-grid{direction:ltr;display:grid;grid-template-columns:26px repeat(var(--wk),minmax(11px,1fr));grid-template-rows:14px repeat(7,auto);gap:3px;min-width:min-content}
.heat-grid i{display:block;aspect-ratio:1;border-radius:3px}
.heat-grid i:hover,.heat-grid i:focus,.heat-grid i:active{box-shadow:0 0 0 1.5px var(--fg-2)}
.heat-grid .wd,.heat-grid .mo{font-size:10px;color:var(--muted);line-height:14px;white-space:nowrap}
.heat-grid .wd{contain:size;align-self:stretch;display:flex;align-items:center;position:sticky;left:0;z-index:1;background:var(--card);box-shadow:3px 0 0 var(--card)}
.hmr{display:none}
.heat-head label{padding:3px 10px;border-radius:6px;color:var(--muted);font-size:12.5px;cursor:pointer}
.heat-head label:hover{color:var(--fg)}
${HEAT_METRICS.map((m) => `#hm-${m}:checked~.heat-head label[for=hm-${m}]`).join(",")}{background:color-mix(in srgb,var(--fg) 14%,transparent);color:var(--fg);box-shadow:inset 0 .5px 0 rgba(255,255,255,.08),0 1px 2px rgba(0,0,0,.25)}
.heat-grid i{background:var(--line-2)}
${[1, 2, 3, 4].map((l) => `${HEAT_METRICS.map((m) => `#hm-${m}:checked~.heat-scroll .${HEAT_CLS[m]}${l}`).join(",")}{background:${HEAT_BG[l]}}`).join("\n")}
.l0{background:var(--line-2)}.l1{background:color-mix(in srgb,var(--accent) 28%,var(--line-2))}.l2{background:color-mix(in srgb,var(--accent) 50%,var(--line-2))}.l3{background:color-mix(in srgb,var(--accent) 74%,var(--line-2))}.l4{background:var(--accent)}
.heat-legend{display:flex;align-items:center;justify-content:flex-end;gap:3px;font-size:10.5px;color:var(--muted);margin-top:8px}
.heat-legend i{display:inline-block;width:11px;height:11px;border-radius:2px}
.tw{overflow-x:auto}
.tw table{min-width:640px}
.st{font-size:10.5px;padding:0 6px;border-radius:4px;white-space:nowrap}
.st.ok{color:var(--green);background:color-mix(in srgb,var(--green) 12%,transparent)}
.st.bad{color:var(--red);background:color-mix(in srgb,var(--red) 14%,transparent)}
.st.log,.st.cx{color:var(--muted);background:color-mix(in srgb,var(--fg) 7%,transparent)}
.sub{font-size:11.5px;color:var(--muted);margin-top:1px}
.mono{font:11.5px var(--code)}
.pager{display:flex;justify-content:space-between;align-items:center;margin:-4px 2px 12px;font-size:12px;color:var(--muted)}
.pager span.btn.off{opacity:.4}
.pager{flex-wrap:wrap;gap:8px}
.pnav,.pinfo{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.pinfo{gap:10px}
.pager .num{min-width:22px;padding:3px 6px;border-radius:6px;text-align:center;color:var(--muted)}
.pager a.num:hover{color:var(--fg);background:color-mix(in srgb,var(--fg) 6%,transparent)}
.pager .num.on{background:color-mix(in srgb,var(--fg) 14%,transparent);color:var(--fg)}
.pager .gap{padding:0 2px}
.pager details.menu .pop{top:auto;bottom:calc(100% + 4px);min-width:120px}
.mor{position:absolute;opacity:0;pointer-events:none}
.fold tbody.more,.mor:checked~.morel .all,.morel .less{display:none}
.mor:checked~.card tbody.more{display:table-row-group}
.mor:checked~.morel .less{display:inline}
.morel{display:block;margin:-4px 2px 12px;font-size:12px;color:var(--muted);cursor:pointer;user-select:none}
.morel:hover{color:var(--fg)}
.grid2 .morel{margin:6px 2px 0}
.mor:focus-visible~.morel{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.stats.s3{grid-template-columns:repeat(3,1fr)}
td .red{color:var(--red)}
@media (max-width:640px){
body{padding:10px 10px 24px}
.top .tabs{display:flex;width:100%;order:-1}.top .tabs a{flex:1;text-align:center}
.top .sp{display:none}
.top .synctext{display:none}
.rseg{display:none}.rmenu{display:block}
.rmenu summary{font-size:15px;font-weight:600;color:var(--fg);padding:2px 0}
.rmenu .pop{left:0;right:auto}
.filters{position:relative}
.filters details.menu{position:static;min-width:0;flex:1 1 0}
.filters details.menu summary.btn{display:block;overflow:hidden;text-overflow:ellipsis;text-align:center}
.filters details.menu .pop{left:0;right:0;min-width:0;max-height:60vh}
form.search{width:100%}form.search input{flex:1;width:auto}
.stats.s3{grid-template-columns:repeat(2,1fr)}
.stats>div:nth-child(2n) details.menu.tkm .pop{left:auto;right:0}
.grid2{grid-template-columns:1fr}
table.rows{min-width:0}table.rows thead{display:none}
table.rows tr{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 14px;padding:9px 12px;border-bottom:1px solid var(--line-2)}
table.rows tr:last-child{border-bottom:0}
table.rows td{display:block;padding:0;border:0;text-align:left}
table.rows td.w{flex-basis:100%}
table.rows td[data-l]::before{content:attr(data-l) " ";color:var(--muted);font-size:11px}
table.rows td>div{display:inline}
table.rows td .sub{display:inline;margin-left:6px}
table.rows tbody tr:hover td{background:none}
.heat-grid{grid-template-columns:24px repeat(var(--wk),11px);gap:2px}
.heat-grid i{border-radius:2px}
}
`;

export function renderPage({ q, view, meta, health, status, options, now = Date.now(), notice = "", extra = null, hours = null, look = {}, tokenMissing = false }) {
  const lang = pageLang(q, options);
  const t = translator(lang);
  const T = (k, v) => esc(t(k, v));
  q = { ...q, lang: q.lang || "", cache: !!q.cache };
  const fmtTok = tokFormat(lang, q.units === "zh");
  // A missing token gets its own note that says how to fix it; other problems stay as they are.
  const problem = tokenMissing ? withoutTokenError(status.lastError) : status.lastError;
  const tz = options.timeZone;
  const bounds = rangeBounds(q, tz, now);
  const hourly = HOURLY.has(q.range);
  const slots = hourly
    ? foldHours(view.buckets, bounds.since, now, tz)
    : fillDays(foldDays(view.buckets, tz)).map((d) => ({ label: d.day, tip: d.day, calls: d.calls, cost: d.cost }));
  const tot = view.totals;
  const hmap = new Map(health.map((h) => [h.computer, h]));
  const label = (id) => {
    const h = hmap.get(id);
    return h && h.name ? h.name : id.startsWith("via:") ? id.slice(4) : id.slice(0, 12);
  };
  const tokens = parseTokens(q.tk);
  const tokenCss = Object.keys(tokens).length ? `:root{${Object.entries(tokens).map(([k, v]) => `--${k}:${v}`).join(";")}}` : "";

  // Custom range: a GET form in a <details> popover; the other params ride along as hidden fields.
  const keep = new URLSearchParams(href(q, { range: "custom", from: "", to: "" }).slice(1));
  keep.delete("range");
  const hidden = [...keep].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  const today = dayKeyFn(tz)(now);
  const customLabel = q.range === "custom" ? `${q.from || "…"} → ${q.to || "…"}` : t("range.custom");
  const custom = `<details name="mfh-menu" class="menu cust${q.range === "custom" ? " on" : ""}"><summary class="btn">▦ ${esc(customLabel)}</summary><form class="pop" method="get" action="">${hidden}<input type="hidden" name="range" value="custom">
<label for="r-from">${T("from")}</label><input id="r-from" type="date" name="from" value="${esc(q.from)}" max="${esc(today)}">
<label for="r-to">${T("to")}</label><input id="r-to" type="date" name="to" value="${esc(q.to || today)}" max="${esc(today)}">
<button type="submit">${T("apply")}</button></form></details>`;
  const fixed = RANGES.filter(([k]) => k !== "custom");
  const rangeSeg = `<nav class="seg rseg" aria-label="Range">${fixed.map(([k]) => `<a class="${k === q.range ? "on" : ""}" href="${esc(href(q, { range: k }))}">${T(`range.${k}`)}</a>`).join("")}</nav>`;
  const rangeMenu = `<details name="mfh-menu" class="menu rmenu"><summary>${esc(q.range === "custom" ? customLabel : t(`range.${q.range}`))} ▾</summary><div class="pop">${fixed.map(([k]) => `<a class="${k === q.range ? "on" : ""}" href="${esc(href(q, { range: k }))}">${T(`range.${k}`)}</a>`).join("")}</div></details>`;
  const tabs = `<nav class="seg tabs" aria-label="View">${VIEWS.map((v) => `<a class="${v === q.view ? "on" : ""}" href="${esc(href(q, { view: v }))}">${T(`tab.${v}`)}</a>`).join("")}</nav>`;
  const menu = (text, items) => `<details name="mfh-menu" class="menu"><summary class="btn">${esc(text)} ▾</summary><div class="pop">${items.map(([on, link, name, n]) => `<a class="${on ? "on" : ""}" href="${esc(link)}"><span>${esc(name)}</span></a>`).join("")}</div></details>`;
  const agents = meta.agents || [];
  const agentName = (k) => (agents.find((a) => a.key === k) || {}).name || k;
  const agentMenu = menu(q.agent ? agentName(q.agent) : t("allAgents"), [[!q.agent, href(q, { agent: "" }), t("allAgents"), null], ...agents.map((a) => [a.key === q.agent, href(q, { agent: a.key }), a.name || a.key])]);
  const modelMenu = menu(q.model || t("allModels"), [[!q.model, href(q, { model: "" }), t("allModels"), null], ...meta.models.map((m) => [m === q.model, href(q, { model: m }), m, null])]);
  // Links in a <details> menu, not a form or script: works in a sandboxed frame.
  const machines = health.filter((h) => h.calls > 0 || h.reporting).sort((a, b) => b.calls - a.calls);
  const machineMenu = `<details name="mfh-menu" class="menu"><summary class="btn">${q.computer ? esc(label(q.computer)) : T("allMachines")} ▾</summary><div class="pop">
<a class="${q.computer ? "" : "on"}" href="${esc(href(q, { computer: "" }))}"><span>${T("allMachines")}</span></a>
${machines.map((h) => `<a class="${h.computer === q.computer ? "on" : ""}" href="${esc(href(q, { computer: h.computer }))}"><span>${esc(label(h.computer))}</span></a>`).join("")}
</div></details>`;

  const own = view.byComputer.filter((r) => !r.computer.startsWith("via:"));
  const colleagues = view.byComputer.filter((r) => r.computer.startsWith("via:"));
  const maxCost = Math.max(0, ...view.byComputer.map((r) => r.cost));
  const colleagueRows = colleagues.map((r) => `<tr><td><div class="name"><span class="dot via"></span><a href="${esc(href(q, { computer: r.computer }))}">${esc(r.computer.slice(4))}</a></div></td>
<td class="n">${fmtInt(r.calls)}</td><td class="n">${fmtTok(r.tokens)}</td><td class="n">${fmtCost(r.cost)}${shareBar(r.cost, maxCost)}</td>
<td class="n muted">${esc(fmtTime(r.first, tz).slice(0, 10))}</td><td class="n" title="${esc(fmtTime(r.last, tz))}">${esc(ago(r.last, now, t))}</td></tr>`);
  const colCost = colleagues.reduce((a, r) => a + r.cost, 0);
  const machineRows = own.map((r) => {
    const h = hmap.get(r.computer) || {};
    const isVia = r.computer.startsWith("via:");
    let dot = "dot", tag = "";
    if (h.stale) { dot += " stale"; tag = `<span class="tag warn">${T("stale")}</span>`; }
    else if (h.reporting) dot += " ok";
    else if (isVia) { dot += " via"; tag = `<span class="tag" title="${T("viaGatewayTip")}">${T("viaGateway")}</span>`; }
    else if (!h.self) tag = `<span class="tag" title="${T("syncOnlyTip")}">${T("syncOnly")}</span>`;
    return `<tr><td><div class="name"><span class="${dot}"></span><a href="${esc(href(q, { computer: r.computer }))}">${esc(label(r.computer))}</a>${tag}</div></td>
<td class="n">${fmtInt(r.calls)}</td><td class="n">${fmtTok(r.tokens)}</td><td class="n">${fmtCost(r.cost)}${shareBar(r.cost, maxCost)}</td>
<td class="n muted">${esc(fmtTime(h.firstCall, tz).slice(0, 10))}</td><td class="n" title="${esc(fmtTime(h.lastCall, tz))}">${esc(ago(h.lastCall, now, t))}</td><td class="n muted" title="${esc(fmtTime(h.lastPush, tz))}">${h.lastPush ? esc(ago(h.lastPush, now, t)) : "—"}</td></tr>`;
  });

  const breakdown = (rows, key) => {
    const max = Math.max(0, ...rows.map((r) => r.cost));
    return rows.map((r) => `<tr><td>${key === "model" ? `<a href="${esc(href(q, { model: r.name }))}">${esc(r.name || t("none"))}</a>` : esc(r.name || t("none"))}</td><td class="n">${fmtInt(r.calls)}</td><td class="n">${fmtCost(r.cost)}${shareBar(r.cost, max)}</td></tr>`);
  };

  const src = Object.fromEntries(meta.sources.map((s) => [s.kind, s]));
  const rawTotal = (src.archive?.n || 0) + (src.feed?.n || 0);
  const staleList = health.filter((h) => h.stale);
  const cacheBase = (tot.input || 0) + (tot.cacheRead || 0) + (tot.cacheWrite || 0);
  const hit = cacheBase ? t("hitRate", { p: ((tot.cacheRead / cacheBase) * 100).toFixed(1) }) : "—";
  // The token card: its label is a menu that counts cache reads and writes in or leaves them out.
  const cacheTok = (tot.cacheRead || 0) + (tot.cacheWrite || 0);
  const tokTotal = (tot.input || 0) + (tot.output || 0) + (q.cache ? cacheTok : 0);
  const tokItem = (on, name, sub) => `<a class="${on === q.cache ? "on" : ""}" href="${esc(on ? href(q, { cache: true }) : href(q, { cache: false }) + (href(q, { cache: false }) === "?" ? "" : "&") + "tc=0")}" target="_self"><span><b>${on === q.cache ? "✓ " : ""}${T(name)}</b><small>${T(sub)}</small></span></a>`;
  // novadesk's "Number units" row, in the same menu; like there, only when the page is in Chinese.
  const unitItem = (u, name) => `<a class="${(q.units === "zh" ? "zh" : "en") === u ? "on" : ""}" href="${esc(href(q, { units: u }))}" target="_self">${T(name)}</a>`;
  const unitRow = hasChineseUnits(lang) ? `<div class="ph un">${T("numUnits")}</div><nav class="seg" aria-label="${T("numUnits")}">${unitItem("en", "unitsEn")}${unitItem("zh", "unitsZh")}</nav>` : "";
  const tokCard = `<div><b>${fmtTok(tokTotal)}</b><details name="mfh-menu" class="menu tkm"><summary class="k">${T("tokens")} ▾</summary><div class="pop"><div class="ph">${T("tokSum")}</div>${tokItem(false, "tokNoCache", "tokNoCacheSub")}${tokItem(true, "tokCache", "tokCacheSub")}${unitRow}</div></details><div class="s">${q.cache ? T("inOutCache", { i: fmtTok(tot.input), o: fmtTok(tot.output), c: fmtTok(cacheTok) }) : T("inOut", { i: fmtTok(tot.input), o: fmtTok(tot.output) })}</div></div>`;
  const active = own.length;
  const span = tot.first ? `${fmtTime(tot.first, tz).slice(0, 10)} → ${fmtTime(tot.last, tz).slice(0, 10)}` : "";
  const machinesText = active === 1 ? t("machines1") : t("machinesN", { n: fmtInt(active) });
  const colText = colleagues.length ? ` · ${colleagues.length === 1 ? t("colleagues1") : t("colleaguesN", { n: fmtInt(colleagues.length) })}` : "";


  const maxAgent = Math.max(0, ...(view.byAgent || []).map((r) => r.cost));
  const agentRows = (view.byAgent || []).map((r) => `<tr><td><a href="${esc(href(q, { agent: r.key }))}">${esc(r.name || r.key || t("none"))}</a></td><td class="n">${fmtInt(r.calls)}</td><td class="n">${fmtTok(r.tokens)}</td><td class="n">${fmtCost(r.cost)}${shareBar(r.cost, maxAgent)}</td></tr>`);
  const pager = (total, dflt) => {
    const size = q.size || dflt;
    if (total <= PAGE_SIZES[0]) return "";
    const last = Math.max(0, Math.ceil(total / size) - 1), cur = Math.min(q.page, last);
    const a = cur * size + 1, b = Math.min(total, (cur + 1) * size);
    const go = (p) => esc(href(q, { page: p }));
    const prev = cur > 0 ? `<a class="btn" href="${go(cur - 1)}">${T("prev")}</a>` : `<span class="btn off">${T("prev")}</span>`;
    const next = cur < last ? `<a class="btn" href="${go(cur + 1)}">${T("next")}</a>` : `<span class="btn off">${T("next")}</span>`;
    // 1 … cur-1 cur cur+1 … last
    const keep = [...new Set([0, cur - 1, cur, cur + 1, last])].filter((p) => p >= 0 && p <= last).sort((x, y) => x - y);
    let nums = "";
    keep.forEach((p, i) => {
      if (i && p - keep[i - 1] > 1) nums += `<span class="gap">…</span>`;
      nums += p === cur ? `<span class="num on">${fmtInt(p + 1)}</span>` : `<a class="num" href="${go(p)}">${fmtInt(p + 1)}</a>`;
    });
    const sizeMenu = `<details name="mfh-menu" class="menu"><summary class="btn">${T("perPage", { n: size })} ▾</summary><div class="pop">${PAGE_SIZES.map((n) => `<a class="${n === size ? "on" : ""}" href="${esc(href(q, { size: n === dflt ? 0 : n }))}"><span>${T("perPage", { n })}</span></a>`).join("")}</div></details>`;
    return `<div class="pager"><div class="pnav">${prev}${last ? nums : ""}${next}</div><div class="pinfo"><span>${T("pageOf", { a: fmtInt(a), b: fmtInt(b), n: fmtInt(total) })}</span>${sizeMenu}</div></div>`;
  };
  const heat = hours ? dayHeatmap(foldHeatDays(hours, tz), { q, t, T, lang, tz, now, fmtTok }) : "";
  let body;
  if (q.view === "requests" && extra) {
    const statusTag = (r) => r.kind === "log" ? `<span class="st log">${T("stLog")}</span>`
      : r.status === "499" ? `<span class="st cx">${T("stCanceled")}</span>`
      : r.failed ? `<span class="st bad">${esc(r.status)}</span>` : `<span class="st ok">${esc(r.status || T("stOk"))}</span>`;
    const rows = extra.rows.map((r) => `<tr><td class="muted" title="${esc(fmtTime(r.ts, tz))}">${esc(fmtTime(r.ts, tz).slice(5))}</td>
<td><div>${esc(r.agentName || r.agent || "—")}</div><div class="sub">${esc(label(r.computer))}</div></td>
<td class="w"><div><a href="${esc(href(q, { model: r.model }))}">${esc(r.model || "—")}</a></div><div class="sub">${esc(r.provider || "")}</div></td>
<td class="n" data-l="${T("thTok")}">${fmtTok(r.input)} / ${fmtTok(r.output)}<div class="sub">${r.cacheRead ? fmtTok(r.cacheRead) : "—"}</div></td>
<td class="n">${fmtCost(r.cost)}</td>
<td class="n" data-l="${T("thLatency")}">${fmtMs(r.ms)}${r.ttft ? `<div class="sub">${T("ttftAvg", { t: fmtMs(r.ttft) })}</div>` : ""}</td>
<td class="n">${statusTag(r)}</td></tr>`).join("");
    const keepS = new URLSearchParams(href(q, { search: "" }).slice(1));
    const hiddenS = [...keepS].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
    const speedRows = (extra.speed || []).map((r) => `<tr><td>${esc(r.model)}</td><td class="n">${fmtInt(r.calls)}</td><td class="n">${r.tps ? T("tps", { n: Math.round(r.tps) }) : "—"}</td><td class="n">${fmtMs(r.ttft)}</td></tr>`);
    body = `<div class="card stats">
<div><b>${fmtInt(tot.calls)}</b><div class="k">${T("requests")}</div><div class="s">${T("reqSub", { f: fmtInt(tot.failed), c: fmtInt(tot.canceled) })}</div></div>
<div><b>${fmtMs(tot.avgMs)}</b><div class="k">${T("avgLatency")}</div><div class="s">${T("ttftAvg", { t: fmtMs(tot.avgTtft) })}</div></div>
${tokCard}
<div><b>${fmtCost(tot.cost)}</b><div class="k">${T("cost")}</div><div class="s">${T("listPrice")}</div></div>
</div>
${heat ? `<div class="card pad">${heat}</div>` : ""}
<div class="filters"><form class="search" method="get" action="">${hiddenS}<input type="search" name="s" value="${esc(q.search)}" placeholder="${T("searchPh")}"><button type="submit">${T("go")}</button></form></div>
${tw(`<table class="rows"><thead><tr><th>${T("thTime")}</th><th>${T("thAgent")}</th><th>${T("thModel")}</th><th class="n">${T("thTok")}</th><th class="n">${T("thCost")}</th><th class="n">${T("thLatency")}</th><th class="n">${T("thStatus")}</th></tr></thead><tbody>${rows || `<tr><td colspan="7" class="empty">${T("noRequests")}</td></tr>`}</tbody></table>`)}
${pager(extra.total, PAGE_SIZE.requests)}
${speedRows.length ? `<div class="sec"><h2>${T("speedH")}</h2></div>${foldTable("speed", `<thead><tr><th>${T("thModel")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thSpeed")}</th><th class="n">${T("thTtft")}</th></tr></thead>`, speedRows, "", T, "card tw")}` : ""}`;
  } else if (q.view === "sessions" && extra) {
    const rows = extra.rows.map((r) => `<tr><td class="w"><a class="mono" href="${esc(href(q, { view: "requests", search: r.session }))}" title="${esc(r.session)}">${esc(r.session.slice(0, 14))}</a><div class="sub">${esc(r.agentName || r.agent || "—")} · ${esc(label(r.computer))}</div></td>
<td class="w">${esc(r.model || "—")}${r.models > 1 ? ` <span class="tag">+${r.models - 1}</span>` : ""}</td>
<td class="n" data-l="${T("thCalls")}">${fmtInt(r.calls)}</td><td class="n" data-l="Token">${fmtTok(r.tokens)}</td><td class="n">${fmtCost(r.cost)}</td>
<td class="n" title="${esc(fmtTime(r.first, tz))} → ${esc(fmtTime(r.last, tz))}">${esc(ago(r.last, now, t))}<div class="sub">${esc(fmtDur(r.last - r.first))}</div></td></tr>`).join("");
    const sorts = ["tokens", "cost", "calls", "recent"];
    const sortKey = { tokens: "sortTokens", cost: "sortCost", calls: "sortCalls", recent: "sortRecent" };
    const nSess = tot.sessions || 0;
    body = `<div class="card stats">
<div><b>${fmtInt(nSess)}</b><div class="k">${T("sessions")}</div><div class="s">${T("sessionsSub", { m: fmtTok(extra.median), p: fmtTok(extra.p90) })}</div></div>
${tokCard}
<div><b>${fmtCost(tot.cost)}</b><div class="k">${T("cost")}</div><div class="s">${T("listPrice")}</div></div>
<div><b>${fmtInt(tot.calls)}</b><div class="k">${T("calls")}</div><div class="s">${nSess ? T("callsPerSession", { n: (tot.calls / nSess).toFixed(1) }) : "—"}</div></div>
</div>
<div class="filters"><nav class="seg">${sorts.map((k) => `<a class="${q.sort === k ? "on" : ""}" href="${esc(href(q, { sort: k }))}">${T(sortKey[k])}</a>`).join("")}</nav></div>
${tw(`<table class="rows"><thead><tr><th>${T("thSession")}</th><th>${T("thModel")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thTokens")}</th><th class="n">${T("thCost")}</th><th class="n">${T("thLast")}</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="empty">${T("noSessions")}</td></tr>`}</tbody></table>`)}
${pager(extra.total, PAGE_SIZE.sessions)}
<div class="foot">${T("sessionsNote")}</div>`;
  } else {
    const flow = flowMap({ health, byComputer: view.byComputer, now, t, T, label, windowMs: ((options.intervalMinutes || 10) + 5) * 60000, selfName: (health.find((h) => h.self) || {}).name || "", repo: options.repo || "", pulledAt: status.lastRunAt || null, everyMin: options.intervalMinutes || 10 });
    body = `${flow}<div class="card stats">
<div><b>${fmtCost(tot.cost)}</b><div class="k">${T("cost")}</div><div class="s">${T("listPrice")}</div></div>
${tokCard}
<div><b>${fmtTok(tot.cacheRead)}</b><div class="k">${T("cacheRead")}</div><div class="s">${esc(hit)} · ${T("write", { w: fmtTok(tot.cacheWrite) })}</div></div>
<div><b>${fmtInt(tot.calls)}</b><div class="k">${T("calls")}</div><div class="s">${esc(machinesText + colText)}${span ? ` · ${esc(span)}` : ""}</div></div>
</div>
<div class="card pad">${chart(slots, t, t(hourly ? "perHour" : "perDay"))}</div>
<div class="card pad">${heat}</div>
<div class="sec"><h2>${T("machines")}</h2><span><span class="dot ok" style="display:inline-block"></span> ${T("reporting")}&nbsp;&nbsp;<span class="dot" style="display:inline-block"></span> ${T("syncOnly")}</span></div>
${foldTable("machines", `<thead><tr><th>${T("thMachine")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thTokens")}</th><th class="n">${T("thCost")}</th><th class="n">${T("thFirst")}</th><th class="n">${T("thLast")}</th><th class="n">${T("thReport")}</th></tr></thead>`, machineRows, `<tr><td colspan="7" class="empty">${T("noData")}</td></tr>`, T, "card tw")}
${colleagues.length ? `<div class="sec"><h2>${T("colleaguesH")}</h2><span>${T("colleaguesSub", { c: fmtCost(colCost) })}</span></div>
${foldTable("colleagues", `<thead><tr><th>${T("clientHost")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thTokens")}</th><th class="n">${T("thCost")}</th><th class="n">${T("thFirst")}</th><th class="n">${T("thLast")}</th></tr></thead>`, colleagueRows, "", T, "card tw")}` : ""}
<div class="grid2">
<div><div class="sec"><h2>${T("byAgent")}</h2></div>${foldTable("agents", `<thead><tr><th>${T("agent")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thTokens")}</th><th class="n">${T("thCost")}</th></tr></thead>`, agentRows, `<tr><td colspan="4" class="empty">—</td></tr>`, T)}</div>
<div><div class="sec"><h2>${T("byModel")}</h2></div>${foldTable("models", `<thead><tr><th>${T("model")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thCost")}</th></tr></thead>`, breakdown(view.byModel, "model"), `<tr><td colspan="3" class="empty">—</td></tr>`, T)}</div>
<div><div class="sec"><h2>${T("byProvider")}</h2></div>${foldTable("providers", `<thead><tr><th>${T("provider")}</th><th class="n">${T("thCalls")}</th><th class="n">${T("thCost")}</th></tr></thead>`, breakdown(view.byProvider, "provider"), `<tr><td colspan="3" class="empty">—</td></tr>`, T)}</div>
</div>
`;
  }
  return `<!doctype html><html lang="${esc(lang)}"${q.theme ? ` data-theme="${q.theme}"` : ""}${look.noBird ? ' data-bird="off"' : ""}${look.reduceMotion ? ' data-motion="reduce"' : ""}><head><meta charset="utf-8">${earlyPaint(q.theme, tokens)}<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${T("title")}</title><style>${STYLE}${NAV_CSS}${tokenCss}</style></head><body>
${look.noBird ? "" : BIRD_DEFS}
<div class="top">${tabs}${rangeSeg}${rangeMenu}${custom}<span class="sp"></span>
<span class="muted synctext" style="font-size:12px">${status.running ? T("syncing") : T("synced", { ago: ago(status.lastRunAt, now, t) })}</span><a class="btn" href="${esc(href(q, { sync: true }))}" title="${T("syncTitle")}">↻ ${T("sync")}</a>${q.back ? `<a class="btn" href="${esc(settingsHref(q))}" target="_self" title="${T("settingsTitle")}">⚙ ${T("settings")}</a>` : ""}</div>
<div class="filters">${machineMenu}${agentMenu}${modelMenu}</div>
<main id="mfh-main">
${notice ? `<div class="note">${esc(notice)}</div>` : ""}
${tokenMissing ? noTokenNote(q, T) : ""}
${problem ? `<div class="note bad">${T("lastProblem", { e: problem })}</div>` : ""}
${staleList.length ? `<div class="note bad">${T("staleNote", { h: options.staleHours, list: staleList.map((h) => label(h.computer)).join(", ") })}</div>` : ""}
${body}
<div class="foot">${T("foot", { raw: fmtInt(rawTotal), a: fmtInt(src.archive?.n || 0), f: fmtInt(src.feed?.n || 0), v: fmtInt((src.archive?.via || 0) + (src.feed?.via || 0)), calls: fmtInt(meta.calls), tz: tz || t("hostTz"), ver: VERSION })}</div>
</main>
<script>${NAV_JS}</script>
</body></html>`;
}

export function renderError(message, lang = "en") {
  const t = translator(lang);
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${esc(t("title"))}</title><style>body{font:13px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:16px 18px;margin:0}</style></head><body><h1 style="font-size:18px">${esc(t("title"))}</h1><p>${esc(message)}</p></body></html>`;
}

const NO_TOKEN = "no GitHub token";
export function withoutTokenError(err) {
  if (!err) return err;
  const rest = String(err).split("; ").filter((p) => !p.includes(NO_TOKEN));
  return rest.length ? rest.join("; ") : null;
}

/** "No token yet": what to do about it, with the way to Settings when there is one. */
export function noTokenNote(q, T) {
  const s = settingsHref(q);
  return `<div class="note bad">${T("noToken")}${s ? ` <a href="${esc(s)}" target="_self">⚙ ${T("settings")}</a>` : ""}</div>`;
}

/** Options a person sets, in the order the help page lists them. */
const SETTABLE = ["role", "repo", "deviceName", "timeZone", "language"];

/** The Settings button's page where the launcher can't be linked to (see backUnreachable). */
export function renderSettingsHelp(q, lang = "en", options = {}) {
  const t = translator(lang);
  const T = (k, v) => esc(t(k, v));
  const back = `./?${esc(keepQuery(q))}`;
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${T("title")}</title>
<style>:root{color-scheme:light dark}body{font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;padding:16px 20px;margin:0;max-width:640px}
h1{font-size:18px;margin:0 0 8px}ol{padding-left:20px}li{margin:4px 0}.muted{opacity:.7}
pre{padding:8px 10px;border-radius:6px;background:color-mix(in srgb,CanvasText 6%,transparent);overflow:auto}td{padding:3px 12px 3px 0;vertical-align:top}
.btn{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:6px;background:color-mix(in srgb,CanvasText 6%,transparent);color:inherit;font-size:12.5px;text-decoration:none}
.btn:hover{background:color-mix(in srgb,CanvasText 12%,transparent)}</style></head><body>
<h1>⚙ ${T("settings")}</h1>
<p>${T("setWhy")}</p>
<ol><li>${T("setStep1")}</li><li>${T("setStep2")}</li><li>${T("setStep3")}</li></ol>
<p>${T("setToken")}</p>
${options.role === "reporter" ? `<p>${T("setHome")}</p>` : ""}
<p>${T("setNow")}</p>
<pre>${esc(JSON.stringify(SETTABLE.reduce((o, k) => ((o[k] = options[k] ?? ""), o), {}), null, 2))}</pre>
<table>${SETTABLE.map((k) => `<tr><td><code>${k}</code></td><td>${T("opt." + k)}</td></tr>`).join("")}</table>
<p><a class="btn" href="${back}">← ${T("setBack")}</a></p>
</body></html>`;
}
