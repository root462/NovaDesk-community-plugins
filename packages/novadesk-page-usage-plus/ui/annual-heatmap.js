// The calendar uses NovaDesk's day IDs. UTC arithmetic keeps their positions
// stable when the browser and the gateway use different time zones.
(() => {
  const DAY_MS = 86_400_000;
  const { dailyTokens, selectAnnualScale, tokenBandLabel } = globalThis.UsagePlusAnnualScale;
  const TEXT = {
    zh: {
      title: "年度 Token 热力图", year: "年度", yearLabel: (year) => year + " 年",
      coverage: (year, days) => year + " 年 · " + days + " 天有用量",
      summary: "已记录合计", colorScale: "每日 Token",
      includeCache: "计入缓存",
      scale: "Token 色阶", automatic: (tier) => "自动（" + tier + "）",
      standard: "常规", high: "高用量",
      zero: "汇总为 0", missing: "未读到数据", future: "未到日期",
      weekdays: ["周一", "", "周三", "", "周五", "", "周日"],
      grid: "每列一周，使用方向键查看每日 Token",
      total: "总 Token", input: "输入", output: "输出", cache: "缓存读", cacheWrite: "缓存写",
      partialCache: "部分调用未报告缓存",
      loading: (year) => "正在读取 " + year + " 年用量…",
      error: (year) => year + " 年用量读取失败",
      partial: "部分日期未能更新", retry: "重试",
    },
    en: {
      title: "Annual Token heatmap", year: "Year", yearLabel: String,
      coverage: (year, days) => year + " · " + days + (days === "1" ? " active day" : " active days"),
      summary: "Recorded total", colorScale: "Daily tokens",
      includeCache: "Include cache",
      scale: "Token color scale", automatic: (tier) => "Auto (" + tier + ")",
      standard: "Standard", high: "High usage",
      zero: "Reported as 0", missing: "No reading", future: "Future date",
      weekdays: ["Mon", "", "Wed", "", "Fri", "", "Sun"],
      grid: "One week per column. Use the arrow keys to inspect days.",
      total: "Total tokens", input: "Input", output: "Output", cache: "Cache read", cacheWrite: "Cache write",
      partialCache: "Some calls did not report cache usage",
      loading: (year) => "Reading " + year + " usage…",
      error: (year) => "Couldn't read " + year + " usage",
      partial: "Some days could not be updated", retry: "Retry",
    },
  };

  const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
  const calendarStart = (year) => Date.parse(String(year).padStart(4, "0") + "-01-01T00:00:00Z");
  const mondayIndex = (time) => (new Date(time).getUTCDay() + 6) % 7;
  const tokenKind = (tokens, thresholds) => "level-" + (1 + thresholds.filter((limit) => tokens >= limit).length);

  function buildAnnualCalendar(payload, thresholds, includeCache = false) {
    const { year, today } = payload;
    const bands = thresholds ?? selectAnnualScale(payload.days, "auto", includeCache).thresholds;
    const start = calendarStart(year);
    const dayCount = Math.round((calendarStart(year + 1) - start) / DAY_MS);
    const firstWeekday = mondayIndex(start);
    const readings = new Map(payload.days.map((entry) => [entry.date, entry]));
    const months = [];
    const days = [];
    let total = 0;
    let recorded = 0;
    let active = 0;
    let latestReading = -1;
    let latestActivity = -1;
    let currentDay = -1;

    for (let index = 0; index < dayCount; index++) {
      const time = start + index * DAY_MS;
      const date = new Date(time);
      const id = date.toISOString().slice(0, 10);
      const week = Math.floor((index + firstWeekday) / 7);
      const weekday = mondayIndex(time);
      const reading = id <= today ? readings.get(id) : undefined;
      const tokens = dailyTokens(reading, includeCache);
      const known = tokens !== null;
      const kind = id > today ? "future" : !known ? "missing" : tokens === 0 ? "zero"
        : tokenKind(tokens, bands);
      if (id === today) currentDay = index;
      if (known) {
        latestReading = index;
        recorded++;
        total += tokens;
      }
      if (tokens > 0) {
        active++;
        latestActivity = index;
      }
      if (date.getUTCDate() === 1) months.push({ date, week });
      days.push({
        date, week, weekday, tokens, kind,
        input: known ? reading.input : null,
        output: known ? reading.output : null,
        cache: validCount(reading?.cacheRead) ? reading.cacheRead : null,
        cacheWrite: validCount(reading?.cacheWrite) ? reading.cacheWrite : null,
        partialCache: validCount(reading?.cacheUnknownCalls) && reading.cacheUnknownCalls > 0,
      });
    }

    return {
      year, days, months, total, recorded, active,
      weeks: Math.ceil((dayCount + firstWeekday) / 7),
      initialIndex: currentDay >= 0 ? currentDay
        : latestActivity >= 0 ? latestActivity : latestReading >= 0 ? latestReading : dayCount - 1,
    };
  }

  function mountAnnualHeatmap(root, { initialYear, onYearChange, onRetry, locale } = {}) {
    const doc = root.ownerDocument;
    const win = doc.defaultView;
    const language = String(locale || "").toLowerCase().startsWith("zh") ? "zh" : "en";
    const t = TEXT[language];
    const localeTag = language === "zh" ? "zh-CN" : "en-US";
    const exact = new Intl.NumberFormat(localeTag);
    const decimals = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
    const dateText = new Intl.DateTimeFormat(localeTag, { month: "short", day: "numeric", weekday: "short", timeZone: "UTC" });
    const fullDate = new Intl.DateTimeFormat(localeTag, { year: "numeric", month: "long", day: "numeric", weekday: "long", timeZone: "UTC" });
    const monthText = new Intl.DateTimeFormat(localeTag, { month: "short", timeZone: "UTC" });
    const compact = (value) => {
      if (value === null) return "—";
      const scales = [[1_000_000_000, "B"], [1_000_000, "M"], [1_000, "K"]];
      const scale = scales.find(([amount]) => value >= amount * 0.99995);
      return scale ? decimals.format(value / scale[0]) + scale[1] : exact.format(value);
    };
    const make = (tag, suffix, text) => {
      const node = doc.createElement(tag);
      if (suffix) node.className = "annual-heatmap__" + suffix;
      if (text != null) node.textContent = text;
      return node;
    };

    let latestYear = Number.isInteger(initialYear) ? initialYear : new Date().getFullYear();
    let requestYear = latestYear;
    let selectionKey = "";
    let rendered;
    let calendar;
    let buttons = [];
    let focusIndex = -1;
    let pinnedIndex = -1;
    let tipIndex = -1;
    let tipMode = "";
    let layoutPending = false;
    let hadOverflow = false;
    root.classList.add("annual-heatmap");
    const header = make("div", "header");
    const heading = make("h2", "title", t.title);
    heading.id = (root.id || "annual-heatmap") + "-title";
    root.setAttribute("aria-labelledby", heading.id);
    const coverage = make("p", "coverage");
    const headingBlock = make("div", "heading");
    headingBlock.append(heading, coverage);

    const year = make("select", "year");
    year.setAttribute("aria-label", t.year);
    const scale = make("select", "scale");
    scale.setAttribute("aria-label", t.scale);
    const automatic = make("option", "");
    automatic.value = "auto";
    scale.append(automatic, ...["standard", "high"].map((tier) => {
      const option = make("option", "", t[tier]);
      option.value = tier;
      return option;
    }));
    const summary = make("p", "summary");
    const sum = make("strong", "sum", "—");
    summary.append(make("span", "", t.summary), sum, make("span", "", "Token"));
    const cacheInput = make("input", "");
    cacheInput.type = "checkbox";
    const cacheLabel = make("label", "include-cache");
    cacheLabel.append(cacheInput, make("span", "", t.includeCache));
    const controls = make("div", "controls");
    controls.append(summary, year, cacheLabel, scale);
    header.append(headingBlock, controls);

    const plot = make("div", "plot");
    plot.style.setProperty("--annual-weeks", "53");
    const rail = make("div", "rail");
    rail.setAttribute("aria-hidden", "true");
    rail.append(make("span", ""), ...t.weekdays.map((day) => make("span", "", day)));
    const scroller = make("div", "scroller");
    const grid = make("div", "grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", t.grid);
    scroller.append(grid);
    plot.append(rail, scroller);

    const footer = make("div", "footer");
    const levels = make("div", "legend");
    levels.append(make("span", "", t.colorScale));
    const statuses = make("div", "legend");
    function addLegend(parent, kind, label) {
      const item = make("span", "legend-item");
      const swatch = make("i", "swatch");
      swatch.dataset.kind = kind;
      swatch.setAttribute("aria-hidden", "true");
      const text = make("span", "", label);
      item.append(swatch, text);
      parent.append(item);
      return text;
    }
    const bands = Array.from({ length: 4 }, (_, index) => addLegend(levels, "level-" + (index + 1)));
    for (const kind of ["zero", "missing", "future"]) addLegend(statuses, kind, t[kind]);
    footer.append(levels, statuses);

    const status = make("div", "status");
    const message = make("span", "message");
    message.setAttribute("role", "status");
    const retry = make("button", "retry", t.retry);
    retry.type = "button";
    status.append(message, retry);
    status.hidden = true;
    const tip = make("div", "tip");
    tip.hidden = true;
    tip.id = (root.id || "annual-heatmap") + "-tip";
    tip.setAttribute("role", "tooltip");
    root.append(header, plot, footer, status, tip);

    const narrow = win.matchMedia("(max-width: 660px)");
    function placeScaleControl() {
      const container = narrow.matches ? footer : controls;
      if (scale.parentNode === container) return;
      const focused = doc.activeElement === scale;
      container.append(scale);
      if (focused) scale.focus({ preventScroll: true });
    }
    narrow.addEventListener("change", placeScaleControl);
    placeScaleControl();

    function syncScale(readings) {
      const auto = selectAnnualScale(readings, "auto", cacheInput.checked);
      const label = t.automatic(t[auto.tier]);
      if (automatic.textContent !== label) automatic.textContent = label;
      const { thresholds } = scale.value === "auto" ? auto : selectAnnualScale(readings, scale.value, cacheInput.checked);
      bands.forEach((band, index) => {
        const next = tokenBandLabel(thresholds, index, localeTag);
        if (band.textContent !== next) band.textContent = next;
      });
      return thresholds;
    }

    function syncYearSelect() {
      const upper = Math.max(requestYear, latestYear);
      const ids = Array.from({ length: Math.min(upper, 5) }, (_, i) => upper - i);
      if (!ids.includes(requestYear)) ids.push(requestYear);
      const key = ids.join(",");
      if (selectionKey !== key) {
        year.replaceChildren(...ids.map((id) => {
          const option = make("option", "", t.yearLabel(id));
          option.value = String(id);
          return option;
        }));
        selectionKey = key;
      }
      if (year.value !== String(requestYear)) year.value = String(requestYear);
    }

    function paintStatus(text, retryable, failed) {
      if (message.textContent !== text) message.textContent = text;
      retry.hidden = !retryable;
      status.hidden = !text;
      status.toggleAttribute("data-error", failed);
    }

    function applyReading(button, day) {
      button.dataset.kind = day.kind;
      const label = day.tokens === null ? t[day.kind] : t.total + " " + exact.format(day.tokens);
      button.setAttribute("aria-label", fullDate.format(day.date) + " · " + label);
    }

    function drawYear() {
      const items = doc.createDocumentFragment();
      plot.style.setProperty("--annual-weeks", calendar.weeks);
      for (const { date, week } of calendar.months) {
        const label = make("span", "month", monthText.format(date));
        label.setAttribute("aria-hidden", "true");
        label.style.gridColumn = String(week + 1);
        items.append(label);
      }
      focusIndex = calendar.initialIndex;
      buttons = calendar.days.map((day, index) => {
        const button = make("button", "day");
        button.type = "button";
        button.dataset.index = index;
        button.style.gridColumn = String(day.week + 1);
        button.style.gridRow = String(day.weekday + 2);
        button.tabIndex = index === focusIndex ? 0 : -1;
        button.setAttribute("aria-pressed", "false");
        applyReading(button, day);
        items.append(button);
        return button;
      });
      grid.replaceChildren(items);
      layoutPending = true;
      reconcileLayout();
    }

    function paintCalendar(payload) {
      const previous = calendar;
      calendar = buildAnnualCalendar(payload, syncScale(payload.days), cacheInput.checked);
      coverage.textContent = t.coverage(calendar.year, exact.format(calendar.active));
      sum.textContent = calendar.recorded ? compact(calendar.total) : "—";
      sum.title = calendar.recorded ? exact.format(calendar.total) : "";
      if (previous?.year !== calendar.year) {
        hideTip();
        pinnedIndex = -1;
        drawYear();
        return;
      }
      calendar.days.forEach((day, index) => {
        const prior = previous.days[index];
        if (day.kind !== prior.kind || day.tokens !== prior.tokens) applyReading(buttons[index], day);
      });
      if (tipIndex >= 0) showTip(tipIndex, tipMode);
    }

    function isInView(button) {
      if (!button || !scroller.clientWidth) return false;
      const bounds = scroller.getBoundingClientRect();
      const tile = button.getBoundingClientRect();
      return tile.width > 0 && tile.left >= bounds.left - 1 && tile.right <= bounds.right + 1;
    }

    function alignView(button, initial) {
      const bounds = scroller.getBoundingClientRect();
      const tile = button.getBoundingClientRect();
      if (initial) scroller.scrollLeft += tile.left - bounds.left - bounds.width * .7;
      else if (tile.left < bounds.left) scroller.scrollLeft += tile.left - bounds.left - 2;
      else if (tile.right > bounds.right) scroller.scrollLeft += tile.right - bounds.right + 2;
    }

    function reconcileLayout() {
      if (!calendar || !scroller.clientWidth) return;
      const overflows = scroller.scrollWidth - scroller.clientWidth > 1;
      if (overflows && (layoutPending || !hadOverflow)) alignView(buttons[focusIndex], true);
      layoutPending = false;
      hadOverflow = overflows;
      if (tipIndex >= 0) {
        if (isInView(buttons[tipIndex])) placeTip(buttons[tipIndex]);
        else hideTip();
      }
    }

    function placeTip(button) {
      const frame = root.getBoundingClientRect();
      const visual = plot.getBoundingClientRect();
      const anchor = button.getBoundingClientRect();
      const right = anchor.right - frame.left + 8;
      const left = anchor.left - frame.left - tip.offsetWidth - 8;
      const lastX = frame.width - tip.offsetWidth - 8;
      const side = right <= lastX ? right : left >= 8 ? left : null;
      const centered = anchor.left - frame.left + (anchor.width - tip.offsetWidth) / 2;
      const x = side ?? Math.max(8, Math.min(lastX, centered));
      const minY = visual.top - frame.top;
      const maxY = visual.bottom - frame.top - tip.offsetHeight - 2;
      const preferred = side === null ? anchor.bottom - frame.top + 8
        : anchor.top - frame.top + (anchor.height - tip.offsetHeight) / 2;
      tip.style.left = x + "px";
      tip.style.top = Math.max(minY, Math.min(preferred, maxY)) + "px";
    }

    function hideTip() {
      buttons[tipIndex]?.removeAttribute("aria-describedby");
      tipIndex = -1;
      tipMode = "";
      tip.hidden = true;
    }

    function showTip(index, mode) {
      const button = buttons[index];
      if (!isInView(button)) {
        hideTip();
        return;
      }
      const day = calendar.days[index];
      const title = make("p", "tip-date", dateText.format(day.date));
      if (day.tokens === null) tip.replaceChildren(title, make("p", "tip-note", t[day.kind]));
      else {
        const total = make("p", "tip-total");
        const value = make("strong", "", compact(day.tokens));
        value.title = exact.format(day.tokens);
        total.append(value, make("span", "", "Token"));
        const metrics = make("dl", "tip-metrics");
        const keys = ["input", "output", "cache"];
        if (day.cacheWrite > 0) keys.push("cacheWrite");
        for (const key of keys) {
          const pair = make("div", "");
          const amount = make("dd", "", compact(day[key]));
          if (day[key] === null) amount.setAttribute("aria-label", t.missing);
          else amount.title = exact.format(day[key]);
          pair.append(make("dt", "", t[key]), amount);
          metrics.append(pair);
        }
        tip.replaceChildren(title, total, metrics);
        if (day.partialCache) tip.append(make("p", "tip-note", t.partialCache));
      }
      buttons[tipIndex]?.removeAttribute("aria-describedby");
      tipIndex = index;
      tipMode = mode;
      button.setAttribute("aria-describedby", tip.id);
      tip.hidden = false;
      placeTip(button);
    }

    function restoreTip() {
      if (pinnedIndex >= 0 && isInView(buttons[pinnedIndex])) showTip(pinnedIndex, "pinned");
      else if (buttons[focusIndex] === doc.activeElement && doc.activeElement.matches(":focus-visible") && isInView(doc.activeElement)) {
        showTip(focusIndex, "focus");
      } else hideTip();
    }

    function setFocus(index) {
      if (focusIndex === index) return;
      if (buttons[focusIndex]) buttons[focusIndex].tabIndex = -1;
      focusIndex = index;
      buttons[index].tabIndex = 0;
    }

    function dismissTip() {
      buttons[pinnedIndex]?.setAttribute("aria-pressed", "false");
      pinnedIndex = -1;
      hideTip();
    }

    const dayIndex = (event) => Number(event.target.closest("button[data-index]")?.dataset.index);
    grid.addEventListener("pointerover", (event) => {
      const index = dayIndex(event);
      if (event.pointerType !== "touch" && Number.isInteger(index) && index !== tipIndex) showTip(index, "hover");
    });
    grid.addEventListener("pointerleave", restoreTip);
    grid.addEventListener("focusin", (event) => {
      const index = dayIndex(event);
      if (!Number.isInteger(index)) return;
      setFocus(index);
      showTip(index, "focus");
    });
    grid.addEventListener("focusout", (event) => {
      if (!grid.contains(event.relatedTarget)) {
        if (pinnedIndex >= 0 && isInView(buttons[pinnedIndex])) showTip(pinnedIndex, "pinned");
        else hideTip();
      }
    });
    grid.addEventListener("click", (event) => {
      const index = dayIndex(event);
      if (!Number.isInteger(index)) return;
      setFocus(index);
      const closed = index === pinnedIndex;
      dismissTip();
      if (closed) return;
      pinnedIndex = index;
      buttons[index].setAttribute("aria-pressed", "true");
      showTip(index, "pinned");
    });
    grid.addEventListener("keydown", (event) => {
      const index = dayIndex(event);
      if (!Number.isInteger(index)) return;
      const last = buttons.length - 1;
      const weekday = calendar.days[index].weekday;
      const offsets = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
      let next;
      if (Object.hasOwn(offsets, event.key)) next = index + offsets[event.key];
      else if (event.key === "Home") next = event.ctrlKey ? 0 : index - weekday;
      else if (event.key === "End") next = event.ctrlKey ? last : index + 6 - weekday;
      else return;
      event.preventDefault();
      next = Math.max(0, Math.min(last, next));
      if (next === index) return;
      alignView(buttons[next], false);
      buttons[next].focus({ preventScroll: true });
    });
    scroller.addEventListener("scroll", () => {
      if (tipMode === "hover" || tipIndex < 0 || !isInView(buttons[tipIndex])) restoreTip();
      else placeTip(buttons[tipIndex]);
    }, { passive: true });
    doc.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || tip.hidden) return;
      dismissTip();
    });
    doc.addEventListener("pointerdown", (event) => {
      const target = event.target;
      if (!tip.hidden && !grid.contains(target) && !scale.contains(target) && !controls.contains(target)) dismissTip();
    });
    year.addEventListener("change", () => onYearChange?.(Number(year.value)));
    function repaintOptions() {
      if (rendered) paintCalendar(rendered);
      else syncScale([]);
    }
    scale.addEventListener("change", repaintOptions);
    cacheInput.addEventListener("change", repaintOptions);
    retry.addEventListener("click", () => onRetry?.(requestYear));

    if (win.ResizeObserver) new win.ResizeObserver(reconcileLayout).observe(scroller);
    win.addEventListener("resize", reconcileLayout);
    syncYearSelect();
    syncScale([]);

    return {
      update({ year: targetYear, loading = false, payload, error = false }) {
        requestYear = targetYear ?? payload?.year ?? requestYear;
        if (!loading && payload && payload.year === requestYear) {
          const hostYear = Number(payload.today.slice(0, 4));
          if (hostYear > 0) latestYear = hostYear;
          if (rendered !== payload) {
            paintCalendar(payload);
            rendered = payload;
          }
        }
        syncYearSelect();
        plot.setAttribute("aria-busy", String(loading));
        const partial = payload?.year === requestYear && payload.complete === false;
        const text = loading ? t.loading(requestYear) : error ? t.error(requestYear) : partial ? t.partial : "";
        paintStatus(text, !loading && (error || partial), !loading && error);
      },
    };
  }

  globalThis.UsagePlusAnnualHeatmap = { mountAnnualHeatmap, buildAnnualCalendar };
})();
