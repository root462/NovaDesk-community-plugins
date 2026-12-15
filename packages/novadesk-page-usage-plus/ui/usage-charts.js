// 用量环图与生图三卡。仅消费已加载的区间数据，提示层放在可滚动的表格外。
(() => {
  const V = globalThis.UsagePlusView;
  const palette = ["#138467", "#5186d5", "#edab50", "#9579cf", "#50b7bb", "#de7b70", "#7a9b5a"];
  const color = (i) => palette[i] || `hsl(${(i * 137.5) % 360} 52% 53%)`;
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const number = (n) => n >= 1e12 ? compact.format(n) : V.count(n);
  const exact = (n) => n.toLocaleString("en-US");

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function svg(tag, attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  }

  function dot(fill) {
    const marker = el("i", "usage-dot");
    marker.style.backgroundColor = fill;
    return marker;
  }

  function line(label, value, cls = "") {
    const row = el("div", cls);
    row.append(el("span", "", label), el("strong", "", value));
    return row;
  }

  function mount(lang) {
    const t = V.text(lang);
    const tip = el("div", "usage-tooltip");
    tip.hidden = true;
    tip.id = "usageTooltip";
    tip.setAttribute("role", "tooltip");
    document.body.append(tip);
    let dimension = "channel";
    let active = null;

    function dismiss() {
      if (!active) return;
      active.node.removeAttribute("aria-describedby");
      active.clear();
      active = null;
      tip.hidden = true;
    }

    function inspect(node, anchor, show) {
      function open() {
        if (active?.node === node) return;
        dismiss();
        tip.replaceChildren();
        active = { node, clear: show() };
        node.setAttribute("aria-describedby", tip.id);
        tip.hidden = false;
        tip.scrollTop = 0;
        const box = anchor.getBoundingClientRect();
        const center = box.left + box.width / 2;
        const left = Math.max(8, Math.min(center - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8));
        const above = box.top >= tip.scrollHeight + 18 || box.top > innerHeight - box.bottom;
        tip.style.maxHeight = Math.max(40, (above ? box.top : innerHeight - box.bottom) - 16) + "px";
        tip.style.left = left + "px";
        tip.style.top = (above ? box.top - tip.offsetHeight - 8 : box.bottom + 8) + "px";
      }
      node.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") open(); });
      node.addEventListener("pointerleave", (e) => {
        if (active?.node === node && !active.pinned && e.pointerType !== "touch") dismiss();
      });
      node.addEventListener("focus", () => { if (node.matches(":focus-visible")) open(); });
      node.addEventListener("blur", () => { if (active?.node === node) dismiss(); });
      node.addEventListener("click", () => {
        if (active?.node === node && active.pinned) return dismiss();
        open();
        active.pinned = true;
      });
    }

    document.addEventListener("pointerdown", (e) => {
      if (active && !tip.contains(e.target) && !active.node.contains(e.target)) dismiss();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") dismiss(); });
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", (e) => { if (e.target !== tip) dismiss(); }, true);

    function share(data, metric) {
      dismiss();
      const host = document.getElementById("modelShares");
      const { rows, total } = V.modelShares(data, metric, lang);
      if (!rows.length) {
        const message = !data.totals ? (data.warnings?.length ? t.failedLoad : t.loading) : total ? t.shareUnavailable : t.empty;
        host.replaceChildren(el("p", "empty", message));
        return;
      }
      const tokens = metric === "tokens";
      const unit = tokens ? t.tokens : t.trendRequests;
      const ring = svg("svg", { viewBox: "0 0 128 128", class: "model-ring", "aria-hidden": "true" });
      const value = svg("text", { x: 64, y: 64, "text-anchor": "middle", "font-weight": 660 });
      const label = svg("text", { x: 64, y: 80, "text-anchor": "middle", class: "ring-unit" });
      ring.append(value, label);
      const body = el("div", "share-body");
      const list = el("div", "share-list");
      const table = el("table", "model-table");
      const header = table.createTHead().insertRow();
      header.append(el("th", "", t.models), el("th", "with-share", unit));
      const tbody = table.createTBody();
      list.append(table);
      body.append(ring, list);
      host.replaceChildren(body);

      // 在 SVG 用户坐标中限制文字宽度，缩放窗口或切换中英文时仍留在内圆内。
      function fit(text, content, size) {
        text.textContent = content;
        text.setAttribute("font-size", size);
        const width = text.getComputedTextLength();
        if (width > 70) text.setAttribute("font-size", size * 70 / width);
      }
      function caption(selected) {
        fit(value, selected || number(total), 19);
        fit(label, unit, 12);
      }
      caption();
      let offset = 0;
      rows.forEach((item) => {
        const percent = V.sharePercent(item[metric], total);
        const fill = color(item.index);
        const arc = item[metric] * 100 / total;
        const gap = rows.length === 1 ? 0 : Math.min(.46, arc / 5);
        const slice = svg("circle", {
          cx: 64, cy: 64, r: 52, fill: "none", stroke: fill, "stroke-width": 19,
          pathLength: 100, "stroke-dasharray": `${arc - gap} 100`,
          "stroke-dashoffset": -offset - gap / 2, transform: "rotate(-90 64 64)",
        });
        offset += arc;
        ring.append(slice);
        const tr = tbody.insertRow();
        tr.tabIndex = 0;
        const name = tr.insertCell();
        const sub = tokens ? `${number(item.calls)} ${t.requests}` : `${number(item.tokens)} ${t.tokens}`;
        name.append(dot(fill), el("span", "", item.name), el("small", "", sub));
        const amount = tr.insertCell();
        amount.className = "with-share";
        amount.append(el("strong", "", number(item[metric])), el("small", "sub", percent));
        const highlight = () => {
          const heading = line(item.name, percent, "usage-tip-title");
          heading.firstChild.prepend(dot(fill));
          tip.append(heading, line(t.tokens, exact(item.tokens)), line(t.trendRequests, exact(item.calls)));
          ring.classList.add("explore");
          slice.classList.add("current");
          tr.classList.add("current");
          caption(percent);
          return () => {
            ring.classList.remove("explore");
            slice.classList.remove("current");
            tr.classList.remove("current");
            caption();
          };
        };
        inspect(slice, ring, highlight);
        inspect(tr, tr, highlight);
      });
    }

    function outcomes(image) {
      const { total, failed, avgMs } = image;
      const ok = Math.max(0, total - failed);
      const box = el("section", "image-card image-results");
      const metrics = el("div", "image-pair");
      const duration = avgMs >= 1000 && avgMs < 60000 ? (avgMs / 1000).toFixed(1) + "s" : V.ms(avgMs);
      metrics.append(line(t.successRate, V.sharePercent(ok, total)), line(t.avgMs, duration));
      const status = el("div", "image-status");
      const track = el("div", "outcome-track");
      const portion = el("i");
      portion.style.width = (total ? ok / total * 100 : 0) + "%";
      track.append(portion);
      track.hidden = !total;
      status.append(line(t.ok, V.count(ok)), line(t.failed, V.count(failed)));
      box.append(metrics, track, status);
      return box;
    }

    function distribution(image) {
      const box = el("section", "image-card image-distribution");
      const head = el("div", "chart-head");
      const title = el("h3");
      const toggle = el("div", "seg distribution-toggle");
      toggle.setAttribute("role", "group");
      toggle.setAttribute("aria-label", t.distribution);
      const stack = el("div", "distribution-bar");
      const legend = el("div", "distribution-key");
      head.append(title, toggle);
      box.append(head, stack, legend);
      function draw() {
        dismiss();
        title.textContent = dimension === "channel" ? t.channelShare : t.modelShare;
        for (const b of toggle.children) b.setAttribute("aria-pressed", String(b.dataset.group === dimension));
        const groups = V.imageGroups(image, dimension, lang);
        stack.replaceChildren();
        legend.replaceChildren();
        groups.forEach((group, i) => {
          const fill = color(i);
          const pct = V.sharePercent(group.calls, image.total);
          const count = `${V.count(group.calls)} ${t.times}`;
          const segment = el("button");
          segment.style.backgroundColor = fill;
          segment.style.width = (100 * group.calls / image.total) + "%";
          if (group.calls / image.total > .02) segment.className = "spaced";
          segment.setAttribute("aria-label", `${group.name} · ${count} · ${pct}`);
          segment.tabIndex = -1;
          const entry = el("button");
          entry.append(dot(fill), el("span", "", group.name), el("span", "", count), el("strong", "", pct));
          stack.append(segment);
          legend.append(entry);
          const highlight = () => {
            const heading = line(group.name, pct, "usage-tip-title");
            heading.firstChild.prepend(dot(fill));
            tip.append(heading, line(t.calls, `${exact(group.calls)} / ${exact(image.total)} ${t.times}`),
              line(dimension === "channel" ? t.models : t.channel, t.calls, "usage-tip-sub"));
            for (const item of group.items) tip.append(line(item.name, exact(item.calls)));
            box.classList.add("explore");
            segment.classList.add("current");
            entry.classList.add("current");
            return () => {
              box.classList.remove("explore");
              segment.classList.remove("current");
              entry.classList.remove("current");
            };
          };
          inspect(segment, segment, highlight);
          inspect(entry, segment, highlight);
        });
      }
      for (const [key, text] of [["channel", t.channel], ["model", t.models]]) {
        const button = el("button", "", text);
        button.dataset.group = key;
        button.addEventListener("click", () => {
          if (dimension === key) return;
          dimension = key;
          draw();
        });
        toggle.append(button);
      }
      draw();
      return box;
    }

    function imageTrend(data) {
      const { bars, ticks, hourly } = V.imageBars(data);
      const box = el("section", "image-card image-time");
      const head = el("div", "chart-head");
      head.append(el("h3", "", t.imageTrend), el("span", "detail", hourly ? t.byHour : t.byDay));
      box.append(head);
      if (!bars.length) return box;
      const plot = el("div", "image-plot");
      ticks.forEach((tick, i) => {
        const guide = el("div", "image-gridline");
        guide.style.bottom = i * 50 + "%";
        guide.append(el("span", "", compact.format(tick)));
        plot.append(guide);
      });
      for (const bar of bars) {
        const slot = el("button", bar.peak ? "peak" : "");
        const amount = `${exact(bar.calls)} ${t.times}`;
        slot.setAttribute("aria-label", `${bar.time} · ${amount}`);
        slot.style.setProperty("--h", bar.h * 100 + "%");
        slot.append(el("i"), el("span", "", bar.tick));
        if (bar.peak) slot.append(el("strong", "", compact.format(bar.calls)));
        inspect(slot, slot, () => {
          tip.append(line(bar.time, amount));
          slot.classList.add("current");
          return () => slot.classList.remove("current");
        });
        plot.append(slot);
      }
      box.append(plot);
      return box;
    }

    function images(data) {
      const box = el("div", "image-summary");
      box.append(outcomes(data.image), distribution(data.image), imageTrend(data));
      return box;
    }

    return { share, images, dismiss };
  }

  globalThis.UsagePlusCharts = { mount };
})();
