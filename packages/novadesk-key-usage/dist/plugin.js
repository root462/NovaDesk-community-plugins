// novadesk-key-usage — built file, see src/ in the repository

// src/server.ts
import { createHash, randomBytes } from "node:crypto";
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir as homedir3 } from "node:os";
import { dirname, extname, join as join3, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

// src/shared/types.ts
var WINDOWS = ["today", "week", "month"];
var DIMS = ["key", "model", "upstream", "agent"];
var RANGE_PRESETS = ["today", "yesterday", "7d", "14d", "30d", "90d", "month", "lastMonth", "all", "custom"];

// src/shared/zone.ts
var parts = /* @__PURE__ */ new Map();
function dtf(zone) {
  let f = parts.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short"
    });
    parts.set(zone, f);
  }
  return f;
}
function validZone(zone) {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
var WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function wall(t, zone) {
  const out = {};
  for (const p of dtf(zone).formatToParts(typeof t === "number" ? t : t.getTime())) out[p.type] = p.value;
  return {
    y: Number(out.year),
    m: Number(out.month),
    d: Number(out.day),
    h: Number(out.hour),
    min: Number(out.minute),
    s: Number(out.second),
    wd: WD[out.weekday] ?? 0
  };
}
function at(y, m, d, zone, h = 0) {
  const want = Date.UTC(y, m - 1, d, h);
  let t = want;
  for (let i = 0; i < 3; i += 1) {
    const w = wall(t, zone);
    const got = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
    const diff = got - want;
    if (diff === 0) break;
    t -= diff;
  }
  return t;
}
function ymdOf(t, zone) {
  const w = wall(t, zone);
  return { y: w.y, m: w.m, d: w.d };
}
function dayKey(t, zone) {
  const w = wall(t, zone);
  return `${w.y}-${String(w.m).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
}
function addDays(a, n) {
  const t = new Date(Date.UTC(a.y, a.m - 1, a.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
function keyOfYmd(a) {
  return `${a.y}-${String(a.m).padStart(2, "0")}-${String(a.d).padStart(2, "0")}`;
}
function startOf(a, zone) {
  return at(a.y, a.m, a.d, zone);
}

// src/range.ts
var HOUR = 36e5;
var DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function parseRange(q) {
  const preset = RANGE_PRESETS.includes(String(q.range)) ? q.range : "today";
  if (preset !== "custom") return { preset };
  const from = DAY_RE.test(String(q.from)) ? String(q.from) : "";
  const to = DAY_RE.test(String(q.to)) ? String(q.to) : "";
  if (!from || !to) return { preset: "today" };
  return from <= to ? { preset, from, to } : { preset, from: to, to: from };
}
var ymd = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return { y, m, d };
};
function resolveRange(spec, now, zone, first) {
  const today = ymdOf(now, zone);
  let a;
  let b = today;
  switch (spec.preset) {
    case "today":
      a = today;
      break;
    case "yesterday":
      a = b = addDays(today, -1);
      break;
    case "7d":
      a = addDays(today, -6);
      break;
    case "14d":
      a = addDays(today, -13);
      break;
    case "90d":
      a = addDays(today, -89);
      break;
    case "month":
      a = { y: today.y, m: today.m, d: 1 };
      break;
    case "lastMonth": {
      const pm = today.m === 1 ? { y: today.y - 1, m: 12 } : { y: today.y, m: today.m - 1 };
      a = { ...pm, d: 1 };
      b = addDays({ y: today.y, m: today.m, d: 1 }, -1);
      break;
    }
    case "all":
      a = first && DAY_RE.test(first) && first <= keyOfYmd(today) ? ymd(first) : addDays(today, -29);
      break;
    case "custom":
      a = ymd(spec.from);
      b = ymd(spec.to);
      if (keyOfYmd(b) > keyOfYmd(today)) b = today;
      if (keyOfYmd(a) > keyOfYmd(b)) a = b;
      break;
    default:
      a = addDays(today, -29);
  }
  const from = startOf(a, zone);
  const end = startOf(addDays(b, 1), zone);
  const until = Math.min(end, now + 1);
  const days = Math.round((end - from) / 864e5);
  let prev = null;
  if (spec.preset !== "all") {
    if (spec.preset === "month" || spec.preset === "lastMonth") {
      const pm = a.m === 1 ? { y: a.y - 1, m: 12 } : { y: a.y, m: a.m - 1 };
      const pa = { ...pm, d: 1 };
      const pFrom = startOf(pa, zone);
      const pEndAll = from;
      const pUntil = Math.min(pEndAll, pFrom + (until - from));
      prev = { fromYmd: pa, toYmd: ymdOf(pUntil - 1, zone), from: pFrom, until: pUntil };
    } else {
      const pa = addDays(a, -days);
      const pFrom = startOf(pa, zone);
      const pUntil = Math.min(from, pFrom + (until - from));
      prev = { fromYmd: pa, toYmd: addDays(a, -1), from: pFrom, until: pUntil };
    }
  }
  return { preset: spec.preset, fromYmd: a, toYmd: b, from, end, until, days, prev };
}
var p2 = (n) => String(n).padStart(2, "0");
function cutRange(r, zone) {
  if (r.days <= 3) {
    const step = r.days === 1 ? 1 : r.days === 2 ? 1 : 2;
    const starts2 = [];
    for (let t = r.from; t < r.end; t += step * HOUR) starts2.push(t);
    const buckets2 = starts2.map((t) => {
      const w = wall(t, zone);
      const z = wall(t + step * HOUR - 1, zone);
      const hh = `${p2(w.h)}:00`;
      const label = `${r.days > 1 ? `${w.m}/${w.d} ` : ""}${hh}\u2013${p2(z.h)}:59`;
      const tick = r.days === 1 ? w.h % 3 === 0 ? hh : "" : w.h === 0 ? `${w.m}/${w.d}` : w.h % 6 === 0 ? hh : "";
      return { start: new Date(t).toISOString(), label, tick };
    });
    return { granularity: "hour", step, buckets: buckets2, starts: starts2, index: (t) => t >= r.from && t < r.end ? Math.floor((t - r.from) / (step * HOUR)) : -1 };
  }
  const daysList = [];
  for (let i = 0; i < r.days; i += 1) daysList.push(addDays(r.fromYmd, i));
  if (r.days <= 120) {
    const idx2 = new Map(daysList.map((d, i) => [keyOfYmd(d), i]));
    const starts2 = daysList.map((d) => startOf(d, zone));
    const every = r.days <= 16 ? 1 : r.days <= 45 ? 5 : 10;
    const buckets2 = daysList.map((d, i) => ({
      start: new Date(starts2[i]).toISOString(),
      label: keyOfYmd(d),
      tick: i === 0 || d.d === 1 || (every > 1 ? d.d % every === 0 && d.d < 30 : true) ? `${d.m}/${d.d}` : ""
    }));
    return { granularity: "day", step: 1, buckets: buckets2, starts: starts2, index: (t) => t >= r.from && t < r.end ? idx2.get(dayKey(t, zone)) ?? -1 : -1 };
  }
  const weeks = Math.ceil(r.days / 7);
  const idx = new Map(daysList.map((d, i) => [keyOfYmd(d), Math.floor(i / 7)]));
  const starts = [];
  const buckets = [];
  for (let k = 0; k < weeks; k += 1) {
    const a = daysList[k * 7];
    const b = daysList[Math.min(daysList.length - 1, k * 7 + 6)];
    starts.push(startOf(a, zone));
    buckets.push({ start: new Date(starts[k]).toISOString(), label: `${keyOfYmd(a)} \u2013 ${keyOfYmd(b)}`, tick: k % 4 === 0 ? `${a.m}/${a.d}` : "" });
  }
  return { granularity: "week", step: 7, buckets, starts, index: (t) => t >= r.from && t < r.end ? idx.get(dayKey(t, zone)) ?? -1 : -1 };
}

// src/aggregate.ts
var NO_KEY = "none";
var HOUR2 = 36e5;
var RECENT = 120;
var TOP = 10;
var NIGHT_TURN = 5 * 60;
var KEYS = [...WINDOWS, "range"];
var CHILD = { key: "model", model: "key", upstream: "model", agent: "model" };
function periods(now, zone) {
  const t = ymdOf(now, zone);
  const today = startOf(t, zone);
  const tomorrow = startOf(addDays(t, 1), zone);
  const week = startOf(addDays(t, -6), zone);
  const yesterday = startOf(addDays(t, -1), zone);
  const prevWeek = startOf(addDays(t, -13), zone);
  const month = startOf({ y: t.y, m: t.m, d: 1 }, zone);
  const nm = t.m === 12 ? { y: t.y + 1, m: 1 } : { y: t.y, m: t.m + 1 };
  const pm = t.m === 1 ? { y: t.y - 1, m: 12 } : { y: t.y, m: t.m - 1 };
  const nextMonth = startOf({ ...nm, d: 1 }, zone);
  const prevMonth = startOf({ ...pm, d: 1 }, zone);
  const prev = {
    today: [yesterday, Math.min(today, yesterday + (now - today))],
    week: [prevWeek, Math.min(week, prevWeek + (now - week))],
    month: [prevMonth, Math.min(month, prevMonth + (now - month))]
  };
  return { today, week, month, nextMonth, prevMonth, tomorrow, prev, earliest: Math.min(prevMonth, prevWeek), todayYmd: t };
}
function earliestStart(now, zone, spec, first) {
  const p = periods(now, zone);
  if (!spec) return p.earliest;
  const r = resolveRange(spec, now, zone, first);
  return Math.min(p.earliest, r.prev ? r.prev.from : r.from);
}
function blank() {
  return { calls: 0, errors: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, unpriced: 0 };
}
function add(t, c) {
  if (!c.handedOn) {
    t.calls += 1;
    if (c.failed) t.errors += 1;
  }
  t.input += c.input;
  t.output += c.output;
  t.cacheRead += c.cacheRead;
  t.cacheWrite += c.cacheWrite;
  t.reasoning += c.reasoning;
  if (c.cost == null) {
    if (c.input + c.output + c.cacheRead + c.cacheWrite > 0) t.unpriced += 1;
  } else {
    t.cost += c.cost;
  }
}
var blankWindows = () => ({ today: blank(), week: blank(), month: blank(), range: blank() });
function blankSeries(n) {
  const z = () => new Array(n).fill(0);
  return { calls: z(), errors: z(), input: z(), output: z(), cacheRead: z(), cacheWrite: z(), cost: z() };
}
function addAt(s, i, c) {
  s.input[i] += c.input;
  s.output[i] += c.output;
  s.cacheRead[i] += c.cacheRead;
  s.cacheWrite[i] += c.cacheWrite;
  if (c.cost != null) s.cost[i] += c.cost;
  if (!c.handedOn) {
    s.calls[i] += 1;
    if (c.failed) s.errors[i] += 1;
  }
}
function tidy(s) {
  s.cost = s.cost.map((v) => Math.round(v * 1e6) / 1e6);
  return s;
}
function seriesIn(map, id, n) {
  let s = map.get(id);
  if (!s) {
    s = blankSeries(n);
    map.set(id, s);
  }
  return s;
}
function keyOf(c, dim) {
  switch (dim) {
    case "key":
      if (!c.callerKeyId) return { id: NO_KEY, label: "", sub: "", kind: "none" };
      return { id: c.callerKeyId, label: c.callerKeyName || c.callerKeyId, sub: "", kind: "key" };
    case "model": {
      const id = c.provider ? `${c.provider}/${c.model || "?"}` : c.model || "?";
      return { id, label: c.model || "?", sub: c.provider, kind: "model" };
    }
    case "upstream": {
      const who = c.account || c.providerKeyName || c.providerKeyId;
      return {
        id: `${c.provider}${who || ""}`,
        label: who || c.provider || "?",
        sub: c.provider,
        kind: c.account ? "account" : who ? "api-key" : "provider"
      };
    }
    case "agent":
      return { id: c.agent || "?", label: c.agent || "?", sub: "", kind: "agent" };
  }
}
function group(map, part, at2) {
  let g = map.get(part.id);
  if (!g) {
    g = { ...part, last: at2, windows: blankWindows(), prev: blank(), children: /* @__PURE__ */ new Map() };
    map.set(part.id, g);
  } else if (at2 > g.last) {
    g.last = at2;
    if (part.label) g.label = part.label;
  }
  return g;
}
var tot = (t) => t.input + t.output + t.cacheRead + t.cacheWrite;
function finish(map, withChildren) {
  const rows = [...map.values()].map((g) => ({
    id: g.id,
    label: g.label,
    sub: g.sub,
    kind: g.kind,
    last: new Date(g.last).toISOString(),
    windows: g.windows,
    prev: g.prev,
    ...withChildren ? { children: finish(g.children, false) } : {}
  }));
  rows.sort(
    (a, b) => tot(b.windows.range) - tot(a.windows.range) || tot(b.windows.month) - tot(a.windows.month) || tot(b.windows.week) - tot(a.windows.week) || a.label.localeCompare(b.label)
  );
  return rows;
}
function recentOf(c) {
  const k = keyOf(c, "key");
  return {
    t: c.t.toISOString(),
    key: k.id,
    keyName: k.label,
    model: keyOf(c, "model").id,
    upstreamName: keyOf(c, "upstream").label,
    agent: c.agent,
    input: c.input,
    output: c.output,
    cacheRead: c.cacheRead,
    cacheWrite: c.cacheWrite,
    cost: c.cost,
    failed: c.failed,
    handedOn: c.handedOn
  };
}
function matches(c, f) {
  if (!f) return true;
  if (f.key && keyOf(c, "key").id !== f.key) return false;
  if (f.model && keyOf(c, "model").id !== f.model) return false;
  return true;
}
var callTokens = (c) => c.input + c.output + c.cacheRead + c.cacheWrite;
function keepTop(list, c, v, n = TOP) {
  if (list.length >= n && v <= list[list.length - 1].v) return;
  let i = list.length;
  while (i > 0 && list[i - 1].v < v) i -= 1;
  list.splice(i, 0, { c, v });
  if (list.length > n) list.pop();
}
function longestRun(active) {
  let best = 0;
  let run2 = 0;
  for (const a of active) {
    run2 = a ? run2 + 1 : 0;
    if (run2 > best) best = run2;
  }
  return best;
}
function aggregate(all, options) {
  const zone = options.timeZone;
  const now = options.now ?? Date.now();
  const p = periods(now, zone);
  const firstDay = options.firstDay ?? (all.length ? dayKey(all.reduce((m, c) => Math.min(m, c.t.getTime()), Infinity), zone) : void 0);
  const filter = options.filter?.key || options.filter?.model ? options.filter : void 0;
  const calls = filter ? all.filter((c) => matches(c, filter)) : all;
  const r = resolveRange(options.range ?? { preset: "today" }, now, zone, firstDay);
  const cut = cutRange(r, zone);
  const nb = cut.buckets.length;
  const totals = blankWindows();
  const prev = blankWindows();
  const maps = Object.fromEntries(DIMS.map((d) => [d, /* @__PURE__ */ new Map()]));
  const nh = Math.round((p.tomorrow - p.week) / HOUR2);
  const hourly = blankSeries(nh);
  const cardDays = [];
  const monthYmd = ymdOf(p.month, zone);
  for (let i = 0; i < 31; i += 1) {
    const k = keyOfYmd(addDays(monthYmd, i));
    if (k > keyOfYmd(p.todayYmd)) break;
    cardDays.push(k);
  }
  const cardDayIdx = new Map(cardDays.map((k, i) => [k, i]));
  const daily = blankSeries(cardDays.length);
  const total = blankSeries(nb);
  const prevTotal = r.prev ? blankSeries(nb) : null;
  const by = Object.fromEntries(DIMS.map((d) => [d, /* @__PURE__ */ new Map()]));
  const heat = blankSeries(7 * 24);
  const recent = [];
  let counted = 0;
  const dayList = [];
  for (let i = 0; i < Math.min(r.days, 1200); i += 1) dayList.push(keyOfYmd(addDays(r.fromYmd, i)));
  const dayIdx = new Map(dayList.map((k, i) => [k, i]));
  const days = dayList.map((day) => ({ day, tokens: 0, calls: 0, cost: 0, errors: 0, top: "" }));
  const dayModels = /* @__PURE__ */ new Map();
  const topCost = [];
  const topTokens = [];
  let latest = null;
  let earliest = null;
  let night = 0;
  let weekend = 0;
  const failed = [];
  const sinceMidnight = now - p.today;
  const usualStarts = /* @__PURE__ */ new Map();
  for (let k = 1; k <= 7; k += 1) {
    const d = addDays(p.todayYmd, -k);
    usualStarts.set(keyOfYmd(d), startOf(d, zone));
  }
  const firstUsual = startOf(addDays(p.todayYmd, -7), zone);
  const todayBy = { key: /* @__PURE__ */ new Map(), model: /* @__PURE__ */ new Map() };
  const usualBy = { key: /* @__PURE__ */ new Map(), model: /* @__PURE__ */ new Map() };
  const bump = (m, id, v) => m.set(id, (m.get(id) ?? 0) + v);
  const prevIndex = (t) => r.prev ? cut.index(t - r.prev.from + r.from) : -1;
  for (const c of calls) {
    const t = c.t.getTime();
    if (t > now) continue;
    const inWin = { today: t >= p.today, week: t >= p.week, month: t >= p.month, range: t >= r.from && t < r.until };
    const inPrev = r.prev != null && t >= r.prev.from && t < r.prev.until;
    if (!inWin.week && !inWin.month && !inWin.range && !inPrev && t < p.earliest) continue;
    for (const w of WINDOWS) {
      const [a, b] = p.prev[w];
      if (t >= a && t < b) add(prev[w], c);
    }
    if (inPrev) add(prev.range, c);
    for (const w of KEYS) if (inWin[w]) add(totals[w], c);
    const parts2 = Object.fromEntries(DIMS.map((d) => [d, keyOf(c, d)]));
    if (inWin.week || inWin.month || inWin.range || inPrev) {
      for (const dim of DIMS) {
        const g = group(maps[dim], parts2[dim], t);
        const child = group(g.children, parts2[CHILD[dim]], t);
        for (const w of KEYS) {
          if (!inWin[w]) continue;
          add(g.windows[w], c);
          add(child.windows[w], c);
        }
        if (inPrev) {
          add(g.prev, c);
          add(child.prev, c);
        }
      }
    }
    if (t >= firstUsual) {
      const v = callTokens(c);
      if (t >= p.today) {
        bump(todayBy.key, parts2.key.id, v);
        bump(todayBy.model, parts2.model.id, v);
      } else {
        const ds = usualStarts.get(dayKey(t, zone));
        if (ds != null && t - ds < sinceMidnight) {
          bump(usualBy.key, parts2.key.id, v);
          bump(usualBy.model, parts2.model.id, v);
        }
      }
    }
    const hi = Math.floor((t - p.week) / HOUR2);
    if (hi >= 0 && hi < nh) addAt(hourly, hi, c);
    const di = cardDayIdx.get(dayKey(t, zone));
    if (di != null && t >= p.month) addAt(daily, di, c);
    if (inWin.range) {
      counted += 1;
      const i = cut.index(t);
      if (i >= 0) {
        addAt(total, i, c);
        for (const dim of DIMS) addAt(seriesIn(by[dim], parts2[dim].id, nb), i, c);
      }
      const w = wall(t, zone);
      addAt(heat, w.wd * 24 + w.h, c);
      recent.push(c);
      const v = callTokens(c);
      const di2 = dayIdx.get(keyOfYmd(w));
      if (di2 != null) {
        const d = days[di2];
        d.tokens += v;
        if (c.cost != null) d.cost += c.cost;
        if (!c.handedOn) {
          d.calls += 1;
          if (c.failed) d.errors += 1;
        }
        let m = dayModels.get(di2);
        if (!m) dayModels.set(di2, m = /* @__PURE__ */ new Map());
        bump(m, parts2.model.label, v);
      }
      if (!c.handedOn) {
        if (c.cost != null && c.cost > 0) keepTop(topCost, c, c.cost);
        if (v > 0) keepTop(topTokens, c, v);
        const turned = (w.h * 60 + w.min - NIGHT_TURN + 1440) % 1440;
        if (!latest || turned > latest.v) latest = { c, v: turned };
        if (!earliest || turned < earliest.v) earliest = { c, v: turned };
        if (w.h < 5) night += 1;
        if (w.wd === 0 || w.wd === 6) weekend += 1;
        if (c.failed) failed.push(c);
      }
    } else if (inPrev && prevTotal) {
      const i = prevIndex(t);
      if (i >= 0) addAt(prevTotal, i, c);
    }
  }
  recent.sort((a, b) => b.t.getTime() - a.t.getTime());
  recent.length = Math.min(recent.length, RECENT);
  for (const [i, m] of dayModels) {
    let best = "";
    let bv = 0;
    for (const [k, v] of m) if (v > bv) [best, bv] = [k, v];
    days[i].top = best;
  }
  for (const d of days) d.cost = Math.round(d.cost * 1e6) / 1e6;
  const highlights = {
    topCost: topCost.map((x) => recentOf(x.c)),
    topTokens: topTokens.map((x) => recentOf(x.c)),
    latest: latest ? recentOf(latest.c) : null,
    earliest: earliest ? recentOf(earliest.c) : null,
    night,
    weekend,
    failed: failed.sort((a, b) => b.t.getTime() - a.t.getTime()).slice(0, 30).map(recentOf),
    activeDays: days.filter((d) => d.calls > 0).length,
    streak: longestRun(days.map((d) => d.calls > 0))
  };
  const dimensions0 = Object.fromEntries(DIMS.map((d) => [d, finish(maps[d], true)]));
  const anomalies = findAnomalies(todayBy, usualBy, dimensions0);
  const iso = (t) => new Date(t).toISOString();
  const tidyMap = (m) => Object.fromEntries([...m].map(([k, s]) => [k, tidy(s)]));
  const dimensions = dimensions0;
  let nowIndex = nb;
  if (now < r.end) {
    const i = cut.index(now);
    nowIndex = i >= 0 ? i : nb;
  }
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    now: iso(now),
    timeZone: zone,
    starts: { today: iso(p.today), week: iso(p.week), month: iso(p.month) },
    startDays: { today: dayKey(p.today, zone), week: dayKey(p.week, zone), month: dayKey(p.month, zone) },
    monthEnd: iso(p.nextMonth),
    monthDays: Math.round((p.nextMonth - p.month) / 864e5),
    calls: counted,
    totals,
    prev,
    dimensions,
    cards: {
      hourly: { start: iso(p.week), hours: nh, todayIndex: Math.round((p.today - p.week) / HOUR2), total: tidy(hourly) },
      daily: { days: cardDays, total: tidy(daily) }
    },
    range: {
      preset: r.preset,
      fromDay: keyOfYmd(r.fromYmd),
      toDay: keyOfYmd(r.toYmd),
      days: r.days,
      from: iso(r.from),
      end: iso(r.end),
      until: iso(r.until),
      prev: r.prev ? { fromDay: keyOfYmd(r.prev.fromYmd), toDay: keyOfYmd(r.prev.toYmd), from: iso(r.prev.from), until: iso(r.prev.until) } : null,
      granularity: cut.granularity,
      step: cut.step,
      buckets: cut.buckets,
      nowIndex,
      total: tidy(total),
      prevTotal: prevTotal ? tidy(prevTotal) : null,
      by: Object.fromEntries(DIMS.map((d) => [d, tidyMap(by[d])])),
      heat: tidy(heat),
      recent: recent.map(recentOf),
      daily: days,
      highlights
    },
    anomalies,
    ...filter ? { filter } : {},
    firstDay
  };
}
var ANOMALY_RATIO = 3;
var ANOMALY_MIN = 1e5;
function findAnomalies(today, usual, dims) {
  const out = [];
  const all = [...today.key.values()].reduce((a, b) => a + b, 0);
  if (![...usual.key.values()].some((v) => v > 0)) return [];
  for (const dim of ["key", "model"]) {
    for (const [id, v] of today[dim]) {
      const mean = (usual[dim].get(id) ?? 0) / 7;
      if (v < ANOMALY_MIN || v < all / 20 || v < mean * ANOMALY_RATIO) continue;
      const row = dims[dim].find((r) => r.id === id);
      out.push({ dim, id, label: row?.label ?? id, sub: row?.sub ?? "", kind: row?.kind ?? (dim === "key" ? "key" : "model"), today: v, usual: Math.round(mean), score: mean ? v / mean : Infinity });
    }
  }
  return out.sort((a, b) => b.score - a.score || b.today - a.today).slice(0, 4).map(({ score: _s, ...a }) => a);
}

// src/shared/metrics.ts
function totalTokens(t) {
  return (t.input || 0) + (t.output || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0);
}

// src/shared/format.ts
function fmtOf(d) {
  return { chineseUnits: Boolean(d.chineseUnits), currency: d.currency === "cny" ? "cny" : "usd", rate: d.currency === "cny" && d.rate > 0 ? d.rate : 1 };
}
function trim(x) {
  const a = Math.abs(x);
  const s = a >= 100 ? x.toFixed(0) : a >= 10 ? x.toFixed(1) : x.toFixed(2);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}
function compact(n, f) {
  n = Number(n) || 0;
  const a = Math.abs(n);
  if (f.chineseUnits) {
    if (a >= 1e8) return `${trim(n / 1e8)}\u4EBF`;
    if (a >= 1e4) return `${trim(n / 1e4)}\u4E07`;
    return String(Math.round(n));
  }
  if (a >= 1e12) return `${trim(n / 1e12)}T`;
  if (a >= 1e9) return `${trim(n / 1e9)}B`;
  if (a >= 1e6) return `${trim(n / 1e6)}M`;
  if (a >= 1e3) return `${trim(n / 1e3)}K`;
  return String(Math.round(n));
}
function money(usd, f, opts = {}) {
  const v = (Number(usd) || 0) * f.rate;
  const sign = f.currency === "cny" ? "\xA5" : "$";
  if (v === 0) return `${sign}0`;
  if (!opts.axis && Math.abs(v) < 0.01) return `<${sign}0.01`;
  if (Math.abs(v) >= 1e4) return `${sign}${compact(v, f)}`;
  if (Math.abs(v) >= 1e3) return `${sign}${Math.round(v).toLocaleString("en-US")}`;
  if (opts.axis && Math.abs(v) >= 10) return `${sign}${trim(v)}`;
  return `${sign}${v.toFixed(2)}`;
}
function pct(x, digits = 1) {
  if (x == null || !Number.isFinite(x)) return "\u2014";
  return `${(x * 100).toFixed(digits).replace(/\.0+$/, "")}%`;
}

// src/shared/expiry.ts
var dayNo = (k) => Math.round(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))) / 864e5);
function daysLeft(expiry, today) {
  return dayNo(expiry) - dayNo(today);
}
var SOON_DAYS = 7;

// src/digest.ts
function platformOf(url) {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return "generic";
  }
  if (/(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(host)) return "feishu";
  if (/(^|\.)slack\.com$/.test(host)) return "slack";
  if (host === "qyapi.weixin.qq.com") return "wecom";
  if (/(^|\.)dingtalk\.com$/.test(host)) return "dingtalk";
  if (/(^|\.)(discord\.com|discordapp\.com)$/.test(host)) return "discord";
  return "generic";
}
function validWebhook(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}
function digestTime(raw) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || "").trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "09:00";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}
var T = {
  en: {
    title: (day) => `Key usage \xB7 ${day}`,
    total: "Tokens",
    calls: "calls",
    cost: "cost",
    hit: "cache hit",
    vs: "vs the day before",
    newly: "new",
    keys: "Top keys",
    model: "Top model",
    errors: (n, rate) => `Errors: ${n} (${rate})`,
    worst: (name, rate) => `most from ${name} (${rate})`,
    budget: (name, p) => `${name} has used ${p} of its monthly budget`,
    expired: (name, day) => `${name} expired on ${day}`,
    expires: (name, day, n) => n === 0 ? `${name} expires today (${day})` : `${name} expires in ${n} day${n === 1 ? "" : "s"} (${day})`,
    none: "No calls yesterday.",
    noKey: "No gateway key"
  },
  zh: {
    title: (day) => `Key \u7528\u91CF \xB7 \u6628\u65E5\u6458\u8981\uFF08${day}\uFF09`,
    total: "\u603B Token",
    calls: "\u6B21\u8C03\u7528",
    cost: "\u8D39\u7528",
    hit: "\u7F13\u5B58\u547D\u4E2D",
    vs: "\u8F83\u524D\u4E00\u5929",
    newly: "\u65B0\u589E",
    keys: "\u7528\u5F97\u6700\u591A\u7684 Key",
    model: "\u6700\u5E38\u7528\u6A21\u578B",
    errors: (n, rate) => `\u9519\u8BEF ${n} \u6B21\uFF08${rate}\uFF09`,
    worst: (name, rate) => `\u9519\u8BEF\u7387\u6700\u9AD8\u7684\u4E0A\u6E38\uFF1A${name}\uFF08${rate}\uFF09`,
    budget: (name, p) => `${name} \u672C\u6708\u9884\u7B97\u5DF2\u7528 ${p}`,
    expired: (name, day) => `${name} \u5DF2\u4E8E ${day} \u8FC7\u671F`,
    expires: (name, day, n) => n === 0 ? `${name} \u4ECA\u5929\u5230\u671F\uFF08${day}\uFF09` : `${name} \u8FD8\u6709 ${n} \u5929\u5230\u671F\uFF08${day}\uFF09`,
    none: "\u6628\u5929\u6CA1\u6709\u8C03\u7528\u3002",
    noKey: "\u65E0\u7F51\u5173 Key"
  }
};
var rangeTotal = (r) => totalTokens(r.windows.range);
function digestText(u, display, prefs = {}) {
  const w = String(display.lang || "").toLowerCase().startsWith("zh") ? T.zh : T.en;
  const f = fmtOf(display);
  const t = u.totals.range;
  const p = u.prev.range;
  const title = w.title(u.range.fromDay);
  const name = (r) => r.kind === "none" ? w.noKey : r.label;
  const ending = [];
  for (const [id, day] of Object.entries(prefs.keyExpiry ?? {})) {
    const n = daysLeft(day, u.startDays.today);
    if (n > SOON_DAYS) continue;
    const row = u.dimensions.key.find((r) => r.id === id);
    const who = row ? name(row) : id;
    ending.push(n < 0 ? w.expired(who, day) : w.expires(who, day, n));
  }
  if (!t.calls && !totalTokens(t)) return { title, text: [title, w.none, ...ending].join("\n") };
  const tok = totalTokens(t);
  const before = totalTokens(p);
  const change = before ? `${tok >= before ? "\u2191" : "\u2193"}${pct(Math.abs(tok - before) / before, 0)}` : w.newly;
  const lines = [
    `${w.total} ${compact(tok, f)}\uFF08${w.vs} ${change}\uFF09\xB7 ${t.calls.toLocaleString("en-US")} ${w.calls} \xB7 ${w.cost} ${money(t.cost, f)} \xB7 ${w.hit} ${pct(t.input + t.cacheRead + t.cacheWrite ? t.cacheRead / (t.input + t.cacheRead + t.cacheWrite) : null, 0)}`
  ];
  const keys = u.dimensions.key.filter((r) => rangeTotal(r) > 0).slice(0, 3);
  if (keys.length) lines.push(`${w.keys}\uFF1A${keys.map((r, i) => `${i + 1}. ${name(r)} ${compact(rangeTotal(r), f)}\uFF08${pct(rangeTotal(r) / tok, 0)}\uFF09`).join("  ")}`);
  const model = u.dimensions.model.find((r) => rangeTotal(r) > 0);
  if (model) lines.push(`${w.model}\uFF1A${model.label}\uFF08${pct(rangeTotal(model) / tok, 0)}\uFF09`);
  if (t.errors) {
    const worst = u.dimensions.upstream.filter((r) => r.windows.range.calls >= 5).map((r) => ({ r, rate: r.windows.range.errors / r.windows.range.calls })).sort((a, b) => b.rate - a.rate)[0];
    lines.push([w.errors(t.errors, pct(t.errors / Math.max(1, t.calls), 1)), worst && worst.rate > 0 ? w.worst(worst.r.label, pct(worst.rate, 0)) : ""].filter(Boolean).join("\uFF1B"));
  }
  for (const r of u.dimensions.key) {
    const b = prefs.keyBudgets?.[r.id];
    if (!b) continue;
    const used = Math.max(b.tokens ? totalTokens(r.windows.month) / b.tokens : 0, b.cost ? r.windows.month.cost / b.cost : 0);
    if (used >= 0.8) lines.push(w.budget(name(r), pct(used, 0)));
  }
  lines.push(...ending);
  if (w === T.en) for (let i = 0; i < lines.length; i += 1) lines[i] = lines[i].replace(/（/g, " (").replace(/）/g, ")").replace(/：/g, ": ").replace(/；/g, "; ");
  return { title, text: [title, ...lines].join("\n") };
}
function payloadFor(platform, title, text2) {
  switch (platform) {
    case "feishu":
      return { msg_type: "text", content: { text: text2 } };
    case "slack":
      return { text: text2 };
    case "wecom":
    case "dingtalk":
      return { msgtype: "text", text: { content: text2 } };
    case "discord":
      return { content: text2.slice(0, 1900) };
    default:
      return { title, text: text2 };
  }
}
async function sendDigest(url, title, text2) {
  const platform = platformOf(url);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payloadFor(platform, title, text2)),
    signal: AbortSignal.timeout(1e4)
  });
  const body = await res.text().catch(() => "");
  if (!res.ok) throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
  try {
    const j = JSON.parse(body);
    const code = j.code ?? j.errcode;
    if (code != null && code !== 0) throw new Error(`${platform} ${code}: ${j.msg ?? j.errmsg ?? ""}`.trim());
  } catch (e) {
    if (e instanceof SyntaxError) return;
    throw e;
  }
}

// src/fun.ts
var MINUTE = 6e4;
var WEEKS = 53;
var tokensOf = (c) => c.input + c.output + c.cacheRead + c.cacheWrite;
function yearStart(now, zone) {
  const t = ymdOf(now, zone);
  const wd = (wall(now, zone).wd + 6) % 7;
  return startOf(addDays(t, -wd - (WEEKS - 1) * 7), zone);
}
function year(calls, now, zone) {
  const start = yearStart(now, zone);
  const today = keyOfYmd(ymdOf(now, zone));
  const days = [];
  for (let d = ymdOf(start, zone); ; d = addDays(d, 1)) {
    const k = keyOfYmd(d);
    if (k > today) break;
    days.push(k);
  }
  const idx = new Map(days.map((k, i) => [k, i]));
  const z = () => new Array(days.length).fill(0);
  const total = { calls: z(), errors: z(), input: z(), output: z(), cacheRead: z(), cacheWrite: z(), cost: z() };
  const s = {
    tokens: 0,
    calls: 0,
    cost: 0,
    errors: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    activeDays: 0,
    streak: 0,
    current: 0,
    busiest: null,
    night: 0,
    early: 0,
    weekendDays: 0,
    maxCall: 0,
    models: 0,
    keys: 0,
    maxDayCalls: 0,
    maxDayCost: 0,
    cleanDay: false
  };
  const models = /* @__PURE__ */ new Set();
  const keys = /* @__PURE__ */ new Set();
  for (const c of calls) {
    const t = c.t.getTime();
    if (t < start || t > now) continue;
    const w = wall(t, zone);
    const i = idx.get(keyOfYmd(w));
    if (i == null) continue;
    const v = tokensOf(c);
    total.input[i] += c.input;
    total.output[i] += c.output;
    total.cacheRead[i] += c.cacheRead;
    total.cacheWrite[i] += c.cacheWrite;
    if (c.cost != null) total.cost[i] += c.cost;
    if (!c.handedOn) {
      total.calls[i] += 1;
      if (c.failed) total.errors[i] += 1;
      if (w.h < 5) s.night += 1;
      else if (w.h < 7) s.early += 1;
    }
    if (v > s.maxCall) s.maxCall = v;
    models.add(keyOf(c, "model").id);
    const k = keyOf(c, "key").id;
    if (k !== NO_KEY) keys.add(k);
  }
  const active = [];
  days.forEach((day, i) => {
    const v = total.input[i] + total.output[i] + total.cacheRead[i] + total.cacheWrite[i];
    const n = total.calls[i];
    total.cost[i] = Math.round(total.cost[i] * 1e6) / 1e6;
    active.push(n > 0);
    s.tokens += v;
    s.calls += n;
    s.cost += total.cost[i];
    s.errors += total.errors[i];
    s.input += total.input[i];
    s.cacheRead += total.cacheRead[i];
    s.cacheWrite += total.cacheWrite[i];
    if (n > 0) {
      s.activeDays += 1;
      const wd = (/* @__PURE__ */ new Date(`${day}T12:00:00Z`)).getUTCDay();
      if (wd === 0 || wd === 6) s.weekendDays += 1;
    }
    if (v > 0 && (!s.busiest || v > s.busiest.tokens)) s.busiest = { day, tokens: v };
    if (n > s.maxDayCalls) s.maxDayCalls = n;
    if (total.cost[i] > s.maxDayCost) s.maxDayCost = total.cost[i];
    if (n >= 50 && total.errors[i] === 0) s.cleanDay = true;
  });
  s.cost = Math.round(s.cost * 1e6) / 1e6;
  s.streak = longestRun(active);
  let j = active.length - 1;
  if (j >= 0 && !active[j]) j -= 1;
  while (j >= 0 && active[j]) {
    s.current += 1;
    j -= 1;
  }
  s.models = models.size;
  s.keys = keys.size;
  return { generatedAt: (/* @__PURE__ */ new Date()).toISOString(), timeZone: zone, days, total, stats: s };
}
function liveStart(now, zone) {
  return Math.min(startOf(ymdOf(now, zone), zone), now - 60 * MINUTE);
}
function live(calls, now, zone) {
  const today = startOf(ymdOf(now, zone), zone);
  const first = Math.floor(now / MINUTE) * MINUTE - 59 * MINUTE;
  const tokens = new Array(60).fill(0);
  const counts = new Array(60).fill(0);
  const totals = blank();
  const recent = [];
  let last5 = 0;
  for (const c of calls) {
    const t = c.t.getTime();
    if (t > now) continue;
    const v = tokensOf(c);
    if (t >= today) {
      if (!c.handedOn) {
        totals.calls += 1;
        if (c.failed) totals.errors += 1;
      }
      totals.input += c.input;
      totals.output += c.output;
      totals.cacheRead += c.cacheRead;
      totals.cacheWrite += c.cacheWrite;
      totals.reasoning += c.reasoning;
      if (c.cost == null) {
        if (v > 0) totals.unpriced += 1;
      } else totals.cost += c.cost;
    }
    const i = Math.floor((t - first) / MINUTE);
    if (i >= 0 && i < 60) {
      tokens[i] += v;
      if (!c.handedOn) counts[i] += 1;
    }
    if (t > now - 5 * MINUTE) last5 += v;
    if (t >= now - 60 * MINUTE || t >= today) recent.push(c);
  }
  recent.sort((a, b) => b.t.getTime() - a.t.getTime());
  return {
    now: new Date(now).toISOString(),
    today: { ...totals, cost: Math.round(totals.cost * 1e6) / 1e6 },
    minutes: { start: new Date(first).toISOString(), tokens, calls: counts },
    perMinute: Math.round(last5 / 5),
    recent: recent.slice(0, 20).map((c) => ({ ...recentOf(c), id: `${c.t.getTime()}|${keyOf(c, "key").id}|${keyOf(c, "model").id}|${tokensOf(c)}` }))
  };
}

// src/csv.ts
function parseCSV(text2) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const n = text2.length;
  for (let i = 0; i < n; ) {
    const c = text2[i];
    if (quoted) {
      if (c === '"') {
        if (text2[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"' && field === "") {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") {
      field += c;
    }
    i += 1;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
function parseCSVObjects(text2) {
  const rows = parseCSV(String(text2 || "").replace(/^\uFEFF/, ""));
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  const out = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    if (cells.length === 1 && cells[0] === "") continue;
    const obj = {};
    for (let c = 0; c < head.length; c += 1) obj[head[c]] = cells[c] ?? "";
    out.push(obj);
  }
  return out;
}
function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

// src/settings.ts
import { readFileSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";

// src/source.ts
import { execFile } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
var text = (v) => v == null ? "" : String(v).trim();
var int = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};
var num = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
var bool = (v) => v === true || v === "true" || v === "1";
function call(f) {
  return {
    t: f.t,
    agent: text(f.agent),
    provider: text(f.provider),
    model: text(f.model),
    callerKeyId: text(f.callerKeyId),
    callerKeyName: text(f.callerKeyName),
    providerKeyId: text(f.providerKeyId),
    providerKeyName: text(f.providerKeyName),
    account: text(f.account),
    input: int(f.input),
    output: int(f.output),
    cacheRead: int(f.cacheRead),
    cacheWrite: int(f.cacheWrite),
    reasoning: int(f.reasoning),
    cost: f.cost == null ? null : Number(f.cost),
    failed: Boolean(f.failed),
    handedOn: Boolean(f.handedOn)
  };
}
function callFromCSV(row) {
  if (bool(row.rejected)) return null;
  const t = new Date(row.time);
  if (Number.isNaN(t.getTime())) return null;
  const status = int(row.status);
  return call({
    t,
    agent: row.agent,
    provider: row.provider,
    model: row.model || row.served_model || row.requested_model,
    callerKeyId: row.caller_key_id,
    callerKeyName: row.caller_key_name,
    providerKeyId: row.provider_key_id,
    providerKeyName: row.provider_key_name,
    account: row.provider_account,
    input: int(row.input_tokens),
    output: int(row.output_tokens),
    cacheRead: int(row.cache_read_tokens),
    cacheWrite: int(row.cache_write_tokens),
    reasoning: int(row.reasoning_tokens),
    cost: num(row.cost_usd),
    failed: bool(row.error) || status >= 400 && status !== 499,
    handedOn: bool(row.handed_on)
  });
}
function callFromRecord(rec) {
  if (!rec || typeof rec !== "object" || rec.rejected) return null;
  const t = new Date(String(rec.t));
  if (Number.isNaN(t.getTime())) return null;
  const status = int(rec.status);
  let account = text(rec.providerAccount);
  if (!account) {
    const host = text(rec.host);
    const at2 = host.lastIndexOf(" as ");
    if (at2 >= 0) account = host.slice(at2 + 4);
  }
  return call({
    t,
    agent: text(rec.agent),
    provider: text(rec.provider),
    model: text(rec.model),
    callerKeyId: text(rec.callerKeyId),
    callerKeyName: text(rec.callerKeyName),
    providerKeyId: text(rec.providerKeyId),
    providerKeyName: text(rec.providerKeyName),
    account,
    input: int(rec.in),
    output: int(rec.out),
    cacheRead: int(rec.cache_read),
    cacheWrite: int(rec.cache_write),
    reasoning: int(rec.reasoning),
    cost: typeof rec.cost === "number" ? rec.cost : null,
    failed: Boolean(rec.err) || status >= 400 && status !== 499,
    handedOn: Boolean(rec.handed_on)
  });
}
function novadeskCandidates(options = {}) {
  const out = [];
  const push = (v) => {
    const p = text(v);
    if (p && !out.includes(p)) out.push(p);
  };
  push(options.novadesk);
  push(process.env.NOVADESK_KEY_USAGE_BIN);
  push(process.env.NOVADESK_BIN);
  if (process.platform === "darwin") {
    push("/Applications/novadesk.app/Contents/MacOS/novadesk");
    push(join(homedir(), "Applications/novadesk.app/Contents/MacOS/novadesk"));
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    push(join(process.env.LOCALAPPDATA, "Programs", "novadesk", "novadesk.exe"));
    push(join(process.env.LOCALAPPDATA, "novadesk", "novadesk.exe"));
  }
  for (const dir of String(process.env.PATH || "").split(delimiter)) {
    if (dir) push(join(dir, process.platform === "win32" ? "novadesk.exe" : "novadesk"));
  }
  push(join(homedir(), ".local", "bin", "novadesk"));
  push("/usr/local/bin/novadesk");
  push("/usr/bin/novadesk");
  push("/opt/homebrew/bin/novadesk");
  return out.filter((p) => existsSync(p));
}
function run(bin, args, timeout = 6e4) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout, maxBuffer: 512 * 1024 * 1024, windowsHide: true, env: { ...process.env, NO_COLOR: "1" } },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(text(stderr).split("\n").slice(-2).join(" ") || error.message));
          return;
        }
        resolve(String(stdout));
      }
    );
  });
}
var working = "";
async function withNovaDesk(options, fn) {
  const bins = novadeskCandidates(options);
  if (working && bins.includes(working)) bins.unshift(working);
  if (!bins.length) throw new Error("no novadesk executable found");
  let last = null;
  for (const bin of [...new Set(bins)]) {
    try {
      const out = await fn(bin);
      working = bin;
      return out;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
async function readFromCLI(days, options = {}) {
  return withNovaDesk(options, async (bin) => {
    const csv = await run(bin, days === "all" ? ["usage", "--csv", "all"] : ["usage", "--csv", "--days", String(days)], options.timeout);
    if (csv.trim() !== "" && !/^\uFEFF?time,/.test(csv)) throw new Error(`${bin} did not answer CSV`);
    const calls = [];
    for (const row of parseCSVObjects(csv)) {
      const c = callFromCSV(row);
      if (c) calls.push(c);
    }
    return { calls, source: { kind: "cli", detail: bin } };
  });
}
function configDirCandidates(options = {}) {
  const out = [];
  const push = (v) => {
    const p = text(v);
    if (p && !out.includes(p)) out.push(p);
  };
  push(options.dir);
  push(process.env.NOVADESK_KEY_USAGE_DIR);
  if (process.env.XDG_CONFIG_HOME) push(join(process.env.XDG_CONFIG_HOME, "novadesk"));
  push(join(homedir(), ".config", "novadesk"));
  if (process.platform === "win32" && process.env.APPDATA) push(join(process.env.APPDATA, "novadesk"));
  return out;
}
function findLedger(options = {}) {
  for (const dir of configDirCandidates(options)) {
    const file = join(dir, "usage.jsonl");
    if (existsSync(file)) return file;
  }
  return "";
}
async function readFromLedger(since, options = {}) {
  const file = options.file || findLedger(options);
  if (!file) throw new Error("usage.jsonl not found");
  const calls = [];
  const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line || line.length < 10) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const c = callFromRecord(rec);
    if (c && c.t.getTime() >= since) calls.push(c);
  }
  return { calls, source: { kind: "ledger", detail: file } };
}
async function loadCalls(since, options = {}) {
  const days = since === "all" ? "all" : Math.max(1, Math.ceil((Date.now() - since) / 864e5) + 1);
  const from = since === "all" ? -Infinity : since;
  const errors = [];
  if (options.source !== "ledger") {
    try {
      const got = await readFromCLI(days, options);
      got.calls = got.calls.filter((c) => c.t.getTime() >= from);
      return got;
    } catch (e) {
      errors.push(`novadesk CLI: ${e.message}`);
      if (options.source === "cli") throw e;
    }
  }
  try {
    const got = await readFromLedger(from, options);
    got.source.fallback = errors;
    return got;
  } catch (e) {
    errors.push(`ledger: ${e.message}`);
    throw new Error(errors.join("; "));
  }
}

// src/settings.ts
function fromList(list) {
  const out = {};
  if (!Array.isArray(list)) return out;
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const { key, value } = s;
    if (key === "lang" && typeof value === "string") out.lang = value;
    if (key === "currency" && typeof value === "string") out.currency = value;
    if (key === "totalCurrency" && typeof value === "string") out.totalCurrency = value;
    if (key === "chineseUnits") out.chineseUnits = value === true || value === "on" || value === "true";
    if (key === "timeZone" && typeof value === "string") out.timeZone = value;
  }
  return out;
}
function fromFile(options) {
  for (const dir of configDirCandidates(options)) {
    try {
      const s = JSON.parse(readFileSync(join2(dir, "settings.json"), "utf8"));
      if (s && typeof s === "object") {
        return {
          lang: typeof s.lang === "string" ? s.lang : void 0,
          currency: typeof s.currency === "string" ? s.currency : void 0,
          totalCurrency: typeof s.totalCurrency === "string" ? s.totalCurrency : void 0,
          chineseUnits: s.chineseUnits === true,
          timeZone: typeof s.timeZone === "string" ? s.timeZone : void 0
        };
      }
    } catch {
    }
  }
  return {};
}
async function readNovaDeskSettings(options = {}) {
  try {
    const raw2 = await withNovaDesk(options, async (bin) => fromList(JSON.parse(await run(bin, ["settings", "list", "--json"], 15e3))));
    if (Object.keys(raw2).length) return { raw: raw2, from: "cli" };
  } catch {
  }
  const raw = fromFile(options);
  return { raw, from: Object.keys(raw).length ? "file" : "none" };
}
function fxRate() {
  try {
    const fx = JSON.parse(readFileSync(join2(homedir2(), ".cache", "novadesk", "fxrate.json"), "utf8"));
    return Number(fx?.rate) > 0 ? Number(fx.rate) : 0;
  } catch {
    return 0;
  }
}
function systemZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
function resolveDisplay(raw, options, from) {
  const lang = raw.lang && raw.lang !== "system" ? raw.lang : "";
  const units = String(options.units || "auto").toLowerCase();
  const chineseUnits = units === "zh" ? true : units === "en" ? false : raw.chineseUnits === true;
  const asked = String(options.currency || "auto").toLowerCase();
  const novadeskCur = (raw.totalCurrency || raw.currency || "usd").toLowerCase();
  let currency = (asked === "usd" || asked === "cny" ? asked : novadeskCur) === "cny" ? "cny" : "usd";
  const rate = currency === "cny" ? Number(options.usdCny) || fxRate() : 1;
  if (currency === "cny" && !(rate > 0)) currency = "usd";
  const zAsked = String(options.timeZone || "auto");
  const timeZone = zAsked !== "auto" && validZone(zAsked) ? zAsked : validZone(raw.timeZone) ? raw.timeZone : systemZone();
  return {
    lang,
    currency,
    rate: currency === "cny" ? rate : 1,
    chineseUnits,
    timeZone,
    from: {
      units: units === "zh" || units === "en" ? "plugin" : from,
      currency: asked === "usd" || asked === "cny" ? "plugin" : from,
      timeZone: zAsked !== "auto" && validZone(zAsked) ? "plugin" : raw.timeZone && validZone(raw.timeZone) ? from : "system"
    }
  };
}

// src/version.ts
var VERSION = "0.6.0";

// src/server.ts
var PLUGIN_NAME = "novadesk-key-usage";
var CACHE_MS = 3e4;
var YEAR_MS = 10 * 6e4;
function uiDir() {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [join3(here, "ui"), join3(here, "..", "dist", "ui")]) if (existsSync2(join3(p, "index.html"))) return p;
  return join3(here, "ui");
}
function prefsFile(options = {}) {
  return options.prefsFile || join3(homedir3(), ".cache", "novadesk", "key-usage", "prefs.json");
}
var ok = {
  dim: (v) => DIMS.includes(v),
  metric: (v) => ["total", "io", "calls", "cost"].includes(v),
  sortWin: (v) => [...WINDOWS, "range"].includes(v),
  range: (v) => RANGE_PRESETS.includes(v),
  rangeFrom: (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v),
  rangeTo: (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v),
  trendBy: (v) => ["total", "parts", ...DIMS].includes(v),
  trendCum: (v) => typeof v === "boolean",
  units: (v) => ["auto", "zh", "en"].includes(v),
  live: (v) => typeof v === "boolean",
  boardBy: (v) => ["total", "calls", "cost", "errors"].includes(v),
  healthBy: (v) => ["upstream", "model"].includes(v),
  boardNoKey: (v) => typeof v === "boolean"
};
function cleanBudget(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b = {};
  for (const m of ["tokens", "cost"]) {
    const n = Number(raw[m]);
    if (Number.isFinite(n) && n > 0) b[m] = n;
  }
  return b;
}
function parseFilter(q) {
  const pick = (n) => {
    const v = q.get(n);
    return v && v.length <= 400 ? v : void 0;
  };
  const key = pick("key");
  const model = pick("model");
  return key || model ? { ...key ? { key } : {}, ...model ? { model } : {} } : void 0;
}
function cleanPrefs(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const r = raw;
  for (const [k, test] of Object.entries(ok)) if (k in r && test(r[k])) out[k] = r[k];
  const b = cleanBudget(r.budget);
  if (b) out.budget = b;
  if (r.keyBudgets && typeof r.keyBudgets === "object" && !Array.isArray(r.keyBudgets)) {
    const kb = {};
    for (const [id, v] of Object.entries(r.keyBudgets).slice(0, 500)) {
      const one = cleanBudget(v);
      if (id && id.length <= 400 && one && Object.keys(one).length) kb[id] = one;
    }
    out.keyBudgets = kb;
  }
  if (r.keyExpiry && typeof r.keyExpiry === "object" && !Array.isArray(r.keyExpiry)) {
    const ke = {};
    for (const [id, v] of Object.entries(r.keyExpiry).slice(0, 500)) {
      if (id && id.length <= 400 && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) ke[id] = v;
    }
    out.keyExpiry = ke;
  }
  return out;
}
function tableCSV(data, dim) {
  const rows = data.dimensions[dim] || [];
  const head = ["window", "level", "id", "name", "parent", "calls", "errors", "total_tokens", "input", "output", "cache_read", "cache_write", "cost_usd", "unpriced"];
  const out = [head.join(",")];
  const label = (w) => w === "range" ? `${data.range.fromDay}..${data.range.toDay}` : w;
  for (const w of [...WINDOWS, "range"]) {
    for (const r of rows) {
      const line = (level, x, parent) => {
        const t = x.windows[w];
        if (!t.calls && !totalTokens(t)) return;
        out.push([label(w), level, x.id, x.label, parent, t.calls, t.errors, totalTokens(t), t.input, t.output, t.cacheRead, t.cacheWrite, t.cost.toFixed(6), t.unpriced].map(csvCell).join(","));
      };
      line(dim, r, "");
      for (const c of r.children || []) line("child", c, r.id);
    }
  }
  return "\uFEFF" + out.join("\n") + "\n";
}
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}
function loopbackHost(host, port) {
  const v = host.toLowerCase();
  return v === `127.0.0.1:${port}` || v === `localhost:${port}`;
}
function hostOK(req, port, options) {
  const host = String(req.headers.host || "").toLowerCase();
  if (loopbackHost(host, port)) return true;
  const extra = String(options.allowHosts || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (extra.includes("*") || extra.includes(host)) return true;
  const local = /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || ""));
  return local && options.trustProxy !== false && Boolean(req.headers["x-forwarded-for"]);
}
function publicOrigin(req) {
  const fwd = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = fwd || String(req.headers.host || "");
  if (!/^[\w.\-[\]:]+$/.test(host)) return "";
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https" ? "https" : "http";
  return `${proto}://${host}`;
}
function originOK(req, port) {
  const origin = req.headers.origin;
  if (!origin || origin === "null") return true;
  if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return true;
  return origin === publicOrigin(req);
}
function cors(req, res) {
  if (req.headers.origin === "null") {
    res.setHeader("Access-Control-Allow-Origin", "null");
    res.setHeader("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "x-key-usage-token, content-type");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Vary", "Origin");
  }
}
function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
var esc = (v) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function parseTokens(raw) {
  if (!raw) return {};
  try {
    const value = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    const out = {};
    for (const [k, v] of Object.entries(value || {})) {
      if (/^[a-z0-9-]{1,40}$/i.test(k) && typeof v === "string" && v.length <= 160 && !/[;{}<>]/.test(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
var TYPES = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json"
};
var BRIDGE = `(() => {
  const themed = [];
  const waiting = new Map();
  let next = 1;
  const inFrame = parent !== window;
  function call(method, params) {
    if (!inFrame) return Promise.reject(new Error("not in NovaDesk"));
    const id = ++next;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      parent.postMessage({ novadesk: 1, id, method, params }, "*");
      setTimeout(() => {
        if (waiting.delete(id)) reject(new Error("NovaDesk did not answer"));
      }, 8000);
    });
  }
  addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.novadesk !== 1 || e.source !== parent) return;
    if (m.event === "theme") {
      for (const fn of themed) { try { fn(m.data); } catch {} }
      return;
    }
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error));
    else w.resolve(m.result);
  });
  window.novadesk = {
    inFrame,
    onTheme(fn) { themed.push(fn); },
    image: {
      copy: (png) => call("image.copy", { png }),
      save: (png, name) => call("image.save", { png, name }),
    },
  };
  if (inFrame) parent.postMessage({ novadesk: 1, id: 1, method: "hello" }, "*");
})();`;
var cachedBuild = "";
function buildId(dir = uiDir()) {
  if (cachedBuild) return cachedBuild;
  try {
    const h = createHash("sha256");
    h.update(VERSION);
    for (const f of ["index.html", "assets/app.js", "assets/style.css"]) {
      const p = join3(dir, f);
      if (existsSync2(p)) h.update(readFileSync2(p));
    }
    cachedBuild = h.digest("hex").slice(0, 16);
  } catch {
    cachedBuild = `v${VERSION}`;
  }
  return cachedBuild;
}
async function probe(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.name === PLUGIN_NAME ? body : null;
  } catch {
    return null;
  }
}
async function startServer(options = {}) {
  const wanted = Number(options.port);
  const requestedPort = Number.isInteger(wanted) && wanted >= 0 && wanted < 65536 ? wanted : 3517;
  const token = randomBytes(24).toString("base64url");
  const dir = options.uiDir || uiDir();
  const load = options.load || ((since) => loadCalls(since, options));
  const settings = options.settings || (() => readNovaDeskSettings(options));
  const clock = options.now || (() => Date.now());
  const prefsPath = prefsFile(options);
  let boundPort = requestedPort;
  let firstDay;
  const cache = /* @__PURE__ */ new Map();
  const keyOf2 = (spec, filter) => `${spec.preset === "custom" ? `custom:${spec.from}:${spec.to}` : spec.preset}${filter ? `|${filter.key ?? ""}|${filter.model ?? ""}` : ""}`;
  async function refresh(spec, filter) {
    const k = keyOf2(spec, filter);
    const hit = cache.get(k) ?? { at: 0, data: null, pending: null, error: "" };
    if (hit.pending) return hit.pending;
    const pending = (async () => {
      const st = await settings();
      const display = resolveDisplay(st.raw, options, st.from);
      const now = clock();
      const since = spec.preset === "all" ? "all" : earliestStart(now, display.timeZone, spec, firstDay);
      const got = await load(since);
      const data2 = aggregate(got.calls, { now, timeZone: display.timeZone, range: spec, firstDay: spec.preset === "all" ? void 0 : firstDay, filter });
      if (spec.preset === "all" && data2.firstDay && !filter) firstDay = data2.firstDay;
      return { ...data2, source: got.source, display, version: VERSION };
    })().then((data2) => {
      cache.set(k, { at: Date.now(), data: data2, pending: null, error: "" });
      return data2;
    }).catch((e) => {
      const cur = cache.get(k) ?? hit;
      cache.set(k, { ...cur, pending: null, error: e?.message || String(e) });
      if (cur.data) return cur.data;
      throw e;
    });
    cache.set(k, { ...hit, pending });
    if (cache.size > 12) cache.delete(cache.keys().next().value);
    return pending;
  }
  async function data(spec, fresh, filter) {
    const hit = cache.get(keyOf2(spec, filter));
    if (!fresh && hit?.data) {
      const stale = Date.now() - hit.at >= CACHE_MS;
      if (stale) void refresh(spec, filter).catch(() => {
      });
      return { ...hit.data, stale, refreshError: hit.error };
    }
    const d = await refresh(spec, filter);
    return { ...d, stale: false, refreshError: cache.get(keyOf2(spec, filter))?.error || "" };
  }
  let yearHit = { at: 0, data: null, pending: null };
  async function yearData(fresh) {
    if (yearHit.pending) return yearHit.pending;
    if (!fresh && yearHit.data && Date.now() - yearHit.at < YEAR_MS) return yearHit.data;
    const pending = (async () => {
      const st = await settings();
      const zone = resolveDisplay(st.raw, options, st.from).timeZone;
      const now = clock();
      const got = await load(yearStart(now, zone));
      return year(got.calls, now, zone);
    })().then((d) => {
      yearHit = { at: Date.now(), data: d, pending: null };
      return d;
    }).catch((e) => {
      yearHit = { ...yearHit, pending: null };
      if (yearHit.data) return yearHit.data;
      throw e;
    });
    yearHit = { ...yearHit, pending };
    return pending;
  }
  let livePending = null;
  function liveData() {
    livePending ??= (async () => {
      const st = await settings();
      const zone = resolveDisplay(st.raw, options, st.from).timeZone;
      const now = clock();
      const got = await load(liveStart(now, zone));
      return live(got.calls, now, zone);
    })().finally(() => {
      livePending = null;
    });
    return livePending;
  }
  const hook = validWebhook(options.digestWebhook) ? options.digestWebhook : "";
  const postAt = digestTime(options.digestTime);
  const digestFile = join3(dirname(prefsPath), "digest.json");
  let digest = { lastSent: "", lastError: "", retryAt: 0 };
  try {
    digest = { ...digest, ...JSON.parse(readFileSync2(digestFile, "utf8")) };
  } catch {
  }
  async function digestNow() {
    const st = await settings();
    const display = resolveDisplay(st.raw, options, st.from);
    const now = clock();
    const spec = { preset: "yesterday" };
    const got = await load(earliestStart(now, display.timeZone, spec));
    const u = { ...aggregate(got.calls, { now, timeZone: display.timeZone, range: spec }), source: got.source, display, version: VERSION };
    return digestText(u, display, await readPrefs());
  }
  async function postDigest() {
    const { title, text: text2 } = await digestNow();
    await sendDigest(hook, title, text2);
  }
  async function saveDigest() {
    await mkdir(dirname(digestFile), { recursive: true }).catch(() => {
    });
    await writeFile(digestFile, JSON.stringify({ lastSent: digest.lastSent, lastError: digest.lastError }), { mode: 384 }).catch(() => {
    });
  }
  let digestBusy = false;
  async function digestTick() {
    if (!hook || digestBusy) return;
    const st = await settings();
    const zone = resolveDisplay(st.raw, options, st.from).timeZone;
    const now = clock();
    const w = wall(now, zone);
    const hm = `${String(w.h).padStart(2, "0")}:${String(w.min).padStart(2, "0")}`;
    const today = dayKey(now, zone);
    if (hm < postAt || digest.lastSent === today || now < digest.retryAt) return;
    digestBusy = true;
    try {
      await postDigest();
      digest = { lastSent: today, lastError: "", retryAt: 0 };
    } catch (e) {
      digest = { ...digest, lastError: e?.message || String(e), retryAt: now + 15 * 6e4 };
      console.error(`[key-usage] daily digest failed: ${digest.lastError}`);
    } finally {
      digestBusy = false;
      await saveDigest();
    }
  }
  const digestTimer = hook ? setInterval(() => void digestTick().catch(() => {
  }), 6e4) : null;
  digestTimer?.unref?.();
  if (hook) setTimeout(() => void digestTick().catch(() => {
  }), 5e3).unref?.();
  const digestStatus = () => ({ configured: Boolean(hook), platform: hook ? platformOf(hook) : "", time: postAt, lastSent: digest.lastSent, lastError: digest.lastError });
  async function readPrefs() {
    try {
      return cleanPrefs(JSON.parse(await readFile(prefsPath, "utf8")));
    } catch {
      return {};
    }
  }
  async function writePrefs(next) {
    const merged = cleanPrefs({ ...await readPrefs(), ...cleanPrefs(next) });
    await mkdir(dirname(prefsPath), { recursive: true });
    const tmp = `${prefsPath}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(merged, null, 2), { mode: 384 });
    await rename(tmp, prefsPath);
    return merged;
  }
  async function page(req, res, url) {
    const lang = String(url.searchParams.get("lang") || "en").slice(0, 12);
    const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
    const vars = Object.entries(parseTokens(url.searchParams.get("tokens"))).map(([k, v]) => `--novadesk-${k}:${v}`).join(";");
    let html = await readFile(join3(dir, "index.html"), "utf8");
    html = html.replace(/<html lang="[^"]*"/, `<html lang="${esc(lang.toLowerCase().startsWith("zh") ? "zh-CN" : "en")}"`).replace("<html", `<html data-theme="${theme}" class="${theme === "dark" ? "dark" : ""}" style="${esc(vars)}"`).replace("<head>", `<head>
<meta name="key-usage-token" content="${esc(token)}">
<meta name="key-usage-lang" content="${esc(lang)}">
<script src="./bridge.js"></script>`);
    const pub = publicOrigin(req);
    const own = `http://127.0.0.1:${boundPort} http://localhost:${boundPort}${pub && !pub.endsWith(`:${boundPort}`) ? ` ${pub}` : ""}`;
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'self' ${own}; script-src 'self' ${own}; style-src 'self' 'unsafe-inline' ${own}; img-src 'self' data: ${own}; font-src 'self' data: ${own}; connect-src 'self' ${own}; base-uri 'none'; form-action 'none'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    res.end(req.method === "HEAD" ? void 0 : html);
  }
  const handler = async (req, res) => {
    try {
      if (!hostOK(req, boundPort, options)) {
        console.error(`[key-usage] refused Host ${JSON.stringify(req.headers.host)}; add it to the plugin's "allowHosts" option if it is yours`);
        return json(res, 403, { error: `invalid host ${req.headers.host}: add it to this plugin's "allowHosts" option` });
      }
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const api = url.pathname.startsWith("/api/");
      if (api) cors(req, res);
      if (req.method === "OPTIONS" && api) {
        res.writeHead(204, { "Cache-Control": "no-store" });
        return res.end();
      }
      const writable = req.method === "PUT" && url.pathname === "/api/prefs" || req.method === "POST" && url.pathname === "/api/digest/test";
      if (req.method !== "GET" && req.method !== "HEAD" && !writable) return json(res, 405, { error: "method not allowed" });
      if (url.pathname === "/healthz") return json(res, 200, { ok: true, name: PLUGIN_NAME, version: VERSION, build: buildId(dir) });
      if (url.pathname === "/" || url.pathname === "/index.html") {
        if (!originOK(req, boundPort)) return json(res, 403, { error: "invalid origin" });
        return await page(req, res, url);
      }
      if (url.pathname === "/bridge.js") {
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
        return res.end(req.method === "HEAD" ? void 0 : BRIDGE);
      }
      if (api) {
        if (!originOK(req, boundPort)) return json(res, 403, { error: "invalid origin" });
        const given = req.headers["x-key-usage-token"] || url.searchParams.get("token");
        if (given !== token) return json(res, 401, { error: "missing or invalid token" });
        const spec = parseRange({ range: url.searchParams.get("range"), from: url.searchParams.get("from"), to: url.searchParams.get("to") });
        const fresh = url.searchParams.get("fresh") === "1";
        if (url.pathname === "/api/usage") return json(res, 200, await data(spec, fresh, parseFilter(url.searchParams)));
        if (url.pathname === "/api/year") return json(res, 200, await yearData(fresh));
        if (url.pathname === "/api/digest") return json(res, 200, digestStatus());
        if (url.pathname === "/api/digest/preview") return json(res, 200, await digestNow());
        if (url.pathname === "/api/digest/test") {
          if (!hook) return json(res, 400, { ok: false, error: "no digestWebhook option" });
          try {
            await postDigest();
            digest = { ...digest, lastError: "" };
            return json(res, 200, { ok: true });
          } catch (e) {
            digest = { ...digest, lastError: e?.message || String(e) };
            return json(res, 200, { ok: false, error: digest.lastError });
          } finally {
            await saveDigest();
          }
        }
        if (url.pathname === "/api/live") return json(res, 200, await liveData());
        if (url.pathname === "/api/prefs") {
          if (req.method === "PUT") {
            let body2;
            try {
              body2 = JSON.parse(await readBody(req));
            } catch {
              return json(res, 400, { error: "invalid JSON" });
            }
            return json(res, 200, await writePrefs(body2));
          }
          return json(res, 200, await readPrefs());
        }
        if (url.pathname === "/api/export.csv") {
          const q = url.searchParams.get("dim");
          const dim = DIMS.includes(q) ? q : "key";
          const body2 = tableCSV(await data(spec, false, parseFilter(url.searchParams)), dim);
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="novadesk-key-usage-${dim}-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.csv"`,
            "Cache-Control": "no-store"
          });
          return res.end(body2);
        }
        return json(res, 404, { error: "not found" });
      }
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
      const file = join3(dir, rel);
      if (!rel || rel.includes("..") || !file.startsWith(dir + sep) || !existsSync2(file)) return json(res, 404, { error: "not found" });
      const body = await readFile(file);
      if (req.headers.origin === "null") {
        res.setHeader("Access-Control-Allow-Origin", "null");
        res.setHeader("Vary", "Origin");
      }
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] || "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff"
      });
      return res.end(req.method === "HEAD" ? void 0 : body);
    } catch (e) {
      return json(res, 500, { error: e?.message || "key usage failed" });
    }
  };
  const bind = () => new Promise((resolve, reject) => {
    const s2 = createServer(handler);
    s2.once("error", reject);
    s2.once("listening", () => {
      s2.off("error", reject);
      resolve(s2);
    });
    s2.listen(requestedPort, "127.0.0.1");
  });
  const stop = (s2) => new Promise((resolve) => {
    s2.close(() => resolve());
    s2.closeIdleConnections?.();
  });
  let server = null;
  for (let attempt = 0; attempt < 16 && !server; attempt += 1) {
    try {
      server = await bind();
    } catch (e) {
      if (e?.code !== "EADDRINUSE") throw e;
      const running = await probe(requestedPort);
      if (running && running.build === buildId(dir)) {
        let stopped = false;
        let taken = null;
        void (async () => {
          while (!stopped && !taken) {
            await new Promise((r) => setTimeout(r, 1e3));
            try {
              taken = await bind();
              if (stopped) await stop(taken);
            } catch (err) {
              if (err?.code !== "EADDRINUSE") return;
            }
          }
        })();
        return { port: requestedPort, token: "", reused: true, close: async () => {
          stopped = true;
          if (taken) await stop(taken);
        } };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (!server) throw new Error(`port ${requestedPort} is in use by something else; set this plugin's "port" option`);
  const addr = server.address();
  boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  if (!options.load) void refresh({ preset: "today" }).catch(() => {
  });
  const s = server;
  return {
    port: boundPort,
    token,
    close: () => {
      if (digestTimer) clearInterval(digestTimer);
      return stop(s);
    }
  };
}

// src/plugin.ts
var started = null;
var startedKey = "";
var str = (v, d = "") => typeof v === "string" ? v : d;
var plugin_default = {
  id: "novadesk-key-usage",
  server: async (_input, options = {}) => {
    const opts = {
      port: Number(options?.port) || 3517,
      novadesk: str(options?.novadesk),
      dir: str(options?.dir),
      currency: str(options?.currency, "auto"),
      units: str(options?.units, "auto"),
      timeZone: str(options?.timeZone, "auto"),
      allowHosts: str(options?.allowHosts),
      trustProxy: options?.trustProxy !== false,
      digestWebhook: str(options?.digestWebhook),
      digestTime: str(options?.digestTime, "09:00")
    };
    const key = JSON.stringify(opts);
    if (!started || startedKey !== key) {
      startedKey = key;
      started = startServer(opts).catch((e) => {
        started = null;
        console.error(`[key-usage] ${e?.message || e}`);
        throw e;
      });
    }
    await Promise.race([started.catch(() => {
    }), new Promise((r) => setTimeout(r, 3e3))]);
    return {};
  }
};
export {
  plugin_default as default
};
