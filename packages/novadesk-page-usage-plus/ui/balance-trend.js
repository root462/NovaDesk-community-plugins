(() => {
  const TEXT = {
    zh: {
      balance: "余额", remaining: "剩余额度", amountTitle: "余额趋势", quotaTitle: "额度趋势",
      latestAmount: "最近余额", lastAmount: "最后余额", latestQuota: "最近剩余额度",
      spend: "当日消耗", estimate: "当日消耗估算", balanceChange: "余额变化", quotaChange: "额度变化",
      comparison: "与前一日最后读数比较", points: "百分点", time: "最后读数", today: "今天 · 截至",
      asOf: "截至", missing: "当天无读数", flat: "持平", noHistory: "NovaDesk 暂无该渠道的历史读数。",
      events: { reset: "额度重置", cycle: "额度周期切换", rise: "读数回升" },
      dashKey: "缺读区间", resetKey: "重置 / 换周期", riseKey: "回升",
      sameEndpoints: (value) => "前后读数均为 " + value,
      noDays: "所选范围内暂无读数。", loading: "正在读取历史读数…", unsupported: "当前 NovaDesk 未提供此类历史读数。",
      permission: "NovaDesk 未授权读取该历史。", failure: "暂时读不到历史读数。", retry: "重试",
      range: "趋势日期范围", close: "关闭趋势卡片", window: "额度窗口", currency: "余额单位",
      chart: "每日余额与消耗图。使用左右方向键切换日期。",
      amountNote: "消耗按当天读数下降量估算",
      quotaNote: "消耗按同周期的读数下降量估算",
      days: (n) => n + " 天",
    },
    en: {
      balance: "Balance", remaining: "Remaining", amountTitle: "Balance trend", quotaTitle: "Allowance trend",
      latestAmount: "Latest balance", lastAmount: "Last balance", latestQuota: "Latest allowance",
      spend: "Est. daily use", estimate: "Estimated daily use", balanceChange: "Balance change", quotaChange: "Allowance change",
      comparison: "Compared with the previous day's last reading", points: "pp", time: "Last read",
      today: "Today · As of", asOf: "As of", missing: "No reading", flat: "Unchanged",
      events: { reset: "Allowance reset", cycle: "New allowance cycle", rise: "Reading increased" },
      dashKey: "Reading gap", resetKey: "Reset / new cycle", riseKey: "Increase",
      sameEndpoints: (value) => "Both readings: " + value,
      noHistory: "NovaDesk has no history for this entry.", noDays: "No readings in this range.", loading: "Reading history…",
      unsupported: "This NovaDesk version does not provide this history.", permission: "NovaDesk has not granted access to this history.",
      failure: "Couldn't read balance history.", retry: "Retry", range: "Trend date range", close: "Close trend",
      window: "Allowance window", currency: "Balance unit",
      chart: "Daily balance and estimated use. Use the arrow keys to select a date.",
      amountNote: "Usage is estimated from same-day drops.",
      quotaNote: "Usage is estimated from drops within each allowance cycle.",
      days: (n) => n + " days",
    },
  };
  const startsNewCycle = (day) => day.reset && day.event !== "rise";

  function tickStep(value) {
    if (!(value > 0)) return 1;
    const power = 10 ** Math.floor(Math.log10(value));
    return ([1, 2, 2.5, 5, 10].find((step) => step * power >= value) || 10) * power;
  }

  function connections(days) {
    const links = [];
    let from = -1;
    days.forEach((day, to) => {
      if (day.value == null) return;
      if (from >= 0) links.push({ from, to, gap: to > from + 1 });
      from = to;
    });
    return links;
  }

  function balanceScale(days, percentage) {
    if (percentage) return [0, 100];
    const values = days.map((day) => day.value).filter(Number.isFinite);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const spread = max - min || Math.max(Math.abs(max) * .06, .01);
    const step = tickStep(spread / 3);
    const low = Math.floor((min === max ? min - spread / 2 : min) / step) * step;
    return [low, low + 4 * step];
  }

  function drawChart(surface, days, links, selected, percentage, axisLabel) {
    const { width, height } = surface.getBoundingClientRect();
    if (!width || !height) return;
    const ctx = surface.getContext("2d");
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const pixelsWide = Math.round(width * ratio);
    const pixelsHigh = Math.round(height * ratio);
    if (surface.width !== pixelsWide) surface.width = pixelsWide;
    if (surface.height !== pixelsHigh) surface.height = pixelsHigh;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const style = getComputedStyle(surface);
    const theme = (name) => style.getPropertyValue(name).trim();
    const accent = theme("--accent");
    const card = theme("--card");
    const narrow = width < 420;
    const start = narrow ? 35 : 48;
    const end = width - (narrow ? 35 : 46);
    if (end <= start) return;
    const top = 14;
    const bottom = height - 38;
    const step = (end - start) / days.length;
    const first = start + step / 2;
    const x = (index) => first + index * step;
    const [low, high] = balanceScale(days, percentage);
    const spendMax = tickStep(Math.max(0, ...days.map((day) => day.spend ?? 0)) / 4) * 4;
    const balanceY = (value) => bottom - (value - low) * (bottom - top) / (high - low);
    const spendY = (value) => bottom - value * (bottom - top) / spendMax;
    const selectedX = x(selected);

    function box(x, y, w, h, radius, fill, stroke, opacity = 1) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    function line(x1, y1, x2, y2, color) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    function dot(index, active) {
      const day = days[index];
      const pointX = x(index);
      const pointY = balanceY(day.value);
      const radius = active ? 5.5 : 4.5;
      ctx.beginPath();
      if (day.event === "rise") {
        ctx.moveTo(pointX, pointY - radius);
        ctx.lineTo(pointX + radius, pointY + radius * .67);
        ctx.lineTo(pointX - radius, pointY + radius * .67);
        ctx.closePath();
      } else if (startsNewCycle(day)) {
        ctx.moveTo(pointX, pointY - radius);
        ctx.lineTo(pointX + radius, pointY);
        ctx.lineTo(pointX, pointY + radius);
        ctx.lineTo(pointX - radius, pointY);
        ctx.closePath();
      } else {
        ctx.arc(pointX, pointY, active ? 5 : 2.6, 0, Math.PI * 2);
      }
      ctx.fillStyle = card;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.stroke();
    }

    const font = `${style.fontSize} ${style.fontFamily}`;
    ctx.font = font;
    ctx.textBaseline = "middle";
    const dark = document.documentElement.dataset.theme === "dark";
    ctx.globalAlpha = dark ? .14 : .08;
    box(selectedX - step * .43, top, step * .86, bottom - top, Math.min(7, step * .25), accent);
    ctx.globalAlpha = 1;

    for (let tick = 0; tick <= 4; tick++) {
      const fraction = tick / 4;
      const y = top + (bottom - top) * fraction;
      line(start, y + .5, end, y + .5, theme("--line"));
      ctx.fillStyle = style.color;
      ctx.textAlign = "right";
      ctx.fillText(axisLabel(high - (high - low) * fraction), start - 7, y);
      ctx.textAlign = "left";
      ctx.fillText(axisLabel(spendMax * (1 - fraction)), end + 7, y);
    }

    const columnWidth = Math.min(34, step * (days.length === 7 ? .38 : .64));
    days.forEach((day, index) => {
      if (day.spend == null) return;
      const active = index === selected;
      const barHeight = Math.max(1, bottom - spendY(day.spend));
      ctx.globalAlpha = active ? .9 : .58;
      box(x(index) - columnWidth / 2, bottom - barHeight, columnWidth, barHeight, Math.min(5, columnWidth * .22),
        accent, accent, active ? .56 : .38);
    });
    ctx.globalAlpha = 1;

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const { from, to, gap } of links) {
      ctx.setLineDash(gap ? [4, 4] : []);
      ctx.globalAlpha = gap ? .65 : 1;
      ctx.strokeStyle = accent;
      ctx.lineWidth = gap ? 1.7 : 2.25;
      ctx.beginPath();
      ctx.moveTo(x(from), balanceY(days[from].value));
      ctx.lineTo(x(to), balanceY(days[to].value));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    days.forEach((day, index) => {
      if (day.value == null || index === selected) return;
      if (days.length === 7 || day.event || day.reset || days[index - 1]?.value == null || days[index + 1]?.value == null) dot(index, false);
    });

    ctx.globalAlpha = .58;
    ctx.setLineDash([3, 4]);
    line(selectedX, top, selectedX, bottom, accent);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    if (days[selected].value != null) dot(selected, true);

    const ticks = days.length === 7
      ? (narrow ? [0, 2, 4, 6] : [0, 1, 2, 3, 4, 5, 6])
      : (narrow ? [0, 10, 20, 29] : [0, 5, 10, 15, 20, 25, 29]);
    const shortDate = (day) => day.date.slice(5).replace("-", "/");
    ctx.textAlign = "center";
    ctx.fillStyle = style.color;
    for (const index of ticks) {
      if (Math.abs(x(index) - selectedX) < (narrow ? 35 : 42)) continue;
      ctx.fillText(shortDate(days[index]), x(index), bottom + 17);
    }
    ctx.font = `600 ${font}`;
    const label = shortDate(days[selected]);
    const chip = ctx.measureText(label).width + 15;
    const chipX = Math.max(chip / 2, Math.min(width - chip / 2, selectedX));
    box(chipX - chip / 2, bottom + 6, chip, 22, 5, accent);
    ctx.fillStyle = theme("--novadesk-accent-fg") || card;
    ctx.fillText(label, chipX, bottom + 17);
    return { first, step };
  }

  function mount(root, { lang, load }) {
    const chinese = String(lang).toLowerCase().startsWith("zh");
    const locale = chinese ? "zh-CN" : "en-US";
    const t = chinese ? TEXT.zh : TEXT.en;
    const node = (name) => root.querySelector("#trend-" + name);
    const surface = node("plot");
    const buttons = [...node("periods").querySelectorAll("button")];
    const selector = node("window");
    const close = root.querySelector(".trend-close");
    const timeParts = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    const weekDay = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
    const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
    const axis = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
    const axisLabel = (value) => Math.abs(value) >= 10_000 ? compact.format(value) : axis.format(value);
    const contexts = {
      unsupported: t.unsupported, permission_required: t.permission, gateway_not_local: t.unsupported, unavailable: t.failure,
    };
    let subject;
    let result;
    let reading;
    let activeLine = 0;
    let period = 7;
    let days = [];
    let links = [];
    let selected = 0;
    let pinned = 0;
    let geometry;
    let dateTime;
    let clock;
    let currency;

    node("periods").setAttribute("aria-label", t.range);
    node("selection").setAttribute("aria-label", t.chart);
    surface.setAttribute("aria-label", t.chart);
    close.setAttribute("aria-label", t.close);
    node("retry").textContent = t.retry;
    node("change-label").title = t.comparison;
    node("key-dash").lastElementChild.textContent = t.dashKey;
    node("key-reset").lastElementChild.textContent = t.resetKey;
    node("key-rise").lastElementChild.textContent = t.riseKey;
    buttons.forEach((button) => { button.textContent = t.days(Number(button.dataset.days)); });

    function valueText(value, kind) {
      if (value == null) return "—";
      const magnitude = Math.abs(value);
      const sign = value < 0 ? "−" : kind === "change" && value > 0 ? "+" : "";
      const estimate = kind === "spend" ? "≈ " : "";
      if (result.mode === "percent") {
        const suffix = kind === "balance" ? "%" : (chinese ? " 个" : " ") + t.points;
        return estimate + sign + number.format(magnitude) + suffix;
      }
      const unit = result.series[activeLine].unit;
      const rendered = currency ? currency.format(magnitude) : unit + amount.format(magnitude);
      return estimate + sign + rendered;
    }

    function draw() {
      if (root.open && !node("figure").hidden) {
        geometry = drawChart(surface, days, links, selected, result.mode === "percent", axisLabel);
      }
    }

    function select(index, force = false) {
      const point = days[index];
      if (!point || (!force && index === selected)) return;
      selected = index;
      const date = node("date");
      date.dateTime = point.date;
      date.textContent = point.date.slice(5).replace("-", "/") + " " + weekDay.format(new Date(point.date + "T00:00:00Z"));
      const isToday = index === days.length - 1;
      const when = point.at ? (isToday ? t.today : t.time) + " " + clock.format(new Date(point.at)) : t.missing;
      let annotation = t.events[point.event] || (point.reset ? t.events.cycle : "");
      if (!point.at) {
        const gap = links.find(({ from, to }) => from < index && to > index);
        const next = gap && days[gap.to];
        if (next && !startsNewCycle(next) && days[gap.from].value === next.value) {
          annotation = t.sameEndpoints(valueText(next.value, "balance"));
        }
      }
      node("date-meta").textContent = annotation ? when + " · " + annotation : when;
      for (const [id, value] of [["balance", point.value], ["spend", point.spend], ["change", point.change]]) {
        const output = node(id);
        output.textContent = id === "change" && value === 0 ? t.flat : valueText(value, id);
        output.dataset.positive = id === "change" && value > 0;
        output.dataset.missing = value == null;
      }
      draw();
    }

    function showStatus(message, retry = false) {
      node("status").textContent = message;
      node("retry").hidden = !retry;
      node("empty").hidden = !message;
    }

    function setPeriod(next, preferredDay) {
      period = next;
      buttons.forEach((button) => button.setAttribute("aria-pressed", Number(button.dataset.days) === period));
      const line = result?.series[activeLine];
      if (!line) return;
      days = line.days.slice(-period);
      links = connections(days);
      geometry = undefined;
      const percentage = result.mode === "percent";
      currency = /^[A-Z]{3}$/.test(line.unit)
        ? new Intl.NumberFormat(locale, { style: "currency", currency: line.unit, currencyDisplay: "narrowSymbol", maximumFractionDigits: 4 })
        : null;

      const latest = line.days.findLast((day) => day.at);
      node("latest-title").textContent = percentage ? t.latestQuota : t.latestAmount;
      node("latest-value").textContent = valueText(latest?.value, "balance");
      node("latest-at").dateTime = latest?.at || "";
      node("latest-at").textContent = latest ? t.asOf + " " + dateTime.format(new Date(latest.at)) : "";
      const unit = line.unit ? " (" + line.unit + ")" : "";
      node("left-legend").textContent = (percentage ? t.remaining : t.balance) + unit;
      node("right-legend").textContent = t.estimate + (percentage ? " (" + t.points + ")" : unit);
      node("balance-label").textContent = percentage ? t.remaining : t.lastAmount;
      node("spend-label").textContent = t.spend;
      node("change-label").textContent = percentage ? t.quotaChange : t.balanceChange;
      node("note").textContent = percentage ? t.quotaNote : t.amountNote;
      node("key-dash").hidden = !links.some(({ gap }) => gap);
      node("key-reset").hidden = !days.some(startsNewCycle);
      node("key-rise").hidden = !days.some((day) => day.event === "rise");

      const last = days.findLastIndex((day) => day.at);
      const keep = days.findIndex((day) => day.date === preferredDay);
      pinned = keep >= 0 ? keep : Math.max(0, last);
      node("summary").hidden = false;
      node("selection").hidden = last < 0;
      node("figure").hidden = last < 0;
      node("footer").hidden = false;
      showStatus(last < 0 ? t.noDays : "");
      select(pinned, true);
    }

    async function fetchHistory() {
      reading?.abort();
      const request = new AbortController();
      reading = request;
      showStatus(t.loading);
      try {
        const data = await load(subject.id, request.signal);
        if (request.signal.aborted || !root.open) return;
        if (!data.series?.length) {
          showStatus(contexts[data.status] || t.noHistory, data.status === "unavailable");
          return;
        }
        result = data;
        dateTime = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: data.timeZone, ...timeParts });
        clock = new Intl.DateTimeFormat(locale, { timeZone: data.timeZone, ...timeParts });
        const percentage = data.mode === "percent";
        node("title").textContent = percentage ? t.quotaTitle : t.amountTitle;
        selector.setAttribute("aria-label", percentage ? t.window : t.currency);
        selector.replaceChildren(...data.series.map((line, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = percentage ? globalThis.UsagePlusBalances.windowLabel(line.name, lang) : line.unit;
          return option;
        }));
        selector.hidden = data.series.length < 2;
        buttons.forEach((button) => { button.disabled = false; });
        setPeriod(period);
      } catch {
        if (!request.signal.aborted && root.open) showStatus(t.failure, true);
      } finally {
        if (reading === request) reading = null;
      }
    }

    function open(entry) {
      if (root.open) return;
      subject = entry;
      result = null;
      days = [];
      geometry = undefined;
      activeLine = 0;
      node("title").textContent = entry.mode === "percent" ? t.quotaTitle : t.amountTitle;
      node("account").textContent = [entry.name, entry.shared].filter(Boolean).join(" · ");
      for (const name of ["summary", "figure", "footer"]) node(name).hidden = true;
      for (const button of buttons) button.disabled = true;
      setPeriod(7);
      root.showModal();
      entry.trigger.closest(".balance-trend-row").classList.add("is-trend-origin");
      if (entry.id) fetchHistory();
      else showStatus(entry.reason || t.noHistory);
    }

    function indexAt(event) {
      if (!geometry) return selected;
      const x = event.clientX - surface.getBoundingClientRect().left;
      const index = Math.round((x - geometry.first) / geometry.step);
      return Math.min(days.length - 1, Math.max(0, index));
    }

    for (const button of buttons) {
      button.addEventListener("click", () => setPeriod(Number(button.dataset.days), days[pinned]?.date));
    }
    selector.addEventListener("change", () => {
      activeLine = Number(selector.value);
      setPeriod(period, days[pinned]?.date);
    });
    surface.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse") select(indexAt(event));
    });
    surface.addEventListener("pointerleave", () => select(pinned));
    surface.addEventListener("click", (event) => select(pinned = indexAt(event)));
    surface.addEventListener("keydown", (event) => {
      const targets = {
        ArrowLeft: Math.max(0, selected - 1), ArrowRight: Math.min(days.length - 1, selected + 1),
        Home: 0, End: days.length - 1,
      };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      select(pinned = targets[event.key]);
    });
    new ResizeObserver(draw).observe(surface);
    node("retry").addEventListener("click", fetchHistory);
    close.addEventListener("click", () => root.close());
    root.addEventListener("click", (event) => {
      if (event.target !== root) return;
      const box = root.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) root.close();
    });
    root.addEventListener("close", () => {
      if (root.open) return;
      reading?.abort();
      const trigger = subject?.trigger;
      if (!trigger) return;
      trigger.closest(".balance-trend-row")?.classList.remove("is-trend-origin");
      const target = trigger.isConnected ? trigger : [...document.querySelectorAll(".balance-trend-trigger")]
        .find((button) => button.dataset.trendKey === trigger.dataset.trendKey);
      (target || document.querySelector("#pages [data-page=balances]"))?.focus({ preventScroll: true });
    });
    return { open, redraw: draw };
  }

  globalThis.UsagePlusBalanceTrend = { mount };
})();
