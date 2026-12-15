// The page: asks the service for the figures (api/state) and draws them as
// novadesk's own Usage table draws them — the same markup and class names
// (its quotatable.js), so that the copies of its rules in style.css draw it
// alike: a row an account, its figure the share left over a bar in the
// window's accent, its mark by its name. A row's ground is the account's
// state — its figure the share left, as the vendor's own page says it.
// Everything it is given goes in as text, never as markup.
// Loaded as a plain script after model.js.
(async () => {
  const U = globalThis.UsageStates;
  if (!U) return;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const params = new URLSearchParams(location.search);
  const zh = params.get("lang") === "zh";
  const t = (zhText, enText) => (zh ? zhText : enText);
  const key = document.querySelector('meta[name="usage-states-key"]')?.content ?? "";

  const root = document.documentElement;
  const theme = params.get("theme");
  root.lang = zh ? "zh-CN" : "en";
  root.dataset.theme = theme === "dark" || theme === "light" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  // the window's own colours, come in the address (page/where.js): novadesk's
  // theme as its window computed it, the accent its reader chose among it.
  // The stylesheet's are novadesk's own for a page opened by itself
  for (const name of U.TOKENS) {
    const value = params.get(name);
    if (value && value.length <= 400 && !/[;{}<>\\]/.test(value)) root.style.setProperty("--" + name, value);
  }
  document.title = t("用量状态", "Usage states");
  $("title").textContent = t("用量状态", "Usage states");
  $("refresh").textContent = t("刷新", "Refresh");
  $("loading").textContent = t("正在读取…", "Reading…");
  $("legend").replaceChildren(...[
    ["on", "在用", "At work"],
    ["out", "用尽", "Used up"],
    ["off", "已关闭", "Switched off"],
    ["err", "读不到", "Not read"],
  ].map(([state, zhText, enText]) => el("span", "key " + state, t(zhText, enText))));

  const num = new Intl.NumberFormat(zh ? "zh-CN" : "en");
  const clockFmt = new Intl.DateTimeFormat(zh ? "zh-CN" : "en", { hour: "2-digit", minute: "2-digit" });
  const dayFmt = (options) => new Intl.DateTimeFormat(zh ? "zh-CN" : "en", options);
  const HEADS = { "5 hours": "5 小时", "7 days": "7 天", "1 day": "1 天", Month: "本月" }; // novadesk's own names of the lengths
  const UNITS = { credits: "积分" };
  const unit = (u) => (zh ? UNITS[u] : u) || "";
  const opened = new Set(); // the providers whose accounts are unfolded
  let reloaded = 0;

  const leftWords = (share) => (zh ? `剩 ${share}%` : `${share}% left`);
  const pad = (n) => String(n).padStart(2, "0");
  const clock = (at) => `${pad(new Date(at).getHours())}:${pad(new Date(at).getMinutes())}`;
  // resetClock: when a window starts again — "14:30", "tomorrow 09:00",
  // "Thu 14:30", else "Oct 12 08:05" — as novadesk's table says it
  const resetClock = (at, now) => {
    const time = clockFmt.format(at);
    const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const days = Math.round((day(at) - day(now)) / 864e5);
    if (days <= 0) return time;
    if (days === 1) return zh ? `明天 ${time}` : `tomorrow ${time}`;
    if (days <= 6 - ((now.getDay() + 6) % 7)) return dayFmt({ weekday: "short" }).format(at) + " " + time;
    return dayFmt({ month: "short", day: "numeric" }).format(at) + " " + time;
  };

  // svg: a stroked path in a 16-box, as novadesk's svg() draws one
  const NS = "http://www.w3.org/2000/svg";
  const svg = (d, size = 12, stroke = 1.6) => {
    const box = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 16 16", width: size, height: size })) box.setAttribute(k, String(v));
    for (const [k, v] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": stroke, "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, String(v));
    box.append(path);
    return box;
  };
  const CHEV_R = "m6.5 4.5 3 3.5-3 3.5";

  // icon: a provider's mark as novadesk's icon() draws it for its table — a
  // colour one a picture, a mono one a mask in the text's colour; a name
  // that is none of its marks, or one that fails to load, its generic one.
  // The marks are novadesk's own (ui/icons), served as it serves them.
  const PNG = new Set(["aigocode", "crush", "zcode", "alma", "hanako", "cindy", "lody", "typesafe", "atomcode", "snow", "mlx-serve", "gpustack", "mothx", "zoo-code", "kimi-code-desktop", "catpaw", "openbot", "avibe", "kun", "nowledge-mem", "orca", "pi-desktop", "popagent", "hindsight", "copilot-app"]);
  const GENERIC = "M8 2.2 13.2 5.1v5.8L8 13.8 2.8 10.9V5.1Z M8 8v5.8 M2.8 5.1 8 8l5.2-2.9";
  function icon(name) {
    const box = el("span", "ic");
    const generic = () => {
      box.classList.add("generic");
      box.append(svg(GENERIC, 16, 1.4));
      return box;
    };
    if (typeof name !== "string" || !/^[a-z0-9-]+$/.test(name) || name === "generic") return generic();
    // a mask that fails to load draws nothing, and says nothing: each is tried once
    const file = `icons/${name}.${PNG.has(name) ? "png" : "svg"}`;
    const plain = () => box.replaceWith(icon("generic"));
    box.dataset.icon = name;
    if (name.endsWith("-color") || PNG.has(name)) {
      const img = el("img");
      img.alt = "";
      img.draggable = false;
      img.addEventListener("error", plain, { once: true });
      img.src = file;
      box.append(img);
    } else {
      const mask = el("span", "mask");
      mask.style.setProperty("--i", `url("${new URL(file, document.baseURI).href}")`);
      box.append(mask);
      const probe = new Image();
      probe.addEventListener("error", plain, { once: true });
      probe.src = file;
    }
    return box;
  }

  // windowText: a window's figure in words, when it has no share
  const windowText = (w) => {
    if (w.unlimited) return t("不限量", "Unlimited");
    if (w.balance != null) return `${num.format(w.balance)} ${unit(w.unit)}`.trim() + t(" 剩", " left");
    return w.display || t("没有读数", "No allowance reported");
  };

  // windowCell: a window's share used and its bar, a team's credits, and
  // when it starts again; named when its column doesn't say what it is
  function windowCell({ w, name }, now) {
    const box = el("div", "qt-win");
    const left = U.left(w);
    const top = el("div", "qt-fig");
    if (name) top.append(el("span", "qt-name", name), " ");
    top.append(el("span", "qt-n", left == null ? windowText(w) : leftWords(left)));
    box.append(top);
    const notes = [];
    if (left != null) {
      const track = el("div", "quota-track");
      const fill = el("i");
      fill.style.width = left + "%";
      track.append(fill);
      box.append(track);
      if (U.alarm(w, now)) box.classList.add("qt-spent");
      notes.push(leftWords(left));
    }
    if (w.amount != null && w.limit != null) {
      // a team's credits: what's left of the window's whole count
      const counted = zh ? `剩 ${num.format(w.amount)} / 共 ${num.format(w.limit)} ${unit(w.unit)}`.trim()
        : `${num.format(w.amount)} of ${num.format(w.limit)} ${unit(w.unit) || "credits"} left`;
      notes.push(counted);
      box.append(el("div", "qt-count", counted));
    }
    if (w.resetsAt) {
      const at = Date.parse(w.resetsAt);
      const said = at > now ? resetClock(new Date(at), new Date(now)) : t("重置时间已过", "Reset time passed");
      notes.push(t("重置 ", "resets ") + said);
      box.append(el("div", "qt-reset", said));
    }
    box.title = [w.name, ...notes].filter(Boolean).join(" · ");
    return box;
  }

  const shortError = (row) => {
    const message = row.teamError || row.error || "";
    if (row.teamRefused) return t("智谱没接受这个 Key：过期、被删或填错了", "Zhipu refused this key: expired, deleted or mistyped");
    if (/sign in|refused this account/i.test(message)) return t("登录已失效：在 novadesk 的供应商页重新登录", "Sign-in refused: sign in to it again in novadesk");
    return message.length > 90 ? message.slice(0, 90) + "…" : message || t("没有读到额度", "Allowance unavailable");
  };

  // who: a row's first cell, as novadesk's table has it — the provider's mark
  // and name (an account's own name is in the Account column), its plan,
  // and what else is to be said of it
  function who(row, state, account) {
    const td = el("td", "qt-sub");
    if (!account) {
      const id = el("div", "qt-id");
      id.append(icon(row.icon), el("b", "", row.name || row.provider));
      if (state === "off") id.append(el("span", "badge off", t("已关闭", "Switched off")));
      td.append(id);
    }
    if (row.plan || row.team) {
      const plan = el("span", "plan");
      if (row.team) {
        // what novadesk's own page shows for the same key: the person's plan
        const badge = el("span", "badge team", t("团队套餐", "Team plan"));
        const own = (row.novadesk?.windows || []).map((w) => `${HEADS[w.name] || w.name} ${Math.round(w.used ?? 0)}%`).join(" · ");
        badge.title = t("按团队的额度接口查询（type=2）。novadesk 自己的用量页按个人套餐显示",
          "Asked at the team's quota API (type=2). novadesk's own Usage page shows the personal plan") + (own ? "：" + own : "");
        plan.append(badge);
      }
      plan.append(row.plan || "");
      td.append(plan);
    }
    const warn = row.teamError
      ? t("团队额度没读到，下面是 novadesk 显示的个人套餐：", "The team's quota wasn't read; novadesk's reading of the personal plan follows: ") + row.teamError
      : row.ownError ? t("额度没读到：", "Allowance not read: ") + row.ownError : "";
    if (warn) td.append(el("span", "plan note", warn));
    return td;
  }

  let last = null;

  // draw: the heading's counts, and the table
  function draw(data) {
    const now = Date.parse(data.now) || Date.now();
    const { columns, more, groups, counts, accounts } = U.build(Array.isArray(data.rows) ? data.rows : [], now);
    const span = columns.length + (more ? 1 : 0); // the cells a message takes the place of
    const total = counts.on + counts.out + counts.off + counts.err;

    $("count").textContent = [
      t(`${total} 个账号`, `${total} accounts`),
      t(`${counts.on} 在用`, `${counts.on} at work`),
      counts.out ? t(`${counts.out} 用尽`, `${counts.out} used up`) : "",
      counts.off ? t(`${counts.off} 已关闭`, `${counts.off} switched off`) : "",
      counts.err ? t(`${counts.err} 读不到`, `${counts.err} not read`) : "",
    ].filter(Boolean).join(" · ");
    $("at").textContent = t("更新于 ", "Updated ") + clock(now);

    const notice = $("notice");
    notice.textContent = data.gateway?.error ? t("连不上 novadesk 的网关：", "novadesk's gateway didn't answer: ") + data.gateway.error : "";
    notice.hidden = !data.gateway?.error;

    const wrap = el("div", "qt-wrap");
    const table = el("table", "qt" + (groups.some((g) => g.several) ? " grouped" : ""));
    const head = el("tr");
    head.append(el("th", "qt-sub", t("供应商", "Subscription")));
    if (accounts) head.append(el("th", "qt-acct", t("账号", "Account")));
    for (const c of columns) head.append(el("th", "qt-w", HEADS[c.head] || c.head));
    if (more) head.append(el("th", "qt-w", t("其他", "Other")));
    const thead = el("thead");
    thead.append(head);
    table.append(thead);

    const body = el("tbody");
    // bar: a column's share over a provider's accounts together, their mean
    const bar = (left) => {
      const box = el("div", "qt-win");
      const fig = el("div", "qt-fig");
      fig.append(el("span", "qt-n", leftWords(left)));
      const track = el("div", "quota-track");
      const fill = el("i");
      fill.style.width = left + "%";
      track.append(fill);
      box.append(fig, track);
      return box;
    };
    for (const g of groups) {
      if (g.several) {
        // a provider's accounts are one row, as its worst account, folded
        // until it is clicked
        const open = opened.has(g.provider);
        const tr = el("tr", "qt-group qt-" + g.state);
        tr.dataset.provider = g.provider;
        const sub = el("td", "qt-sub");
        const fold = el("button", "qt-id qt-fold");
        fold.type = "button";
        fold.setAttribute("aria-expanded", String(open));
        const chev = el("span", "chev");
        chev.append(svg(CHEV_R, 10, 1.6));
        fold.append(chev, icon(g.rows[0].row.icon), el("b", "", g.name));
        if (g.off) fold.append(el("span", "badge off", t("已关闭", "Switched off")));
        sub.append(fold);
        const count = t(`${g.rows.length} 个账号`, `${g.rows.length} accounts`);
        if (accounts) tr.append(sub, el("td", "qt-acct qt-count", count));
        else {
          sub.append(el("span", "plan qt-count", count));
          tr.append(sub);
        }
        for (const c of columns) {
          const left = U.mean(g.rows, c.key);
          const cell = el("td", "qt-w");
          if (left != null) cell.append(bar(left));
          tr.append(cell);
        }
        if (more) tr.append(el("td", "qt-w qt-other"));
        tr.onclick = () => {
          if (opened.has(g.provider)) opened.delete(g.provider);
          else opened.add(g.provider);
          draw(last);
        };
        body.append(tr);
        if (!open) continue;
      }
      for (const r of g.rows) {
        const { row } = r;
        const tr = el("tr", "qt-" + r.state + (g.several ? " qt-kid" : ""));
        tr.dataset.provider = row.provider;
        tr.append(who(row, r.state, g.several));
        if (accounts) {
          const a = el("td", "qt-acct");
          a.append(el("div", "subscription-account", row.user || ""));
          tr.append(a);
        }
        if (r.state === "err") {
          const message = el("td", "qt-msg", shortError(row));
          message.colSpan = span;
          message.title = row.teamError || row.error || "";
          tr.append(message);
        } else if (row.balance && !r.ws.length) {
          const balance = el("td", "qt-msg", row.balance + t(" 剩", " left"));
          balance.colSpan = span;
          tr.append(balance);
        } else {
          for (const c of columns) {
            const cell = el("td", "qt-w");
            for (const item of r.cols.get(c.key) || []) cell.append(windowCell(item, now));
            tr.append(cell);
          }
          if (more) {
            const cell = el("td", "qt-w qt-other");
            for (const item of r.extra) cell.append(windowCell(item, now));
            if (row.balance && r.ws.length) cell.append(el("div", "qt-fig", row.balance + t(" 剩", " left")));
            tr.append(cell);
          }
        }
        body.append(tr);
      }
    }
    if (!groups.length) {
      const message = el("td", "qt-msg", t("没有可显示的额度", "No allowance to show"));
      message.colSpan = 1 + span + (accounts ? 1 : 0);
      const empty = el("tr");
      empty.append(message);
      body.append(empty);
    }
    table.append(body);
    wrap.append(table);
    const holder = $("table");
    const top = holder.querySelector(".qt-wrap")?.scrollTop ?? 0;
    holder.replaceChildren(wrap);
    wrap.scrollTop = top;
  }

  let busy = false;
  async function load(refresh = false) {
    if (busy) return;
    busy = true;
    $("refresh").disabled = true;
    try {
      const res = await fetch("api/state" + (refresh ? "?refresh=1" : ""), { headers: { "x-plugin-key": key }, cache: "no-store" });
      if (res.status === 401 && Date.now() - reloaded > 30_000) {
        // the service started again with a key of its own, and this page
        // still holds the old one: ask for the page again
        reloaded = Date.now();
        location.reload();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      last = await res.json();
      draw(last);
    } catch (err) {
      const notice = $("notice");
      notice.textContent = t("页面的服务没应答：", "The page's service didn't answer: ") + String(err?.message || err);
      notice.hidden = false;
    } finally {
      busy = false;
      $("refresh").disabled = false;
    }
  }

  $("refresh").onclick = () => load(true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) load(); }, 60_000);
  $("loading").hidden = false;
  await load();
  // the table takes the loading line's place; when nothing was drawn, the
  // line goes and the notice stays
  const loading = $("loading");
  if (loading) loading.hidden = true;
})();
