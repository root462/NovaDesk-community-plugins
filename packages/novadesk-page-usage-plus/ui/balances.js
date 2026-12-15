(() => {
  const TEXT = {
    zh: {
      plans: "订阅与套餐", share: "剩余 / 重置", keys: "API Key", available: "可用余额 / 额度",
      unavailable: "暂无余额数据", unavailableCount: (n, formatted) => `${formatted} 项`,
      coverage: (readable, total) => `${readable} / ${total} 个渠道有读数`,
      partial: "已列出", balance: "余额", unlimited: "不限量", waiting: "重置后待读取",
      reset: (date) => `${date} 重置`, expires: (date) => `${date} 到期`,
      cached: "上次读数", shared: "同账户共享", used: "已用", left: "剩余",
      providerBalance: "供应商余额", perKey: "Key 额度", accountQuota: "账号套餐", paygo: "按量上限剩余",
      trend: (name) => `查看 ${name} 的趋势`,
      accountNumber: (n) => `账号 ${n}`, keyNumber: (n) => `Key ${n}`, channelNumber: (n) => `渠道 ${n}`, searchChannel: "搜索渠道",
      day: (n) => `${n} 天`, hour: (n) => `${n} 小时`, minute: (n) => `${n} 分钟`,
      daily: "每天", weekly: "每周", monthly: "每月", credits: "积分",
      extraCredits: "额外积分", totalCredits: "总积分", moreAllowances: "更多额度",
      currencies: { CNY: "人民币", USD: "美元", EUR: "欧元", JPY: "日元", GBP: "英镑", HKD: "港币" },
      loading: "正在读取渠道余额…", empty: "没有可列出的渠道和账号。", searchLoading: "正在读取搜索渠道余额…",
      gatewayError: "读取 NovaDesk 额度失败。", searchError: "读取搜索渠道余额失败。",
      refreshError: "更新失败，仍显示上次查询结果。",
      missingInventory: "当前 NovaDesk 版本未提供账号清单，只显示已有读数。",
      incompleteInventory: "账号清单暂时不可用，部分渠道可能未显示。",
      incompleteQuotas: "NovaDesk 额度暂时不可用，仍列出已配置的账号。",
      reasons: {
        not_read: "NovaDesk 尚无额度读数", not_reported: "NovaDesk 未提供余额读数",
        reset_unread: "配额已重置，待读取新额度", read_failed: "供应商余额读取失败",
        relay_account_quota: "中转站未开放账号额度查询", balance_permission_required: "查询余额需要额外权限",
        vendor_console: "供应商已停用余额接口，请查看控制台", rate_limited: "供应商限流，稍后可刷新",
        authorization_failed: "供应商未接受当前凭据", timed_out: "供应商查询超时",
        disabled: "此账号或 Key 已停用", quota_source_unavailable: "NovaDesk 额度接口暂不可用",
        ambiguous_account: "NovaDesk 读数无法确定对应的账号或 Key",
        search_quota_unavailable: "此渠道的额度查询尚未接入", search_key_missing: "未配置用于查询额度的 Key",
        search_custom_endpoint: "Tavily 使用自定义地址，无法使用官方额度接口",
      },
    },
    en: {
      plans: "Subscriptions and plans", share: "Remaining", keys: "API keys", available: "Balance / allowance",
      unavailable: "Balance unavailable", unavailableCount: (n, formatted) => `${formatted} ${n === 1 ? "entry" : "entries"}`,
      coverage: (readable, total, count) => `Readings for ${readable} of ${total} ${count === 1 ? "provider" : "providers"}`,
      partial: "Listed providers", balance: "Balance", unlimited: "Unlimited", waiting: "Awaiting a new reading",
      reset: (date) => `Resets ${date}`, expires: (date) => `Expires ${date}`,
      cached: "Last reading", shared: "Shared account balance", used: "Used", left: "Remaining",
      providerBalance: "Provider balance", perKey: "Key allowance", accountQuota: "Account plan", paygo: "Remaining pay-as-you-go limit",
      accountNumber: (n) => `Account ${n}`, keyNumber: (n) => `Key ${n}`, channelNumber: (n) => `Provider entry ${n}`, searchChannel: "Search provider",
      day: (n) => `${n} ${n === 1 ? "day" : "days"}`, hour: (n) => `${n} ${n === 1 ? "hour" : "hours"}`,
      minute: (n) => `${n} ${n === 1 ? "minute" : "minutes"}`,
      trend: (name) => `View trend for ${name}`,
      daily: "Daily", weekly: "Weekly", monthly: "Monthly", credits: "credits",
      extraCredits: "Extra credits", totalCredits: "Total credits", moreAllowances: "More allowances",
      currencies: { CNY: "CNY", USD: "USD", EUR: "EUR", JPY: "JPY", GBP: "GBP", HKD: "HKD" },
      loading: "Reading provider balances…", empty: "No provider accounts to list.", searchLoading: "Reading search provider balances…",
      gatewayError: "Couldn't read NovaDesk allowances.", searchError: "Couldn't read search provider balances.",
      refreshError: "Refresh failed. Showing the previous results.",
      missingInventory: "This NovaDesk version only provides existing allowance readings.",
      incompleteInventory: "The account list is unavailable. Some providers may be missing.",
      incompleteQuotas: "NovaDesk allowances are unavailable. Configured accounts are listed below.",
      reasons: {
        not_read: "NovaDesk has no allowance reading yet", not_reported: "NovaDesk did not report a balance",
        reset_unread: "The allowance reset. A new reading is pending.", read_failed: "The provider balance could not be read",
        relay_account_quota: "The relay has not enabled account quota queries", balance_permission_required: "Balance queries need additional permission",
        vendor_console: "The balance API has been retired. See the provider console.", rate_limited: "Rate limited by the provider. Try again later.",
        authorization_failed: "The provider rejected the configured credentials", timed_out: "The provider query timed out",
        disabled: "This account or key is disabled", quota_source_unavailable: "The NovaDesk allowances API is unavailable",
        ambiguous_account: "NovaDesk did not identify the account or key for this reading",
        search_quota_unavailable: "Balance lookup is not integrated for this provider", search_key_missing: "No key is configured for allowance queries",
        search_custom_endpoint: "The official allowance API is unavailable at this custom Tavily address",
      },
    },
  };

  const finite = (value) => typeof value === "number" && Number.isFinite(value);
  const message = (t, reason) => Object.hasOwn(t.reasons, reason) ? t.reasons[reason] : t.reasons.not_reported;
  const channelKey = ({ item, searching }) => JSON.stringify([searching, item.provider, item.from || ""]);
  const providerName = (item) => item.name || item.provider;
  const detailKeys = new WeakMap();
  const renderedByPanel = new WeakMap();

  function element(tag, css, text) {
    const node = document.createElement(tag);
    if (css) node.className = css;
    if (text) node.textContent = text;
    return node;
  }

  function formatters(lang) {
    const zh = String(lang || "").toLowerCase().startsWith("zh");
    const locale = zh ? "zh-CN" : "en-US";
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const datetime = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const digits = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const exact = new Intl.NumberFormat(locale, { maximumFractionDigits: 20 });
    const today = new Date().toDateString();
    return {
      t: zh ? TEXT.zh : TEXT.en,
      number: (value) => digits.format(value),
      exact: (value) => exact.format(value),
      currency: (value, currency) => new Intl.NumberFormat(locale, {
        style: "currency", currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: 20,
      }).format(value),
      percent: (value) => value > 0 && value < 0.01 ? "<0.01%" : `${digits.format(value)}%`,
      date: (value) => {
        if (!value) return "";
        const date = new Date(value);
        if (!finite(date.getTime())) return "";
        return (date.toDateString() === today ? time : datetime).format(date);
      },
    };
  }

  function windowName(name, t) {
    const normalized = String(name || "").toLowerCase();
    const duration = /^(\d+)\s*(m|min|minutes?|h|hrs?|hours?|d|days?)$/.exec(normalized);
    if (duration) {
      const [, raw, unit] = duration;
      const n = Number(raw);
      return unit.startsWith("h") ? t.hour(n) : unit.startsWith("d") ? t.day(n) : t.minute(n);
    }
    switch (normalized) {
      case "five hours": return t.hour(5);
      case "seven days": return t.day(7);
      case "daily": return t.daily;
      case "weekly": return t.weekly;
      case "monthly": return t.monthly;
      case "credits": return t.credits;
      case "extra credits": return t.extraCredits;
      case "total credits": return t.totalCredits;
      case "key_quota": return t.perKey;
      case "plan_credits": return t.accountQuota;
      case "paygo_credits": return t.paygo;
      default: return name;
    }
  }

  function unitName(unit, t) {
    if (unit === "credits" || unit === "credit") return t.credits;
    return Object.hasOwn(t.currencies, unit) ? t.currencies[unit] : unit;
  }

  function walletReading(window, f) {
    const unit = unitName(window.unit, f.t);
    const currency = Object.hasOwn(f.t.currencies, window.unit);
    const value = window.display || (currency ? f.currency(window.balance, window.unit) : f.exact(window.balance));
    return { value, unit, showUnitInline: !!unit && !window.display && !currency };
  }

  function creditReading(window, f, officialSearch) {
    if (!officialSearch || window.kind !== "meter" || !/^credits?$/.test(window.unit)) return null;
    if (!finite(window.limit) || !finite(window.amount)) return null;
    return {
      value: f.exact(Math.max(0, window.limit - window.amount)),
      cap: ` / ${f.exact(window.limit)} ${f.t.credits}`,
    };
  }

  function windowDates(window, f) {
    if (window.kind === "unread") return [];
    const reset = f.date(window.resetsAt);
    const expires = f.date(window.runsOutAt);
    const dates = [];
    if (reset) dates.push(f.t.reset(reset));
    if (expires && expires !== reset) dates.push(f.t.expires(expires));
    return dates;
  }

  function windowCell(window, f, credits = null) {
    const { t } = f;
    const cell = element("div", "quota-cell");
    const name = windowName(window.name, t);
    let value;
    let meter = null;
    let context = "";

    switch (window.kind) {
      case "meter": {
        const remaining = window.remainingPercent;
        const used = window.usedPercent;
        if (!credits && !finite(remaining) && !finite(used)) return null;
        if (credits) {
          value = credits.value;
        } else if (finite(remaining)) {
          value = f.percent(remaining);
          if (remaining <= 20) cell.classList.add("is-low");
          meter = element("div", "quota-meter");
          meter.style.setProperty("--left", `${Math.max(0, Math.min(100, remaining))}%`);
          meter.setAttribute("aria-hidden", "true");
        } else {
          value = `${t.used} ${f.percent(used)}`;
        }
        if (!credits && finite(window.limit) && finite(window.amount)) {
          const unit = unitName(window.unit, t);
          const amount = Math.max(0, window.limit - window.amount);
          context = `${t.left} ${f.number(amount)} / ${f.number(window.limit)}${unit ? ` ${unit}` : ""}`;
        }
        break;
      }
      case "balance": {
        if (!finite(window.balance)) return null;
        const wallet = walletReading(window, f);
        value = wallet.value + (wallet.showUnitInline ? ` ${wallet.unit}` : "");
        break;
      }
      case "unlimited": value = t.unlimited; break;
      case "text": value = window.display; break;
      case "unread": value = "—"; context = t.waiting; break;
      default: return null;
    }
    if (!value) return null;

    const reading = element("div", "quota-reading");
    const quantity = element("strong", meter ? "" : "quota-value-text", value);
    if (meter) quantity.setAttribute("aria-label", `${t.left} ${value}`);
    if (credits) quantity.append(element("small", "", credits.cap));
    const label = element("span", "", name);
    label.title = name;
    reading.append(label, quantity);
    cell.append(reading);
    if (meter) cell.append(meter);
    const dates = windowDates(window, f);
    if (context) cell.append(element("span", "quota-reset", context));
    if (dates.length) cell.append(element("span", "quota-reset", dates.join(" · ")));
    return cell;
  }

  function channelContext(item, searching, t) {
    if (searching) return item.provider === "tavily" && item.status !== "unavailable" ? "Tavily API" : t.searchChannel;
    if (item.from && !providerName(item).endsWith(` · ${item.from}`) && providerName(item) !== item.from) return item.from;
    return "";
  }

  function accountIdentity(entry, f) {
    const { item, searching, grouped, label } = entry;
    const { t } = f;
    const name = providerName(item);
    const heading = grouped ? label : name;
    const box = element("div", "balance-account-meta");
    box.append(element("strong", grouped ? "balance-account" : "balance-provider", heading));
    const notes = [!grouped && label, item.plan, !grouped && channelContext(item, searching, t)];
    const labels = [...new Set(notes.filter((value) => value && value !== heading && value !== name))];
    if (!labels.length && !grouped && item.scope === "provider" && item.balance) labels.push(t.providerBalance);
    const details = labels.join(" · ");
    if (details) {
      const label = element("span", "balance-sub", details);
      label.title = details;
      box.append(label);
    }
    if (item.status === "stale") {
      const date = f.date(item.readAt);
      const reason = item.reason && !["not_read", "reset_unread"].includes(item.reason) ? message(t, item.reason) : "";
      box.append(element("span", "balance-sub", [t.cached + (date ? ` ${date}` : ""), reason].filter(Boolean).join(" · ")));
    }
    if (item.on === false && item.status !== "unavailable") box.append(element("span", "balance-sub", t.reasons.disabled));
    return box;
  }

  function numberedLabel(item, number, t) {
    if (item.scope === "provider") return item.kind === "balance" && item.status !== "unavailable" ? t.providerBalance : t.channelNumber(number);
    return item.kind === "subscription" ? t.accountNumber(number) : t.keyNumber(number);
  }

  function channelGroups(entries, f, renderRow) {
    const groups = new Map();
    for (const entry of entries) {
      const key = channelKey(entry);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }

    return [...groups].map(([key, channel]) => {
      const grouped = channel.length > 1;
      const group = element("div", grouped ? "balance-provider-group is-grouped" : "balance-provider-group");
      if (grouped) {
        const first = channel[0];
        const name = providerName(first.item);
        const head = element("div", "balance-provider-head");
        head.append(element("strong", "balance-provider", name));
        const context = channelContext(first.item, first.searching, f.t);
        if (context) head.append(element("span", "balance-sub", context));
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", context ? `${name} · ${context}` : name);
        group.append(head);
      }

      const labels = channel.map(({ item }) => item.label === providerName(item) ? "" : item.label || "");
      const counts = new Map();
      for (const label of labels) counts.set(label, (counts.get(label) || 0) + 1);
      const occurrences = new Map();
      for (const [index, entry] of channel.entries()) {
        const { item } = entry;
        const rawLabel = labels[index];
        const number = f.number(index + 1);
        let label = rawLabel;
        if (grouped && !label) label = numberedLabel(item, number, f.t);
        else if (grouped && counts.get(label) > 1) label = `${label} · ${number}`;
        const identity = JSON.stringify([key, item.kind, item.accountId ? ["id", item.accountId] : ["label", rawLabel]]);
        const occurrence = (occurrences.get(identity) || 0) + 1;
        occurrences.set(identity, occurrence);
        group.append(renderRow({ ...entry, grouped, label, detailKey: JSON.stringify([identity, occurrence]) }));
      }
      return group;
    });
  }

  function panelHeading(t, heading, detail) {
    const header = element("div", "balance-panel-head");
    header.append(element("h3", "", t[heading]), element("span", "", detail));
    return header;
  }

  function trendLauncher(row, entry, f, openTrend) {
    if (!openTrend) return row;
    const { item, label, detailKey } = entry;
    const name = [providerName(item), label].filter(Boolean).join(" · ");
    const meta = row.firstChild;
    const heading = meta.firstChild;
    const button = element("button", "balance-trend-trigger");
    button.type = "button";
    button.dataset.trendKey = detailKey;
    button.setAttribute("aria-label", f.t.trend(name));
    button.setAttribute("aria-haspopup", "dialog");
    const icon = element("span", "trend-glyph");
    icon.setAttribute("aria-hidden", "true");
    icon.append(element("i"), element("i"), element("i"));
    meta.insertBefore(button, heading);
    button.append(heading, icon);

    const open = () => openTrend({
      trigger: button, name, id: item.trendId,
      shared: item.sharedBalance ? f.t.shared : item.trendScope === "provider" ? f.t.providerBalance : "",
      mode: item.kind === "subscription" || item.kind === "plan" ? "percent" : "amount",
      reason: item.status === "unavailable" ? message(f.t, item.reason) : "",
    });
    button.addEventListener("click", open);
    row.classList.add("balance-trend-row");
    row.addEventListener("click", (event) => {
      if (!event.target.closest("button, a, details")) open();
    });
    return row;
  }

  function quotaRow(entry, f, openDetails) {
    const { item, searching, detailKey } = entry;
    const { t } = f;
    const row = element("div", "quota-row");
    row.append(accountIdentity(entry, f));
    const allWindows = item.windows || [];
    const priority = allWindows.filter((window) => !window.aside);
    const hasPrimary = priority.some((window) => window.kind !== "unread");
    const rawWindows = hasPrimary ? priority : allWindows;
    const extras = hasPrimary ? allWindows.filter((window) => window.aside) : [];
    const summary = item.balance || "";
    const sameWallet = summary && allWindows.find((window) => window.kind === "balance" && window.display &&
      (summary === window.display || (summary.startsWith(`${window.display} (`) && summary.endsWith(")"))));
    const context = sameWallet && summary !== sameWallet.display ? summary.slice(sameWallet.display.length + 2, -1) : "";
    const value = sameWallet ? "" : summary;
    const shared = item.sharedBalance ? `${t.shared} · ${item.sharedBalance}` : "";
    const officialSearch = searching && item.provider === "tavily";
    const single = rawWindows.length === 1 ? rawWindows[0] : null;
    if (single && !value && !extras.length) {
      const credits = creditReading(single, f, officialSearch);
      const wallet = single.kind === "balance" && finite(single.balance) ? walletReading(single, f) : null;
      if (credits || wallet) {
        const amount = (credits || wallet).value;
        const caption = credits || officialSearch ? windowName(single.name, t) : "";
        const dates = windowDates(single, f);
        row.append(amountBlock(amount, credits?.cap, [caption, wallet?.unit, dates.length ? "" : context, ...dates, shared]));
        return row;
      }
    }
    const windows = rawWindows.map((window) => windowCell(window, f, creditReading(window, f, officialSearch))).filter(Boolean);
    if (!windows.length && value) {
      row.append(amountBlock(value, "", [shared]));
      return row;
    }
    if (value) {
      const balanceCell = windowCell({ kind: "text", name: t.balance, display: value }, f);
      if (shared) balanceCell.append(element("span", "quota-reset", shared));
      windows.push(balanceCell);
    }
    if (sameWallet && shared) row.firstChild.append(element("span", "balance-sub", shared));
    const cells = element("div", windows.length === 1 ? "quota-cells single" : "quota-cells");
    cells.append(...windows);
    row.append(cells);
    if (extras.length) {
      const detail = element("details", "balance-more");
      detailKeys.set(detail, detailKey);
      detail.open = openDetails.has(detailKey);
      const extraCells = element("div", "quota-cells");
      extraCells.append(...extras.map((window) => windowCell(window, f)).filter(Boolean));
      detail.append(element("summary", "", t.moreAllowances), extraCells);
      row.append(detail);
    }
    return row;
  }

  function amountBlock(value, cap, details) {
    const amount = element("div", "quota-amount");
    const main = element("strong", "", value);
    if (cap) main.append(element("small", "", cap));
    amount.append(main);
    const detailsText = details.filter(Boolean).join(" · ");
    if (detailsText) amount.append(element("span", "balance-sub", detailsText));
    return amount;
  }

  function coverageText(items, incomplete, f) {
    const providers = new Map();
    for (const entry of items) {
      const { item } = entry;
      const key = channelKey(entry);
      providers.set(key, !!providers.get(key) || item.status === "available" || item.status === "stale");
    }
    if (!providers.size) return "";
    const readable = [...providers.values()].filter(Boolean).length;
    const detail = f.t.coverage(f.number(readable), f.number(providers.size), providers.size);
    return incomplete ? `${f.t.partial} · ${detail}` : detail;
  }

  function updateChildren(parent, nodes) {
    for (const [index, node] of nodes.entries()) {
      const current = parent.children[index] || null;
      if (current !== node) parent.insertBefore(node, current);
    }
    while (parent.childElementCount > nodes.length) {
      parent.removeChild(parent.children[parent.childElementCount - 1]);
    }
  }

  function sectionFrom(previous, entries, render) {
    if (!entries.length) return null;
    if (previous && previous.entries.length === entries.length && entries.every(({ item, searching }, index) => {
      const last = previous.entries[index];
      return last.item === item && last.searching === searching;
    })) return previous;
    return { entries, node: render(entries) };
  }

  function quotaPanel(entries, f, title, detail, openDetails, openTrend) {
    const section = element("section", "quota-panel");
    section.append(panelHeading(f.t, title, detail));
    section.append(...channelGroups(entries, f, (entry) => trendLauncher(quotaRow(entry, f, openDetails), entry, f, openTrend)));
    return section;
  }

  function unavailablePanel(entries, f, openTrend) {
    const section = element("section", "balance-unavailable");
    const detail = f.t.unavailableCount(entries.length, f.number(entries.length));
    section.append(panelHeading(f.t, "unavailable", detail));
    section.append(...channelGroups(entries, f, (entry) => {
      const row = element("div", "balance-unavailable-row");
      row.append(accountIdentity(entry, f), element("p", "", message(f.t, entry.item.reason)));
      return trendLauncher(row, entry, f, openTrend);
    }));
    return section;
  }

  function paint({ panel, coverage, snapshot, search, loading, error, lang, openTrend }) {
    const f = formatters(lang);
    const { t } = f;
    const state = renderedByPanel.get(panel) || {
      grid: element("div", "balance-grid"), openDetails: new Set(), notes: new Map(),
    };
    const { grid, openDetails } = state;
    const samePrimary = state.snapshot === snapshot;
    const reuseSections = samePrimary && state.lang === lang;
    for (const detail of panel.querySelectorAll(".balance-more")) {
      const key = detailKeys.get(detail);
      if (!key) continue;
      if (detail.open) openDetails.add(key);
      else openDetails.delete(key);
    }
    const items = [
      ...(snapshot?.items || []).map((item) => ({ item, searching: false })),
      ...(search?.items || []).map((item) => ({ item, searching: true })),
    ];
    const incomplete = !snapshot?.ok || snapshot.coverage?.accounts !== "available" || snapshot.coverage?.quotas !== "available" ||
      !!error || !!search?.loading || !!search?.error || search?.ok === false;
    const detail = coverageText(items, incomplete, f);
    if (coverage.textContent !== detail) coverage.textContent = detail;

    const shown = items.filter(({ item }) => item.status === "available" || item.status === "stale");
    const isPlan = ({ item, searching }) => !searching && (item.kind === "subscription" || item.kind === "plan");
    state.plans = sectionFrom(reuseSections && state.plans, shown.filter(isPlan),
      (entries) => quotaPanel(entries, f, "plans", t.share, openDetails, openTrend));
    state.keys = sectionFrom(reuseSections && state.keys, shown.filter((entry) => !isPlan(entry)),
      (entries) => quotaPanel(entries, f, "keys", t.available, openDetails, openTrend));
    state.unavailable = sectionFrom(reuseSections && state.unavailable, items.filter(({ item }) => item.status === "unavailable"),
      (entries) => unavailablePanel(entries, f, openTrend));

    // Reserve the same width this primary snapshot started with while the
    // optional search source settles, even if that source has no readable keys.
    state.split = Boolean(state.plans && (state.keys || search?.loading || (samePrimary && state.split)));
    const gridClass = state.split && !state.keys ? "balance-grid reserve-key-column" : "balance-grid";
    if (grid.className !== gridClass) grid.className = gridClass;
    updateChildren(grid, [state.plans?.node, state.keys?.node].filter(Boolean));

    const content = [];
    if (grid.childElementCount) content.push(grid);
    if (state.unavailable) content.push(state.unavailable.node);

    const notes = new Set();
    if (loading && !snapshot?.ok) notes.add(t.loading);
    if (error && snapshot?.ok) notes.add(t.refreshError);
    else if (error || snapshot?.ok === false) notes.add(t.gatewayError);
    if (snapshot?.ok && snapshot.coverage?.accounts === "unsupported") notes.add(t.missingInventory);
    else if (snapshot?.ok && snapshot.coverage?.accounts !== "available") notes.add(t.incompleteInventory);
    if (snapshot?.ok && snapshot.coverage?.quotas !== "available") notes.add(t.incompleteQuotas);
    if (search?.loading && !search.ok) notes.add(t.searchLoading);
    if (search?.error && search.ok) notes.add(t.refreshError);
    else if (search?.error || search?.ok === false) notes.add(t.searchError);
    if (!items.length && !notes.size) notes.add(t.empty);
    const nextNotes = new Map();
    for (const text of notes) {
      let note = state.notes.get(text);
      if (!note) {
        note = element("p", "balance-note", text);
        note.setAttribute("role", "status");
      }
      nextNotes.set(text, note);
      content.push(note);
    }
    state.notes = nextNotes;
    state.snapshot = snapshot;
    state.lang = lang;
    renderedByPanel.set(panel, state);
    updateChildren(panel, content);
  }

  globalThis.UsagePlusBalances = {
    paint,
    windowLabel: (name, lang) => windowName(name, formatters(lang).t),
  };
})();
