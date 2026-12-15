// 真界面的接线：先画用量汇总，再补类目计数和当前页签的明细。
// 带路页传入初始主题，宿主通过消息同步之后的主题变化。
(() => {
  const V = globalThis.UsagePlusView;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  const state = {
    page: params.get("page") === "balances" ? "balances" : "usage",
    period: V.PERIODS.includes(params.get("period")) ? params.get("period") : "today",
    tab: V.TABS.includes(params.get("tab")) ? params.get("tab") : "models",
    trendMetric: "calls",
    shareMetric: "tokens",
    data: null,
    open: new Set(), // 账号页里展开了哪些账号/key
  };
  const sections = new Map(V.PERIODS.map((period) => [period, new Map()]));
  const balanceParts = { main: {}, search: {} };
  const detailTabs = new Set(["search", "mcp", "image"]);
  const pageScroll = new Map();
  const kindButtons = new Map();
  let navigation = null;
  let switchError = "";
  let lastUsagePaint = {};
  let lastBalancePaint = [];
  const trend = { series: null, period: "", metric: "", points: [], active: null, pinned: null };
  const annual = { year: new Date().getFullYear(), years: new Map(), near: false, recheck: false };
  const ANNUAL_PRELOAD_PX = 120;
  const REFRESH_MS = 60_000;
  const lang = params.get("lang") || "zh";
  const charts = globalThis.UsagePlusCharts.mount(lang);
  const balanceTrend = globalThis.UsagePlusBalanceTrend.mount($("balanceTrend"), {
    lang,
    load: (id, signal) => fetchJSON(
      `./api/balances/trend?${new URLSearchParams({ id })}`,
      { Authorization: `Bearer ${readMeta("balance-token") || ""}` },
      signal,
    ),
  });
  const themeProperties = {
    bg: "color", card: "color", fg: "color", muted: "color", line: "color",
    accent: "color", "accent-soft": "color", "accent-fg": "color", red: "color",
    font: "font-family", code: "font-family",
  };

  function applyTheme(mode, tokens) {
    const root = document.documentElement;
    if (mode === "dark" || mode === "light") {
      root.style.colorScheme = mode;
      root.dataset.theme = mode;
    }
    for (const [key, property] of Object.entries(themeProperties)) {
      const value = tokens?.[key];
      const name = "--novadesk-" + key;
      if (typeof value === "string" && value.length <= 200 && CSS.supports(property, value)) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
    balanceTrend.redraw();
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (window.parent === window || event.source !== window.parent || message?.novadesk !== 1 || message.event !== "theme") return;
    const { dark, tokens } = message.data || {};
    if (typeof dark === "boolean" && tokens && typeof tokens === "object") applyTheme(dark ? "dark" : "light", tokens);
  });

  function words() {
    const t = V.text(lang);
    document.title = t.title;
    document.documentElement.lang = String(lang).toLowerCase().startsWith("zh") ? "zh" : "en";
    document.querySelectorAll("[data-t]").forEach((el) => {
      const key = el.dataset.t;
      if (t[key]) el.textContent = t[key];
    });
    document.querySelectorAll("[data-t-label]").forEach((el) => {
      el.setAttribute("aria-label", t[el.dataset.tLabel]);
    });
    $("refresh").title = t.refresh;
  }

  function readMeta(name) {
    return document.querySelector(`meta[name="usage-plus-${name}"]`)?.content || "";
  }

  function paintHeaderTime(value, label) {
    const at = new Date(value ?? "");
    const foot = $("foot");
    const dateTime = Number.isFinite(at.getTime()) ? at.toISOString() : "";
    if (foot.dataset.updated === dateTime) return;
    foot.dataset.updated = dateTime;
    if (!dateTime) {
      foot.textContent = V.text(lang).notUpdated;
      return;
    }
    const two = (n) => String(n).padStart(2, "0");
    const clock = `${two(at.getMonth() + 1)}/${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
    const time = el("time", "", clock);
    time.dateTime = dateTime;
    time.title = at.toLocaleString(document.documentElement.lang);
    foot.replaceChildren(`${label} `, time);
  }

  function setupHeader() {
    const version = readMeta("version");
    if (version) {
      $("version").textContent = `v${version}`;
      $("version").hidden = false;
    }
    const repository = readMeta("repository");
    if (!repository) return;
    const link = $("repoLink");
    link.href = repository;
    link.hidden = false;
    const address = $("repoAddress");
    address.value = repository;
    address.setAttribute("aria-label", V.text(lang).repoAddress);
    if (window.top === window) return;

    link.addEventListener("click", async (event) => {
      event.preventDefault();
      // The desktop sandbox blocks popups. The local service can open its
      // fixed repository URL while leaving the plugin page in place.
      const direct = location.pathname === "/" && ["127.0.0.1", "localhost"].includes(location.hostname);
      const token = readMeta("balance-token");
      if (direct && token) {
        try {
          const response = await fetch("./api/repository", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
          if (response.ok) {
            address.hidden = true;
            return;
          }
        } catch {
          // Leave the address available to copy if the native opener fails.
        }
      }
      address.hidden = false;
      address.focus();
      address.select();
    });
    address.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      address.hidden = true;
      link.focus();
    });
  }

  function el(tag, cls, txt) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  function paintTiles() {
    const box = $("tiles");
    box.replaceChildren(...V.tiles(state.data, lang).map((tile) => {
      const isTiming = tile.key === "timing";
      const d = el("div", "tile");
      d.dataset.metric = tile.key;
      const value = el("div", "v");
      if (tile.parts?.length) {
        for (const { amount, unit } of tile.parts) value.append(amount, el("small", "", unit));
      } else {
        value.textContent = tile.value;
      }
      if (tile.value !== "—") value.title = tile.value;
      const valueRow = el("div", "tile-value");
      valueRow.append(value);
      if (tile.comparison) {
        const { label, value: change, direction, dates } = tile.comparison;
        const comparison = el("span", "tile-comparison");
        const percentage = el("strong", "", change);
        if (direction) percentage.dataset.direction = direction;
        comparison.append(el("span", "tile-comparison-label", label), " ", percentage);
        comparison.title = [`${label} ${change}`, dates].filter(Boolean).join(" · ");
        valueRow.append(comparison);
      }
      const summary = el("div", "s", tile.sub);
      if (tile.readings) {
        summary.classList.add(isTiming ? "speed-summary" : "call-results");
        for (const reading of tile.readings) {
          const item = el("span", isTiming ? "speed-reading" : reading.failed ? "failed" : "");
          if (reading.shortLabel) {
            const short = el("span", "speed-label-short", reading.shortLabel + " ");
            short.setAttribute("aria-hidden", "true");
            item.append(el("span", "speed-label", reading.label + " "), short);
          } else {
            item.append(reading.label + " ");
          }
          item.append(el("strong", "", reading.value));
          summary.append(item);
        }
        if (tile.unit) {
          summary.append(el("span", "", tile.unit));
          summary.title = tile.readings.map(({ label, value }) => `${label} ${value} ${tile.unit}`).join(" · ");
        }
      }
      if (tile.note) d.title = tile.note;
      d.append(el("div", "k", tile.label), valueRow, summary);
      return d;
    }));
  }

  function paintKinds() {
    const box = $("kinds");
    const [search, mcp, image] = V.kinds(state.data, lang);
    for (const kind of [search, image, mcp]) {
      let button = kindButtons.get(kind.key);
      if (!button) {
        button = el("button", "kind");
        button.type = "button";
        button.dataset.tab = kind.key;
        button.append(el("div", "k", kind.label), el("div", "v"));
        kindButtons.set(kind.key, button);
        box.append(button);
      }
      button.classList.toggle("on", state.tab === kind.key);
      if (button.lastChild.textContent !== kind.value) button.lastChild.textContent = kind.value;
      if (button.title !== kind.sub) button.title = kind.sub;
    }
  }

  function paintChart() {
    const series = state.data?.series;
    const metric = state.trendMetric;
    if (trend.series === series && trend.period === state.period && trend.metric === metric) return;

    const t = V.text(lang);
    const bucket = state.data?.bucket;
    const label = bucket ? (bucket === "hour" ? t.byHour : t.byDay) : "";
    const { bars, labels, start, ceiling, ticks } = V.bars(state.data, lang, metric);
    const unknown = metric === "tokens" && bars.length && bars.every((point) => point.value === null);
    $("trendMeta").textContent = unknown ? t.trendTokensUnknown : [label, start].filter(Boolean).join(" · ");
    $("trendMetrics").querySelectorAll("button").forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.metric === metric)));
    const box = $("bars");
    const axis = $("axis");
    const focused = box.contains(document.activeElement);
    const previous = box.querySelector('[tabindex="0"]');
    const samePeriod = trend.period === state.period;
    const sameBuckets = samePeriod && trend.series === series;
    const tabIndex = samePeriod && previous ? Math.min(Number(previous.dataset.index), bars.length - 1) : 0;
    const pinned = samePeriod && trend.pinned ? Number(trend.pinned.dataset.index) : -1;

    hideChartTip();
    trend.series = series;
    trend.period = state.period;
    trend.metric = metric;
    trend.points = bars;
    const buttons = bars.map((point, index) => {
      const variant = point.value === null ? " missing" : point.value === 0 ? " zero" : point.h === 1 ? " peak" : "";
      const button = sameBuckets ? box.children[index] : el("button");
      button.className = "chart-bar" + variant;
      button.type = "button";
      button.tabIndex = index === tabIndex ? 0 : -1;
      button.dataset.index = String(index);
      button.style.setProperty("--bar-height", Math.max(2, Math.round((point.value ?? 0) * 100 / ceiling)) + "%");
      button.setAttribute("aria-label", point.title);
      return button;
    });
    $("trendTicks").replaceChildren(...ticks.map((label) => el("span", "", label)));
    if (!sameBuckets) {
      box.replaceChildren(...buttons);
      axis.replaceChildren(...labels.map((item, i) => el("span", "", !item ? "" :
        bucket === "hour" && /^\d{2}$/.test(item) ? `${item}:00` : bars[i].axisTick)));
    }
    if (focused && samePeriod && buttons[tabIndex]) {
      buttons[tabIndex].focus({ preventScroll: true });
      showChartTip(buttons[tabIndex]);
    }
    if (box.children[pinned]) {
      trend.pinned = box.children[pinned];
      showChartTip(trend.pinned);
    }
  }

  function placeChartTip() {
    if (!trend.active) return;
    const tip = $("chartTip");
    const frame = $("chartBox").getBoundingClientRect();
    const bar = trend.active.getBoundingClientRect();
    const { width, height } = tip.getBoundingClientRect();
    const left = bar.left - frame.left + (bar.width - width) / 2;
    const bound = (position, max) => Math.max(8, Math.min(position, max));
    tip.style.setProperty("--tip-left", `${bound(left, frame.width - width - 8)}px`);
    tip.style.setProperty("--tip-top", `${Math.max(8, bar.top - frame.top)}px`);
  }

  function showChartTip(button) {
    const point = trend.points[Number(button?.dataset.index)];
    if (!point || trend.active === button) return;
    const tip = $("chartTip");
    const grids = el("div", "chart-tip-grid");
    for (const [rows, className] of [[point.details, ""], [point.tokens, " chart-tip-tokens"]]) {
      const terms = el("dl", `chart-tip-metrics${className}`);
      for (const { label, value } of rows) {
        const pair = el("div");
        pair.append(el("dt", "", label), el("dd", "", value));
        terms.append(pair);
      }
      grids.append(terms);
    }
    tip.replaceChildren(el("div", "chart-tip-title", point.period), grids);
    if (point.note) tip.append(el("p", "chart-tip-note", point.note));
    trend.active?.classList.remove("is-active");
    trend.active = button;
    button.classList.add("is-active");
    tip.hidden = false;
    placeChartTip();
  }

  function hideChartTip() {
    trend.active?.classList.remove("is-active");
    trend.active = null;
    trend.pinned = null;
    $("chartTip").hidden = true;
  }

  function bindChart() {
    const box = $("bars");
    $("trendMetrics").addEventListener("click", (e) => {
      const metric = e.target.closest("button")?.dataset.metric;
      if ((metric !== "calls" && metric !== "tokens") || metric === state.trendMetric) return;
      state.trendMetric = metric;
      paintChart();
    });
    const barOf = (e) => e.target.closest(".chart-bar");
    box.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      if (e.pointerType === "mouse") trend.pinned = null;
      showChartTip(barOf(e));
    });
    $("chartBox").addEventListener("pointerleave", () => {
      if (!trend.pinned && !trend.active?.matches(":focus-visible")) hideChartTip();
    });
    box.addEventListener("pointerup", (e) => {
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
      const button = barOf(e);
      if (!button) return;
      if (trend.pinned === button) return hideChartTip();
      trend.pinned = button;
      showChartTip(button);
    });
    box.addEventListener("click", (e) => {
      if (e.detail === 0) showChartTip(barOf(e));
    });
    box.addEventListener("focusin", (e) => {
      const button = barOf(e);
      if (!button) return;
      const previous = box.querySelector('[tabindex="0"]');
      if (previous) previous.tabIndex = -1;
      button.tabIndex = 0;
      if (trend.pinned !== button) trend.pinned = null;
      showChartTip(button);
    });
    box.addEventListener("focusout", (e) => {
      if (!trend.pinned && !box.contains(e.relatedTarget)) hideChartTip();
    });
    box.addEventListener("keydown", (e) => {
      const button = barOf(e);
      if (!button) return;
      const index = Number(button.dataset.index);
      const last = box.children.length - 1;
      let next;
      switch (e.key) {
        case "ArrowLeft": next = Math.max(0, index - 1); break;
        case "ArrowRight": next = Math.min(last, index + 1); break;
        case "Home": next = 0; break;
        case "End": next = last; break;
        default: return;
      }
      e.preventDefault();
      box.children[next].focus({ preventScroll: true });
      showChartTip(box.children[next]);
    });
    document.addEventListener("pointerdown", (e) => {
      if (trend.active && !$("chartBox").contains(e.target)) hideChartTip();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && trend.active) hideChartTip();
    });
    window.addEventListener("resize", placeChartTip);
  }

  // 搜索页的附加块：Tavily 额度 + 搜索趋势迷你柱
  function searchExtras() {
    const t = V.text(lang);
    const box = el("div", "extras");

    const quotas = V.quotas(state.data, lang);
    if (quotas.length) {
      const card = el("section", "card");
      card.append(el("h3", "", t.quota));
      for (const q of quotas) {
        const row = el("div", "quota-row" + (q.bad ? " bad" : ""));
        row.append(el("span", "k mono", q.key), el("span", "v", q.text));
        if (q.plan) row.append(el("span", "s", q.plan + (q.stale ? " · 缓存" : "")));
        const bar = el("span", "bar");
        const fill = el("i");
        fill.style.width = Math.max(1, Math.round(q.share * 100)) + "%";
        bar.append(fill);
        row.append(bar);
        if (!q.known && q.err) row.title = q.err;
        card.append(row);
      }
      box.append(card);
    }

    const { bars, labels, bucket } = V.searchBars(state.data);
    if (bars.length) {
      const card = el("section", "card");
      card.append(el("h3", "", `${t.searchTrend} · ${bucket === "hour" ? t.byHour : t.byDay}`));
      const strip = el("div", "bars mini");
      strip.append(
        ...bars.map((b) => {
          const i = el("i");
          i.style.height = Math.max(2, Math.round(b.h * 100)) + "%";
          i.title = b.title;
          return i;
        }),
      );
      const axis = el("div", "axis mini");
      axis.append(...labels.map((l) => el("span", "", l)));
      card.append(strip, axis);
      box.append(card);
    }
    return box;
  }

  function paintShares() {
    $("shareMetrics").querySelectorAll("button").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.metric === state.shareMetric)));
    charts.share(state.data, state.shareMetric);
  }

  $("shareMetrics").addEventListener("click", (e) => {
    const metric = e.target.closest("button")?.dataset.metric;
    if (!metric || metric === state.shareMetric) return;
    state.shareMetric = metric;
    paintShares();
    if (!detailTabs.has(state.tab)) paintTable();
  });

  function paintTable() {
    charts.dismiss();
    const panel = $("panel");
    const section = detailTabs.has(state.tab) ? state.tab : "overview";
    const current = slot(state.period, section);
    if (!current.data && !current.error) {
      panel.replaceChildren(el("p", "empty", V.text(lang).loading));
      return;
    }
    const spec = V.table(state.data, state.tab, lang, state.open, state.shareMetric);
    let extras;
    if (state.tab === "search") extras = searchExtras();
    if (state.tab === "image" && spec.rows.length) extras = charts.images(state.data);
    if (!spec.rows.length) {
      panel.replaceChildren(...(extras ? [extras] : []), el("p", "empty", spec.empty));
      return;
    }
    const table = el("table");
    const thead = el("thead");
    const hr = el("tr");
    for (const c of spec.columns) {
      const th = el("th", c.num ? "num" : "", c.label);
      if (c.share) th.classList.add("with-share");
      hr.append(th);
    }
    thead.append(hr);
    const tbody = el("tbody");
    for (const row of spec.rows) {
      if (row.group) {
        const tr = el("tr", "group" + (row.muted ? " muted" : ""));
        const td = el("td", "", row.groupShare ? `${row.group} · ${row.groupShare}` : row.group);
        td.colSpan = spec.columns.length;
        tr.append(td);
        tbody.append(tr);
        continue;
      }
      const tr = el("tr");
      if (row.depth) tr.classList.add("depth1");
      if (row.muted) tr.classList.add("muted");
      if (row.expandable) {
        tr.classList.add("expandable", row.open ? "open" : "closed");
        tr.dataset.key = row.key;
        tr.tabIndex = 0;
        tr.setAttribute("aria-expanded", String(row.open));
        tr.title = row.open ? V.text(lang).collapse : V.text(lang).expand;
      }
      for (const cell of row.cells || []) {
        const td = el("td", cell.num ? "num" : "");
        if (cell.primary) td.classList.add("primary");
        if (cell.muted) td.classList.add("muted");
        if (cell.bad) td.classList.add("bad");
        if (cell.share) td.classList.add("with-share");
        if (cell.successRate) td.classList.add("success-rate");
        const main = el("span", cell.mono ? "mono" : "", cell.text);
        td.append(main);
        if (cell.sub) td.append(el("span", "sub", cell.sub));
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    const scroll = el("div", "detail-scroll");
    scroll.append(table);
    panel.replaceChildren(...(extras ? [extras] : []), scroll);
  }

  function paintFoot() {
    const d = state.data;
    paintHeaderTime(d?.ok ? d.generatedAt : null, V.text(lang).dataUpdated);
    const warn = $("warn");
    const list = Array.isArray(d?.warnings) ? d.warnings.filter(Boolean) : [];
    warn.hidden = list.length === 0;
    const message = list.join(" · ");
    if (warn.textContent !== message) warn.textContent = message;
  }

  function paintUsageSelection() {
    $("periods").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.period === state.period)));
    $("tabs").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === state.tab)));
  }

  function slot(period, section) {
    const current = sections.get(period);
    if (!current.has(section)) current.set(section, {});
    return current.get(section);
  }

  function paintBusy() {
    const { page, period, tab } = state;
    const pending = page === "balances"
      ? balanceParts.main.pending || balanceParts.search.pending
      : slot(period, "overview").pending || (detailTabs.has(tab) && slot(period, tab).pending) ||
        (tab === "search" && slot(period, "tavily").pending);
    $("refresh").classList.toggle("spin", Boolean(navigation || pending));
    const status = $("switchStatus");
    const words = V.text(lang);
    const message = switchError ? words.switchFailed : navigation ? words.switching : "";
    if (status.textContent !== message) status.textContent = message;
    status.title = switchError;
    status.toggleAttribute("data-error", Boolean(switchError));
  }

  function renderUsage() {
    const { period, tab } = state;
    const overview = slot(period, "overview");
    const timing = slot(period, "timing").data?.timing;
    const comparison = slot(period, "comparison").data?.comparison;
    const counts = slot(period, "counts").data?.counts;
    const search = slot(period, "search");
    const mcp = slot(period, "mcp");
    const image = slot(period, "image");
    const tavily = slot(period, "tavily");
    const detail = detailTabs.has(tab) ? slot(period, tab) : null;
    const visible = [overview, detail, tab === "search" ? tavily : null].filter(Boolean);
    const table = detail || overview;
    const quota = tab === "search" ? tavily.data : undefined;
    state.data = {
      ...overview.data,
      period,
      timing,
      comparison,
      counts: {
        search: search.data?.counts.search ?? counts?.search,
        mcp: mcp.data?.counts.mcp ?? counts?.mcp,
        image: image.data?.counts.image,
      },
      search: { ...search.data?.search, tavily: tavily.data?.tavily },
      mcp: mcp.data?.mcp,
      image: image.data?.image,
      warnings: visible.flatMap((part) => [part.error, ...(part.data?.warnings || [])]).filter(Boolean),
    };
    const newPeriod = lastUsagePaint.period !== period;
    const newTab = lastUsagePaint.tab !== tab;
    if (newPeriod || newTab) paintUsageSelection();
    const newOverview = newPeriod || lastUsagePaint.overview !== overview.data || lastUsagePaint.overviewError !== overview.error;
    if (newOverview || lastUsagePaint.timing !== timing || lastUsagePaint.comparison !== comparison) paintTiles();
    if (newOverview) {
      paintChart();
      paintShares();
    }
    paintKinds();
    if (newPeriod || newTab || lastUsagePaint.table !== table.data || lastUsagePaint.quota !== quota ||
        lastUsagePaint.tableError !== Boolean(table.error && !table.data)) paintTable();
    paintFoot();
    lastUsagePaint = {
      period, tab, overview: overview.data, overviewError: overview.error, timing, comparison, table: table.data, quota,
      tableError: Boolean(table.error && !table.data),
    };
  }

  function render() {
    if (state.page === "usage") renderUsage();
    else paintBalances();
    paintBusy();
  }

  function pull(period, section, { refresh = false, reuse = false } = {}) {
    const part = slot(period, section);
    if (part.pending) return part.pending;
    if (reuse && !refresh && !part.error && part.data && Date.now() - part.at < REFRESH_MS) return part.data;
    const query = new URLSearchParams({ period, section });
    if (refresh) query.set("refresh", "1");
    part.error = "";
    part.pending = fetchJSON(`./api/data?${query}`)
      .then((data) => {
        if ((section === "overview" && data.ok === false) || (detailTabs.has(section) && data.counts?.[section] === null)) {
          throw new Error(data.warnings?.join(" · ") || V.text(lang).failedLoad);
        }
        part.data = data;
        part.at = Date.now();
      })
      .catch((err) => {
        part.error = `${V.text(lang).failedLoad}：${err?.message || err}`;
      })
      .finally(() => {
        part.pending = null;
        if (state.page === "usage" && period === state.period) render();
      });
    paintBusy();
    return part.pending;
  }

  function loadTab(period, options) {
    if (detailTabs.has(state.tab)) pull(period, state.tab, options);
    if (state.tab === "search") pull(period, "tavily", options);
  }

  function loadBackground(period, options) {
    if (state.page !== "usage" || period !== state.period || document.hidden) return;
    if (slot(period, "overview").data?.since) pull(period, "comparison", options);
    pull(period, "timing", options);
    pull(period, "counts", options);
    if (state.tab !== "image") pull(period, "image", options);
  }

  async function loadUsage(options = {}) {
    const { period } = state;
    await pull(period, "overview", options);
    if (state.page !== "usage" || period !== state.period) return;
    observeAnnualHeatmap();
    loadTab(period, options);
    // 交还浏览器后再查类目卡的计数，不与首屏汇总争抢网关。
    setTimeout(() => loadBackground(period, options), 0);
  }

  async function fetchJSON(path, headers, signal) {
    const res = await fetch(path, { cache: "no-store", headers, signal });
    const data = await res.json();
    if (!res.ok || data?.error || !data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error(data?.error || String(res.status));
    }
    return data;
  }

  function paintAnnualHeatmap() {
    const { year, years, view } = annual;
    const part = years.get(year);
    view.update({
      year,
      loading: Boolean(part?.pending),
      payload: part?.pending ? undefined : part?.payload,
      error: part?.error,
    });
  }

  function pullAnnualHeatmap(year, refresh = false) {
    annual.year = year;
    const part = annual.years.get(year) || {};
    annual.years.set(year, part);
    if (!part.pending) {
      const query = new URLSearchParams({ year });
      if (refresh) query.set("refresh", "1");
      const token = readMeta("balance-token");
      part.error = false;
      part.pending = fetchJSON(`./api/usage/annual?${query}`, token ? { Authorization: `Bearer ${token}` } : undefined)
        .then((payload) => { part.payload = payload; })
        .catch(() => { part.error = true; })
        .finally(() => {
          part.pending = null;
          if (state.page === "usage" && annual.year === year) paintAnnualHeatmap();
        });
    }
    paintAnnualHeatmap();
  }

  function annualIsNear() {
    if (!annual.near || state.page !== "usage" || document.hidden) return false;
    const { top, bottom } = $("annualHeatmap").getBoundingClientRect();
    return top < window.innerHeight + ANNUAL_PRELOAD_PX && bottom > 0;
  }

  function startAnnualHeatmap() {
    if (annualIsNear() && (annual.recheck || !annual.years.has(annual.year))) {
      annual.recheck = false;
      pullAnnualHeatmap(annual.year);
    }
  }

  function observeAnnualHeatmap() {
    if (annual.view) return;
    const root = $("annualHeatmap");
    annual.view = globalThis.UsagePlusAnnualHeatmap.mountAnnualHeatmap(root, {
      initialYear: annual.year,
      onYearChange: pullAnnualHeatmap,
      onRetry: (year) => pullAnnualHeatmap(year, true),
      locale: lang,
    });
    const observer = new IntersectionObserver((entries) => {
      annual.near = entries.at(-1).isIntersecting;
      startAnnualHeatmap();
    }, { rootMargin: `0px 0px ${ANNUAL_PRELOAD_PX}px` });
    observer.observe(root);
  }

  function paintBalances() {
    const { main, search } = balanceParts;
    const times = [...(main.data?.items || []), ...(search.data?.items || [])]
      .filter((item) => item.status === "available" || item.status === "stale")
      .map((item) => Date.parse(item.readAt))
      .filter(Number.isFinite);
    paintHeaderTime(times.length ? Math.max(...times) : null, V.text(lang).dataUpdated);
    const props = [main.data, search.data, main.error, search.error, !main.data && Boolean(main.pending), !search.data && Boolean(search.pending)];
    if (props.every((value, index) => value === lastBalancePaint[index])) return;
    lastBalancePaint = props;
    globalThis.UsagePlusBalances.paint({
      panel: $("balancePanel"),
      coverage: $("balanceCoverage"),
      snapshot: main.data,
      search: { ...search.data, loading: !search.data && Boolean(search.pending), error: search.error },
      loading: !main.data && Boolean(main.pending),
      error: main.error,
      lang,
      openTrend: balanceTrend.open,
    });
  }

  function pullBalances(section, { refresh = false, reuse = false } = {}) {
    const part = balanceParts[section];
    if (part.pending) return part.pending;
    if (reuse && !refresh && !part.error && part.data && Date.now() - part.at < REFRESH_MS) return part.data;
    const query = new URLSearchParams();
    if (section === "search") query.set("section", "search");
    if (refresh) query.set("refresh", "1");
    const token = readMeta("balance-token");
    part.error = "";
    part.pending = fetchJSON(`./api/balances?${query}`, { Authorization: `Bearer ${token || ""}` })
      .then((data) => {
        if (data?.ok === false && part.data?.ok) throw new Error("Balance source unavailable");
        part.data = data;
        part.at = Date.now();
      })
      .catch((err) => {
        part.error = err?.message || String(err);
      })
      .finally(() => {
        part.pending = null;
        if (state.page === "balances") render();
      });
    paintBusy();
    return part.pending;
  }

  function loadActive(options) {
    if (state.page === "usage") return loadUsage(options);
    pullBalances("main", options);
    pullBalances("search", options);
  }

  function showPage() {
    $("usagePage").hidden = state.page !== "usage";
    $("balancesPage").hidden = state.page !== "balances";
    $("periods").hidden = state.page !== "usage";
    $("pages").querySelectorAll("button").forEach((button) => {
      const active = button.dataset.page === state.page;
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    render();
    if (state.page === "usage" && annual.view) paintAnnualHeatmap();
    if (state.page === "balances" && annual.view) annual.recheck = true;
  }

  function commitNavigation(target) {
    const pageChanged = target.page !== state.page;
    const periodChanged = target.period !== state.period;
    if (pageChanged) pageScroll.set(state.page, window.scrollY);
    state.page = target.page;
    state.period = target.period;
    state.tab = target.tab;
    navigation = null;
    if (pageChanged) {
      charts.dismiss();
      hideChartTip();
      showPage();
      window.scrollTo(0, pageScroll.get(state.page) || 0);
      startAnnualHeatmap();
    } else {
      render();
    }
    if (target.alignPanel) $("tabs").scrollIntoView({ block: "nearest" });
    if (pageChanged || periodChanged) loadActive({ reuse: true });
    else if (state.page === "usage") loadTab(state.period, { reuse: true });
  }

  async function navigate(selection, alignPanel = false) {
    const target = { page: state.page, period: state.period, tab: state.tab, ...selection, alignPanel };
    switchError = "";
    if (target.page === state.page && target.period === state.period && target.tab === state.tab) {
      navigation = null;
      paintBusy();
      if (alignPanel) $("tabs").scrollIntoView({ block: "nearest" });
      return;
    }

    const { page, period, tab } = target;
    const summary = slot(period, "overview");
    const detail = detailTabs.has(tab) ? slot(period, tab) : null;
    if (page === "balances" ? balanceParts.main.data?.ok : summary.data && (!detail || detail.data)) {
      commitNavigation(target);
      return;
    }

    // Keep the last complete view selected while the destination loads.
    navigation = target;
    paintBusy();
    const options = { reuse: true };
    if (page === "balances") {
      const request = pullBalances("main", options);
      pullBalances("search", options);
      await request;
    } else {
      await pull(period, "overview", options);
      if (navigation !== target) return;
      if (summary.data && detail) await pull(period, tab, options);
    }
    if (navigation !== target) return;

    const failed = page === "balances"
      ? !balanceParts.main.data?.ok && (balanceParts.main.error || V.text(lang).failedLoad)
      : (!summary.data && summary.error) || (detail && !detail.data && detail.error);
    if (failed) {
      navigation = null;
      switchError = failed;
      paintBusy();
      return;
    }
    commitNavigation(target);
  }

  $("pages").addEventListener("click", (e) => {
    const page = e.target.closest("button")?.dataset.page;
    if (page) navigate({ page });
  });

  $("periods").addEventListener("click", (e) => {
    const p = e.target.closest("button")?.dataset.period;
    if (p) navigate({ period: p });
  });

  $("tabs").addEventListener("click", (e) => {
    const tab = e.target.closest("button")?.dataset.tab;
    if (tab) navigate({ tab });
  });

  // 类目卡就是页签的快捷方式
  $("kinds").addEventListener("click", (e) => {
    const tab = e.target.closest("button")?.dataset.tab;
    if (tab) navigate({ tab }, true);
  });

  // 账号页：点一行展开它的模型
  function toggleAccount(e) {
    const tr = e.target.closest("tr.expandable");
    if (!tr || !tr.dataset.key) return;
    const key = tr.dataset.key;
    if (state.open.has(key)) state.open.delete(key);
    else state.open.add(key);
    paintTable();
    if (e.type === "keydown") {
      [...$("panel").querySelectorAll("tr.expandable")].find((row) => row.dataset.key === key)?.focus();
    }
  }
  $("panel").addEventListener("click", toggleAccount);
  $("panel").addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("tr.expandable")) {
      e.preventDefault();
      toggleAccount(e);
    }
  });

  $("refresh").addEventListener("click", () => {
    switchError = "";
    loadActive({ refresh: true });
    if (annualIsNear()) pullAnnualHeatmap(annual.year, true);
  });

  // 页面看得见的时候每分钟刷一次
  setInterval(() => {
    if (!document.hidden && !navigation) loadActive();
  }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && annual.view) annual.recheck = true;
    if (!document.hidden && !navigation) loadActive({ reuse: true });
    startAnnualHeatmap();
  });

  let initialTokens;
  try { initialTokens = JSON.parse(params.get("t")); } catch { /* Use the default theme. */ }
  applyTheme(params.get("theme"), initialTokens);
  words();
  setupHeader();
  bindChart();
  loadActive({ reuse: true });
  showPage();
})();
