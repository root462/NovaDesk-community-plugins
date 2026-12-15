import type { LocalDream, MemoryFragment, PluginConfig } from "../../../types.ts";
import { api } from "../api.ts";
import { $, formatLocalClock, formatLocalStamp, h, I18N, type StateResponse, type UploadResponse, withReloadSpin } from "../boot.ts";
import {
  applyDreaming,
  consumeDreamJustFinished,
  dreamInProgress,
  getDreamLock,
  isDreaming,
  setCachedConfig,
  setDreamLock,
} from "../dreamState.ts";
import { hideToast, showToast } from "../toast.ts";
import { journalCardHost } from "./journalHost.ts";
import {
  monthLabel,
  PAGE_SIZE,
  planJournal,
  type JournalFilter,
  type JournalPlan,
  type JournalQuery,
  type MonthGroup,
} from "./journalModel.ts";
import { readJournalPrefs, writeJournalPrefs, type JournalPrefs } from "./journalPrefs.ts";

let lastDreamSignature: string | null = null;
/** The background error already announced, so polling doesn't re-toast it. */
let shownStateError = "";

// ---- journal layout state -------------------------------------------
/** Last list the server handed us; filter changes repaint from here. */
let currentDreams: LocalDream[] = [];
let journalQuery: JournalQuery = { text: "", filter: "all" };
/** Collapse state + load window. Read once, then kept in memory so a browser
 *  with storage disabled still collapses and expands normally. */
let journalPrefs: JournalPrefs | null = null;
/** Plate nodes by dream id, reused across repaints so images never reload. */
const cardCache = new Map<string, { el: HTMLElement; sig: string }>();
let searchTimer = 0;

function prefs(): JournalPrefs {
  if (!journalPrefs) journalPrefs = readJournalPrefs();
  return journalPrefs;
}

function savePrefs(next: JournalPrefs): void {
  journalPrefs = next;
  writeJournalPrefs(next);
}

/** Everything on a plate that can change after the dream was saved. */
function cardSig(d: LocalDream): string {
  return [d.id, d.uploadState, d.uploadError || "", d.specimenUrl || ""].join("~");
}

/** Ids + states only: everything else on a card is immutable once saved. */
function dreamSignature(dreams: LocalDream[] | undefined): string {
  return (dreams || []).map(cardSig).join("|");
}

function buildDreamCard(d: LocalDream): HTMLElement {
  const stateClass = d.uploadState || "local";
  const imgTag = h("img", {
    attrs: {
      src: "api/images/" + encodeURIComponent(d.id),
      alt: "Dream " + d.id,
      loading: "lazy",
    },
  });

  // Uploaded dreams open their public specimen page; local-only ones are not links.
  const media = d.specimenUrl
    ? h(
        "a",
        {
          className: "img-link",
          dataset: { external: d.specimenUrl },
          attrs: {
            href: d.specimenUrl,
            target: "_blank",
            rel: "noopener",
          },
        },
        imgTag,
      )
    : imgTag;

  const canUpload = !d.specimenUrl && (stateClass === "local" || stateClass === "failed");

  // "approved" is the resting state of nearly every dream that made it to
  // the archive, so a plate that says so on every card carries no signal at
  // all — it just puts a stamp on the picture. The corner badge is reserved
  // for states that ask for something: not uploaded yet, in flight, failed,
  // or curated. An approved dream shows nothing and lets the image breathe.
  const showBadge = stateClass !== "approved";

  return h(
    "article",
    { className: "card" },
    h(
      "div",
      { className: "img-wrap" },
      media,
      showBadge
        ? h(
            "div",
            { className: "badge-row" },
            h("span", {
              className: `badge ${stateClass}`,
              text: stateClass.toUpperCase(),
            }),
          )
        : null,
    ),
    h(
      "div",
      { className: "card-body" },
      h("p", { className: "monologue", text: `“${d.dreamMonologue}”` }),
      h("p", { className: "trigger", text: d.triggerFragment }),
      d.uploadError
        ? h("div", {
            className: "meta",
            style: { color: "var(--danger)" },
            text: d.uploadError,
          })
        : null,
      h(
        "div",
        { className: "meta card-date" },
        h("span", { text: formatLocalStamp(d.createdAt) }),
      ),
      canUpload
        ? h(
            "div",
            { className: "card-actions", style: { marginTop: "4px" } },
            h("button", {
              className: "btn",
              text: I18N.btnUpload,
              dataset: { upload: d.id },
            }),
          )
        : null,
    ),
  );
}

export function renderDreams(dreams: LocalDream[] | undefined, force = false): void {
  const list = dreams || [];

  // Polling every 15s used to rebuild the whole grid, which restarted the
  // placeholder's scan line mid-dream. Repaint only on a real change.
  const signature = dreamSignature(list);
  if (!force && signature === lastDreamSignature) return;
  lastDreamSignature = signature;
  currentDreams = list;
  paintJournal();
}

/**
 * Repaint from `currentDreams` + the current query and collapse state.
 *
 * Every path that changes what is on screen lands here, so there is exactly
 * one place that decides whether the journal is empty — and it never decides
 * "empty" while dreams exist: a query with no hits gets its own message, and
 * an all-collapsed archive keeps its month headers on screen.
 */
function paintJournal(): void {
  const grid = $("dreamGrid");
  const empty = $("dreamEmpty");
  if (!grid || !empty) return;

  const born = consumeDreamJustFinished();
  // Keep the live placeholder node across the rebuild so its animation (and
  // its elapsed clock) survives the repaint.
  const pending = $("dreamPending");
  if (pending) pending.remove();

  const state = prefs();
  const plan = planJournal({
    dreams: currentDreams,
    query: journalQuery,
    months: state,
    limit: state.limit,
    // A dream in flight or just landed must never be born inside a closed
    // section the user cannot see.
    forceNewest: Boolean(pending) || born,
  });

  pruneCards();
  mountPlates(grid, plan, born);
  syncControls(plan);
  syncNotice(plan);
  // Mark after mounting, never before: `seen` is what decides which months
  // still count as new, so a month must be rendered once before it can age out
  // of the auto-open rule.
  rememberMonths(plan);

  // The empty hint is only for an archive that really holds nothing; a filter
  // that matches nothing has its own line above.
  empty.hidden = currentDreams.length > 0 || Boolean(pending);
}

/**
 * Record what this paint taught us: which months have now been on screen, and
 * which are open.
 *
 * Persisting the open set (not just the seen set) matters: a month that opened
 * itself because it was new would otherwise be "seen but not open" on the next
 * paint and silently collapse — once as a new month, and again on every repaint
 * after it.
 */
function rememberMonths(plan: JournalPlan): void {
  if (plan.groups.length === 0) return;
  const state = prefs();
  const seen = new Set(state.seen);
  const expanded = new Set(state.expanded ?? []);

  let grew = state.expanded === null;
  for (const group of plan.groups) {
    if (!seen.has(group.key)) {
      seen.add(group.key);
      grew = true;
    }
    if (plan.expanded.has(group.key) && !expanded.has(group.key)) {
      expanded.add(group.key);
      grew = true;
    }
  }
  if (grew) savePrefs({ ...state, seen: Array.from(seen), expanded: Array.from(expanded) });
}

/** Drop cached plates for dreams the store no longer has (the 200-dream cap). */
function pruneCards(): void {
  const live = new Set(currentDreams.map((d) => d.id));
  for (const id of cardCache.keys()) {
    if (!live.has(id)) cardCache.delete(id);
  }
}

function cardFor(d: LocalDream): HTMLElement {
  const sig = cardSig(d);
  const hit = cardCache.get(d.id);
  if (hit && hit.sig === sig) {
    // Reusing the node is what keeps a 200-plate archive from re-decoding
    // every image on a repaint — and what stops a plate from replaying its
    // entrance every 15 seconds.
    hit.el.classList.remove("born");
    return hit.el;
  }
  const el = buildDreamCard(d);
  cardCache.set(d.id, { el, sig });
  return el;
}

function mountPlates(grid: HTMLElement, plan: JournalPlan, born: boolean): void {
  if (plan.density === "flat") {
    grid.className = "grid";
    grid.replaceChildren(...plan.visible.map(cardFor));
  } else {
    // Same container, two shapes: a flat archive mounts plates straight into
    // `#dreamGrid`, a grouped one mounts one `.grid` per month inside sections.
    grid.className = "journal-groups";
    grid.replaceChildren(...plan.groups.map((group) => buildMonth(group, plan)));
  }

  const pending = $("dreamPending");
  const host = journalCardHost();
  if (pending && host) host.prepend(pending);

  if (born) {
    grid.querySelector<HTMLElement>(".card:not(.is-pending)")?.classList.add("born");
  }
}

function buildMonth(group: MonthGroup, plan: JournalPlan): HTMLElement {
  const open = plan.expanded.has(group.key);
  const label = monthLabel(group.key, document.documentElement.lang || "zh");
  const header = h(
    "button",
    {
      className: "month-toggle",
      attrs: {
        type: "button",
        "data-month-toggle": group.key,
        "aria-expanded": open ? "true" : "false",
      },
    },
    h("span", { className: "month-caret", attrs: { "aria-hidden": "true" }, text: "▾" }),
    h("span", { className: "month-name", text: label || group.key }),
    h("span", {
      className: "month-count",
      text: I18N.journalMonthCount.replace("{n}", String(group.dreams.length)),
    }),
  );

  // A collapsed month keeps its header and its count but mounts no plates:
  // the point of collapsing 200 dreams is not building 200 cards.
  const body = h(
    "div",
    { className: "grid month-grid" },
    ...(open ? group.dreams.map(cardFor) : []),
  );

  const section = h(
    "section",
    { className: "month-group", dataset: { month: group.key } },
    h("div", { className: "month-head" }, header),
    body,
  );
  if (!open) section.dataset.collapsed = "1";
  return section;
}

function monthKeys(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>("#dreamGrid [data-month-toggle]"))
    .map((btn) => btn.dataset.monthToggle || "")
    .filter(Boolean);
}

function openMonthKeys(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>("#dreamGrid [data-month-toggle]"))
    .filter((btn) => btn.getAttribute("aria-expanded") === "true")
    .map((btn) => btn.dataset.monthToggle || "")
    .filter(Boolean);
}

function toggleMonth(key: string): void {
  if (!key) return;
  // Read what is open from the DOM, not from the saved set: the first toggle
  // of a session has to start from what the user can actually see.
  const open = new Set(openMonthKeys());
  if (open.has(key)) open.delete(key);
  else open.add(key);
  savePrefs({ ...prefs(), expanded: Array.from(open) });
  paintJournal();
}

/** A new query starts at the newest results, not at whatever window was open. */
function resetWindow(): void {
  if (prefs().limit !== PAGE_SIZE) savePrefs({ ...prefs(), limit: PAGE_SIZE });
}

function syncControls(plan: JournalPlan): void {
  const controls = $("journalControls");
  const more = $<HTMLButtonElement>("journalMore");
  // Small archives keep the plain grid and get none of this — the same pixels
  // the journal had before any of it existed.
  const show = plan.density !== "flat";
  if (controls) controls.hidden = !show;
  if (!show) {
    if (more) more.hidden = true;
    return;
  }

  document.querySelectorAll<HTMLElement>("#journalFilters [data-filter]").forEach((chip) => {
    chip.classList.toggle("is-active", (chip.dataset.filter || "all") === journalQuery.filter);
  });

  const count = $("journalCount");
  if (count) {
    count.textContent = I18N.journalCount
      .replace("{shown}", String(plan.filtered.length))
      .replace("{total}", String(plan.total));
  }

  if (more) {
    more.hidden = !plan.hasMore;
    if (plan.hasMore) {
      more.textContent = I18N.journalLoadMore.replace("{n}", String(plan.remaining));
    }
  }
}

function syncNotice(plan: JournalPlan): void {
  const hint = $("journalHint");
  if (!hint) return;
  hint.replaceChildren();

  if (plan.noMatch) {
    hint.textContent = I18N.journalNoMatch;
    hint.hidden = false;
    return;
  }

  if (plan.allCollapsed) {
    // The month headers stay mounted above this line, so the page still shows
    // what exists — it just isn't open.
    hint.append(
      h("span", { text: I18N.journalAllCollapsed }),
      h("button", {
        className: "btn btn-compact",
        attrs: { type: "button", "data-expand-all": "1" },
        text: I18N.journalExpandAll,
      }),
    );
    hint.hidden = false;
    return;
  }

  hint.hidden = true;
}

export function renderFragments(frags: MemoryFragment[] | undefined): void {
  const list = $("fragList");
  const empty = $("fragEmpty");
  if (!list || !empty) return;
  if (!frags || frags.length === 0) {
    list.replaceChildren();
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  const items = frags
    .slice()
    .reverse()
    .map((f) => {
      // One row per conversation; later turns folded in are shown as ×N.
      const folded = Number(f.samples) > 1 ? ` · ×${Number(f.samples)}` : "";
      const meta = `${formatLocalClock(f.timestamp)} · ${f.agent} · ${f.model}${f.cwdHint ? " · " + f.cwdHint : ""}${folded}`;
      return h(
        "li",
        { className: "frag-item" },
        h("span", { className: "frag-meta", text: meta }),
        h("span", { text: f.summary }),
      );
    });
  list.replaceChildren(...items);
}

export async function loadState(
  onConfigLoaded: (cfg: PluginConfig, novadeskDefaults?: { imageModel?: string }) => void,
): Promise<void> {
  try {
    const data = await api<StateResponse>("api/state");
    const st = data.status;
    const cfg = data.config;
    setCachedConfig(cfg);
    onConfigLoaded(cfg, data.novadeskDefaults);

    // One entry per conversation now, so the tile reports breadth
    // (conversations) and substance (folded-in samples) separately.
    const valFragments = $("valFragments");
    if (valFragments) valFragments.textContent = `${st.sessionCount} conv · ${st.sampleCount} traces`;
    const valToday = $("valToday");
    if (valToday) valToday.textContent = `${st.todayDreamCount} / ${cfg.maxDreamsPerDay}`;
    const valUploadMode = $("valUploadMode");
    if (valUploadMode) valUploadMode.textContent = cfg.autoUploadEnabled ? "AUTO UPLOAD" : "LOCAL FIRST";

    // The button label/disabled state and the DREAMING chip all live in
    // one place; a click that already locked the button is never undone
    // by a status snapshot taken before it.
    applyDreaming(Boolean(st.synthesizing) || getDreamLock());

    // A failed synthesis keeps every gate satisfied, so say out loud that
    // the automatic retry is backing off — one toast is not enough to
    // explain a panel that looks ready but never fires.
    const retryNote = st.failureStreak
      ? I18N.retryHint.replace("{n}", String(st.failureStreak))
      : "";
    const nextHintText =
      (st.nextEligibleAt ? I18N.nextHintPrefix + formatLocalStamp(st.nextEligibleAt) : "") +
      retryNote;
    for (const hintId of ["nextHint", "nextHintStrip"]) {
      const nextHint = $(hintId);
      if (nextHint) nextHint.textContent = nextHintText;
    }
    // The narrow strip mirrors only the two signals that change as events:
    // the REM state and today's quota. Trace counts and archive mode are
    // configuration, so they stay in the full telemetry panel instead.
    const stripState = $("stripState");
    if (stripState) stripState.textContent = $("valState")?.textContent || "STANDBY";
    const stripToday = $("stripToday");
    if (stripToday) stripToday.textContent = $("valToday")?.textContent || "0 / 1";

    // Status polls every 15s; announce a given error once, not every time.
    if (st.lastError) {
      if (st.lastError !== shownStateError) {
        shownStateError = st.lastError;
        showToast(st.lastError, "error");
      }
    } else if (shownStateError) {
      shownStateError = "";
      if ($("toast")?.classList.contains("error")) hideToast();
    }

    renderDreams(data.dreams);
    renderFragments(data.fragments);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    showToast(I18N.msgStateFail + message, "error");
  }
}

export function bindJournalEvents(reloadState: () => Promise<void>): void {
  // Trigger REM sleep now. The POST does not answer until the dream is
  // finished (10–30s), so everything the user sees during that window has
  // to be set up front — and locked, so a stale poll can't unlock it.
  const triggerDream = async () => {
    if (dreamInProgress()) return;
    setDreamLock(true);
    applyDreaming(true);
    showToast(I18N.msgDreaming, "");
    try {
      await api("api/dream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      setDreamLock(false);
      showToast(I18N.msgDreamDone, "ok");
      // loadState() turns the dreaming cues off and reveals the new plate.
      await reloadState();
    } catch (err) {
      setDreamLock(false);
      // Ask the server what actually happened before crying failure: the
      // ambient scheduler may have won the race (409), or the request may
      // have died while the dream kept rendering behind it.
      await reloadState();
      if (isDreaming()) {
        showToast(I18N.msgDreamRunning, "");
      } else {
        const message = err instanceof Error ? err.message : String(err);
        showToast(I18N.msgDreamFail + message, "error");
      }
    }
  };

  for (const btnId of ["btnDreamNow", "btnDreamNowStrip"]) {
    $(btnId)?.addEventListener("click", () => void triggerDream());
  }

  for (const btnId of ["btnRefresh", "btnRefreshStrip"]) {
    $(btnId)?.addEventListener("click", () => void withReloadSpin(btnId, reloadState));
  }

  $("btnClearFragments")?.addEventListener("click", async () => {
    await api("api/fragments", { method: "DELETE" });
    showToast(I18N.msgBufferCleared, "ok");
    await reloadState();
  });

  // A grouped journal pins its month headers under the pinned app header, so
  // it needs that header's live height: the bar wraps onto two rows on narrow
  // panels and its height is not a constant.
  const header = document.querySelector("header");
  if (header) {
    const applyOffset = () => {
      document.documentElement.style.setProperty(
        "--journal-sticky-top",
        `${Math.round(header.getBoundingClientRect().height)}px`,
      );
    };
    applyOffset();
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(applyOffset).observe(header);
    }
  }

  const search = $<HTMLInputElement>("journalSearch");
  search?.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    // Typing is a burst; one repaint per pause keeps a 200-plate archive cheap.
    searchTimer = window.setTimeout(() => {
      const text = search.value;
      if (text === journalQuery.text) return;
      journalQuery = { ...journalQuery, text };
      resetWindow();
      paintJournal();
    }, 200);
  });

  $("journalFilters")?.addEventListener("click", (ev) => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const chip = target.closest<HTMLElement>("[data-filter]");
    const filter = (chip?.dataset.filter || "") as JournalFilter;
    if (!filter || filter === journalQuery.filter) return;
    journalQuery = { ...journalQuery, filter };
    resetWindow();
    paintJournal();
  });

  $("journalMore")?.addEventListener("click", () => {
    savePrefs({ ...prefs(), limit: prefs().limit + PAGE_SIZE });
    paintJournal();
  });

  $("journalHint")?.addEventListener("click", (ev) => {
    const target = ev.target;
    if (!(target instanceof Element) || !target.closest("[data-expand-all]")) return;
    savePrefs({ ...prefs(), expanded: monthKeys() });
    paintJournal();
  });

  $("dreamGrid")?.addEventListener("click", (ev) => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const head = target.closest<HTMLElement>("[data-month-toggle]");
    if (!head) return;
    toggleMonth(head.dataset.monthToggle || "");
  });

  $("dreamGrid")?.addEventListener("click", async (ev) => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const uploadBtn = target.closest<HTMLButtonElement>("[data-upload]");
    if (!uploadBtn) return;
    const id = uploadBtn.dataset.upload;
    if (!id) return;
    uploadBtn.disabled = true;
    showToast(I18N.msgUploading, "ok");
    try {
      const res = await api<UploadResponse>("api/dreams/" + encodeURIComponent(id) + "/upload", {
        method: "POST",
      });
      const code = res.dream && res.dream.specimenCode ? res.dream.specimenCode : id;
      showToast(I18N.msgUploadOk + code, "ok");
      await reloadState();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(I18N.msgUploadFail + message, "error");
      uploadBtn.disabled = false;
      await reloadState();
    }
  });
}
