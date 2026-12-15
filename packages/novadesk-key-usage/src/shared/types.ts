// What the plugin's service answers at /api/usage, shared by the host part
// (src/) and the page (web/).

// The three fixed windows the cards and the table always show.
export const WINDOWS = ["today", "week", "month"] as const;
export type Win = (typeof WINDOWS)[number];
// ...and the range the reader picked, which every other panel follows.
export type WinKey = Win | "range";

export const DIMS = ["key", "model", "upstream", "agent"] as const;
export type Dim = (typeof DIMS)[number];

// What a chart or a table cell can show.
//   total   every token the model read or wrote: input + output + cache
//           read + cache write. Each is billed (cache reads cheaper); usage
//           tools such as ccusage total tokens this way.
//   io      input + output, no cache: the number NovaDesk's own Usage page
//           and `novadesk usage` lead with ("5.1M tokens")
export const METRICS = ["total", "io", "calls", "cost"] as const;
export type Metric = (typeof METRICS)[number];

// The four parts every token count is made of.
export const PARTS = ["input", "output", "cacheRead", "cacheWrite"] as const;
export type Part = (typeof PARTS)[number];

// The ranges the reader can pick; "custom" takes two calendar days.
export const RANGE_PRESETS = ["today", "yesterday", "7d", "14d", "30d", "90d", "month", "lastMonth", "all", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export interface RangeSpec {
  preset: RangePreset;
  from?: string; // YYYY-MM-DD, custom only
  to?: string;
}

// Narrows every number to one gateway key and/or one model (the printouts).
export interface Filter {
  key?: string; // a key row's id ("none" for calls without one)
  model?: string; // a model row's id ("provider/model")
}

export interface Totals {
  calls: number;
  errors: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  cost: number;
  unpriced: number;
}

export type Windows = Record<WinKey, Totals>;

export interface Row {
  id: string;
  label: string;
  sub: string;
  kind: "key" | "none" | "model" | "account" | "api-key" | "provider" | "agent";
  last: string;
  windows: Windows;
  prev: Totals; // the span before the picked range
  children?: Row[];
}

// One array per value, a point each.
export interface Series {
  calls: number[];
  errors: number[];
  input: number[];
  output: number[];
  cacheRead: number[];
  cacheWrite: number[];
  cost: number[];
}

export interface RecentCall {
  t: string;
  key: string;
  keyName: string;
  model: string;
  upstreamName: string;
  agent: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number | null;
  failed: boolean;
  handedOn: boolean;
}

// One calendar day of the picked range.
export interface DayStat {
  day: string; // YYYY-MM-DD
  tokens: number; // every token
  calls: number;
  cost: number;
  errors: number;
  top: string; // the model with the most tokens that day, "" for none
}

// The picked range's notable calls and habits.
export interface Highlights {
  topCost: RecentCall[]; // the 10 dearest calls
  topTokens: RecentCall[]; // the 10 with the most tokens
  latest: RecentCall | null; // the latest at night (a day turns at 05:00)
  earliest: RecentCall | null; // the earliest in the morning, from 05:00
  night: number; // calls from 00:00 to 04:59
  weekend: number; // calls on Saturdays and Sundays
  failed: RecentCall[]; // the newest 30 that failed
  activeDays: number;
  streak: number; // the longest run of days with calls
}

// A key or model far busier today than it is by this time on a usual day
// (the 7 days before, each up to the same time of day).
export interface Anomaly {
  dim: "key" | "model";
  id: string;
  label: string;
  sub: string;
  kind: Row["kind"];
  today: number; // tokens today so far
  usual: number; // tokens by this time, the 7 days' mean
}

// A year of days for the calendar and the badges, from the Monday 52 weeks
// before this week's.
export interface YearStats {
  tokens: number;
  calls: number;
  cost: number;
  errors: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  activeDays: number;
  streak: number; // the longest run of days with calls
  current: number; // the run that ends today (or yesterday, today not begun)
  busiest: { day: string; tokens: number } | null;
  night: number; // calls from 00:00 to 04:59
  early: number; // calls from 05:00 to 06:59
  weekendDays: number; // Saturdays and Sundays with calls
  maxCall: number; // the most tokens in one call
  models: number;
  keys: number; // gateway keys, without the no-key row
  maxDayCalls: number;
  maxDayCost: number;
  cleanDay: boolean; // a day of 50 calls or more without an error
}

export interface YearInfo {
  generatedAt: string;
  timeZone: string;
  days: string[]; // from a Monday to today
  total: Series;
  stats: YearStats;
}

// Today as it happens, for the live view.
export interface LiveCall extends RecentCall {
  id: string;
}
export interface LiveInfo {
  now: string;
  today: Totals;
  minutes: { start: string; tokens: number[]; calls: number[] }; // the last 60
  perMinute: number; // tokens a minute over the last 5 minutes
  recent: LiveCall[]; // the newest 20
}

// How NovaDesk itself is set to show numbers (Settings › General).
export interface Display {
  lang: string; // "zh", "en", "zh-TW", "ja", "de"
  currency: "usd" | "cny";
  rate: number; // CNY per USD when currency is cny, else 1
  chineseUnits: boolean; // 万 / 亿 instead of K / M / B
  timeZone: string; // IANA zone the days are counted in
  from: { units: string; currency: string; timeZone: string }; // where each came from
}

export interface Bucket {
  start: string; // ISO instant
  label: string; // the tooltip's heading
  tick: string; // the axis label, "" for none
}

// The picked range: its days, the span before it, and its series.
export interface RangeInfo {
  preset: RangePreset;
  fromDay: string;
  toDay: string;
  days: number; // calendar days in it
  from: string; // ISO: its first midnight
  end: string; // ISO: the midnight after its last day
  until: string; // ISO: where its calls stop (end, or now)
  prev: { fromDay: string; toDay: string; from: string; until: string } | null;
  granularity: "hour" | "day" | "week";
  step: number; // hours a point is (granularity hour), else 1
  buckets: Bucket[];
  nowIndex: number; // the point now falls in; buckets.length when it is past
  total: Series;
  prevTotal: Series | null; // the span before, point for point
  by: Record<Dim, Record<string, Series>>;
  heat: Series; // weekday (0 = Sunday) × hour
  recent: RecentCall[];
  daily: DayStat[];
  highlights: Highlights;
}

export interface Usage {
  generatedAt: string;
  now: string;
  timeZone: string;
  starts: Record<Win, string>;
  startDays: Record<Win, string>;
  monthEnd: string;
  monthDays: number;
  calls: number;
  totals: Windows;
  prev: Windows; // each window against the same span before it
  dimensions: Record<Dim, Row[]>;
  // for the cards' sparklines
  cards: {
    hourly: { start: string; hours: number; todayIndex: number; total: Series };
    daily: { days: string[]; total: Series };
  };
  range: RangeInfo;
  anomalies: Anomaly[];
  filter?: Filter;
  firstDay?: string; // the ledger's first day, once known
  source: { kind: "cli" | "ledger"; detail: string; fallback?: string[] };
  display: Display;
  version: string;
  stale?: boolean;
  refreshError?: string;
}

export interface Prefs {
  dim?: Dim;
  metric?: Metric;
  sortWin?: WinKey;
  range?: RangePreset;
  rangeFrom?: string;
  rangeTo?: string;
  trendBy?: "total" | "parts" | Dim;
  trendCum?: boolean;
  budget?: { tokens?: number; cost?: number };
  keyBudgets?: Record<string, { tokens?: number; cost?: number }>; // a month's, by key id
  keyExpiry?: Record<string, string>; // the last day a key is meant to be used (YYYY-MM-DD), by key id
  boardNoKey?: boolean; // the leaderboard lists the calls without a gateway key too
  units?: "auto" | "zh" | "en";
  live?: boolean;
  boardBy?: "total" | "calls" | "cost" | "errors";
  healthBy?: "upstream" | "model";
}

// The daily digest, as the page may see it: never the webhook itself.
export interface DigestStatus {
  configured: boolean;
  platform: string;
  time: string; // HH:MM in the reader's zone
  lastSent: string; // YYYY-MM-DD, "" for never
  lastError: string;
}
