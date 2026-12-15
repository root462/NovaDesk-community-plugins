import { describe, expect, test } from "bun:test";
import type { LocalDream } from "../src/types.ts";
import {
  FLAT_MAX,
  GROUP_MAX,
  PAGE_SIZE,
  densityFor,
  groupByMonth,
  monthKey,
  planJournal,
  resolveExpanded,
  sortDreamsNewestFirst,
  type JournalQuery,
} from "../src/ui/client/views/journalModel.ts";

const ALL: JournalQuery = { text: "", filter: "all" };

/** A local-time ISO stamp, so month buckets never depend on the test host's TZ. */
function at(year: number, month: number, day: number, hour = 12): string {
  return new Date(year, month - 1, day, hour, 0, 0).toISOString();
}

function dream(id: string, createdAt: string, over: Partial<LocalDream> = {}): LocalDream {
  return {
    id,
    createdAt,
    dreamerModel: "test-model",
    dreamerClient: "test-client",
    triggerFragment: `trace ${id}`,
    dreamMonologue: `monologue ${id}`,
    lucidity: 0,
    imagePrompt: "",
    imageFile: `${id}.png`,
    mimeType: "image/png",
    styleName: "neon",
    fragmentCount: 1,
    uploadState: "local",
    ...over,
  };
}

/** `n` dreams inside one month, ids unique per month. */
function month(n: number, year: number, monthNo: number): LocalDream[] {
  return Array.from({ length: n }, (_, i) =>
    dream(`${year}-${monthNo}-${i}`, at(year, monthNo, (i % 27) + 1, 12 + (i % 8))),
  );
}

describe("journal density", () => {
  test("a small archive never earns any chrome", () => {
    expect(densityFor(0)).toBe("flat");
    expect(densityFor(FLAT_MAX)).toBe("flat");
  });

  test("the tiers meet without a gap or an overlap", () => {
    expect(densityFor(FLAT_MAX + 1)).toBe("grouped");
    expect(densityFor(GROUP_MAX)).toBe("grouped");
    expect(densityFor(GROUP_MAX + 1)).toBe("paged");
    // The store caps the archive at 200, so this is the real ceiling.
    expect(densityFor(200)).toBe("paged");
  });
});

describe("month buckets", () => {
  test("a dream just after midnight on the 1st belongs to the new month", () => {
    // The failure this guards: rendering a UTC ISO string through getMonth()
    // files this dream under the previous month for every negative-offset host.
    const justAfterMidnight = new Date(2026, 11, 1, 0, 30, 0).toISOString();
    expect(monthKey(justAfterMidnight)).toBe("2026-12");
  });

  test("a dream just before midnight on the last day stays in its month", () => {
    const lastMinute = new Date(2026, 10, 30, 23, 59, 0).toISOString();
    expect(monthKey(lastMinute)).toBe("2026-11");
  });

  test("an unusable timestamp is grouped, not thrown away", () => {
    expect(monthKey("not a date")).toBe("unknown");
    expect(groupByMonth([dream("a", "nonsense")])[0].key).toBe("unknown");
  });

  test("groups keep newest-first order and never merge two months", () => {
    const dreams = [
      dream("a", at(2026, 12, 3)),
      dream("b", at(2026, 11, 9)),
      dream("c", at(2026, 12, 1)),
    ];
    const groups = groupByMonth(sortDreamsNewestFirst(dreams));
    expect(groups.map((g) => g.key)).toEqual(["2026-12", "2026-11"]);
    expect(groups[0].dreams.map((d) => d.id)).toEqual(["a", "c"]);
  });

  test("a broken timestamp sorts last instead of exploding the sort", () => {
    const sorted = sortDreamsNewestFirst([
      dream("bad", "???"),
      dream("new", at(2026, 12, 1)),
      dream("old", at(2026, 1, 1)),
    ]);
    expect(sorted.map((d) => d.id)).toEqual(["new", "old", "bad"]);
  });
});

describe("which months are open", () => {
  const groups = groupByMonth([
    dream("d", at(2026, 12, 1)),
    dream("n", at(2026, 11, 1)),
    dream("o", at(2026, 10, 1)),
  ]);
  const allSeen = ["2026-12", "2026-11", "2026-10"];

  test("with nothing stored, only the newest month is open", () => {
    expect([...resolveExpanded(groups, null)]).toEqual(["2026-12"]);
  });

  test("a month the user left open stays open and the rest stay closed", () => {
    const open = resolveExpanded(groups, { seen: allSeen, expanded: ["2026-10"] });
    expect([...open]).toEqual(["2026-10"]);
  });

  test("a collapsed month does not reopen itself on the next visit", () => {
    // December was seen and deliberately closed: it must stay closed.
    const open = resolveExpanded(groups, { seen: allSeen, expanded: ["2026-11"] });
    expect([...open]).toEqual(["2026-11"]);
  });

  test("a month newer than anything ever seen opens itself", () => {
    // The rule that keeps a journal from going dark on the 1st: the user only
    // ever saw November, December appears, and it is already open.
    const aware = groupByMonth([dream("n", at(2026, 11, 1))]);
    const withNewMonth = groupByMonth([dream("d", at(2026, 12, 1)), dream("n", at(2026, 11, 1))]);
    expect([...resolveExpanded(aware, { seen: ["2026-11"], expanded: ["2026-11"] })]).toEqual([
      "2026-11",
    ]);
    expect(
      [...resolveExpanded(withNewMonth, { seen: ["2026-11"], expanded: ["2026-11"] })].sort(),
    ).toEqual(["2026-11", "2026-12"]);
  });

  test("a dream in flight forces its month open", () => {
    const open = resolveExpanded(groups, { seen: allSeen, expanded: ["2026-10"] }, {
      forceNewest: true,
    });
    expect([...open].sort()).toEqual(["2026-10", "2026-12"]);
  });

  test("keys that no longer exist are dropped, not remembered", () => {
    const open = resolveExpanded(groups, {
      seen: [...allSeen, "1999-01"],
      expanded: ["1999-01", "2026-11"],
    });
    expect([...open]).toEqual(["2026-11"]);
  });
});

describe("planJournal", () => {
  test("a flat archive mounts every plate and asks for no controls", () => {
    const plan = planJournal({
      dreams: [...month(6, 2026, 12), ...month(6, 2026, 11)],
      query: ALL,
      months: null,
      limit: PAGE_SIZE,
    });
    expect(plan.density).toBe("flat");
    expect(plan.groups).toEqual([]);
    expect(plan.visible).toHaveLength(12);
    expect(plan.hasMore).toBe(false);
    expect(plan.allCollapsed).toBe(false);
  });

  test("a grouped archive mounts the newest month only", () => {
    const plan = planJournal({
      dreams: [...month(10, 2026, 12), ...month(10, 2026, 11), ...month(10, 2026, 10)],
      query: ALL,
      months: null,
      limit: PAGE_SIZE,
    });
    expect(plan.density).toBe("grouped");
    expect(plan.groups.map((g) => g.key)).toEqual(["2026-12", "2026-11", "2026-10"]);
    expect(plan.visible).toHaveLength(10);
    expect(plan.total).toBe(30);
  });

  test("collapsing everything still leaves headers to reopen", () => {
    // The invariant: a page with dreams in it is never blank. Headers count as
    // content, and the view answers with the "reopen all" affordance.
    const plan = planJournal({
      dreams: [...month(15, 2026, 12), ...month(15, 2026, 11)],
      query: ALL,
      months: { seen: ["2026-12", "2026-11"], expanded: [] },
      limit: PAGE_SIZE,
    });
    expect(plan.density).toBe("grouped");
    expect(plan.visible).toHaveLength(0);
    expect(plan.allCollapsed).toBe(true);
    expect(plan.groups).toHaveLength(2);
    expect(plan.total).toBe(30);
  });

  test("an empty archive is not 'all collapsed'", () => {
    const plan = planJournal({ dreams: [], query: ALL, months: { seen: [], expanded: [] }, limit: PAGE_SIZE });
    expect(plan.total).toBe(0);
    expect(plan.visible).toHaveLength(0);
    expect(plan.allCollapsed).toBe(false);
    expect(plan.noMatch).toBe(false);
  });

  test("the load window grows forward in time, not page by page", () => {
    const dreams = [
      ...month(50, 2026, 12),
      ...month(50, 2026, 11),
      ...month(30, 2026, 10),
    ];
    const never = { seen: [], expanded: [] };
    const first = planJournal({ dreams, query: ALL, months: never, limit: PAGE_SIZE });
    expect(first.density).toBe("paged");
    expect(first.limit).toBe(PAGE_SIZE);
    expect(first.visible.length).toBeLessThanOrEqual(PAGE_SIZE);
    expect(first.hasMore).toBe(true);
    expect(first.remaining).toBe(130 - PAGE_SIZE);

    const widened = planJournal({ dreams, query: ALL, months: never, limit: 120 });
    expect(widened.visible.length).toBe(120);
    expect(widened.hasMore).toBe(true);

    const complete = planJournal({ dreams, query: ALL, months: never, limit: 400 });
    expect(complete.visible).toHaveLength(130);
    expect(complete.hasMore).toBe(false);
    // Newest first, across the whole archive.
    expect(complete.visible[0].createdAt >= complete.visible[129].createdAt).toBe(true);
  });

  test("the window never drops below one page", () => {
    const plan = planJournal({
      dreams: month(130, 2026, 12),
      query: ALL,
      months: { seen: [], expanded: [] },
      limit: 3,
    });
    expect(plan.limit).toBe(PAGE_SIZE);
  });

  test("a query that matches nothing says so instead of showing a blank grid", () => {
    const plan = planJournal({
      dreams: month(30, 2026, 12),
      query: { text: "zzzz-not-there", filter: "all" },
      months: null,
      limit: PAGE_SIZE,
    });
    expect(plan.noMatch).toBe(true);
    expect(plan.visible).toHaveLength(0);
    expect(plan.groups).toHaveLength(0);
    expect(plan.allCollapsed).toBe(false);
    expect(plan.total).toBe(30);
  });

  test("search reads the monologue and the specimen code", () => {
    const dreams = [
      dream("a", at(2026, 12, 2), { dreamMonologue: "a flock of paper cranes" }),
      dream("b", at(2026, 12, 1), { specimenCode: "CYB-77" }),
    ];
    const byMonologue = planJournal({
      dreams,
      query: { text: "cranes", filter: "all" },
      months: null,
      limit: PAGE_SIZE,
    });
    expect(byMonologue.visible.map((d) => d.id)).toEqual(["a"]);

    const byCode = planJournal({
      dreams,
      query: { text: "cyb-77", filter: "all" },
      months: null,
      limit: PAGE_SIZE,
    });
    expect(byCode.visible.map((d) => d.id)).toEqual(["b"]);
  });

  test("filters separate local, public and failed plates", () => {
    const dreams = [
      dream("local", at(2026, 12, 3)),
      dream("public", at(2026, 12, 2), {
        uploadState: "approved",
        specimenUrl: "https://example.test/x",
      }),
      dream("failed", at(2026, 12, 1), { uploadState: "failed", uploadError: "boom" }),
    ];
    const pick = (filter: "local" | "public" | "failed"): string[] =>
      planJournal({
        dreams,
        query: { text: "", filter },
        months: null,
        limit: PAGE_SIZE,
      }).visible.map((d) => d.id);

    expect(pick("local").sort()).toEqual(["failed", "local"]);
    expect(pick("public")).toEqual(["public"]);
    expect(pick("failed")).toEqual(["failed"]);
  });

  test("one new dream on the 1st is on screen even though last month is stored", () => {
    // The reported failure, end to end: a journal that only ever knew November
    // must not open on an empty December.
    const november = month(30, 2026, 11);
    const december = month(1, 2026, 12);
    const plan = planJournal({
      dreams: [...december, ...november],
      query: ALL,
      months: { seen: ["2026-11"], expanded: ["2026-11"] },
      limit: PAGE_SIZE,
    });
    expect(plan.density).toBe("grouped");
    expect([...plan.expanded].sort()).toEqual(["2026-11", "2026-12"]);
    expect(plan.visible.some((d) => monthKey(d.createdAt) === "2026-12")).toBe(true);
    expect(plan.allCollapsed).toBe(false);
  });

  test("a filtered month that is collapsed still counts as a header, not a match", () => {
    const dreamS = [
      dream("hit", at(2026, 12, 5), { dreamMonologue: "needle" }),
      dream("miss", at(2026, 12, 4)),
      ...month(30, 2026, 11),
    ];
    const plan = planJournal({
      dreams: dreamS,
      query: { text: "needle", filter: "all" },
      months: { seen: ["2026-12", "2026-11"], expanded: [] },
      limit: PAGE_SIZE,
    });
    // The match is in a collapsed month; the page must offer the reopen line
    // rather than claim there is nothing.
    expect(plan.filtered).toHaveLength(1);
    expect(plan.allCollapsed).toBe(true);
    expect(plan.noMatch).toBe(false);
  });
});
