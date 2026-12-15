// The table's model: pure functions of the figures the service gives —
// which column a window goes in, a row's state by its windows, the
// heading's counts — drawn as novadesk's own Usage table draws them (its
// quotatable.js). A plain script, so the page loads it and the tests load
// the same file.
globalThis.UsageStates = (function () {
  const TABLE_COLUMNS = 4; // the columns most rows have, a length's first
  const WORST = ["out", "err", "on", "off"]; // a provider's accounts, by its worst one
  // The window's colours, the ones its bridge gives a page (novadesk's
  // pluginpages.js names these): where.js sends them in the service page's
  // address, and the page sets them on its root, over novadesk's own values
  // in the stylesheet — so it draws in the accent novadesk's reader chose
  const TOKENS = ["bg", "card", "fg", "fg-2", "muted", "faint", "line", "accent", "accent-soft", "accent-fg", "green", "red", "amber", "font", "code"];

  const round = (v) => Math.max(0, Math.min(100, Math.round(v)));
  // A window with no share said (a text row), or a wallet's balance
  const noShare = (w) => !!w.text || w.used == null || w.balance != null;
  // left: the share a window has left, 0-100; null when it has none
  const left = (w) => (noShare(w) ? null : 100 - round(w.used));

  // spanOf: a window's length in hours from its name ("5 hours", "Weekly",
  // "MCP · Month" by a part of it); Infinity when its name says none
  const spanOf = (name) => {
    const n = String(name ?? "").trim().toLowerCase();
    const word = { daily: 24, day: 24, weekly: 168, week: 168, monthly: 720, month: 720 }[n];
    if (word) return word;
    const m = /^(\d+)\s*(h|hours?|d|days?|w|weeks?)$/.exec(n);
    return m ? +m[1] * { h: 1, d: 24, w: 168 }[m[2][0]] : Infinity;
  };
  const partsOf = (name) => String(name ?? "").split(" · ");
  // hoursOf: how long a window runs, by the period novadesk sends, else by
  // its name or a part of it; a month is 720 whatever its days
  const hoursOf = (w) => {
    const h = w.period > 0 ? Math.round(w.period / 3600) : Math.min(...partsOf(w.name).map(spanOf));
    return h >= 28 * 24 && h <= 31 * 24 ? 720 : h;
  };
  // labelOf: what a window is called in its length's column when not for
  // the length alone ("MCP" of "MCP · Month")
  const labelOf = (w) => partsOf(w.name).filter((p) => spanOf(p) === Infinity).join(" · ");
  const SPAN_HEAD = { 5: "5 hours", 24: "1 day", 168: "7 days", 720: "Month" };
  // columnOf: the column a window goes in: its length's (headed by a name
  // of one of its windows that says the length alone, else the length's
  // own), else one named for it
  const columnOf = (w) => {
    const h = hoursOf(w);
    if (h === Infinity) return { key: "n:" + w.name, head: w.name };
    const n = spanOf(w.name);
    const own = n === h || (h === 720 && n >= 28 * 24 && n <= 31 * 24);
    return { key: "s:" + h, head: own ? w.name : SPAN_HEAD[h] || (h % 24 ? `${h} h` : `${h / 24} days`) };
  };

  // families: a card's windows by family, when several of one family tell
  // its tiers — the most used of each stands for it, named by the family
  const families = (ws) => {
    if (!ws.some((w) => w.family)) return ws;
    const groups = new Map();
    for (const w of ws) {
      const k = w.family ? "f:" + w.family : "w:" + groups.size;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(w);
    }
    if (groups.size === ws.length) return ws;
    const soon = (w) => (w.resetsAt ? Date.parse(w.resetsAt) : Infinity);
    const top = (tiers) => tiers.reduce((a, b) => (b.used > a.used || (b.used === a.used && soon(b) < soon(a)) ? b : a));
    return [...groups.values()].map((tiers) => (tiers[0].family ? { ...top(tiers), name: tiers[0].family } : tiers[0]));
  };

  // alarm: a window that stops the account and is used up, its reset not
  // come yet. Windows that don't stop it never raise the alarm: one set
  // aside (the month's MCP calls beside Zhipu's five hours), one on
  // credits (a booster pack keeps the key going), a wallet's balance.
  const alarm = (w, now = Date.now()) => !!w && !w.aside && !w.unlimited && !w.text && w.balance == null
    && !w.credits && !w.extra && w.used != null && round(w.used) >= 100
    && !(w.resetsAt && Date.parse(w.resetsAt) <= now);

  // state: "err" when its reading failed; "out" when a window it can't
  // spend is used up, whatever the switch says (the alarm comes first);
  // "off" when it is switched off; else "on"
  const state = (row, ws, now = Date.now()) => row.error || row.teamError ? "err"
    : ws.some((w) => alarm(w, now)) ? "out" : row.off ? "off" : "on";

  // build is what the page draws of the service's rows: the columns, the
  // rows put in them, grouped as a provider's accounts are together, and
  // the counts of each state.
  function build(rows, now = Date.now()) {
    const items = rows.map((row, order) => {
      const ws = row.error ? [] : families(Array.isArray(row.windows) ? row.windows : []);
      return { row, order, ws, state: state(row, ws, now), cols: new Map(), extra: [] };
    });
    // the columns most rows have, each headed by the name most of its
    // windows have; a length's come first, the shortest first
    const count = new Map(), heads = new Map();
    for (const r of items) {
      for (const k of new Set(r.ws.map((w) => columnOf(w).key))) count.set(k, (count.get(k) || 0) + 1);
      for (const x of r.ws) {
        const { key, head } = columnOf(x);
        if (!heads.has(key)) heads.set(key, new Map());
        heads.get(key).set(head, (heads.get(key).get(head) || 0) + 1);
      }
    }
    const headOf = (k) => [...heads.get(k)].sort(([x, a], [y, b]) => b - a || /^\d/.test(y) - /^\d/.test(x))[0][0];
    const hours = (k) => (k.startsWith("s:") ? +k.slice(2) : Infinity);
    const columns = [...count.keys()].map((k, i) => [k, i])
      .sort(([a, i], [b, j]) => (hours(a) === Infinity) - (hours(b) === Infinity) || count.get(b) - count.get(a) || i - j)
      .slice(0, TABLE_COLUMNS).sort(([a, i], [b, j]) => hours(a) - hours(b) || i - j)
      .map(([k]) => ({ key: k, head: headOf(k) }));
    const inTable = new Set(columns.map((c) => c.key));
    // what a window is called in its cell: named when the column doesn't
    // already say what it is
    const nameOf = (w, here, c) => c.key.startsWith("s:")
      ? labelOf(w) || (here.length > 1 ? w.name : "")
      : here.length > 1 || w.name !== c.head ? w.name : "";
    for (const r of items) {
      for (const c of columns) {
        const here = r.ws.filter((w) => columnOf(w).key === c.key);
        r.cols.set(c.key, here.map((w) => ({ w, name: nameOf(w, here, c) })));
      }
      r.extra = r.ws.filter((w) => !inTable.has(columnOf(w).key)).map((w) => ({ w, name: w.name }));
    }
    // a balance beside windows, or alone when no row has a window
    const more = items.some((r) => r.extra.length || (r.row.balance && r.ws.length))
      || (!columns.length && items.some((r) => r.row.balance));

    // a provider's accounts together, as its card has them (rows naming one)
    const groups = [];
    for (const r of items) {
      const g = r.row.user && groups.find((x) => x.rows[0].row.user && x.rows[0].row.provider === r.row.provider);
      if (g) g.rows.push(r);
      else groups.push({ provider: r.row.provider, name: r.row.name || r.row.provider, rows: [r] });
    }
    for (const g of groups) {
      g.several = g.rows.length > 1;
      g.state = WORST.find((s) => g.rows.some((r) => r.state === s));
      g.off = g.rows.every((r) => r.row.off);
    }
    const counts = { on: 0, out: 0, off: 0, err: 0 };
    for (const r of items) counts[r.state]++;
    return { columns, more, groups, counts, accounts: items.some((r) => !!r.row.user) };
  }

  // mean: a column's share left over a provider's accounts, the mean of
  // those that have one; null when none does
  function mean(rows, key) {
    const v = rows.map((r) => (r.cols.get(key) || []).map((x) => left(x.w))).flat().filter((x) => x !== null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  }

  return { alarm, state, left, noShare, TOKENS, columnOf, build, mean };
})();
