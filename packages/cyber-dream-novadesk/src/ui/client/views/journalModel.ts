import type { LocalDream } from "../../../types.ts";

/**
 * Pure journal layout logic — no DOM, no storage, no globals.
 *
 * The journal is capped at MAX_DREAMS (200) on disk, so the whole archive is
 * always in memory; nothing here paginates a fetch. What it does decide is how
 * much chrome the archive earns and which plates are actually mounted:
 *
 *   flat     (0–24)    the plate grid exactly as it always was, zero new UI
 *   grouped  (25–120)  month sections, newest expanded, headers sticky
 *   paged    (121+)    same, plus an incremental "load more" window
 *
 * The invariant this module exists to protect: a journal that contains dreams
 * must never render an empty page. Three layers can hide a plate — the collapse
 * state, the query, the load window — so all three are funnelled through
 * `planJournal`, and the guards live here where they can be tested.
 */
export const FLAT_MAX = 24;
export const GROUP_MAX = 120;
export const PAGE_SIZE = 40;

export type JournalFilter = "all" | "local" | "public" | "failed";
export type JournalDensity = "flat" | "grouped" | "paged";

export interface JournalQuery {
  text: string;
  filter: JournalFilter;
}

export interface MonthGroup {
  /** `YYYY-MM`, resolved in the host's local timezone. */
  key: string;
  dreams: LocalDream[];
}

/**
 * What the journal remembers between visits.
 *
 * `seen` is the load-bearing half: a month is opened automatically the first
 * time it is ever displayed, so a journal cannot lose a fresh month on the 1st,
 * while a month the user explicitly collapsed stays collapsed on every reload.
 */
export interface StoredMonths {
  /** Every month key that has been rendered at least once. */
  seen: string[];
  /** Months explicitly left open, or `null` when nothing was ever stored. */
  expanded: string[] | null;
}

export interface JournalPlanInput {
  dreams: LocalDream[];
  query: JournalQuery;
  /** Collapse state, or `null` when nothing was ever stored. */
  months: StoredMonths | null;
  limit: number;
  /** A dream is mid-flight or just landed: its month must be on screen. */
  forceNewest?: boolean;
}

export interface JournalPlan {
  /** Every stored dream — the basis for density, never for filtering. */
  total: number;
  density: JournalDensity;
  /** Dreams matching the query, newest first, before the load window. */
  filtered: LocalDream[];
  /** Month groups over the loaded window, newest first. Empty when flat. */
  groups: MonthGroup[];
  /** Month keys whose plates are mounted. */
  expanded: Set<string>;
  /** Exactly what the view mounts, in display order. */
  visible: LocalDream[];
  /** Effective window size (`filtered.length` unless paged). */
  limit: number;
  hasMore: boolean;
  /** Dreams held back by the window — the "load more (n)" number. */
  remaining: number;
  /** The archive has dreams, the query matches none of them. */
  noMatch: boolean;
  /**
   * Every month is collapsed while the archive still has dreams. The view must
   * answer with the month headers plus a "reopen all" affordance — never with
   * a blank page.
   */
  allCollapsed: boolean;
}

function timeOf(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
}

/** Newest first. Bad timestamps sink to the bottom instead of throwing. */
export function sortDreamsNewestFirst<T extends { createdAt: string }>(dreams: T[]): T[] {
  return [...dreams].sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt));
}

/**
 * Local-time month bucket as a `YYYY-MM` string.
 *
 * Deliberately formatting, not arithmetic: subtracting months with
 * `getMonth()` while rendering a UTC ISO string is how a dream made at 00:30
 * on the 1st ends up filed under the previous month.
 */
export function monthKey(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "unknown";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** `2026-11` → "2026年11月" / "November 2026", via the host locale. */
export function monthLabel(key: string, locale: string): string {
  if (!key || key === "unknown") return "";
  const [year, month] = key.split("-").map(Number);
  if (!year || !month) return key;
  try {
    return new Intl.DateTimeFormat(locale, { year: "numeric", month: "long" }).format(
      new Date(year, month - 1, 1),
    );
  } catch {
    return key;
  }
}

export function densityFor(total: number): JournalDensity {
  if (total <= FLAT_MAX) return "flat";
  if (total <= GROUP_MAX) return "grouped";
  return "paged";
}

function matchesFilter(d: LocalDream, filter: JournalFilter): boolean {
  switch (filter) {
    case "local":
      return !d.specimenUrl;
    case "public":
      return Boolean(d.specimenUrl);
    case "failed":
      return d.uploadState === "failed" || Boolean(d.uploadError);
    default:
      return true;
  }
}

/** Everything a dream can be found by. Cheap enough to rebuild per keystroke. */
function haystack(d: LocalDream): string {
  const stamp = new Date(d.createdAt);
  const day = Number.isFinite(stamp.getTime())
    ? `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, "0")}-${String(stamp.getDate()).padStart(2, "0")}`
    : "";
  return [
    d.dreamMonologue,
    d.triggerFragment,
    d.styleName,
    d.dreamerModel,
    d.specimenCode || "",
    day,
  ]
    .join(" ")
    .toLowerCase();
}

export function filterDreams(dreams: LocalDream[], query: JournalQuery): LocalDream[] {
  const needle = query.text.trim().toLowerCase();
  return dreams.filter(
    (d) => matchesFilter(d, query.filter) && (!needle || haystack(d).includes(needle)),
  );
}

export function hasActiveQuery(query: JournalQuery): boolean {
  return query.text.trim().length > 0 || query.filter !== "all";
}

export function groupByMonth(dreams: LocalDream[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  const byKey = new Map<string, MonthGroup>();
  for (const d of dreams) {
    const key = monthKey(d.createdAt);
    let group = byKey.get(key);
    if (!group) {
      group = { key, dreams: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.dreams.push(d);
  }
  return groups;
}

/**
 * Which months are open.
 *
 * 1. nothing stored → the newest group only;
 * 2. otherwise a month is open when the user left it open **or when it has
 *    never been displayed before**. That second clause is the whole reason a
 *    journal cannot go dark on the 1st: a month that did not exist last visit
 *    opens itself.
 * 3. a dream is in flight / just landed → its month is forced open.
 *
 * Keys that no longer exist are simply absent from `groups`, so stale storage
 * costs nothing and can never resurrect a deleted month.
 */
export function resolveExpanded(
  groups: MonthGroup[],
  months: StoredMonths | null,
  opts: { forceNewest?: boolean } = {},
): Set<string> {
  const keys = groups.map((g) => g.key);
  const expanded = new Set<string>();

  if (!months || months.expanded === null) {
    if (keys.length > 0) expanded.add(keys[0]);
  } else {
    const seen = new Set(months.seen);
    for (const key of keys) {
      const leftOpen = months.expanded.includes(key);
      const neverSeen = key !== "unknown" && !seen.has(key);
      if (leftOpen || neverSeen) expanded.add(key);
    }
  }

  if (opts.forceNewest && keys.length > 0) expanded.add(keys[0]);
  return expanded;
}

export function planJournal(input: JournalPlanInput): JournalPlan {
  const sorted = sortDreamsNewestFirst(input.dreams);
  const density = densityFor(sorted.length);
  const filtered = filterDreams(sorted, input.query);

  // The window is a length over the filtered list, so "load more" reveals
  // older dreams in chronological order rather than a page of a page.
  const limit =
    density === "paged"
      ? Math.max(PAGE_SIZE, Math.floor(input.limit) || PAGE_SIZE)
      : filtered.length;
  const capped = filtered.slice(0, limit);

  const groups = density === "flat" ? [] : groupByMonth(capped);
  const expanded = resolveExpanded(groups, input.months, {
    forceNewest: input.forceNewest,
  });

  const visible =
    density === "flat" ? capped : capped.filter((d) => expanded.has(monthKey(d.createdAt)));

  return {
    total: sorted.length,
    density,
    filtered,
    groups,
    expanded,
    visible,
    limit,
    hasMore: filtered.length > capped.length,
    remaining: Math.max(0, filtered.length - capped.length),
    noMatch: filtered.length === 0 && sorted.length > 0,
    allCollapsed: visible.length === 0 && filtered.length > 0 && density !== "flat",
  };
}
