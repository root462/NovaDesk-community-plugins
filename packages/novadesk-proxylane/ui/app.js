"use strict";

const params = new URLSearchParams(location.search);
const lang = /^zh/i.test(params.get("lang") || navigator.language || "") ? "zh" : "en";
document.documentElement.lang = lang;
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : params.get("theme") === "light" ? "light" : "";

const T = {
  en: {
    title: "ProxyLane: one IP per account",
    lead: "Every account on its own clean IP.",
    connect: "Connect ProxyLane",
    connecting: "Waiting for sign-in…",
    connectHint: "Sign in in your browser, then come back.",
    retry: "Try again",
    needIp: "{n} of {total} accounts need their own IP.",
    pastingNow: "{n} copied, waiting for paste in novadesk.",
    stillFrom: "Still leaves from {where}.",
    daysLeft: "{n} days",
    noNameless: "Your free IPs all have names, so none were picked. Pick one by hand, or get {n} more below.",
    allGood: "Every account has its own IP.",
    signOut: "Sign out",
    picked: "Picked {k} free {ipWord}; get {n} more below.",
    pickedAll: "Picked {k} free {ipWord}. Every account is covered.",
    covered: "Every account has an IP or one on the way.",
    onTheWay: "⏳ IP on the way",
    late: "Taking long?",
    help: "Help",
    accountsTitle: "Your accounts",
    checkAll: "Check all accounts",
    checking: "Checking…",
    giveAll: "Give each account its own IP",
    colAccount: "Account",
    colProxy: "Proxy",
    colExit: "Leaves from",
    colStatus: "Status",
    colStatic: "Static IP",
    colNewProxy: "Give it",
    own: "This computer leaves from {ip} · {where}",
    noAccounts: "No accounts found yet. Sign in to Claude, Codex or another subscription in novadesk, then check again.",
    gatewayDown: "novadesk's gateway didn't answer ({error}), so accounts can't be listed. Keep novadesk open and check again.",
    levelAccount: "its own",
    levelProvider: "provider's",
    levelGlobal: "novadesk's global",
    levelSystem: "none",
    direct: "none (direct)",
    ok: "OK",
    stDirect: "No proxy",
    tipDirect: "It leaves from this computer.",
    tipDirectShared: "It leaves from this computer, like {who}.",
    stShared: "Shared IP",
    tipShared: "Same IP as {who}.",
    stUnreachable: "Proxy down",
    tipUnreachable: "Not reachable: {error}.",
    stSocks: "Not checked",
    tipSocks: "SOCKS5 can't be checked here; add the HTTP address.",
    notChecked: "Not checked",
    checkFirst: "Press Check all accounts to see where each account leaves from.",
    pick: "Choose an IP…",
    noFree: "Get more below",
    copyFor: "Copy",
    copied: "Copied",
    pasteHint: "Copied. In novadesk: Providers › {provider} › Proxy › this account › Custom › paste › Save.",
    labeledAs: "Named “{note}” in ProxyLane.",
    keeps: "keeps its own",
    mineTitle: "Your static IPs",
    mineLocked: "Connect to see your IPs and their labels.",
    mineEmpty: "No static IPs yet.",
    mineCount: "{n} IPs · {free} free",
    colIp: "IP",
    colLabel: "Label",
    colUsedBy: "Used by",
    colEnds: "Left",
    freeIp: "free",
    getTitle: "Need more static IPs?",
    getLead: "Home ISP IPs that never change, one per account. Order them on proxylane.dev; they show up here once ready.",
    getIps: "Get static IPs on proxylane.dev ↗",
    getOpened: "Opened proxylane.dev in your browser. New IPs appear under Your static IPs when they're ready.",
    promoLabel: "−20% on your first order with",
    copyCode: "Copy code",
    codeCopied: "Copied",
    needProxies: "Need proxies?",
    needProxiesLead: "Static ISP, residential and mobile IPs on proxylane.dev.",
    getProxies: "Get proxies on proxylane.dev ↗",
    ip1: "IP",
    ipMany: "IPs",
    stWaiting: "Paste in novadesk",
    tipWaiting: "Copied, not in use yet.",
    steps: "In novadesk: Providers › {provider} › Proxy › {account} › Custom › paste › Save",
    recheck: "Done, check again",
    preparing: "Preparing {n} {ipWord}, usually 5–30 min",
    waitingUse: "{who} (not applied)",
    pasteTitle: "Have proxies from somewhere else?",
    matchLead: "Paste one proxy per line. Each is checked first, then matched to an account, one each.",
    placeholder: "host:port:user:pass\nhttp://user:pass@host:port",
    replaceAll: "Also replace proxies accounts already have",
    match: "Check and match",
    matching: "Checking proxies…",
    noneLeft: "no proxy left",
    copy: "Copy",
    rejected: "Skipped lines that aren't proxies: {n}.",
    dead: "Left out proxies that didn't answer: {n}.",
    spare: "Spare proxies: {n}.",
    sameIp: "Left out proxies whose IP an account already uses: {n}.",
    loginWrong: "wrong login or password",
    sameCountry: "All in {country}.",
    howTo: "To set one: in novadesk open Providers › {provider} › Proxy, pick the account's line, choose Custom, paste the address and Save. Then press Check all accounts above.",
    privacy: "Check all accounts asks proxylane.dev for this computer's address and each proxy's exit address. Account emails, keys and prompts never leave this computer.",
    privacyTip: "The check calls proxylane.dev/tools/api/my-ip once directly and once through each account's proxy. An IP you give an account is named after the account's label in ProxyLane.",
    error: "Something went wrong: {error}",
  },
  zh: {
    title: "ProxyLane：每个账号一个 IP",
    lead: "每个账号一个干净的 IP。",
    connect: "连接 ProxyLane",
    connecting: "等待登录…",
    connectHint: "在浏览器登录后回到这里。",
    retry: "重试",
    needIp: "{total} 个账号中有 {n} 个需要独立 IP。",
    pastingNow: "{n} 个已复制，等待在 novadesk 粘贴。",
    stillFrom: "目前仍从 {where} 出去。",
    daysLeft: "{n} 天",
    noNameless: "空闲 IP 都有名字，未自动选择。可手动选择，或在下面再获取 {n} 个。",
    allGood: "每个账号都有独立 IP。",
    signOut: "退出",
    picked: "已选 {k} 个空闲 IP，还需在下面再获取 {n} 个。",
    pickedAll: "已选 {k} 个空闲 IP，所有账号都已覆盖。",
    covered: "每个账号都有 IP，或有 IP 正在准备。",
    onTheWay: "⏳ IP 准备中",
    late: "等太久？",
    help: "帮助",
    accountsTitle: "你的账号",
    checkAll: "检查所有账号",
    checking: "检查中…",
    giveAll: "给每个账号分配独立 IP",
    colAccount: "账号",
    colProxy: "代理",
    colExit: "出口",
    colStatus: "状态",
    colStatic: "静态 IP",
    colNewProxy: "分配",
    own: "本机出口 {ip} · {where}",
    noAccounts: "还没有账号。先在 novadesk 里登录 Claude、Codex 等订阅，再检查一次。",
    gatewayDown: "novadesk 网关没有响应（{error}），无法列出账号。保持 novadesk 打开后再检查。",
    levelAccount: "账号自己的",
    levelProvider: "供应商的",
    levelGlobal: "novadesk 全局",
    levelSystem: "无",
    direct: "无（直连）",
    ok: "正常",
    stDirect: "无代理",
    tipDirect: "从本机直连出去。",
    tipDirectShared: "从本机直连出去，与 {who} 相同。",
    stShared: "共用 IP",
    tipShared: "与 {who} 同一个 IP。",
    stUnreachable: "代理不通",
    tipUnreachable: "连不上：{error}。",
    stSocks: "未检查",
    tipSocks: "这里无法检查 SOCKS5，请填 HTTP 地址。",
    notChecked: "未检查",
    checkFirst: "点击“检查所有账号”，查看每个账号从哪个 IP 出去。",
    pick: "选择 IP…",
    noFree: "在下面获取",
    copyFor: "复制",
    copied: "已复制",
    pasteHint: "已复制。在 novadesk：供应商 › {provider} › 代理 › 该账号 › 自定义 › 粘贴 › 保存。",
    labeledAs: "已在 ProxyLane 命名为“{note}”。",
    keeps: "保留原代理",
    mineTitle: "你的静态 IP",
    mineLocked: "连接后查看你的 IP 和标签。",
    mineEmpty: "还没有静态 IP。",
    mineCount: "{n} 个 IP · {free} 个空闲",
    colIp: "IP",
    colLabel: "标签",
    colUsedBy: "使用者",
    colEnds: "剩余",
    freeIp: "空闲",
    getTitle: "需要更多静态 IP？",
    getLead: "不会变的家庭宽带 IP，一个账号一个。在 proxylane.dev 下单，就绪后会显示在这里。",
    getIps: "前往 proxylane.dev 获取静态 IP ↗",
    getOpened: "已在浏览器打开 proxylane.dev。新 IP 就绪后会出现在“你的静态 IP”里。",
    promoLabel: "首单立减 20%，优惠码",
    copyCode: "复制优惠码",
    codeCopied: "已复制",
    needProxies: "需要代理？",
    needProxiesLead: "proxylane.dev 提供静态 ISP、住宅和移动 IP。",
    getProxies: "前往 proxylane.dev 获取代理 ↗",
    ip1: "IP",
    ipMany: "IP",
    stWaiting: "去 novadesk 粘贴",
    tipWaiting: "已复制，尚未使用。",
    steps: "在 novadesk：供应商 › {provider} › 代理 › {account} › 自定义 › 粘贴 › 保存",
    recheck: "完成，重新检查",
    preparing: "正在准备 {n} 个 IP，通常 5–30 分钟",
    waitingUse: "{who}（未生效）",
    pasteTitle: "有其他来源的代理？",
    matchLead: "每行粘贴一个代理。先逐个检查，再按一个账号一个代理分配。",
    placeholder: "host:port:user:pass\nhttp://user:pass@host:port",
    replaceAll: "已有代理的账号也重新分配",
    match: "检查并分配",
    matching: "正在检查代理…",
    noneLeft: "代理不够",
    copy: "复制",
    rejected: "{n} 行不是代理，已跳过。",
    dead: "{n} 个代理没有响应，未分配。",
    spare: "多出 {n} 个代理。",
    sameIp: "{n} 个代理的 IP 已被其他账号使用，未分配。",
    loginWrong: "用户名或密码错误",
    sameCountry: "全部在 {country}。",
    howTo: "设置方法：在 novadesk 打开 供应商 › {provider} › 代理，选该账号那一行，选“自定义”，粘贴地址并保存。然后点上面的“检查所有账号”。",
    privacy: "“检查所有账号”会向 proxylane.dev 查询本机地址和每个代理的出口地址。账号邮箱、密钥和对话内容不会离开本机。",
    privacyTip: "检查会直接访问一次 proxylane.dev/tools/api/my-ip，并通过每个账号的代理各访问一次。分配给账号的 IP 会在 ProxyLane 用账号标签命名。",
    error: "出错了：{error}",
  },
};

function t(key, vars = {}) {
  const s = T[lang][key] ?? T.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

for (const node of document.querySelectorAll("[data-t]")) node.textContent = t(node.dataset.t);
document.getElementById("lines").placeholder = t("placeholder");
document.getElementById("privacy").title = t("privacyTip");

const $ = (id) => document.getElementById(id);
const ipWord = (n) => t(Number(n) === 1 ? "ip1" : "ipMany");
const COLORS = { gray: "#8a94a3", red: "#dc2626", orange: "#ea580c", amber: "#d97706", yellow: "#ca8a04", green: "#16a34a", teal: "#0d9488", cyan: "#0891b2", blue: "#2563eb", indigo: "#4f46e5", purple: "#9333ea", violet: "#7c3aed", pink: "#db2777" };

const state = { accounts: [], own: null, gatewayError: "", pl: { connected: false, ips: [] }, chosen: new Map(), copied: new Set() };
const keyOf = (row) => `${row.provider}\u0000${row.account}`;

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return node;
}
function cell(text, className) {
  return el("td", { textContent: text ?? "", className: className || "" });
}
function where(c) {
  return [c.city, c.country].filter(Boolean).join(", ") + (c.isp ? ` · ${c.isp}` : "");
}
const BRANDS = { claude: ["#d97757", "C"], codex: ["#111418", "X"], chatgpt: ["#10a37f", "G"], openai: ["#10a37f", "G"], gemini: ["#4285f4", "G"], cursor: ["#111418", "C"] };
function flag(cc) {
  return /^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";
}
/** One line: the provider's mark and the user's label for the account (or its login); the rest in a tooltip. */
function accountCell(row) {
  const [color, letter] = BRANDS[row.provider] || ["#8a94a3", (row.providerName || "?")[0].toUpperCase()];
  const mark = el("span", { className: "mark", textContent: letter });
  mark.style.background = color;
  const td = el("td", { className: "one", title: `${row.providerName}${row.plan ? ` ${row.plan}` : ""} · ${row.account}` }, mark, el("span", { className: row.alias ? "label" : "", textContent: row.alias || row.account }));
  if (row.plan) td.append(el("span", { className: "muted plan", textContent: row.plan }));
  return td;
}
function exitCell(row) {
  const c = row.check;
  if (!c?.ok) return cell("", "one");
  return el("td", { className: "one mono", title: [where(c), row.direct ? t("direct") : row.proxy].filter(Boolean).join("\n") }, `${flag(c.countryCode)} ${c.ip}`.trim());
}
function proxyLabel(row) {
  if (row.direct) return t("direct");
  const level = { account: "levelAccount", provider: "levelProvider", global: "levelGlobal" }[row.level] || "levelSystem";
  return `${row.proxy} · ${t(level)}`;
}
function statusOf(row) {
  if (!row.check) return [t("notChecked"), "muted", ""];
  if (row.issues?.includes("direct")) return [t("stDirect"), "bad", row.sharedWith?.length ? t("tipDirectShared", { who: row.sharedWith.join(", ") }) : t("tipDirect")];
  if (!row.check.ok) return row.check.error === "socks5" ? [t("stSocks"), "warn", t("tipSocks")] : [t("stUnreachable"), "bad", t("tipUnreachable", { error: row.check.error === "login" ? t("loginWrong") : row.check.error })];
  if (row.issues?.includes("shared")) return [t("stShared"), "bad", t("tipShared", { who: row.sharedWith.join(", ") })];
  return [t("ok"), "good", ""];
}
function statusCell(row) {
  const key = keyOf(row);
  const waiting = state.copied.has(key) && row.check?.ip !== state.chosen.get(key);
  const [text, cls, tip] = waiting ? [t("stWaiting"), "warn", t("tipWaiting")] : statusOf(row);
  return el("td", { className: "one", title: tip }, el("span", { className: `pill ${cls}`, textContent: text }));
}
const healthy = (row) => row.check?.ok && !(row.issues ?? []).length && !row.direct;

/** The service writes a per-start token into this page; every /api/ call carries it. */
const TOKEN = document.querySelector('meta[name="proxylane-token"]')?.content || "";

async function api(path, body) {
  const url = `${path}${path.includes("?") ? "&" : "?"}k=${encodeURIComponent(TOKEN)}`;
  const res = await fetch(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  // The service restarted and has a new token: load the page again once to take it.
  if (res.status === 403 && data.reload && !params.has("reauth")) {
    const again = new URL(location.href);
    again.searchParams.set("reauth", "1");
    location.replace(again.toString());
    return new Promise(() => {});
  }
  if (res.status === 401) {
    state.pl = { connected: false, ips: [] };
    renderMe();
    renderMine();
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function showNote(id, text) {
  const node = $(id);
  node.textContent = text;
  node.hidden = !text;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = el("textarea", { value: text });
    document.body.append(area);
    area.select();
    let done = false;
    try { done = document.execCommand("copy"); } catch { done = false; }
    area.remove();
    if (!done) window.prompt(t("copy"), text);
    return done;
  }
}

async function busy(button, label, work) {
  const old = button.textContent;
  button.disabled = true;
  button.textContent = t(label);
  try { await work(); } catch (e) { alert(t("error", { error: e.message })); }
  button.disabled = false;
  button.textContent = old;
}

/* ProxyLane account */

function renderMe() {
  const me = $("me");
  me.replaceChildren();
  if (!state.pl.connected) {
    const b = el("button", { className: "primary", textContent: t("connect") });
    b.onclick = () => connect(b);
    me.append(b);
  } else {
    me.append(
      el("div", { className: "who" }, el("div", { className: "label", textContent: state.pl.email })),
      el("button", { textContent: t("signOut"), onclick: async () => { await api("api/proxylane/logout", {}); state.pl = { connected: false, ips: [] }; state.chosen.clear(); renderAll(); } }),
    );
  }
  for (const b of document.querySelectorAll("button.connect")) b.onclick = () => connect(b);
  $("giveAll").hidden = !state.pl.connected || !state.accounts.some((row) => row.check);
}

async function connect(button) {
  button.disabled = true;
  button.textContent = t("connecting");
  showNote("accountsNote", t("connectHint"));
  try {
    await api("api/proxylane/connect", {});
    for (let i = 0; i < 150; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (i === 30) {
        button.disabled = false;
        button.textContent = t("retry");
        button.onclick = () => connect(button);
      }
      const s = await api("api/proxylane").catch(() => ({ connected: false }));
      if (s.connected) {
        state.pl = s;
        showNote("accountsNote", "");
        renderAll();
        return;
      }
    }
  } catch (e) {
    alert(t("error", { error: e.message }));
  }
  showNote("accountsNote", "");
  renderAll();
}

async function refreshProxyLane() {
  const s = await api("api/proxylane").catch((e) => (e.message === "signed out" ? { connected: false } : null));
  if (s === null) return; // a passing error: keep what the page shows
  state.pl = s.connected ? s : { connected: false, ips: [] };
  for (const [key, ip] of Object.entries(s.assigned || {})) {
    if (!state.chosen.has(key)) {
      state.chosen.set(key, ip);
      state.copied.add(key);
    }
  }
  renderAll();
}

/* accounts */

/** Whether an IP still being prepared will cover this account: the first N uncovered accounts, N being the IPs on the way. */
function onTheWayFor(row) {
  const coming = (state.pl.ips || []).filter((ip) => ip.pending).reduce((n, ip) => n + ip.count, 0);
  const uncovered = state.accounts.filter((r) => !healthy(r) && !state.chosen.has(keyOf(r)));
  const spare = freeIps().length;
  const index = uncovered.indexOf(row) - spare;
  return index >= 0 && index < coming;
}

function freeIps() {
  const taken = new Set([...state.chosen.values()]);
  return state.pl.ips.filter((ip) => !ip.pending && ip.free && !taken.has(ip.ip));
}

function staticCell(row) {
  const td = el("td");
  td.className = "one";
  if (!state.pl.connected) {
    if (!healthy(row)) td.append(el("span", { className: "muted", textContent: "—" }));
    return td;
  }
  const chosen = state.chosen.get(keyOf(row));
  if (!row.check && !chosen) return td;
  if (healthy(row) && !chosen) return td;
  const options = [...freeIps(), ...state.pl.ips.filter((ip) => chosen && !ip.pending && ip.ip === chosen)];
  if (!options.length && !chosen) {
    if (!healthy(row)) td.append(el("span", { className: "muted", textContent: onTheWayFor(row) ? t("onTheWay") : t("noFree") }));
    return td;
  }
  const select = el("select", {}, el("option", { value: "", textContent: t("pick") }));
  for (const ip of options) {
    select.append(el("option", { value: ip.ip, textContent: `${flag(ip.cc)} ${ip.ip}${ip.label ? `  ${ip.label}` : ""}`.trim(), selected: ip.ip === chosen }));
  }
  select.onchange = () => {
    if (select.value) state.chosen.set(keyOf(row), select.value);
    else state.chosen.delete(keyOf(row));
    state.copied.delete(keyOf(row));
    renderAccounts();
  };
  const copy = el("button", { className: state.copied.has(keyOf(row)) ? "" : "primary", textContent: state.copied.has(keyOf(row)) ? t("copied") : t("copyFor"), disabled: !chosen });
  copy.onclick = async () => {
    const out = await api("api/proxylane/assign", { provider: row.provider, account: row.account, ip: chosen }).catch((e) => (alert(t("error", { error: e.message })), null));
    if (!out) return;
    await copyText(out.url);
    state.copied.add(keyOf(row));
    const ip = state.pl.ips.find((i) => i.ip === chosen);
    if (ip) {
      if (out.labeled) ip.note = ip.label = out.note;
      ip.free = false;
      ip.waitingFor = [...new Set([...(ip.waitingFor || []), out.note])];
    }
    renderAccounts();
    renderMine();
  };
  td.append(el("div", { className: "cell-actions" }, select, copy));
  return td;
}

function renderAccounts() {
  const body = $("accounts").tBodies[0];
  body.replaceChildren();
  if (state.gatewayError) showNote("accountsNote", t("gatewayDown", { error: state.gatewayError }));
  else if (!state.accounts.length) showNote("accountsNote", t("noAccounts"));
  const checked = state.accounts.filter((row) => row.check);
  const need = checked.filter((row) => !healthy(row)).length;
  const pasting = checked.filter((row) => state.copied.has(keyOf(row)) && row.check?.ip !== state.chosen.get(keyOf(row))).length;
  $("summary").textContent = checked.length ? (need ? t("needIp", { n: need, total: checked.length }) + (pasting ? ` ${t("pastingNow", { n: pasting })}` : "") : t("allGood")) : state.accounts.length ? t("checkFirst") : "";
  $("summary").className = !checked.length ? "summary muted" : need ? "summary bad" : "summary good";
  $("accounts").hidden = !state.accounts.length;
  for (const row of state.accounts) {
    body.append(el("tr", {}, accountCell(row), exitCell(row), statusCell(row), staticCell(row)));
    const key = keyOf(row);
    if (state.copied.has(key) && row.check?.ip !== state.chosen.get(key)) {
      const again = el("button", { textContent: t("recheck") });
      again.onclick = () => $("checkAll").click();
      const still = row.check?.ok ? ` ${t("stillFrom", { where: `${flag(row.check.countryCode)} ${row.check.ip}`.trim() })}` : "";
      body.append(el("tr", { className: "steps" }, el("td", { colSpan: 4 }, el("span", { textContent: `✓ ${t("copied")} · ${t("steps", { provider: row.providerName, account: row.alias || row.account })}.${still}` }), " ", again)));
    }
  }
}

/* my static IPs */

function renderMine() {
  const connected = state.pl.connected;
  const locked = $("mineLocked");
  const table = $("mine");
  const body = table.tBodies[0];
  body.replaceChildren();
  const ips = state.pl.ips || [];
  table.hidden = !connected || !ips.length;
  locked.hidden = connected && ips.length > 0;
  if (!connected) {
    const b = el("button", { className: "primary connect", textContent: t("connect") });
    b.onclick = () => connect(b);
    locked.replaceChildren(el("p", { textContent: t("mineLocked") }), b);
  } else if (!ips.length) {
    locked.replaceChildren(el("p", { textContent: t("mineEmpty") }));
  }
  const live = ips.filter((i) => !i.pending);
  $("mineCount").textContent = connected && live.length ? t("mineCount", { n: live.length, free: live.filter((i) => i.free).length }) : "";
  for (const ip of ips) {
    if (ip.pending) {
      const help = el("button", { className: "link", textContent: t("help") });
      help.onclick = () => api("api/proxylane/open", { url: state.pl.manageUrl }).catch(() => {});
      body.append(el("tr", {}, el("td", { colSpan: 4, className: "one warn" }, `⏳ ${flag(ip.cc)} ${t("preparing", { n: ip.count, ipWord: ipWord(ip.count) })} · ${t("late")} `, help)));
      continue;
    }
    const label = el("td");
    if (ip.label) {
      const chip = el("span", { className: "chip", textContent: ip.label });
      chip.style.setProperty("--c", COLORS[ip.color] || COLORS.gray);
      label.append(chip, " ");
    }
    if (ip.note) label.append(el("span", { textContent: ip.note }));
    const names = [...(ip.usedBy || []), ...(ip.waitingFor || []).map((who) => t("waitingUse", { who }))];
    const used = names.length ? cell(names.join(", ")) : cell(t("freeIp"), "free");
    label.className = "one";
    used.className += " one";
    body.append(el("tr", {}, el("td", { className: "one mono", title: ip.product }, `${flag(ip.cc)} ${ip.ip}`.trim()), label, used, cell(ip.ends && !Number.isNaN(Date.parse(ip.ends)) ? t("daysLeft", { n: Math.max(0, Math.ceil((Date.parse(ip.ends) - Date.now()) / 86400000)) }) : ip.timeLeft ?? "", `one ${ip.status === "soon" ? "warn" : ""}`)));
  }
}

/* more IPs: ordered on proxylane.dev, never on this page */

/** First-order discount on proxylane.dev (residential, mobile and static ISP). Only text to copy here. */
const PROMO = "NOVADESK20";
for (const node of document.querySelectorAll("[data-promo]")) node.textContent = PROMO;
for (const b of document.querySelectorAll("button.copy-code")) {
  b.onclick = async () => {
    await copyText(PROMO);
    b.textContent = t("codeCopied");
    setTimeout(() => { b.textContent = t("copyCode"); }, 1500);
  };
}
$("getProxies").onclick = () => api("api/proxylane/get-ips", { what: "proxies", lang }).catch((e) => alert(t("error", { error: e.message })));

let watchTimer = 0;
$("getIps").onclick = async () => {
  await api("api/proxylane/get-ips", { what: "ips", lang }).catch((e) => alert(t("error", { error: e.message })));
  showNote("getNote", t("getOpened"));
  // New IPs land in "Your static IPs" by themselves: look again every 30 s for 30 min.
  clearInterval(watchTimer);
  let left = 60;
  watchTimer = setInterval(() => {
    if (--left < 0) return clearInterval(watchTimer);
    if (state.pl.connected) refreshProxyLane();
  }, 30000);
};

/* give every account its own IP */

$("giveAll").onclick = () => busy($("giveAll"), "checking", async () => {
  const out = await api("api/proxylane/plan", {});
  for (const p of out.plan) {
    if (p.ip) state.chosen.set(`${p.provider}\u0000${p.account}`, p.ip);
  }
  renderAccounts();
  if (out.missing) {
    const coming = (state.pl.ips || []).filter((ip) => ip.pending).reduce((n, ip) => n + ip.count, 0);
    const toBuy = Math.max(0, out.missing - coming);
    showNote("accountsNote", toBuy === 0 ? (out.picked ? t("pickedAll", { k: out.picked, ipWord: ipWord(out.picked) }) : t("covered")) : out.picked ? t("picked", { k: out.picked, ipWord: ipWord(out.picked), n: toBuy }) : t("noNameless", { n: toBuy }));
    if (toBuy > 0) $("getIps").scrollIntoView({ behavior: "smooth", block: "center" });
  }
});

/* pasted lists */

function renderPlan(result) {
  const table = $("plan");
  const body = table.tBodies[0];
  body.replaceChildren();
  const notes = [];
  if (result.rejected.length) notes.push(t("rejected", { n: result.rejected.length }));
  const dead = result.proxies.filter((p) => !p.check.ok && p.check.error !== "socks5").length;
  if (dead) notes.push(t("dead", { n: dead }));
  if (result.sameIp) notes.push(t("sameIp", { n: result.sameIp }));
  if (result.spare) notes.push(t("spare", { n: result.spare }));
  const countries = [...new Set(result.proxies.filter((p) => p.check.ok).map((p) => p.check.country))];
  if (countries.length === 1) notes.push(t("sameCountry", { country: countries[0] }));
  showNote("matchNote", notes.join(" "));
  const providers = new Set();
  for (const row of result.plan) {
    const tr = el("tr", {}, accountCell(row));
    if (row.suggested) {
      providers.add(row.providerName);
      const c = row.suggested.check;
      const b = el("button", { textContent: t("copy") });
      b.onclick = async () => { if (await copyText(row.suggested.url)) { b.textContent = t("copied"); setTimeout(() => { b.textContent = t("copy"); }, 1500); } };
      tr.append(cell(row.suggested.masked, "mono"), cell(c.ok ? `${c.ip} · ${where(c)}` : t("stSocks"), "mono"), el("td", {}, b));
    } else {
      tr.append(cell(row.keep ? t("keeps") : t("noneLeft"), "muted"), cell(""), cell(""));
    }
    body.append(tr);
  }
  table.hidden = !result.plan.length;
  const how = $("howTo");
  how.textContent = providers.size ? t("howTo", { provider: [...providers].join(" / ") }) : "";
  how.hidden = !providers.size;
}

function applyAccounts(data) {
  state.accounts = data.accounts;
  state.own = data.own ?? state.own;
  state.gatewayError = data.gatewayError;
}

function renderAll() {
  if (!state.pl.connected) $("paste").open = true;
  renderMe();
  renderAccounts();
  renderMine();
}

$("checkAll").onclick = () => busy($("checkAll"), "checking", async () => {
  applyAccounts(await api("api/check-accounts", {}));
  if (state.pl.connected) await refreshProxyLane();
  else renderAll();
});
$("match").onclick = () => busy($("match"), "matching", async () => renderPlan(await api("api/plan", { text: $("lines").value, replaceAll: $("replaceAll").checked })));

api("api/accounts")
  .then((data) => { applyAccounts(data); renderAll(); refreshProxyLane(); })
  .catch((e) => showNote("accountsNote", t("error", { error: e.message })));
