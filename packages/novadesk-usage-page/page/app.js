"use strict";

/* 用量看板 — reads novadesk's usage:day through the page bridge.
   The page never touches the network itself: every number comes from
   novadesk.read(), which the window checks against the package's
   novadesk.permissions. Opened outside novadesk it shows sample data.

   Tokens are counted the way novadesk's built-in Usage page counts them with
   "tokens with cache" on: input + output + cache read + cache write.

   The look follows the tokenglow dashboard (MIT): a capsule, a twelve-column
   grid of cards with a light travelling round their edges, a ring, a big
   number over a glowing curve, ranked rows and a heatmap. Dark is tokenglow's
   own palette; light is the same structure on a light ground. */

const PERIODS = [
  { id: "today", label: "今天", emptyTitle: "今天还没有请求", days: 1, tag: "TODAY" },
  { id: "7d", label: "近 7 天", emptyTitle: "近 7 天还没有请求", days: 7, tag: "7 DAYS" },
  { id: "30d", label: "近 30 天", emptyTitle: "近 30 天还没有请求", days: 30, tag: "30 DAYS" },
  { id: "all", label: "全部", emptyTitle: "还没有任何请求", days: null, tag: "ALL TIME" },
];

const REFRESH_MS = 60 * 1000;
const CACHE_TTL = REFRESH_MS;
const SLOW_MS = 2000;
const READ_TIMEOUT_MS = 10 * 1000;
const EMPTY_HINT = "让 agent 走 novadesk 才会统计";

const RING_R = 104;
const CURVE_H = 150;
const HEAT_WEEKS = 53;
const WAVE_DAYS = 60;
const SLOT_CLASSES = ["c-blue", "c-pink", "c-violet", "c-peach"];

const state = {
  active: "today",
  // One entry per period: { data, at, loading, error, startedAt, request, promise }
  // A period is read only when it is opened, refreshed, or warmed in the
  // background; switching tabs never reads the other periods.
  entries: Object.create(null),
  booting: true,
  booted: false,
  preview: false,
  previewReason: "",
  timer: null,
  clock: null,
  expanded: new Set(),
  posterBusy: false,
  posterTemplate: "wide",
  posterNote: "",
  posterNoteError: false,
  warmed: false,
  view: "heat",
  series: { pts: [], note: "" },
  // a model's and an agent's colour follows the one it had before, not its rank
  modelSlot: new Map(),
  agentSlot: new Map(),
  heatKey: "",
  waveKey: "",
  curveKey: "",
  curveWidth: 0,
};

const numberFmt = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const cnyFmt = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const timeFmt = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const dayFmt = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  timeZone: "UTC",
});
const dateTimeFmt = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const localDateFmt = (() => {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return null;
  }
})();
const TIMEZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
})();

const SVG_NS = "http://www.w3.org/2000/svg";

function $(id) {
  return document.getElementById(id);
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function setText(id, text) {
  const node = $(id);
  if (node) node.textContent = text;
}

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function getBridge() {
  const bridge = window.novadesk;
  if (!bridge || typeof bridge.read !== "function") return null;
  if (!bridge.ready || typeof bridge.ready.then !== "function") return null;
  return bridge;
}

function entryOf(id, create) {
  let entry = state.entries[id];
  if (!entry && create) {
    entry = {
      data: null,
      at: 0,
      loading: false,
      error: "",
      startedAt: 0,
      request: 0,
      promise: null,
      lastMs: 0,
    };
    state.entries[id] = entry;
  }
  return entry || null;
}

function activeEntry() {
  return entryOf(state.active, false);
}

function activeData() {
  const entry = activeEntry();
  return entry ? entry.data : null;
}

function fresh(entry) {
  return !!(entry && entry.data && entry.at && Date.now() - entry.at < CACHE_TTL);
}

function isSkeleton() {
  if (state.preview) return false;
  const entry = activeEntry();
  if (entry && entry.data) return false;
  if (entry && entry.error) return false;
  return !!(state.booting || (entry && entry.loading));
}

function currentPeriod() {
  return PERIODS.find((p) => p.id === state.active) || PERIODS[0];
}

/* ---------- formatting ---------- */

function trimZeros(value) {
  return String(value)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*?)0+$/, "$1");
}

function formatTokens(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1e8) {
    const n = value / 1e8;
    return trimZeros(n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + "亿";
  }
  if (abs >= 1e4) {
    const n = value / 1e4;
    return trimZeros(n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + "万";
  }
  return numberFmt.format(Math.round(value));
}

function exact(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return numberFmt.format(Math.round(value));
}

function isCny(data) {
  return (
    data &&
    String(data.currency || "").toLowerCase() === "cny" &&
    Number(data.rate) > 0
  );
}

function formatCost(value, data) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (isCny(data)) return cnyFmt.format(value * Number(data.rate));
  return usdFmt.format(value);
}

function currencyLabel(data) {
  return isCny(data) ? "CNY" : "USD";
}

function formatPct(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value > 0 && value < 0.01) return "<0.01%";
  const digits = value >= 10 ? 1 : 2;
  return trimZeros(value.toFixed(digits)) + "%";
}

function formatTime(date) {
  try {
    return timeFmt.format(date);
  } catch {
    return "—";
  }
}

function formatDateTime(date) {
  try {
    return dateTimeFmt.format(date);
  } catch {
    return "—";
  }
}

// A date as everything on the page uses it: YYYY-MM-DD, or "" if it is not
// one. A timestamp's date part is taken; 2026-02-31 is not a date and is
// refused, so no later step works on a day that rolled over into March.
function canonDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
  if (!match) return "";
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const at = new Date(Date.UTC(y, m - 1, d, 12));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return "";
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function parseDate(value) {
  const canon = canonDate(value);
  if (!canon) return null;
  const [y, m, d] = canon.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

function formatDay(value) {
  const date = parseDate(value);
  if (!date) return String(value || "—");
  try {
    return dayFmt.format(date);
  } catch {
    return String(value || "—");
  }
}

function fullDateLabel(value) {
  const date = parseDate(value);
  if (!date) return String(value || "—");
  return `${value} 周${"日一二三四五六"[date.getUTCDay()]}`;
}

function rangeLabel(data) {
  if (!data || !data.date) return "—";
  if (!data.from || data.from === data.date) return formatDay(data.date);
  return `${formatDay(data.from)} – ${formatDay(data.date)}`;
}

function shiftDate(date, offset) {
  const canon = canonDate(date);
  if (!canon) return "";
  const [y, m, d] = canon.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + offset, 12));
  return at.toISOString().slice(0, 10);
}

function localDate() {
  if (localDateFmt) {
    try {
      return localDateFmt.format(new Date());
    } catch {
      // fall through to the local clock
    }
  }
  const now = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// A big number with its 万 / 亿 unit set smaller, as tokenglow sets it.
function setBig(node, text) {
  node.replaceChildren();
  const unit = /[万亿]$/.test(text) ? text.slice(-1) : "";
  node.append(document.createTextNode(unit ? text.slice(0, -1) : text));
  if (unit) node.append(make("span", "unit", unit));
}

function placeholder() {
  return isSkeleton() ? "…" : "—";
}

// A big figure with nothing to show yet reads as a quiet mark, not as a big one.
function setFigure(node, text) {
  node.classList.toggle("is-waiting", text === "…" || text === "—");
  setBig(node, text);
}

/* ---------- data ---------- */

function pickNumber(object, keys) {
  if (!object || typeof object !== "object") return null;
  for (const key of keys) {
    const raw = object[key];
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    if (typeof raw === "string" && raw.trim() !== "") {
      const n = Number(raw);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function pickString(object, keys) {
  if (!object || typeof object !== "object") return "";
  for (const key of keys) {
    const raw = object[key];
    if (typeof raw === "string" && raw.trim() !== "") return raw;
  }
  return "";
}

// usage:day names these input / output / cacheRead / cacheWrite. A few
// snake_case aliases are read too, so a field rename doesn't blank the page.
function sumTokens(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = pickNumber(raw, [
    "input",
    "input_tokens",
    "inputTokens",
    "promptTokens",
    "prompt_tokens",
  ]);
  const output = pickNumber(raw, [
    "output",
    "output_tokens",
    "outputTokens",
    "completionTokens",
    "completion_tokens",
  ]);
  const cacheRead = pickNumber(raw, [
    "cacheRead",
    "cache_read",
    "cacheReadTokens",
    "cache_read_tokens",
  ]);
  const cacheWrite = pickNumber(raw, [
    "cacheWrite",
    "cache_write",
    "cacheWriteTokens",
    "cache_write_tokens",
  ]);
  const hasParts =
    input !== null || output !== null || cacheRead !== null || cacheWrite !== null;
  if (hasParts) {
    return (input || 0) + (output || 0) + (cacheRead || 0) + (cacheWrite || 0);
  }
  return pickNumber(raw, ["tokens", "totalTokens", "total_tokens"]);
}

function sumMaybe(a, b) {
  if (a === null && b === null) return null;
  return (a || 0) + (b || 0);
}

function byCostThenTokens(a, b) {
  return (Number(b.cost) || 0) - (Number(a.cost) || 0) ||
    (Number(b.tokens) || 0) - (Number(a.tokens) || 0);
}

function byTokensThenCost(a, b) {
  return (Number(b.tokens) || 0) - (Number(a.tokens) || 0) ||
    (Number(b.cost) || 0) - (Number(a.cost) || 0);
}

function normalizeModel(raw) {
  if (!raw || typeof raw !== "object") return null;
  const model =
    pickString(raw, ["model", "id", "name", "modelId", "model_id"]) || "未知模型";
  const provider = pickString(raw, ["provider", "providerId", "provider_id"]);
  const providerName = pickString(raw, ["providerName", "provider_name", "providerLabel"]);
  const icon = pickString(raw, ["icon"]);
  return {
    id: provider ? `${provider}/${model}` : model,
    model,
    provider,
    providerName,
    icon,
    calls: pickNumber(raw, ["calls", "count", "requests", "requestCount", "request_count"]),
    errors: pickNumber(raw, ["errors", "errorCount"]),
    tokens: sumTokens(raw),
    cost: pickNumber(raw, ["cost", "usd", "totalCost", "price"]),
    unpriced: pickNumber(raw, ["unpriced"]),
  };
}

function normalizeAgent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = pickString(raw, ["id", "agent", "agentId", "agent_id"]);
  const name = pickString(raw, ["name", "title"]) || id || "未标明 agent";
  const models = (Array.isArray(raw.models) ? raw.models : [])
    .map(normalizeModel)
    .filter(Boolean)
    .sort(byCostThenTokens);
  return {
    id,
    name,
    icon: pickString(raw, ["icon"]),
    calls: pickNumber(raw, ["calls", "count", "requests"]),
    errors: pickNumber(raw, ["errors", "errorCount"]),
    tokens: sumTokens(raw),
    input: pickNumber(raw, ["input", "input_tokens", "inputTokens"]),
    output: pickNumber(raw, ["output", "output_tokens", "outputTokens"]),
    cacheRead: pickNumber(raw, ["cacheRead", "cache_read", "cacheReadTokens"]),
    cacheWrite: pickNumber(raw, ["cacheWrite", "cache_write", "cacheWriteTokens"]),
    cost: pickNumber(raw, ["cost", "usd", "totalCost"]),
    unpriced: pickNumber(raw, ["unpriced"]),
    models,
    moreModels: pickNumber(raw, ["moreModels", "more_models"]) || 0,
  };
}

function aggregateModels(agents) {
  const groups = new Map();
  for (const agent of agents) {
    for (const model of agent.models) {
      const key = `${model.provider || ""}\u0000${model.model}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          id: model.id,
          model: model.model,
          provider: model.provider,
          providerName: model.providerName,
          icon: model.icon,
          calls: null,
          errors: null,
          tokens: null,
          cost: null,
          unpriced: null,
          agents: 0,
        };
        groups.set(key, group);
      }
      group.calls = sumMaybe(group.calls, model.calls);
      group.errors = sumMaybe(group.errors, model.errors);
      group.tokens = sumMaybe(group.tokens, model.tokens);
      group.cost = sumMaybe(group.cost, model.cost);
      group.unpriced = sumMaybe(group.unpriced, model.unpriced);
      group.agents += 1;
    }
  }
  return [...groups.values()].sort(byTokensThenCost).slice(0, 20);
}

function normalizeDay(raw, periodId) {
  if (!raw || typeof raw !== "object") return null;
  const agents = (Array.isArray(raw.agents) ? raw.agents : [])
    .map(normalizeAgent)
    .filter(Boolean)
    .sort(byCostThenTokens);
  const days = (Array.isArray(raw.days) ? raw.days : [])
    .map((day) => {
      if (!day || typeof day !== "object") return null;
      return {
        date: canonDate(pickString(day, ["date"])),
        calls: pickNumber(day, ["calls"]),
        tokens: sumTokens(day),
        cost: pickNumber(day, ["cost"]),
      };
    })
    .filter((day) => day && day.date);
  return {
    period: periodId,
    date: canonDate(pickString(raw, ["date"])),
    from: canonDate(pickString(raw, ["from", "since"])),
    today: canonDate(pickString(raw, ["today"])),
    calls: pickNumber(raw, ["calls", "count", "requests"]),
    errors: pickNumber(raw, ["errors", "errorCount"]),
    input: pickNumber(raw, ["input", "input_tokens", "inputTokens"]),
    output: pickNumber(raw, ["output", "output_tokens", "outputTokens"]),
    cacheRead: pickNumber(raw, ["cacheRead", "cache_read", "cacheReadTokens"]),
    cacheWrite: pickNumber(raw, ["cacheWrite", "cache_write", "cacheWriteTokens"]),
    cacheUnknown: pickNumber(raw, ["cacheUnknown", "cache_unknown"]),
    reasoning: pickNumber(raw, ["reasoning"]),
    tokens: sumTokens(raw),
    cost: pickNumber(raw, ["cost", "usd", "totalCost", "estimatedCost"]),
    unpriced: pickNumber(raw, ["unpriced"]),
    currency: pickString(raw, ["currency"]) || "usd",
    rate: pickNumber(raw, ["rate"]),
    agents,
    moreAgents: pickNumber(raw, ["moreAgents", "more_agents"]) || 0,
    hiddenModels: agents.reduce((n, agent) => n + (agent.moreModels || 0), 0),
    models: aggregateModels(agents),
    days,
    icons: raw.icons && typeof raw.icons === "object" ? raw.icons : {},
  };
}

// Cache reads over everything that went in: input + cache read + cache write.
function hitRateOf(data) {
  if (!data || data.cacheRead === null || data.input === null) return null;
  const all = data.input + data.cacheRead + (data.cacheWrite || 0);
  if (all <= 0) return null;
  return data.cacheRead / all;
}

function hitText(hit) {
  if (hit === null) return "—";
  const pct = hit * 100;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  if (pct >= 99.95) return "100%";
  return `${trimZeros(pct.toFixed(1))}%`;
}

/* ---------- daily series ---------- */

// Every day novadesk has told us about, from whichever periods are loaded:
// a day is a day, whichever period it came in with. Each period's days
// reach back over the whole heat map, so the same date comes back with
// every read: the read that finished last is the one that counts, or a
// period refreshed a minute ago would pin today at its old figure.
function mergedDays() {
  const map = new Map();
  const loaded = Object.values(state.entries)
    .filter((entry) => entry && entry.data && entry.data.days)
    .sort((a, b) => num(a.at) - num(b.at));
  for (const entry of loaded) {
    for (const day of entry.data.days) map.set(day.date, day);
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// Every calendar day from..to, zero where novadesk reported no calls.
function spanDays(from, to) {
  const out = [];
  // Both ends are canonical dates. Anything else is refused here: a date
  // that cannot be stepped from would otherwise fill the list with
  // thousands of undated points.
  const start = canonDate(from);
  const end = canonDate(to);
  if (!start || !end || start > end) return out;
  const map = new Map(mergedDays().map((day) => [day.date, day]));
  let at = start;
  for (let guard = 0; at && at <= end && guard < 5000; guard += 1) {
    const day = map.get(at);
    out.push({
      date: at,
      calls: day ? num(day.calls) : 0,
      tokens: day ? num(day.tokens) : 0,
      cost: day ? num(day.cost) : 0,
    });
    at = shiftDate(at, 1);
  }
  return out;
}

function sumOf(list, key) {
  return list.reduce((total, item) => total + num(item[key]), 0);
}

// The points the curve and the bar charts draw for the period on screen.
// Today has no hours to show, so it gets the last 14 days as context, with
// today at the right-hand end.
function seriesFor(data) {
  if (!data || !data.date) return { pts: [], note: "" };
  const to = data.date;
  if (state.active === "today") {
    return { pts: spanDays(shiftDate(to, -13), to), note: "近 14 天 · 每日" };
  }
  const from = data.from && data.from <= to ? data.from : to;
  const daily = spanDays(from, to);
  if (daily.length > 90) {
    const weeks = [];
    for (let i = 0; i < daily.length; i += 7) {
      const part = daily.slice(i, i + 7);
      weeks.push({
        date: part[0].date,
        end: part[part.length - 1].date,
        calls: sumOf(part, "calls"),
        tokens: sumOf(part, "tokens"),
        cost: sumOf(part, "cost"),
      });
    }
    return { pts: weeks, note: "按周合计" };
  }
  return { pts: daily, note: "每日" };
}

function pointTitle(point) {
  return point.end && point.end !== point.date
    ? `${point.date} – ${point.end.slice(5)}`
    : fullDateLabel(point.date);
}

function streakOf(days, end) {
  if (!days.length || !end) return 0;
  const had = new Set(days.filter((day) => num(day.calls) > 0).map((day) => day.date));
  let at = end;
  if (!had.has(at)) at = shiftDate(at, -1);
  let n = 0;
  while (had.has(at) && n < 5000) {
    n += 1;
    at = shiftDate(at, -1);
  }
  return n;
}

function bestStreakOf(days) {
  let best = 0;
  let run = 0;
  let prev = "";
  for (const day of days) {
    if (num(day.calls) <= 0) continue;
    run = prev && shiftDate(prev, 1) === day.date ? run + 1 : 1;
    if (run > best) best = run;
    prev = day.date;
  }
  return best;
}

function activeDaysOf(data) {
  if (!data) return null;
  if (!data.days || !data.days.length) return data.calls === 0 ? 0 : null;
  const from = data.from || data.date;
  const to = data.date;
  if (!from || !to) return null;
  return data.days.filter(
    (day) => day.date >= from && day.date <= to && Number(day.calls) > 0
  ).length;
}

// Keys for colour slots: an id as it is, and a second entry that answers to
// the same id gets a key of its own, so it is not drawn in the same colour.
function slotKeys(list, keyOf) {
  const seen = new Map();
  return list.map((item, i) => {
    const base = keyOf(item) || `row-${i}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  });
}

// A slot per id that stays with it for as long as the page lives: a model
// keeps its colour when the period changes and the order around it does not.
function stableSlots(map, ids) {
  const taken = new Map();
  for (const id of ids) {
    const slot = map.get(id);
    if (slot !== undefined && !taken.has(slot)) taken.set(slot, id);
  }
  let next = 0;
  const out = [];
  for (const id of ids) {
    let slot = map.get(id);
    if (slot === undefined || taken.get(slot) !== id) {
      while (taken.has(next)) next += 1;
      slot = next;
      taken.set(slot, id);
      map.set(id, slot);
    }
    out.push(slot);
  }
  return out;
}

/* ---------- sample data (opened outside novadesk) ---------- */

function demoDays(today) {
  const days = [];
  for (let i = 370; i >= 0; i -= 1) {
    const date = shiftDate(today, -i);
    const n = (i * 7919 + 104729) % 1000;
    const quiet = n % 11 === 0;
    const ramp = 0.25 + Math.min(1, (370 - i) / 260) * 0.75;
    days.push({
      date,
      calls: quiet ? 0 : Math.round((60 + (n % 160)) * ramp),
      tokens: quiet ? 0 : Math.round((8e6 + (n % 40) * 1.6e6) * ramp),
      cost: quiet ? 0 : Number(((0.2 + (n % 30) / 20) * ramp).toFixed(4)),
    });
  }
  return days;
}

function demoModels() {
  return [
    {
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      providerName: "Anthropic",
      calls: 58,
      input: 620000,
      output: 48000,
      cacheRead: 410000,
      cacheWrite: 6000,
      cost: 2.31,
    },
    {
      model: "gpt-5.2",
      provider: "openai",
      providerName: "OpenAI",
      calls: 34,
      input: 280000,
      output: 22000,
      cacheRead: 160000,
      cacheWrite: 0,
      cost: 0.42,
    },
    {
      model: "gemini-3.5-flash",
      provider: "google",
      providerName: "Google",
      calls: 19,
      input: 96000,
      output: 12000,
      cacheRead: 52000,
      cacheWrite: 0,
      cost: 0.06,
    },
    {
      model: "deepseek-chat",
      provider: "deepseek",
      providerName: "DeepSeek",
      calls: 9,
      input: 54000,
      output: 6800,
      cacheRead: 24000,
      cacheWrite: 0,
      cost: 0.01,
    },
    {
      model: "kimi-k2",
      provider: "moonshot",
      providerName: "Moonshot",
      calls: 6,
      input: 31000,
      output: 4200,
      cacheRead: 15000,
      cacheWrite: 0,
      cost: 0.008,
    },
  ];
}

function demoAgents(scale) {
  const models = demoModels();
  return [
    {
      id: "claude",
      name: "Claude Code",
      icon: "",
      calls: Math.round(88 * scale),
      input: Math.round(880000 * scale),
      output: Math.round(62000 * scale),
      cacheRead: Math.round(610000 * scale),
      cacheWrite: Math.round(8000 * scale),
      cost: 2.84 * scale,
      models,
    },
    {
      id: "cursor",
      name: "Cursor CLI",
      icon: "",
      calls: Math.round(31 * scale),
      input: Math.round(240000 * scale),
      output: Math.round(21000 * scale),
      cacheRead: Math.round(120000 * scale),
      cacheWrite: 0,
      cost: 0.42 * scale,
      models: models.slice(1, 3),
    },
    {
      id: "pi",
      name: "Pi",
      icon: "",
      calls: Math.round(18 * scale),
      input: Math.round(98000 * scale),
      output: Math.round(8800 * scale),
      cacheRead: Math.round(36000 * scale),
      cacheWrite: 0,
      cost: 0,
      unpriced: Math.round(18 * scale),
      models: models.slice(2, 4),
    },
    {
      id: "codex",
      name: "Codex",
      icon: "",
      calls: Math.round(9 * scale),
      input: Math.round(66000 * scale),
      output: Math.round(4700 * scale),
      cacheRead: Math.round(46000 * scale),
      cacheWrite: 0,
      cost: 0.16 * scale,
      models: models.slice(1, 2),
    },
    {
      id: "dsh",
      name: "DeepSeek Harness",
      icon: "",
      calls: Math.round(5 * scale),
      input: Math.round(21000 * scale),
      output: Math.round(1900 * scale),
      cacheRead: Math.round(9000 * scale),
      cacheWrite: 0,
      cost: 0.02 * scale,
      models: models.slice(3, 5),
    },
  ];
}

function demoData() {
  const today = localDate();
  const days = demoDays(today);
  const totals = {
    today: { calls: 146, errors: 2, scale: 1, cost: 3.42 },
    "7d": { calls: 612, errors: 7, scale: 4.2, cost: 18.76 },
    "30d": { calls: 2431, errors: 23, scale: 16.6, cost: 72.35 },
    all: { calls: 3905, errors: 31, scale: 26.7, cost: 116.9 },
  };
  const raw = {};
  for (const period of PERIODS) {
    const spec = totals[period.id];
    const agents = demoAgents(spec.scale);
    const sums = agents.reduce(
      (sum, agent) => ({
        input: sum.input + (agent.input || 0),
        output: sum.output + (agent.output || 0),
        cacheRead: sum.cacheRead + (agent.cacheRead || 0),
        cacheWrite: sum.cacheWrite + (agent.cacheWrite || 0),
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    );
    raw[period.id] = {
      date: today,
      from: period.id === "today" ? today : shiftDate(today, -(period.days || 371) + 1),
      today,
      calls: spec.calls,
      errors: spec.errors,
      input: sums.input,
      output: sums.output,
      cacheRead: sums.cacheRead,
      cacheWrite: sums.cacheWrite,
      cost: spec.cost,
      unpriced: 12,
      currency: "usd",
      rate: 7.2,
      agents,
      days,
      icons: {},
    };
  }
  const data = {};
  for (const period of PERIODS) data[period.id] = normalizeDay(raw[period.id], period.id);
  return data;
}

/* ---------- tooltip ---------- */

function hideTip() {
  const tip = $("tip");
  if (tip) tip.hidden = true;
  // a mark's own handlers clear their row; the period card keeps its
  // selected class, which is this name too
  for (const node of document.querySelectorAll(".heat i.is-active, .wave i.is-active, .gens i.is-active, .c14 i.is-active")) {
    node.classList.remove("is-active");
  }
}

function showTip(x, y, title, rows) {
  const tip = $("tip");
  if (!tip) return;
  tip.firstElementChild.textContent = title;
  const box = tip.lastElementChild;
  box.replaceChildren();
  for (const [label, value] of rows) {
    const line = make("p");
    line.append(make("span", "", label), make("b", "", value));
    box.append(line);
  }
  tip.hidden = false;
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  let left = x + 14;
  let top = y + 14;
  if (left + width > vw - 8) left = x - width - 14;
  if (left < 8) left = 8;
  if (top + height > vh - 8) top = y - height - 14;
  if (top < 8) top = 8;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

function setLive(info) {
  setText("live", `${info.title}，${info.rows.map(([label, value]) => `${label} ${value}`).join("，")}`);
}

function anchorOf(node) {
  const rect = node.getBoundingClientRect();
  return [rect.left + rect.width / 2, rect.top];
}

/* ---------- rendering: shell ---------- */

function renderTabs() {
  for (const tab of document.querySelectorAll(".tab")) {
    const selected = tab.dataset.period === state.active;
    tab.setAttribute("aria-selected", selected ? "true" : "false");
    tab.tabIndex = selected ? 0 : -1;
  }
}

function renderCapsule(data, entry) {
  const hit = hitRateOf(data);
  setText("cap-period", currentPeriod().label);
  setText("cap-cost", data ? formatCost(data.cost, data) : "—");
  setText("cap-tokens", data ? formatTokens(data.tokens) : "—");
  setText("cap-hit", hit === null ? "—" : hitText(hit));
  setText("cap-calls", data && data.calls !== null ? `${formatTokens(data.calls)} 次请求` : "— 次请求");
  const mode = state.preview
    ? "preview"
    : entry && entry.loading
      ? "loading"
      : entry && entry.error
        ? "error"
        : "ok";
  $("capsule").dataset.state = mode;
  setText("cap-state", { preview: "示例", loading: "读取中", error: "失败", ok: "LIVE" }[mode]);
}

/* ---------- rendering: ring ---------- */

function renderRing(data) {
  const hit = hitRateOf(data);
  const ticks = $("ticks");
  if (!ticks.childElementCount) {
    for (let i = 0; i < 60; i += 1) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const major = i % 5 === 0;
      const r1 = major ? 119 : 122;
      const r2 = major ? 131 : 129;
      svg("line", {
        class: "tick" + (major ? " major" : ""),
        x1: (150 + r1 * Math.cos(a)).toFixed(2),
        y1: (150 + r1 * Math.sin(a)).toFixed(2),
        x2: (150 + r2 * Math.cos(a)).toFixed(2),
        y2: (150 + r2 * Math.sin(a)).toFixed(2),
        "data-i": i,
      }, ticks);
    }
  }
  const circumference = 2 * Math.PI * RING_R;
  const ratio = hit === null ? 0 : Math.max(0.002, Math.min(1, hit));
  for (const id of ["arc", "arc-glow"]) {
    const node = $(id);
    node.style.strokeDasharray = circumference.toFixed(2);
    node.style.strokeDashoffset = (circumference * (1 - ratio)).toFixed(2);
  }
  const a = ratio * Math.PI * 2 - Math.PI / 2;
  const head = $("head");
  head.style.transform = `translate(${(150 + RING_R * Math.cos(a)).toFixed(2)}px, ${(150 + RING_R * Math.sin(a)).toFixed(2)}px)`;
  head.style.opacity = hit === null ? "0" : "1";
  for (const line of ticks.children) {
    line.classList.toggle("lit", hit !== null && Number(line.dataset.i) / 60 <= hit);
  }

  const number = $("ring-num");
  number.replaceChildren();
  if (hit === null) {
    setFigure(number, placeholder());
  } else {
    number.classList.remove("is-waiting");
    number.append(document.createTextNode(hitText(hit).replace("%", "")));
    number.append(make("small", "", "%"));
  }
  let foot = "读取 ÷ 全部输入";
  if (!data) foot = isSkeleton() ? "正在读取…" : "还没有读到数据";
  else if (hit === null) foot = "这个区间没有输入 token";
  else {
    const all = data.input + data.cacheRead + (data.cacheWrite || 0);
    foot = `读取 ${formatTokens(data.cacheRead)} · 全部输入 ${formatTokens(all)}`;
  }
  setText("ring-foot", foot);
  $("ring").setAttribute("aria-label", `缓存命中率 ${hit === null ? "—" : hitText(hit)}`);
}

/* ---------- rendering: hero ---------- */

let curveState = null;

function renderCurve(data, series) {
  const node = $("curve");
  const empty = $("curve-empty");
  const axis = $("curve-axis");
  const note = $("curve-note");
  const pts = series.pts;
  // a keyboard reader stepping through the curve keeps their place across
  // the refresh that redraws it
  const wasFocused = document.activeElement === node;
  const keptIndex =
    wasFocused && curveState && curveState.pts.length && Number.isInteger(curveState.index)
      ? curveState.index
      : null;
  node.replaceChildren();
  axis.replaceChildren();
  curveState = null;
  note.hidden = !series.note;
  note.textContent = series.note;

  if (!pts.length || !pts.some((point) => point.tokens > 0)) {
    node.style.visibility = "hidden";
    empty.hidden = false;
    empty.textContent = !data
      ? isSkeleton()
        ? "正在读取…"
        : "还没有读到每日数据"
      : data.calls === 0
        ? `${currentPeriod().emptyTitle} · ${EMPTY_HINT}`
        : "这个区间没有每日数据";
    return;
  }
  node.style.visibility = "";
  empty.hidden = true;

  const W = Math.max(240, Math.round(node.clientWidth || 640));
  const H = CURVE_H;
  state.curveWidth = W;
  node.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const defs = svg("defs", null, node);
  const gLine = svg("linearGradient", { id: "gLine", gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: W, y2: 0 }, defs);
  [["0", "s-peach"], [".4", "s-pink"], [".75", "s-violet"], ["1", "s-blue"]].forEach(([offset, cls]) =>
    svg("stop", { offset, class: cls }, gLine)
  );
  const gFill = svg("linearGradient", { id: "gFill", gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: 0, y2: H }, defs);
  svg("stop", { offset: "0", class: "s-fill-a" }, gFill);
  svg("stop", { offset: "1", class: "s-fill-b" }, gFill);
  const glow = svg("filter", { id: "fLineGlow", filterUnits: "userSpaceOnUse", x: 0, y: 0, width: W, height: H }, defs);
  svg("feGaussianBlur", { stdDeviation: 5 }, glow);

  for (const f of [0.25, 0.5, 0.75]) {
    const y = (H - 14 - f * (H - 34)).toFixed(1);
    svg("line", { class: "grid", x1: 8, x2: W - 8, y1: y, y2: y }, node);
  }

  const n = pts.length;
  const max = Math.max(1, ...pts.map((point) => point.tokens));
  const xy = pts.map((point, i) => [
    n === 1 ? W / 2 : 8 + (i / (n - 1)) * (W - 16),
    H - 14 - (point.tokens / max) * (H - 34),
  ]);
  const d = xy.reduce((path, [x, y], i, all) => {
    if (!i) return `M${x.toFixed(1)},${y.toFixed(1)}`;
    const [px, py] = all[i - 1];
    const cx = ((px + x) / 2).toFixed(1);
    return `${path} C${cx},${py.toFixed(1)} ${cx},${y.toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`;
  }, "");
  const first = xy[0];
  const last = xy[n - 1];

  svg("path", { d: `${d} L${last[0].toFixed(1)},${H} L${first[0].toFixed(1)},${H} Z`, fill: "url(#gFill)" }, node);
  const glowPath = svg("path", { d, class: "line glow", filter: "url(#fLineGlow)" }, node);
  const mainPath = svg("path", { d, class: "line main" }, node);
  svg("line", { class: "base", x1: 8, x2: W - 8, y1: H - 2, y2: H - 2 }, node);
  const cross = svg("line", { class: "cross", x1: 0, x2: 0, y1: 0, y2: H - 2, visibility: "hidden" }, node);
  svg("circle", { class: "head-halo", cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 12, filter: "url(#fLineGlow)" }, node);
  const marker = svg("circle", { class: "head-dot", cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 4, visibility: "hidden" }, node);
  svg("circle", { class: "head-dot", cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 4 }, node);
  svg("rect", { class: "hit", x: 0, y: 0, width: W, height: H }, node);

  // draw the line in once per period, not on every refresh
  const key = `${state.active}|${n}|${pts[0].date}|${pts[n - 1].date}`;
  const length = mainPath.getTotalLength ? mainPath.getTotalLength() : 0;
  if (length && state.curveKey !== key) {
    state.curveKey = key;
    for (const path of [mainPath, glowPath]) {
      path.style.strokeDasharray = length.toFixed(1);
      path.style.strokeDashoffset = length.toFixed(1);
      path.getBoundingClientRect();
      path.classList.add("draw");
      path.style.strokeDashoffset = "0";
    }
  }

  const step = n > 1 ? 1 / (n - 1) : 0;
  const indices = n <= 5
    ? pts.map((_, i) => i)
    : [...new Set([0, 1, 2, 3, 4].map((j) => Math.round((j * (n - 1)) / 4)))];
  for (const i of indices) {
    const label = make("span", "", pts[i].date.slice(5));
    label.style.left = `calc(8px + (100% - 16px) * ${(i * step).toFixed(4)})`;
    if (i === 0) label.style.transform = "none";
    else if (i === n - 1) label.style.transform = "translateX(-100%)";
    else label.style.transform = "translateX(-50%)";
    axis.append(label);
  }

  curveState = { pts, xy, W, cross, marker, index: null };
  if (keptIndex !== null) {
    const i = Math.min(keptIndex, n - 1);
    const [x, y] = anchorOf(node);
    showCurvePoint(i, x, y, false);
  }
}

function showCurvePoint(i, x, y, announce) {
  const st = curveState;
  if (!st) return;
  const [px, py] = st.xy[i];
  const point = st.pts[i];
  st.index = i;
  st.cross.setAttribute("x1", px.toFixed(1));
  st.cross.setAttribute("x2", px.toFixed(1));
  st.cross.setAttribute("visibility", "visible");
  st.marker.setAttribute("cx", px.toFixed(1));
  st.marker.setAttribute("cy", py.toFixed(1));
  st.marker.setAttribute("visibility", "visible");
  const info = {
    title: pointTitle(point),
    rows: [
      ["Tokens", exact(point.tokens)],
      ["请求", exact(point.calls)],
      ["费用", formatCost(point.cost, null)],
    ],
  };
  showTip(x, y, info.title, info.rows);
  if (announce) setLive(info);
}

function hideCurvePoint() {
  const st = curveState;
  if (!st) return;
  st.cross.setAttribute("visibility", "hidden");
  st.marker.setAttribute("visibility", "hidden");
  st.index = null;
  hideTip();
}

const KINDS = [
  { key: "input", label: "输入", cls: "c-blue" },
  { key: "output", label: "输出", cls: "c-pink" },
  { key: "cacheRead", label: "缓存读取", cls: "c-violet" },
  { key: "cacheWrite", label: "缓存写入", cls: "c-peach" },
];

function renderMix(data) {
  const bar = $("mix-bar");
  const box = $("breakdown");
  bar.replaceChildren();
  box.replaceChildren();
  const total = KINDS.reduce((sum, kind) => sum + (data ? num(data[kind.key]) : 0), 0);

  for (const kind of KINDS) {
    const value = data ? data[kind.key] : null;
    if (value !== null && value > 0 && total > 0) {
      const segment = make("span", "mix-seg " + kind.cls);
      segment.style.flex = `${value} 1 0`;
      bar.append(segment);
    }
    const cell = make("div", "bd");
    const label = make("div", "k");
    label.append(make("i", kind.cls), document.createTextNode(kind.label));
    const number = make("div", "v", data ? formatTokens(value) : placeholder());
    if (value !== null) number.title = `${exact(value)} tokens`;
    const share = make(
      "div",
      "s",
      value !== null && total > 0 ? formatPct((value / total) * 100) : "—"
    );
    cell.append(label, number, share);
    box.append(cell);
  }

  const hit = hitRateOf(data);
  const cell = make("div", "bd");
  const label = make("div", "k");
  label.append(make("i", "c-hit"), document.createTextNode("缓存命中率"));
  const number = make("div", "v", hit === null ? (data ? "—" : placeholder()) : hitText(hit));
  const share = make("div", "s", hit === null ? "读取 ÷ 全部输入" : `读取 ${formatTokens(data.cacheRead)}`);
  cell.append(label, number, share);
  box.append(cell);
}

function renderHero(data, series) {
  const period = currentPeriod();
  setText("hero-title", `${period.label} Tokens`);
  setText("hero-meta", data ? rangeLabel(data) : "—");
  setFigure($("hero-big"), data ? formatTokens(data.tokens) : placeholder());
  setText("hero-exact", data && data.tokens !== null ? `${exact(data.tokens)} tokens` : "");
  renderCurve(data, series);
  renderMix(data);
}

/* ---------- rendering: agents ---------- */

function buildSkeleton(id, rows) {
  const box = $(id);
  if (!box || box.childElementCount) return;
  for (let i = 0; i < rows; i += 1) box.append(make("div", "skeleton-row"));
}

// A key that is this row's alone. An agent keeps its key, and so its
// expanded state and its focus, for as long as its name or id is unique
// among the rows; a name shared by two agents gets the row number added,
// or opening one would open the other.
function agentKeys(agents) {
  const seen = new Map();
  return agents.map((agent, index) => {
    const base = agent.id || agent.name || `agent-${index}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  });
}

function iconNode(iconKey, name, icons) {
  const icon = icons && icons[iconKey];
  if (icon && icon.src) {
    const img = document.createElement("img");
    img.className = "agent-icon";
    img.src = icon.src;
    img.alt = "";
    img.width = 18;
    img.height = 18;
    img.loading = "lazy";
    if (icon.mono) img.classList.add("is-mono");
    return img;
  }
  const fallback = make("span", "agent-icon agent-icon-fallback");
  fallback.textContent = (String(name || "?").trim().charAt(0) || "?").toUpperCase();
  return fallback;
}

function buildAgentRow(agent, index, data, key) {
  const row = make("li", "row");
  row.style.setProperty("--dd", `${(-index * 2.3).toFixed(1)}s`);

  const button = make("button", "agent-main");
  button.type = "button";
  button.dataset.agent = key;
  button.setAttribute("aria-expanded", state.expanded.has(key) ? "true" : "false");
  const panelId = `agent-models-${index}`;
  button.setAttribute("aria-controls", panelId);

  const logo = make("span", "logo");
  logo.append(iconNode(agent.icon, agent.name, data.icons));

  const who = make("span", "who");
  const nameLine = make("span", "name-line");
  const name = make("span", "name", agent.name);
  name.title = agent.name;
  const chevron = make("span", "agent-chevron", "⌄");
  chevron.setAttribute("aria-hidden", "true");
  nameLine.append(name, chevron);

  const denominator = data.tokens !== null && data.tokens > 0 ? data.tokens : null;
  const pct =
    denominator && agent.tokens !== null ? (agent.tokens / denominator) * 100 : null;
  const subParts = [
    agent.calls === null ? "调用次数 —" : `${formatTokens(agent.calls)} 次调用`,
    pct === null ? "" : `占比 ${formatPct(pct)}`,
    agent.unpriced !== null && agent.unpriced > 0 ? `${formatTokens(agent.unpriced)} 次无价格` : "",
  ].filter(Boolean);
  const sub = make("span", "sub", subParts.join(" · "));
  const bar = make("span", "bar");
  bar.setAttribute("aria-hidden", "true");
  const fill = make("i");
  if (pct !== null) {
    fill.style.width = `${Math.max(pct > 0 ? 1.5 : 0, Math.min(pct, 100)).toFixed(2)}%`;
  }
  bar.append(fill);
  who.append(nameLine, sub, bar);

  const numbers = make("span", "num");
  const tokens = make("b", "", formatTokens(agent.tokens));
  if (agent.tokens !== null) tokens.title = `${exact(agent.tokens)} tokens`;
  const cost = make("span", "", formatCost(agent.cost, data));
  if (agent.cost !== null) {
    cost.title = `${agent.cost.toFixed(6)} USD`;
    if (agent.unpriced !== null && agent.unpriced > 0) {
      cost.title += ` · ${exact(agent.unpriced)} 次请求没有价格`;
    }
  }
  numbers.append(tokens, cost);

  button.append(logo, who, numbers);
  row.append(button);

  const panel = make("div", "agent-models");
  panel.id = panelId;
  panel.hidden = !state.expanded.has(key);
  panel.append(
    make(
      "div",
      "agent-models-head",
      `模型 · 按费用${agent.models.length ? `（前 ${Math.min(agent.models.length, 5)} 个）` : ""}`
    )
  );
  if (!agent.models.length) {
    panel.append(make("p", "agent-models-empty", "这个 agent 没有模型明细"));
  } else {
    const list = make("ol", "agent-model-list");
    for (const model of agent.models.slice(0, 5)) {
      const item = make("li", "agent-model-row");
      const left = make("span", "agent-model-left");
      const modelName = make("span", "agent-model-name", model.model);
      modelName.title = model.provider ? `${model.provider}/${model.model}` : model.model;
      left.append(
        modelName,
        make(
          "span",
          "agent-model-sub",
          [model.providerName || model.provider, model.calls === null ? "" : `${formatTokens(model.calls)} 次`]
            .filter(Boolean)
            .join(" · ")
        )
      );
      const modelTokens = make("span", "agent-model-tokens", formatTokens(model.tokens));
      if (model.tokens !== null) modelTokens.title = `${exact(model.tokens)} tokens`;
      item.append(left, modelTokens, make("span", "agent-model-cost", formatCost(model.cost, data)));
      list.append(item);
    }
    panel.append(list);
    const hidden = Math.max(0, agent.models.length - 5) + (agent.moreModels || 0);
    if (hidden > 0) panel.append(make("p", "agent-models-empty", `另有 ${hidden} 个模型未展示`));
  }
  row.append(panel);
  return row;
}

function emptyCopy(data, titleId, hintId, fallbackTitle, fallbackHint) {
  if (data && data.calls === 0) {
    setText(titleId, currentPeriod().emptyTitle);
    setText(hintId, EMPTY_HINT);
  } else if (data && data.calls === null) {
    setText(titleId, fallbackTitle);
    setText(hintId, "接口没有返回明细字段");
  } else if (data) {
    setText(titleId, fallbackTitle);
    setText(hintId, "用量已经记下，但汇总里还没有这一项");
  } else {
    setText(titleId, "读取不到这个时间段的用量");
    setText(hintId, "请检查 novadesk 是否在运行，然后点右上角刷新重试");
  }
}

function renderAgents(data) {
  const list = $("agent-list");
  const skeleton = $("agents-skeleton");
  const empty = $("agents-empty");
  const count = $("agents-count");
  const more = $("agents-more");
  const skeletonNow = isSkeleton();
  const active = document.activeElement;
  const focused = active && active.classList && active.classList.contains("agent-main")
    ? active.dataset.agent
    : null;

  buildSkeleton("agents-skeleton", 4);
  skeleton.hidden = !skeletonNow;
  list.replaceChildren();
  more.hidden = true;
  more.textContent = "";

  if (skeletonNow) {
    list.hidden = true;
    empty.hidden = true;
    count.textContent = "";
    return;
  }

  const agents = data ? data.agents || [] : [];
  if (!agents.length) {
    list.hidden = true;
    empty.hidden = false;
    emptyCopy(data, "agents-empty-title", "agents-empty-hint", "这段时间没有 agent 记录", "用量已经记下，但汇总里还没有 agent 排行");
    count.textContent = "";
    return;
  }

  list.hidden = false;
  empty.hidden = true;
  count.textContent = `${agents.length} 个 agent`;

  const fragment = document.createDocumentFragment();
  const keys = agentKeys(agents);
  agents.forEach((agent, index) => fragment.append(buildAgentRow(agent, index, data, keys[index])));
  list.append(fragment);

  if (data.moreAgents > 0) {
    more.hidden = false;
    more.textContent = `另有 ${data.moreAgents} 个 agent 未展开（novadesk 只返回前 ${agents.length} 个）`;
  }

  if (focused) {
    const again = list.querySelector(`.agent-main[data-agent="${CSS.escape(focused)}"]`);
    if (again) again.focus();
  }
}

/* ---------- rendering: requests and money ---------- */

function fillBars(box, values, dense) {
  box.replaceChildren();
  const max = Math.max(1, ...values);
  // the last seven marks are the current week or days, in the accent colour
  const hotFrom = Math.max(0, values.length - 7);
  // a small card cannot hold more than about 28 marks at a readable width
  box.classList.toggle("is-dense", !!dense && values.length > 28);
  values.forEach((value, i) => {
    const bar = make("i", i >= hotFrom ? "hot" : "");
    bar.style.height = `${Math.max(1.5, (value / max) * 100).toFixed(2)}%`;
    box.append(bar);
  });
}

function describePoint(i) {
  const point = state.series.pts[i];
  if (!point) return null;
  return { title: pointTitle(point), point };
}

function describeCalls(i) {
  const info = describePoint(i);
  if (!info) return null;
  return {
    title: info.title,
    rows: [["请求", exact(info.point.calls)], ["Tokens", exact(info.point.tokens)]],
  };
}

function describeCost(i) {
  const info = describePoint(i);
  if (!info) return null;
  const data = activeData();
  return {
    title: info.title,
    rows: [["费用", formatCost(info.point.cost, data)], ["Tokens", exact(info.point.tokens)]],
  };
}

function renderRequests(data, series) {
  setText("req-tag", currentPeriod().tag);
  setFigure($("value-calls"), data ? formatTokens(data.calls) : placeholder());
  setText("value-errors", data ? formatTokens(data.errors) : placeholder());

  const rate = $("sub-errors");
  rate.replaceChildren();
  let rateText = "—";
  if (data) {
    if (data.calls !== null && data.calls > 0 && data.errors !== null) {
      rateText = formatPct((data.errors / data.calls) * 100);
    } else if (data.errors === 0) {
      rateText = "0%";
    }
  }
  if (data && data.errors !== null && data.errors > 0) {
    const mark = make("i", "st");
    mark.setAttribute("aria-hidden", "true");
    rate.append(mark);
  }
  rate.append(document.createTextNode(rateText));

  const avg =
    data && data.calls !== null && data.calls > 0 && data.tokens !== null
      ? `${formatTokens(data.tokens / data.calls)} tokens`
      : "—";
  setText("req-avg", avg);
  setText("req-unpriced", data && data.unpriced !== null ? `${exact(data.unpriced)} 次` : "—");
  setText("req-foot", series.note || " ");

  fillBars($("calls-bars"), series.pts.map((point) => point.calls), true);
}

function renderMoney(data, series) {
  setText("label-cost", "预估费用");
  setText("cost-tag", data ? currencyLabel(data) : "USD");
  setFigure($("value-cost"), data ? formatCost(data.cost, data) : placeholder());

  let sub = "按 novadesk 模型价格估算";
  if (!data) sub = isSkeleton() ? "正在读取…" : "还没有读到数据";
  else if (data.cost === null) sub = "这个接口没有返回费用";
  else if (data.unpriced !== null && data.unpriced > 0) {
    sub = `${exact(data.unpriced)} 次请求无价格，费用只含已定价请求`;
  }
  setText("money-sub", sub);

  fillBars($("cost-bars"), series.pts.map((point) => point.cost), true);
  const axis = $("cost-axis");
  axis.replaceChildren();
  if (series.pts.length) {
    const left = make("span", "", `${series.note}费用`);
    left.style.left = "0";
    left.style.transform = "none";
    const right = make("span", "", series.pts[series.pts.length - 1].date.slice(5));
    right.style.left = "100%";
    right.style.transform = "translateX(-100%)";
    axis.append(left, right);
  }

  const top = data && data.agents && data.agents.length ? data.agents[0] : null;
  setText("top-cost", top && top.cost !== null ? formatCost(top.cost, data) : "—");
  const share =
    top && top.cost !== null && data.cost !== null && data.cost > 0
      ? (top.cost / data.cost) * 100
      : null;
  $("top-cost-bar").style.width =
    share === null ? "0%" : `${Math.max(share > 0 ? 1.5 : 0, Math.min(share, 100)).toFixed(2)}%`;
  setText(
    "cost-note",
    top && share !== null
      ? `${top.name} 占${currentPeriod().label}费用 ${formatPct(share)}`
      : top
        ? `${top.name} · 这个区间没有可拆分的费用`
        : "这个区间还没有 agent 用量"
  );
}

/* ---------- rendering: insights and facts ---------- */

function insightTile(tile) {
  const node = make("div", "insi" + (tile.cls ? ` ${tile.cls}` : ""));
  if (tile.color) node.style.setProperty("--c", tile.color);
  const value = make("div", "v");
  value.textContent = tile.v;
  node.append(make("div", "k", tile.k), value, make("p", "", tile.p));
  return node;
}

function renderInsights(data) {
  const box = $("insights");
  box.replaceChildren();
  const entry = activeEntry();

  if (!data || data.calls === 0) {
    const line = make("p", "empty wide");
    if (!data) {
      line.textContent = isSkeleton()
        ? "正在读取…"
        : entry && entry.error
          ? "读取失败，刷新后重试"
          : "还没有读到数据";
    } else {
      const title = make("strong", "", currentPeriod().emptyTitle);
      const sep = make("span", "sep", "·");
      sep.setAttribute("aria-hidden", "true");
      line.append(title, sep, document.createTextNode(EMPTY_HINT));
    }
    box.append(line);
    return;
  }

  const tiles = [];
  const period = currentPeriod();

  const hit = hitRateOf(data);
  if (hit !== null) {
    const all = state.entries.all && state.entries.all.data;
    const allHit = all && state.active !== "all" ? hitRateOf(all) : null;
    let text = `缓存读取 ${formatTokens(data.cacheRead)} · 全部输入 ${formatTokens(
      data.input + data.cacheRead + (data.cacheWrite || 0)
    )}`;
    let cls = "";
    if (allHit !== null) {
      const diff = (hit - allHit) * 100;
      text = Math.abs(diff) < 1
        ? "和全部时期平均持平"
        : `${diff > 0 ? "高于" : "低于"}全部时期平均 ${Math.abs(diff).toFixed(1)} 个百分点`;
      cls = diff < -5 ? "warn" : "";
    }
    tiles.push({ k: "缓存命中", v: hitText(hit), p: text, cls, color: "var(--pink)" });
  }

  const top = data.agents && data.agents.length ? data.agents[0] : null;
  if (top && top.cost !== null && data.cost !== null && data.cost > 0) {
    tiles.push({
      k: "费用最高的 agent",
      v: formatCost(top.cost, data),
      p: `${top.name} 占${period.label}费用 ${formatPct((top.cost / data.cost) * 100)}`,
      color: "var(--violet)",
    });
  }

  const days = mergedDays();
  const end = data.today || data.date;
  const streak = streakOf(days, end);
  const active = days.filter((day) => num(day.calls) > 0).length;
  tiles.push({
    k: "连续使用",
    v: `${streak} 天`,
    p: `活跃 ${active} 天 · 最长连续 ${bestStreakOf(days)} 天`,
    cls: streak >= 7 ? "good" : "",
    color: "var(--blue)",
  });

  if (data.output !== null && data.tokens !== null && data.tokens > 0) {
    tiles.push({
      k: "输出占比",
      v: formatPct((data.output / data.tokens) * 100),
      p: `输出 ${formatTokens(data.output)} · 输入 ${formatTokens(data.input)}`,
      color: "var(--peach)",
    });
  }

  for (const tile of tiles.slice(0, 4)) box.append(insightTile(tile));
}

function renderFacts(data) {
  const entry = activeEntry();
  setText("fact-period", currentPeriod().label);
  setText("fact-range", rangeLabel(data));
  const active = activeDaysOf(data);
  setText("fact-active", active === null ? "—" : `${exact(active)} 天`);
  setText(
    "fact-unpriced",
    data && data.unpriced !== null ? `${exact(data.unpriced)} 次` : "—"
  );
  setText("fact-cost", data ? `按模型价格估算 · ${currencyLabel(data)}` : "按模型价格估算");
  setText("fact-read", entry && entry.lastMs ? `${(entry.lastMs / 1000).toFixed(1)} 秒` : "—");
}

/* ---------- rendering: activity ---------- */

function heatLevel(value, max) {
  if (!value) return 0;
  const r = Math.sqrt(value / max);
  return r > 0.8 ? 5 : r > 0.6 ? 4 : r > 0.4 ? 3 : r > 0.2 ? 2 : 1;
}

// The cells of the last `weeks` weeks up to `end`, Sunday first, plus the
// day each one stands for ("" for a day that hasn't come yet).
function heatCells(days, end, weeks) {
  const endDate = parseDate(end);
  if (!endDate) return { cells: [], start: "" };
  const lastColEnd = shiftDate(end, 6 - endDate.getUTCDay());
  const start = shiftDate(lastColEnd, -(weeks * 7 - 1));
  const map = new Map(days.map((day) => [day.date, day]));
  const max = Math.max(1, ...days.map((day) => num(day.tokens)));
  const cells = [];
  for (let i = 0; i < weeks * 7; i += 1) {
    const date = shiftDate(start, i);
    if (date > end) {
      cells.push({ date: "", level: -1 });
      continue;
    }
    const day = map.get(date);
    cells.push({
      date,
      level: heatLevel(day ? num(day.tokens) : 0, max),
      calls: day ? num(day.calls) : 0,
      tokens: day ? num(day.tokens) : 0,
      cost: day ? num(day.cost) : 0,
    });
  }
  return { cells, start };
}

let heatState = null;

function renderHeat(days, end, today) {
  const box = $("heat");
  const months = $("months");
  const empty = $("heat-empty");
  // the empty text differs between reading and read, so its state is in the key
  const key = `${days.length}|${days.length ? days[0].date : ""}|${days.length ? days[days.length - 1].date : ""}|${end}|${today}|${sumOf(days, "tokens")}|${sumOf(days, "calls")}|${isSkeleton()}`;
  if (state.heatKey === key) return;
  state.heatKey = key;
  box.replaceChildren();
  months.replaceChildren();
  heatState = null;

  if (!days.length) {
    empty.hidden = false;
    empty.textContent = isSkeleton() ? "正在读取…" : "还没有读到每日数据";
    return;
  }
  empty.hidden = true;

  const { cells } = heatCells(days, end, HEAT_WEEKS);
  const fragment = document.createDocumentFragment();
  cells.forEach((cell, i) => {
    const node = make("i", cell.level < 0 ? "blank" : cell.level ? `l${cell.level}` : "");
    if (cell.level >= 0) node.dataset.i = String(i);
    if (cell.date && cell.date === today) node.classList.add("today");
    fragment.append(node);
  });
  box.append(fragment);

  let lastMonth = -1;
  cells.forEach((cell, i) => {
    if (!cell.date) return;
    const month = Number(cell.date.slice(5, 7));
    if (month !== lastMonth && cell.date.slice(8) <= "07") {
      lastMonth = month;
      const label = make("span", "", `${month}月`);
      const col = Math.floor(i / 7);
      label.style.setProperty("--col", String(col));
      if (col >= HEAT_WEEKS - 2) label.classList.add("is-end");
      months.append(label);
    }
  });

  heatState = { cells };
}

function describeHeat(i) {
  const cell = heatState && heatState.cells[i];
  if (!cell || !cell.date) return null;
  return {
    title: fullDateLabel(cell.date),
    rows: [
      ["Tokens", exact(cell.tokens)],
      ["请求", exact(cell.calls)],
      ["费用", formatCost(cell.cost, null)],
    ],
  };
}

let waveState = null;

function renderWave(days, end) {
  const box = $("wave");
  const axis = $("wave-axis");
  const empty = $("wave-empty");
  const pts = end ? spanDays(shiftDate(end, -(WAVE_DAYS - 1)), end) : [];
  const key = `${pts.length}|${pts.length ? pts[0].date : ""}|${end}|${sumOf(pts, "tokens")}|${isSkeleton()}`;
  if (state.waveKey === key) return;
  state.waveKey = key;
  box.replaceChildren();
  axis.replaceChildren();
  waveState = null;

  if (!pts.length || !pts.some((point) => point.tokens > 0)) {
    empty.hidden = false;
    empty.textContent = isSkeleton() ? "正在读取…" : "近 60 天没有每日数据";
    return;
  }
  empty.hidden = true;
  fillBars(box, pts.map((point) => point.tokens));
  waveState = { pts };
  const n = pts.length;
  for (const i of [...new Set([0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1])]) {
    const label = make("span", "", pts[i].date.slice(5));
    label.style.left = `${(((i + 0.5) / n) * 100).toFixed(3)}%`;
    if (i === 0) label.style.transform = "none";
    else if (i === n - 1) label.style.transform = "translateX(-100%)";
    else label.style.transform = "translateX(-50%)";
    axis.append(label);
  }
}

function describeWave(i) {
  const point = waveState && waveState.pts[i];
  if (!point) return null;
  return {
    title: fullDateLabel(point.date),
    rows: [
      ["Tokens", exact(point.tokens)],
      ["请求", exact(point.calls)],
      ["费用", formatCost(point.cost, null)],
    ],
  };
}

function renderModelMix(data) {
  const box = $("act-models");
  box.replaceChildren();
  const models = data ? data.models || [] : [];
  if (!models.length) {
    const line = make("p", "empty");
    if (data && data.calls === 0) {
      line.append(
        make("strong", "", currentPeriod().emptyTitle),
        make("span", "sep", "·"),
        document.createTextNode(EMPTY_HINT)
      );
    } else {
      line.textContent = !data
        ? isSkeleton()
          ? "正在读取…"
          : "还没有读到模型明细"
        : "没有读到模型明细";
    }
    box.append(line);
    return;
  }

  const byCost = models.some((model) => model.cost !== null && model.cost > 0);
  const key = byCost ? "cost" : "tokens";
  const sorted = models.slice().sort((a, b) => num(b[key]) - num(a[key]));
  const total = sumOf(sorted, key);
  const top = sorted.slice(0, SLOT_CLASSES.length);
  const slots = stableSlots(state.modelSlot, slotKeys(top, (model) => model.id));
  const topSum = sumOf(top, key);
  const rest = total - topSum;

  const left = make("div");
  const number = make("div", "mix-total", byCost ? formatCost(total, data) : formatTokens(total));
  const caption = make(
    "p",
    "mix-cap",
    `${currentPeriod().label} · 按${byCost ? "费用" : "tokens"} · 已展开的 ${models.length} 个模型`
  );
  const stack = make("div", "stack");
  const segments = top.map((model, i) => ({ value: num(model[key]), cls: SLOT_CLASSES[slots[i]] }));
  if (rest > 0) segments.push({ value: rest, cls: "c-other" });
  for (const segment of segments) {
    if (!(segment.value > 0)) continue;
    const node = make("i", segment.cls);
    node.style.flex = `${segment.value} 1 0`;
    stack.append(node);
  }
  left.append(number, caption, stack);

  const list = make("div", "mlist");
  const rows = top.map((model, i) => ({
    name: model.model,
    title: model.id,
    cls: SLOT_CLASSES[slots[i]],
    tokens: model.tokens,
    cost: model.cost,
  }));
  if (rest > 0) {
    const others = sorted.slice(top.length);
    rows.push({
      name: `其他 ${others.length} 个模型`,
      title: others.map((model) => model.model).join("、"),
      cls: "c-other",
      tokens: others.reduce((sum, model) => sum + num(model.tokens), 0),
      cost: byCost ? others.reduce((sum, model) => sum + num(model.cost), 0) : null,
    });
  }
  for (const row of rows) {
    const line = make("div", "mrow");
    const dot = make("i", row.cls);
    dot.setAttribute("aria-hidden", "true");
    const name = make("div", "", row.name);
    name.title = row.title;
    line.append(
      dot,
      name,
      make("span", "", formatTokens(row.tokens)),
      make("b", "", byCost ? formatCost(row.cost, data) : "")
    );
    list.append(line);
  }

  box.append(left, list);
}

function renderActivityView() {
  for (const button of document.querySelectorAll("#act-seg button")) {
    const on = button.dataset.view === state.view;
    button.setAttribute("aria-selected", on ? "true" : "false");
    button.setAttribute("aria-controls", `act-${button.dataset.view}`);
    button.tabIndex = on ? 0 : -1;
  }
  $("act-heat").hidden = state.view !== "heat";
  $("act-wave").hidden = state.view !== "wave";
  $("act-models").hidden = state.view !== "models";
}

function renderActivity(data) {
  const days = mergedDays();
  const end = (data && (data.date || data.today)) || localDate();
  const today = (data && data.today) || end;
  const active = days.filter((day) => num(day.calls) > 0).length;
  setText("first-day", days.length ? `首次 ${days[0].date} · 活跃 ${active} 天` : "");

  renderHeat(days, end, today);
  renderWave(days, end);
  renderModelMix(data);
  renderActivityView();
}

/* ---------- rendering: models ---------- */

function renderModels(data) {
  const list = $("model-list");
  const skeleton = $("models-skeleton");
  const empty = $("models-empty");
  const count = $("models-count");
  const note = $("models-note");
  const skeletonNow = isSkeleton();

  buildSkeleton("models-skeleton", 5);
  skeleton.hidden = !skeletonNow;
  list.replaceChildren();
  note.hidden = true;
  note.textContent = "";

  if (skeletonNow) {
    list.hidden = true;
    empty.hidden = true;
    count.textContent = "";
    return;
  }

  const models = data ? data.models || [] : [];
  if (!models.length) {
    list.hidden = true;
    empty.hidden = false;
    emptyCopy(data, "empty-title", "empty-hint", "这段时间没有模型记录", "用量已经记下，但 agent 明细里还没有模型排行");
    count.textContent = "";
    return;
  }

  list.hidden = false;
  empty.hidden = true;
  count.textContent = `${models.length} 个模型`;

  const denominator =
    data.tokens !== null && data.tokens > 0 ? data.tokens : sumOf(models, "tokens");
  const fragment = document.createDocumentFragment();

  models.forEach((model, index) => {
    const row = make("li", "sr");
    const rank = make("span", "rank" + (index < 3 ? " top" : ""), String(index + 1));
    rank.setAttribute("aria-label", `第 ${index + 1} 名`);
    const logo = make("span", "logo");
    logo.append(iconNode(model.icon, model.model, data.icons));

    const who = make("span", "who");
    const name = make("b", "", model.model);
    name.title = model.id;
    const meta = [
      model.providerName || model.provider,
      model.calls === null ? "" : `${formatTokens(model.calls)} 次调用`,
    ].filter(Boolean).join(" · ");
    who.append(name, make("em", "", meta));

    const tokens = make("span", "num", formatTokens(model.tokens));
    if (model.tokens !== null) tokens.title = `${exact(model.tokens)} tokens`;
    const cost = make("span", "num", formatCost(model.cost, data));

    const share = make("span", "share");
    const track = make("span", "share-track");
    track.setAttribute("aria-hidden", "true");
    const fill = make("i", "share-fill");
    const pct =
      model.tokens !== null && denominator > 0 ? (model.tokens / denominator) * 100 : null;
    if (pct !== null) {
      fill.style.width = `${Math.max(pct > 0 ? 1.5 : 0, Math.min(pct, 100)).toFixed(2)}%`;
    }
    track.append(fill);
    const pctLabel = make("span", "share-pct", formatPct(pct));
    if (pct !== null) pctLabel.title = "占当前区间 token 总量";
    share.append(track, pctLabel);

    row.append(rank, logo, who, tokens, cost, share);
    fragment.append(row);
  });
  list.append(fragment);

  if (data.hiddenModels > 0) {
    note.hidden = false;
    note.textContent = `另有 ${data.hiddenModels} 个模型未在 agent 明细中展开`;
  }
}

/* ---------- rendering: period cards ---------- */

function renderPeriods() {
  for (const period of PERIODS) {
    const card = document.querySelector(`.period[data-period="${period.id}"]`);
    const number = document.querySelector(`[data-p="${period.id}"]`);
    const meta = document.querySelector(`[data-p="${period.id}-meta"]`);
    const sub = document.querySelector(`[data-p="${period.id}-sub"]`);
    if (!card || !number) continue;
    const entry = entryOf(period.id, false);
    const data = entry ? entry.data : null;
    if (!data) {
      setFigure(number, "—");
      meta.textContent = entry && entry.loading ? "读取中…" : entry && entry.error ? "读取失败" : "点击读取";
      sub.textContent = "";
    } else {
      setBig(number, formatTokens(data.tokens));
      number.classList.remove("is-waiting");
      meta.textContent = data.calls === null ? "" : `${formatTokens(data.calls)} 次请求`;
      sub.textContent =
        `折算 ${formatCost(data.cost, data)} · 输入 ${formatTokens(data.input)} · ` +
        `输出 ${formatTokens(data.output)} · 缓存 ${formatTokens(sumMaybe(data.cacheRead, data.cacheWrite))}`;
    }
    const on = state.active === period.id;
    card.classList.toggle("is-active", on);
    card.setAttribute("aria-pressed", on ? "true" : "false");
  }
}

/* ---------- rendering: status ---------- */

function loadingLabel(entry) {
  const verb = entry && entry.data ? "正在刷新" : "正在读取";
  if (!entry || !entry.startedAt) return `${verb}…`;
  const seconds = Math.max(0, Math.floor((Date.now() - entry.startedAt) / 1000));
  return seconds >= SLOW_MS / 1000
    ? `${verb}…已等待 ${seconds} 秒`
    : `${verb}…`;
}

function cadenceText(entry) {
  const base = `只读取当前档 · 每 ${REFRESH_MS / 1000} 秒自动刷新`;
  if (entry && entry.lastMs) {
    return `${base} · 上次读取 ${(entry.lastMs / 1000).toFixed(1)} 秒`;
  }
  return base;
}

function renderStatus() {
  const badge = $("preview-badge");

  if (state.preview) {
    badge.hidden = false;
    setText("updated", "预览模式");
    setText("cadence", "示例数据 · 不自动刷新");
    return;
  }

  badge.hidden = true;
  const entry = activeEntry();
  if (entry && entry.loading) {
    setText("updated", loadingLabel(entry));
    setText("cadence", cadenceText(entry));
    return;
  }
  if (entry && entry.data) {
    setText("updated", `更新于 ${formatTime(new Date(entry.at))}`);
    setText("cadence", entry.error ? "刷新失败，稍后会自动重试" : cadenceText(entry));
    return;
  }
  setText("updated", entry && entry.error ? "读取失败" : "尚未更新");
  setText(
    "cadence",
    entry && entry.error ? "刷新失败，稍后会自动重试" : cadenceText(entry)
  );
}

function renderNotice() {
  const notice = $("notice");
  if (state.preview) {
    notice.hidden = false;
    notice.className = "notice preview";
    notice.textContent =
      "预览模式：正在显示示例数据。" +
      (state.previewReason ? ` ${state.previewReason}。` : "") +
      " 在 novadesk 窗口中打开本页即可读取真实用量。";
    return;
  }
  const entry = activeEntry();
  if (entry && entry.error) {
    notice.hidden = false;
    notice.className = "notice error";
    notice.textContent =
      `读取用量失败：${entry.error}` +
      (entry.data
        ? ` 当前显示的是 ${formatTime(new Date(entry.at))} 读取的数据。`
        : " 请点右上角刷新重试。");
    return;
  }
  notice.hidden = true;
  notice.textContent = "";
}

/* ---------- poster ---------- */

const POSTER_W = 1200;
const POSTER_H = 630;
// space kept between the two stat columns and before the right margin
const POSTER_GUTTER = 28;
// weeks of the activity grid, the same span the page's own heat map shows
const POSTER_WEEKS = 52;
// the lower half's vertical rhythm: the agent bar, its legend's baseline,
// and the top of the activity grid. The grid is a full-width square of
// POSTER_WEEKS columns, so its height follows its width; these place it so
// its last row ends about a side padding above the card's bottom edge.
const POSTER_BAR_Y = 352;
const POSTER_LEGEND_Y = POSTER_BAR_Y + 43;
const POSTER_GRID_TOP = POSTER_BAR_Y + 90;
const POSTER_FONT =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';
const POSTER_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

function posterPalette() {
  return {
    bg: cssVar("--poster-bg", "#0b0b0f"),
    ink: cssVar("--ink", "#f4f3f7"),
    dim: cssVar("--dim", "#8b8a96"),
    big: [cssVar("--big-a", "#ffffff"), cssVar("--big-b", "#ffd7e9"), cssVar("--big-c", "#d9cbff")],
    brand: [
      cssVar("--peach", "#ffb08a"),
      cssVar("--pink", "#ff6fb1"),
      cssVar("--violet", "#a47cff"),
      cssVar("--blue", "#69b8ff"),
    ],
    series: [
      cssVar("--c-blue", "#33a1f9"),
      cssVar("--c-pink", "#f53a9c"),
      cssVar("--c-violet", "#955bff"),
      cssVar("--c-peach", "#dd7f4f"),
    ],
    other: cssVar("--c-other", "#6f6d7d"),
    heat0: cssVar("--heat-0", "rgba(255,255,255,.035)"),
    heat: [1, 2, 3, 4, 5].map((n) => cssVar(`--heat-${n}`, "#a653d6")),
  };
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  // the left edge is a straight line like the other three; without this
  // the closing curve runs from the bottom-left corner to the top-left one
  // and the whole side bows inward
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fitText(ctx, text, width) {
  const value = String(text || "");
  if (ctx.measureText(value).width <= width) return value;
  let cut = value;
  while (cut.length && ctx.measureText(cut + "…").width > width) {
    cut = cut.slice(0, -1);
  }
  return cut ? cut + "…" : "…";
}

// The type size at which text fits a fixed width, down to a floor: a
// figure in a fixed column shrinks to fit instead of running into the
// next one ("$4,985.53" is 190px at 38px, the whole room it had).
// Leaves ctx.font set to the size it found.
function fitFont(ctx, text, weight, size, minSize, width) {
  for (let px = size; px > minSize; px -= 1) {
    ctx.font = `${weight} ${px}px ${POSTER_FONT}`;
    if (ctx.measureText(String(text || "")).width <= width) return px;
  }
  ctx.font = `${weight} ${minSize}px ${POSTER_FONT}`;
  return minSize;
}

// The poster templates. Every template draws the same parts — the big
// number, the stats, the agent bar, the activity grid — laid out for its
// own size; a template decides the size and which parts it shows.
//
//   id      what the picker and the saved file are called
//   w, h    logical size (the PNG is twice that)
//   draw    (ctx, parts, pal, W, H) => void
//
// All four share the card background, the rounded frame and the top line.
// The poster templates. Every template draws from the same parts — the
// big number, the stats, the agents, the activity grid — laid out for its
// own size; a template decides the size, the order and which parts it
// shows.
//
//   id      what the picker and the saved file are called
//   w, h    logical size (the PNG is twice that)
//   draw    (ctx, parts, W, H, pad) => void, after the frame is drawn
const POSTER_TEMPLATES = [
  {
    id: "wide",
    label: "横版",
    w: 1200,
    h: 630,
    draw(ctx, parts, W, H, pad) {
      // the big number at the left, the stats at the right
      posterBigNumber(ctx, parts, pad, 248, 148, 22, 760 - pad - POSTER_GUTTER);
      posterStats(ctx, parts, [760, 950], 138, 104, W - pad, 38, 28);
      posterAgentBar(ctx, parts, pad, W - pad * 2, POSTER_BAR_Y, POSTER_LEGEND_Y);
      posterGrid(ctx, parts, pad, W - pad * 2, POSTER_GRID_TOP, "top");
    },
  },
  {
    id: "square",
    label: "方形",
    w: 1080,
    h: 1080,
    draw(ctx, parts, W, H, pad) {
      posterBigNumber(ctx, parts, pad, 372, 190, 26, W - pad * 2);
      posterStats(ctx, parts, [pad, 580], 560, 112, W - pad, 44, 32);
      posterAgentBar(ctx, parts, pad, W - pad * 2, 764, 808);
      posterGrid(ctx, parts, pad, W - pad * 2, 884, "top");
    },
  },
  {
    id: "tall",
    label: "竖版",
    w: 1080,
    h: 1440,
    draw(ctx, parts, W, H, pad) {
      posterBigNumber(ctx, parts, pad, 380, 210, 28, W - pad * 2);
      posterStats(ctx, parts, [pad, 580], 560, 140, W - pad, 52, 36);
      // room to name the agents one by one instead of in a legend
      posterAgentRows(ctx, parts, pad, W - pad * 2, 890, 62);
      posterGrid(ctx, parts, pad, W - pad * 2, 1180, "bottom");
    },
  },
  {
    id: "compact",
    label: "精简",
    w: 1200,
    h: 630,
    draw(ctx, parts, W, H, pad) {
      // the figure and the four stats, nothing else
      posterBigNumber(ctx, parts, pad, 318, 200, 26, 700 - pad - POSTER_GUTTER);
      posterStats(ctx, parts, [700, 940], 208, 124, W - pad, 44, 30);
      posterBrand(ctx, parts, W - pad, 520, 30);
    },
  },
];

function posterTemplate(id) {
  return POSTER_TEMPLATES.find((t) => t.id === id) || POSTER_TEMPLATES[0];
}

// What every template draws from: the figures, already formatted.
function posterParts(data) {
  const pal = posterPalette();
  const hit = hitRateOf(data);
  const agents = (data.agents || []).filter((agent) => num(agent.tokens) > 0);
  const top = agents.slice().sort(byTokensThenCost).slice(0, pal.series.length);
  return {
    pal,
    data,
    head: ["用量看板", currentPeriod().label, rangeLabel(data)].join("   ·   "),
    big: formatTokens(data.tokens),
    exact: `${exact(data.tokens)} tokens`,
    stats: [
      ["折算", formatCost(data.cost, data)],
      ["请求", formatTokens(data.calls)],
      ["缓存命中", hit === null ? "—" : hitText(hit)],
      ["最常用", top.length ? top[0].name : "—"],
    ],
    top,
    total: data.tokens !== null && data.tokens > 0 ? data.tokens : sumOf(agents, "tokens"),
    weeks: POSTER_WEEKS,
    cells: heatCells(mergedDays(), data.date, POSTER_WEEKS).cells,
  };
}

// The card every template starts from: ground, frame, and the top line.
function posterFrame(ctx, pal, W, H, pad, head) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  const rim = ctx.createLinearGradient(0, 0, W, H);
  pal.brand.forEach((color, i) => rim.addColorStop(i / 3, color));
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2;
  roundRect(ctx, 2, 2, W - 4, H - 4, 30);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  if (!head) return;
  ctx.fillStyle = pal.dim;
  ctx.font = `500 19px ${POSTER_MONO}`;
  ctx.fillText(head, pad, pad + 32);
}

// The big figure and its exact count under it. A figure wider than the
// room it has steps down in size instead of running past it.
function posterBigNumber(ctx, parts, x, baseline, size, subSize, room) {
  const pal = parts.pal;
  let px = size;
  ctx.font = `700 ${px}px ${POSTER_FONT}`;
  while (px > 48 && ctx.measureText(parts.big).width > room) {
    px -= 4;
    ctx.font = `700 ${px}px ${POSTER_FONT}`;
  }
  const width = ctx.measureText(parts.big).width;
  const fill = ctx.createLinearGradient(x, 0, x + width, 0);
  fill.addColorStop(0, pal.big[0]);
  fill.addColorStop(0.5, pal.big[1]);
  fill.addColorStop(1, pal.big[2]);
  ctx.fillStyle = fill;
  ctx.fillText(parts.big, x - 6, baseline);
  ctx.fillStyle = pal.dim;
  ctx.font = `400 ${subSize}px ${POSTER_MONO}`;
  ctx.fillText(parts.exact, x, baseline + subSize + 22);
}

// Four labelled figures in a two-by-two block: columns are the x of each
// column, right is where the right column must end, rowGap the distance
// between the two rows' labels. A value shrinks to its column's room.
function posterStats(ctx, parts, columns, top, rowGap, right, size, nameSize) {
  const pal = parts.pal;
  parts.stats.forEach(([label, value], i) => {
    const x = columns[i % 2];
    const y = top + Math.floor(i / 2) * rowGap;
    // room: up to the next column less a gutter, or to the margin
    const room = (i % 2 === 0 ? columns[1] - columns[0] : right - columns[1]) - POSTER_GUTTER;
    ctx.fillStyle = pal.dim;
    ctx.font = `400 17px ${POSTER_FONT}`;
    ctx.fillText(label, x, y);
    ctx.fillStyle = pal.ink;
    fitFont(ctx, value, 600, i === 3 ? nameSize : size, 20, room);
    ctx.fillText(fitText(ctx, String(value), room), x, y + 44);
  });
}

// The agents' colours, which follow the agent and not its rank.
function posterAgentColors(parts) {
  const pal = parts.pal;
  const slots = stableSlots(state.agentSlot, slotKeys(parts.top, (agent) => agent.id || agent.name));
  return parts.top.map((agent, i) => ({
    name: agent.name,
    value: num(agent.tokens),
    cost: agent.cost,
    color: pal.series[slots[i] % pal.series.length],
  }));
}

// Who used the tokens: the four biggest as one stacked bar, the rest as a
// grey part, with a legend under it. Draws nothing when there is no usage.
function posterAgentBar(ctx, parts, x, width, barY, legendY) {
  const pal = parts.pal;
  if (!(parts.total > 0) || !parts.top.length) return;
  const list = posterAgentColors(parts);
  const rest = parts.total - sumOf(parts.top, "tokens");
  if (rest > 0) list.push({ name: "其他", value: rest, color: pal.other });
  let at = x;
  for (const part of list) {
    const w = (part.value / parts.total) * width;
    if (w < 1) continue;
    ctx.fillStyle = part.color;
    roundRect(ctx, at, barY, Math.max(2, w - 4), 10, 5);
    ctx.fill();
    at += w;
  }
  ctx.font = `400 16px ${POSTER_FONT}`;
  let lx = x;
  for (const part of list) {
    const text = `${part.name} ${formatPct((part.value / parts.total) * 100)}`;
    const w = ctx.measureText(text).width;
    if (lx + 14 + w > x + width) break;
    ctx.fillStyle = part.color;
    ctx.beginPath();
    ctx.arc(lx + 5, legendY - 6, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.ink;
    ctx.fillText(text, lx + 14, legendY);
    lx += 14 + w + 26;
  }
}

// The same four agents as rows, one a line: name, tokens, cost, and a bar
// of its share. For a template tall enough to name them.
function posterAgentRows(ctx, parts, x, width, top, rowH) {
  const pal = parts.pal;
  if (!(parts.total > 0) || !parts.top.length) return;
  ctx.fillStyle = pal.dim;
  ctx.font = `400 15px ${POSTER_FONT}`;
  ctx.fillText("Agent", x, top - 24);
  posterAgentColors(parts).forEach((agent, i) => {
    const y = top + i * rowH;
    const share = agent.value / parts.total;
    ctx.fillStyle = agent.color;
    ctx.beginPath();
    ctx.arc(x + 6, y - 7, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.ink;
    ctx.font = `500 22px ${POSTER_FONT}`;
    ctx.fillText(fitText(ctx, agent.name, width * 0.48), x + 24, y);
    ctx.textAlign = "right";
    ctx.fillText(formatTokens(agent.value), x + width - 130, y);
    ctx.fillStyle = pal.dim;
    ctx.font = `400 18px ${POSTER_FONT}`;
    ctx.fillText(formatCost(agent.cost, parts.data), x + width, y);
    ctx.textAlign = "left";
    ctx.fillStyle = pal.heat0;
    roundRect(ctx, x, y + 14, width, 4, 2);
    ctx.fill();
    ctx.fillStyle = agent.color;
    roundRect(ctx, x, y + 14, Math.max(4, width * share), 4, 2);
    ctx.fill();
  });
}

// The last 52 weeks, one cell a day, across the given width. brandSide
// says where the brand goes: "top" shares the grid's label line, "bottom"
// is a line under the grid.
function posterGrid(ctx, parts, x, width, top, brandSide) {
  const pal = parts.pal;
  const { cells, weeks } = parts;
  if (!cells.length) return;
  const pitch = width / weeks;
  const cell = Math.max(2, pitch - 4);
  const labelY = top - 14;

  ctx.fillStyle = pal.dim;
  ctx.font = `400 15px ${POSTER_FONT}`;
  ctx.fillText(`近 ${weeks} 周`, x, labelY);
  if (brandSide === "top") posterBrand(ctx, parts, x + width, labelY, 26);

  cells.forEach((day, i) => {
    if (day.level < 0) return;
    ctx.fillStyle = day.level ? pal.heat[day.level - 1] : pal.heat0;
    roundRect(ctx, x + Math.floor(i / 7) * pitch, top + (i % 7) * pitch, cell, cell, Math.max(2, cell * 0.25));
    ctx.fill();
  });

  if (brandSide === "bottom") posterBrand(ctx, parts, x + width, top + 7 * pitch + 64, 40);
}

function posterBrand(ctx, parts, right, baseline, size) {
  const pal = parts.pal;
  const brand = "用量看板";
  ctx.textAlign = "right";
  ctx.font = `600 ${size}px ${POSTER_FONT}`;
  const width = ctx.measureText(brand).width;
  const fill = ctx.createLinearGradient(right - width, 0, right, 0);
  fill.addColorStop(0, pal.brand[1]);
  fill.addColorStop(0.5, pal.brand[2]);
  fill.addColorStop(1, pal.brand[3]);
  ctx.fillStyle = fill;
  ctx.fillText(brand, right, baseline);
  ctx.textAlign = "left";
}

function drawPoster(ctx, data, templateId) {
  const template = posterTemplate(templateId);
  const { w: W, h: H } = template;
  const pad = W >= 1100 ? 56 : 64;
  if (!data) {
    const pal = posterPalette();
    posterFrame(ctx, pal, W, H, pad, "");
    ctx.textAlign = "center";
    ctx.fillStyle = pal.dim;
    ctx.font = `400 22px ${POSTER_FONT}`;
    ctx.fillText("这个时间段还没有可画的海报数据", W / 2, H / 2);
    return;
  }
  const parts = posterParts(data);
  posterFrame(ctx, parts.pal, W, H, pad, parts.head);
  template.draw(ctx, parts, W, H, pad);
}

function renderPoster(data) {
  const canvas = $("poster-canvas");
  if (!canvas) return;
  let ctx = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    ctx = null;
  }
  if (!ctx) {
    delete canvas.dataset.ready;
    updatePosterButtons();
    setPosterNote("这个环境不支持 canvas 绘图，无法生成海报。", true);
    return;
  }
  renderPosterTemplates();
  const scale = 2;
  const template = posterTemplate(state.posterTemplate);
  canvas.width = template.w * scale;
  canvas.height = template.h * scale;
  canvas.dataset.template = template.id;
  try {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawPoster(ctx, data, template.id);
    // nothing to draw is not a poster to export
    if (data) canvas.dataset.ready = "1";
    else delete canvas.dataset.ready;
  } catch (error) {
    delete canvas.dataset.ready;
    setPosterNote("海报绘制失败，请刷新页面重试。", true);
  }
  updatePosterButtons();
}

function renderPosterTemplates() {
  for (const button of document.querySelectorAll("#poster-seg button")) {
    const on = button.dataset.template === state.posterTemplate;
    button.setAttribute("aria-selected", on ? "true" : "false");
    button.tabIndex = on ? 0 : -1;
  }
}

function selectPosterTemplate(id, shouldFocus) {
  if (!POSTER_TEMPLATES.some((t) => t.id === id)) return;
  state.posterTemplate = id;
  renderPosterTemplates();
  renderPoster(activeData());
  if (shouldFocus) {
    const button = document.querySelector(`#poster-seg button[data-template="${id}"]`);
    if (button) button.focus();
  }
}

function setPosterNote(text, isError) {
  state.posterNote = text || "";
  state.posterNoteError = !!isError;
  const node = $("poster-note");
  if (!node) return;
  node.textContent = state.posterNote;
  node.classList.toggle("is-error", state.posterNoteError);
}

function updatePosterButtons() {
  const save = $("poster-save");
  const copy = $("poster-copy");
  const hint = $("poster-hint");
  const canvas = $("poster-canvas");
  if (!save || !copy) return;
  const bridge = getBridge();
  const imageApi =
    bridge && bridge.image && typeof bridge.image.save === "function" &&
    typeof bridge.image.copy === "function";
  const hasPoster = canvas && canvas.dataset.ready === "1";
  const disabled = !imageApi || state.preview || !hasPoster || state.posterBusy;
  save.disabled = disabled;
  copy.disabled = disabled;
  if (hint) {
    if (state.preview) {
      hint.textContent = "预览模式用示例数据绘制海报，保存和复制不可用。";
    } else if (!imageApi) {
      hint.textContent = "当前环境没有 novadesk.image，无法保存或复制海报。";
    } else if (state.posterBusy) {
      hint.textContent = "正在处理图片…";
    } else if (!hasPoster) {
      hint.textContent = "这个区间还没有可画的海报数据。";
    } else {
      const template = posterTemplate(state.posterTemplate);
      hint.textContent = `${template.label} · 跟随当前主题生成 · ${canvas ? canvas.width : 0} × ${
        canvas ? canvas.height : 0
      } px`;
    }
  }
}

async function sharePoster(kind) {
  const data = activeData();
  const bridge = getBridge();
  if (!data || !bridge || !bridge.image) return;
  const canvas = $("poster-canvas");
  if (!canvas || canvas.dataset.ready !== "1") {
    setPosterNote("海报还没有画好，请稍后再试。", true);
    return;
  }
  state.posterBusy = true;
  updatePosterButtons();
  try {
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("浏览器没有生成图片"))),
        "image/png"
      );
    });
    if (kind === "save") {
      const name = `novadesk-usage-${state.active}-${state.posterTemplate}-${data.date || localDate()}.png`;
      const result = await bridge.image.save(blob, name);
      setPosterNote(result && result.path ? `已保存到 ${result.path}` : "已保存 PNG", false);
    } else {
      await bridge.image.copy(blob);
      setPosterNote("已复制图片，可以粘贴分享。", false);
    }
  } catch (error) {
    setPosterNote(`操作失败：${String((error && error.message) || error)}`, true);
  } finally {
    state.posterBusy = false;
    updatePosterButtons();
  }
}

/* ---------- render ---------- */

function render() {
  const entry = activeEntry();
  const data = entry ? entry.data : null;
  hideTip();
  const series = seriesFor(data);
  state.series = series;
  renderTabs();
  renderCapsule(data, entry);
  renderRing(data);
  renderHero(data, series);
  renderAgents(data);
  renderRequests(data, series);
  renderMoney(data, series);
  renderInsights(data);
  renderFacts(data);
  renderActivity(data);
  renderModels(data);
  renderPeriods();
  renderStatus();
  renderNotice();
  renderPoster(data);
  updatePosterButtons();
  setBusy(!!(entry && entry.loading) || state.preview);
  // a refresh keeps the last frame up, a little dimmed, instead of a skeleton
  document.body.classList.toggle("is-refreshing", !!(entry && entry.loading && entry.data));
}

/* ---------- loading ---------- */

function setBusy(busy) {
  const button = $("refresh");
  if (!button) return;
  button.disabled = busy || state.preview;
  button.classList.toggle("busy", busy);
  button.setAttribute("aria-busy", busy ? "true" : "false");
}

function errorText(error) {
  const message = String((error && error.message) || error || "未知错误");
  if (/doesn.t ask to read|does not ask to read/i.test(message)) {
    return "插件没有声明读取 usage:day 的权限，请在 package.json 的 novadesk.permissions 里改成 usage:day。";
  }
  if (/usage:day|no such read|unknown read/i.test(message)) {
    return "这个 novadesk 版本读不了 usage:day，请先更新 novadesk，再打开本页。";
  }
  return message;
}

function dayParams(periodId, end) {
  if (periodId === "today") return { date: "", tz: TIMEZONE };
  if (periodId === "all") return { date: end, from: "all", tz: TIMEZONE };
  const days = currentPeriodDays(periodId);
  return { date: end, from: shiftDate(end, -(days - 1)), tz: TIMEZONE };
}

function currentPeriodDays(periodId) {
  const period = PERIODS.find((item) => item.id === periodId);
  return (period && period.days) || 1;
}

function endDate() {
  const today = entryOf("today", false);
  return (
    (today && today.data && (today.data.today || today.data.date)) ||
    localDate()
  );
}

function refresh() {
  if (state.preview) return;
  loadPeriod(state.active, { force: true });
}

async function loadPeriod(id, options) {
  const force = !!(options && options.force);
  if (state.preview) return entryOf(id, false);
  const bridge = getBridge();
  if (!bridge) {
    enterPreview("没有检测到 novadesk 的页面桥接");
    return entryOf(id, false);
  }

  const entry = entryOf(id, true);
  if (entry.loading) return entry.promise;
  if (!force && fresh(entry)) return entry;

  const request = entry.request + 1;
  entry.request = request;
  entry.loading = true;
  entry.error = "";
  entry.startedAt = Date.now();
  let timeoutId = null;
  let slowId = null;
  const current = () => entry.request === request;
  // armed before the read starts: a bridge that throws instead of answering
  // with a rejected promise must not leave the 10 s timer to overwrite it
  slowId = setTimeout(() => {
    if (current() && entry.loading && state.active === id) renderStatus();
  }, SLOW_MS + 100);
  timeoutId = setTimeout(() => {
    if (!current()) return;
    entry.loading = false;
    entry.error = entry.data
      ? `读取超过 ${READ_TIMEOUT_MS / 1000} 秒，稍后会自动重试。`
      : `读取超过 ${READ_TIMEOUT_MS / 1000} 秒，请点右上角刷新重试。`;
    if (state.active === id) render();
    else renderPeriods();
  }, READ_TIMEOUT_MS);

  const promise = (async () => {
    try {
      const raw = await bridge.read("usage:day", dayParams(id, endDate()));
      if (!current()) return entry;
      const data = normalizeDay(raw, id);
      if (!data) throw new Error("novadesk 没有返回这一档的数据");
      entry.data = data;
      entry.at = Date.now();
      entry.error = "";
      entry.loading = false;
      entry.lastMs = Date.now() - entry.startedAt;
      if (id === "today") warmNeighbors();
      // a period warmed in the background changes its card: redraw that
      if (state.active === id) render();
      else renderPeriods();
      return entry;
    } catch (error) {
      if (!current()) return entry;
      entry.loading = false;
      entry.error = errorText(error);
      if (state.active === id) render();
      else renderPeriods();
      return entry;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (slowId) clearTimeout(slowId);
      if (entry.request === request) entry.promise = null;
    }
  })();

  entry.promise = promise;
  if (state.active === id) render();
  return promise;
}

// Once today is on screen, quietly read the two neighbours while the page
// stays on 今天. `all` is never warmed: it is the most expensive query and
// is opened far less often. A tab change stops the remaining warm-up.
function warmNeighbors() {
  if (state.warmed || state.preview) return;
  state.warmed = true;
  const queue = ["7d", "30d"];
  const next = () => {
    if (state.preview || state.active !== "today" || !queue.length) return;
    const id = queue.shift();
    const entry = entryOf(id, true);
    if (entry.data || entry.loading) {
      next();
      return;
    }
    loadPeriod(id).finally(() => setTimeout(next, 800));
  };
  setTimeout(next, 1200);
}

function enterPreview(reason) {
  state.preview = true;
  state.previewReason = reason || "";
  state.booting = false;
  state.warmed = true;
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  const demo = demoData();
  const now = Date.now();
  state.entries = Object.create(null);
  for (const period of PERIODS) {
    state.entries[period.id] = {
      data: demo[period.id],
      at: now,
      loading: false,
      error: "",
      startedAt: 0,
      request: 0,
      promise: null,
      lastMs: 0,
    };
  }
  render();
}

function startAutoRefresh() {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(() => {
    if (state.preview) return;
    if (document.visibilityState === "hidden") return;
    if (window.novadesk && window.novadesk.visible === false) return;
    const entry = activeEntry();
    if (entry && entry.loading) return;
    loadPeriod(state.active, { force: true });
  }, REFRESH_MS);
}

function startClock() {
  if (state.clock) clearInterval(state.clock);
  state.clock = setInterval(() => {
    if (state.preview) return;
    const entry = activeEntry();
    if (entry && entry.loading) renderStatus();
  }, 500);
}

function setIdle(idle) {
  document.documentElement.toggleAttribute("data-idle", !!idle);
}

function onVisibility(visible) {
  setIdle(!visible);
  if (!visible || state.preview || state.booted !== true) return;
  const entry = activeEntry();
  if (!entry || entry.loading) return;
  if (!fresh(entry)) loadPeriod(state.active, { force: true });
}

/* ---------- events ---------- */

function selectPeriod(id, shouldFocus) {
  if (!PERIODS.some((period) => period.id === id)) return;
  state.active = id;
  setPosterNote("");
  render();
  if (!state.preview) loadPeriod(id);
  if (shouldFocus) {
    const tab = document.querySelector(`.tab[data-period="${id}"]`);
    if (tab) tab.focus();
  }
}

function selectView(view, shouldFocus) {
  if (!["heat", "wave", "models"].includes(view)) return;
  state.view = view;
  hideTip();
  renderActivityView();
  if (shouldFocus) {
    const button = document.querySelector(`#act-seg button[data-view="${view}"]`);
    if (button) button.focus();
  }
}

// Arrow keys walk a row of marks; each step shows what the mark stands for.
function bindMarks(box, describe, stepOf) {
  box.tabIndex = 0;
  let index = -1;
  const items = () => Array.from(box.children);
  const activate = (i, x, y, announce) => {
    const info = describe(i);
    items().forEach((node, k) => node.classList.toggle("is-active", k === i));
    index = i;
    if (!info) {
      hideTip();
      return;
    }
    showTip(x, y, info.title, info.rows);
    if (announce) setLive(info);
  };
  const clear = () => {
    for (const node of items()) node.classList.remove("is-active");
    index = -1;
    hideTip();
  };
  box.addEventListener("pointermove", (event) => {
    const node = event.target.closest("i");
    if (!node || node.parentNode !== box) return;
    const i = items().indexOf(node);
    if (i >= 0) activate(i, event.clientX, event.clientY, false);
  });
  box.addEventListener("pointerleave", clear);
  box.addEventListener("focus", () => {
    const list = items();
    if (!list.length) return;
    const i = index >= 0 ? index : list.length - 1;
    const [x, y] = anchorOf(list[i]);
    activate(i, x, y, true);
  });
  box.addEventListener("blur", clear);
  box.addEventListener("keydown", (event) => {
    const list = items();
    if (!list.length) return;
    let i = index < 0 ? list.length - 1 : index;
    const step = stepOf(event.key);
    if (step === null) return;
    event.preventDefault();
    if (step === "home") i = 0;
    else if (step === "end") i = list.length - 1;
    else i += step;
    i = Math.max(0, Math.min(list.length - 1, i));
    const [x, y] = anchorOf(list[i]);
    activate(i, x, y, true);
  });
}

function bindCharts() {
  const curve = $("curve");
  const showAt = (i, x, y, announce) => {
    const st = curveState;
    if (!st) return;
    showCurvePoint(Math.max(0, Math.min(st.pts.length - 1, i)), x, y, announce);
  };
  curve.addEventListener("pointermove", (event) => {
    const st = curveState;
    if (!st) return;
    const rect = curve.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * st.W;
    const n = st.pts.length;
    const i = n === 1 ? 0 : Math.round(((x - 8) / (st.W - 16)) * (n - 1));
    showAt(i, event.clientX, event.clientY, false);
  });
  curve.addEventListener("pointerleave", hideCurvePoint);
  curve.addEventListener("focus", () => {
    const st = curveState;
    if (!st) return;
    const [x, y] = anchorOf(curve);
    showAt(st.pts.length - 1, x, y, true);
  });
  curve.addEventListener("blur", hideCurvePoint);
  curve.addEventListener("keydown", (event) => {
    const st = curveState;
    if (!st) return;
    let i = Number.isInteger(st.index) ? st.index : st.pts.length - 1;
    if (event.key === "ArrowLeft") i -= 1;
    else if (event.key === "ArrowRight") i += 1;
    else if (event.key === "Home") i = 0;
    else if (event.key === "End") i = st.pts.length - 1;
    else return;
    event.preventDefault();
    const [x, y] = anchorOf(curve);
    showAt(i, x, y, true);
  });

  const barStep = (key) =>
    key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : key === "Home" ? "home" : key === "End" ? "end" : null;
  bindMarks($("calls-bars"), describeCalls, barStep);
  bindMarks($("cost-bars"), describeCost, barStep);
  bindMarks($("wave"), describeWave, barStep);

  const heat = $("heat");
  heat.tabIndex = 0;
  let heatIndex = -1;
  // a cell that can be looked at: in the grid, and a day that has come
  const cellAt = (i) => {
    const st = heatState;
    if (!st || i < 0 || i >= st.cells.length || st.cells[i].level < 0) return -1;
    return i;
  };
  const lastCell = () => {
    const st = heatState;
    if (!st) return -1;
    let i = st.cells.length - 1;
    while (i >= 0 && st.cells[i].level < 0) i -= 1;
    return i;
  };
  const heatShow = (i, x, y, announce) => {
    const st = heatState;
    i = cellAt(i);
    if (!st || i < 0) return;
    const info = describeHeat(i);
    Array.from(heat.children).forEach((node, k) => node.classList.toggle("is-active", k === i));
    heatIndex = i;
    if (!info) {
      hideTip();
      return;
    }
    showTip(x, y, info.title, info.rows);
    if (announce) setLive(info);
  };
  const heatClear = () => {
    for (const node of heat.children) node.classList.remove("is-active");
    heatIndex = -1;
    hideTip();
  };
  heat.addEventListener("pointermove", (event) => {
    const node = event.target.closest("i");
    if (!node || node.parentNode !== heat || node.dataset.i === undefined) return;
    heatShow(Number(node.dataset.i), event.clientX, event.clientY, false);
  });
  heat.addEventListener("pointerleave", heatClear);
  heat.addEventListener("focus", () => {
    const i = heatIndex >= 0 ? heatIndex : lastCell();
    if (i < 0) return;
    const [x, y] = anchorOf(heat.children[i]);
    heatShow(i, x, y, true);
  });
  heat.addEventListener("blur", heatClear);
  heat.addEventListener("keydown", (event) => {
    const st = heatState;
    if (!st) return;
    let i = heatIndex < 0 ? lastCell() : heatIndex;
    if (event.key === "ArrowUp") i -= 1;
    else if (event.key === "ArrowDown") i += 1;
    else if (event.key === "ArrowLeft") i -= 7;
    else if (event.key === "ArrowRight") i += 7;
    else if (event.key === "Home") i = 0;
    else if (event.key === "End") i = st.cells.length - 1;
    else return;
    event.preventDefault();
    // a step out of the grid, or onto a day that has not come, stays put
    i = cellAt(Math.max(0, Math.min(st.cells.length - 1, i)));
    if (i < 0) return;
    const [x, y] = anchorOf(heat.children[i]);
    heatShow(i, x, y, true);
  });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const node = $("curve");
      if (node && Math.abs((node.clientWidth || 0) - state.curveWidth) > 2) render();
    }, 160);
  });
}

function bindEvents() {
  for (const tab of document.querySelectorAll(".tab")) {
    tab.addEventListener("click", () => selectPeriod(tab.dataset.period, false));
    tab.addEventListener("keydown", (event) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const tabs = Array.from(document.querySelectorAll(".tab"));
      let index = tabs.indexOf(tab);
      if (event.key === "ArrowLeft") index = (index - 1 + tabs.length) % tabs.length;
      if (event.key === "ArrowRight") index = (index + 1) % tabs.length;
      if (event.key === "Home") index = 0;
      if (event.key === "End") index = tabs.length - 1;
      selectPeriod(tabs[index].dataset.period, true);
    });
  }

  $("refresh").addEventListener("click", () => refresh());

  const agentList = $("agent-list");
  if (agentList) {
    agentList.addEventListener("click", (event) => {
      const button = event.target.closest(".agent-main");
      if (!button) return;
      const key = button.dataset.agent;
      if (!key) return;
      const open = state.expanded.has(key);
      if (open) state.expanded.delete(key);
      else state.expanded.add(key);
      button.setAttribute("aria-expanded", open ? "false" : "true");
      const panel = $(button.getAttribute("aria-controls"));
      if (panel) panel.hidden = open;
    });
  }

  const viewButtons = Array.from(document.querySelectorAll("#act-seg button"));
  for (const button of viewButtons) {
    button.addEventListener("click", () => selectView(button.dataset.view, false));
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      let index = viewButtons.indexOf(button);
      if (event.key === "ArrowLeft") index = (index - 1 + viewButtons.length) % viewButtons.length;
      if (event.key === "ArrowRight") index = (index + 1) % viewButtons.length;
      if (event.key === "Home") index = 0;
      if (event.key === "End") index = viewButtons.length - 1;
      selectView(viewButtons[index].dataset.view, true);
    });
  }

  for (const card of document.querySelectorAll(".period")) {
    const go = () => selectPeriod(card.dataset.period, false);
    card.addEventListener("click", go);
    card.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      go();
    });
  }

  const save = $("poster-save");
  const copy = $("poster-copy");
  if (save) save.addEventListener("click", () => sharePoster("save"));
  if (copy) copy.addEventListener("click", () => sharePoster("copy"));

  const templateButtons = Array.from(document.querySelectorAll("#poster-seg button"));
  for (const button of templateButtons) {
    button.addEventListener("click", () => selectPosterTemplate(button.dataset.template, false));
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      let index = templateButtons.indexOf(button);
      if (event.key === "ArrowLeft") index = (index - 1 + templateButtons.length) % templateButtons.length;
      if (event.key === "ArrowRight") index = (index + 1) % templateButtons.length;
      if (event.key === "Home") index = 0;
      if (event.key === "End") index = templateButtons.length - 1;
      selectPosterTemplate(templateButtons[index].dataset.template, true);
    });
  }

  bindCharts();

  document.addEventListener("visibilitychange", () => {
    const visible = document.visibilityState === "visible";
    if (!window.novadesk || typeof window.novadesk.onVisibility !== "function") setIdle(!visible);
    if (visible) onVisibility(true);
  });
}

/* ---------- theme and boot ---------- */

function applyTheme(theme) {
  if (!theme || typeof theme !== "object") return;
  const root = document.documentElement;
  // This page speaks Chinese whatever language novadesk's window is in.
  root.lang = "zh-CN";
  if (typeof theme.dark === "boolean") {
    root.dataset.theme = theme.dark ? "dark" : "light";
  }
  if (theme.tokens && typeof theme.tokens === "object") {
    for (const [key, value] of Object.entries(theme.tokens)) {
      if (typeof value === "string" && value) {
        root.style.setProperty("--novadesk-" + key, value);
      }
    }
  }
}

function followSystemTheme() {
  if (typeof matchMedia !== "function") return;
  const query = matchMedia("(prefers-color-scheme: dark)");
  const paint = () => {
    document.documentElement.dataset.theme = query.matches ? "dark" : "light";
    renderPoster(activeData());
  };
  paint();
  if (typeof query.addEventListener === "function") {
    query.addEventListener("change", paint);
  }
}

function timeout(ms) {
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error("novadesk 没有应答")), ms);
  });
}

async function boot() {
  bindEvents();
  render();
  startClock();

  const bridge = getBridge();
  if (!bridge) {
    followSystemTheme();
    enterPreview("这个页面没有加载到 novadesk 的 bridge.js");
    return;
  }

  if (typeof bridge.onTheme === "function") {
    bridge.onTheme((theme) => {
      applyTheme(theme);
      render();
    });
  }
  if (typeof bridge.onVisibility === "function") bridge.onVisibility(onVisibility);

  // Start today's read at once; the theme handshake runs alongside it.
  loadPeriod("today");

  try {
    const theme = await Promise.race([bridge.ready, timeout(6000)]);
    applyTheme(theme);
    state.booted = true;
    state.booting = false;
    const today = entryOf("today", false);
    // If the early read was refused before `hello` completed, try it once
    // more now that the page is known to the window.
    if (!today || (!today.data && !today.loading)) loadPeriod("today");
    render();
    startAutoRefresh();
  } catch (error) {
    state.booting = false;
    const today = entryOf("today", false);
    if (today && today.data) {
      state.booted = true;
      render();
      startAutoRefresh();
      return;
    }
    state.booted = false;
    followSystemTheme();
    enterPreview("没有收到 novadesk 窗口的应答");
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
