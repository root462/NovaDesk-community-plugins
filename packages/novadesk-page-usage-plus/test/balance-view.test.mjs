import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.className = "";
    this.attributes = {};
    this.values = {};
    this.dataset = {};
    this.classList = { add: (name) => { this.className += ` ${name}`; } };
    this.style = { setProperty: (name, value) => { this.values[name] = value; } };
  }

  append(...children) {
    for (const child of children) this.insertBefore(child, null);
  }
  insertBefore(node, before) {
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = before === null ? this.children.length : this.children.indexOf(before);
    assert.ok(index >= 0);
    this.children.splice(index, 0, node);
    node.parentNode = this;
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    assert.ok(index >= 0);
    this.children.splice(index, 1);
    node.parentNode = null;
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  querySelectorAll(selector) {
    assert.equal(selector, ".balance-more");
    return entriesByClass(this, "balance-more");
  }
  get firstChild() { return this.children[0]; }
  get childElementCount() { return this.children.length; }
  set textContent(value) { this.text = value; }
  get textContent() { return [this.text, ...this.children.map((node) => node.textContent)].filter(Boolean).join(" "); }
  set innerHTML(value) { assert.fail(`Unexpected markup rendering: ${value}`); }
}

const source = readFileSync(new URL("../ui/balances.js", import.meta.url), "utf8");
const renderer = vm.createContext({ document: { createElement: (tag) => new Element(tag) } });
vm.runInContext(source, renderer);

function paint(params) {
  const panel = new Element("div");
  const coverage = new Element("span");
  renderer.UsagePlusBalances.paint({ panel, coverage, ...params });
  return { panel, coverage };
}

const quotasAvailable = { accounts: "available", quotas: "available" };

function entriesByClass(scope, css) {
  const own = scope.className.split(" ").includes(css) ? [scope] : [];
  return own.concat(scope.children.flatMap((node) => entriesByClass(node, css)));
}

test("shows verified windows and original balances independently and moves unavailable rows below them", () => {
  const { panel, coverage } = paint({
    lang: "zh-CN",
    snapshot: {
      ok: true,
      coverage: quotasAvailable,
      items: [
        { provider: "codex", name: "Codex", kind: "subscription", plan: "Pro", status: "stale", reason: "reset_unread", readAt: "2026-12-06T03:00:00Z", windows: [
          { kind: "meter", name: "5h", remainingPercent: 0, usedPercent: 100 },
          { kind: "unread", name: "7d", remainingPercent: 100, usedPercent: 0 },
          { kind: "unlimited", name: "Extra" },
        ] },
        { provider: "deepseek", name: "DeepSeek", kind: "balance", status: "available", sharedBalance: "Other Key", windows: [
          { kind: "balance", name: "Balance", balance: 42.7, display: "¥42.70", unit: "CNY" },
        ] },
        { provider: "openai", name: "OpenAI API", kind: "key", status: "unavailable", reason: "balance_permission_required" },
      ],
    },
    search: {
      ok: true,
      items: [
        { provider: "tavily", name: "Tavily", kind: "key", status: "available", label: "Key …1000", windows: [
          { kind: "meter", name: "plan_credits", remainingPercent: 34, amount: 660, limit: 1000, unit: "credits" },
          { kind: "balance", name: "paygo_credits", balance: 0, unit: "credits" },
        ] },
        { provider: "tavily", name: "Tavily", kind: "key", status: "available", label: "Key …1001", windows: [
          { kind: "meter", name: "key_quota", remainingPercent: 0, amount: 1000, limit: 1000, unit: "credits" },
        ] },
        { provider: "tavily", name: "Tavily", kind: "key", status: "unavailable", label: "Key …2000", reason: "rate_limited" },
        { provider: "tavily", name: "Tavily", kind: "key", status: "unavailable", label: "Key …2001", reason: "search_custom_endpoint" },
        { provider: "brave", name: "Brave", kind: "key", status: "unavailable", reason: "search_quota_unavailable" },
      ],
    },
  });

  assert.equal(coverage.textContent, "3 / 5 个渠道有读数");
  assert.deepEqual(panel.children.map((node) => node.className), ["balance-grid", "balance-unavailable"]);
  const [plans, wallets] = entriesByClass(panel, "quota-panel");
  assert.match(plans.textContent, /上次读数.+5 小时 0% 7 天 — 重置后待读取 Extra 不限量/);
  assert.doesNotMatch(plans.textContent, /100%/);
  assert.deepEqual(entriesByClass(plans, "quota-meter").map((node) => node.values["--left"]), ["0%"]);
  assert.equal(entriesByClass(plans, "is-low").length, 1);
  const amounts = entriesByClass(wallets, "quota-amount");
  assert.match(amounts[0].textContent, /¥42\.70 人民币 · 同账户共享 · Other Key/);
  assert.match(amounts[1].textContent, /0\s+\/ 1,000 积分 Key 额度/);
  assert.match(wallets.textContent, /Tavily API.*账号套餐 340\s+\/ 1,000 积分 按量上限剩余 0 积分/);
  assert.doesNotMatch(wallets.textContent, /34%/);
  assert.match(panel.children[1].textContent, /查询余额需要额外权限.*供应商限流.*Tavily 使用自定义地址.*此渠道的额度查询尚未接入/);
});

test("reports partial coverage and failed refresh without hiding known data or emitting raw errors", () => {
  const { panel, coverage } = paint({
    lang: "en",
    snapshot: {
      ok: true,
      coverage: { accounts: "unsupported", quotas: "available" },
      items: [{ provider: "sample", name: "<b>Sample</b>", kind: "plan", status: "available", windows: [
        { kind: "meter", name: "Daily", usedPercent: 15 },
        { kind: "text", name: "Bonus", display: "No bonuses" },
      ] }],
    },
    search: { loading: true },
    error: "A raw error with private material",
  });

  assert.equal(coverage.textContent, "Listed providers · Readings for 1 of 1 provider");
  assert.match(panel.textContent, /<b>Sample<\/b> Daily Used 15% Bonus No bonuses/);
  assert.match(panel.textContent, /Refresh failed\. Showing the previous results\./);
  assert.match(panel.textContent, /This NovaDesk version only provides existing allowance readings\./);
  assert.match(panel.textContent, /Reading search provider balances…/);
  assert.doesNotMatch(panel.textContent, /private material/);
});

test("prioritizes the provider's primary allowance and keeps optional meters expandable", () => {
  const snapshot = {
    ok: true,
    coverage: quotasAvailable,
    items: [
      { provider: "fixture", name: "Fixture", accountId: "internal-id-a", label: "Account A", kind: "subscription", status: "available", windows: [
        { kind: "meter", name: "Credits", remainingPercent: 75, aside: true },
        { kind: "meter", name: "Total credits", remainingPercent: 80 },
      ] },
      { provider: "fixture", name: "Fixture", accountId: "internal-id-b", label: "Account B", kind: "subscription", status: "available",
        balance: "4.47 credits (monthly 4.47)", windows: [
          { kind: "balance", name: "Credits", balance: 4.47, unit: "credits", display: "4.47 credits", runsOutAt: "2027-01-01T00:00:00Z" },
        ] },
    ],
  };
  const args = { snapshot, lang: "zh", search: { ok: true } };
  const { panel, coverage } = paint(args);
  const [main, extra] = entriesByClass(panel, "quota-meter");
  assert.equal(main.values["--left"], "80%");
  assert.equal(extra.values["--left"], "75%");
  const [details] = entriesByClass(panel, "balance-more");
  assert.equal(details.open, false);
  assert.equal(details.children[0].textContent, "更多额度");
  assert.equal(details.dataset.key, undefined);
  assert.equal(panel.textContent.match(/4\.47 credits/g).length, 1);
  details.open = true;
  snapshot.items.reverse();
  renderer.UsagePlusBalances.paint({ panel, coverage, ...args });
  const [accountB, accountA] = entriesByClass(panel, "quota-row");
  assert.match(accountB.textContent, /Account B/);
  assert.equal(entriesByClass(accountB, "balance-more").length, 0);
  assert.match(accountA.textContent, /Account A/);
  assert.equal(entriesByClass(accountA, "balance-more")[0].open, true);
  const restored = entriesByClass(accountA, "balance-more")[0];
  restored.open = false;
  renderer.UsagePlusBalances.paint({ panel, coverage, ...args });
  assert.equal(entriesByClass(panel, "balance-more")[0].open, false);
});

test("groups by provider and source within each section without merging visible accounts", () => {
  const quota = (provider, name, fields, remainingPercent) => ({
    provider, name, kind: "subscription", status: "available", ...fields,
    windows: [{ kind: "meter", name: "5h", remainingPercent }],
  });
  const wallet = (provider, label, balance) => ({ provider, name: "Relay", kind: "balance", status: "available", label, balance });
  const { panel, coverage } = paint({
    lang: "zh",
    snapshot: {
      ok: true, coverage: quotasAvailable, items: [
        quota("codex", "ChatGPT", { label: "工作" }, 42),
        quota("claude", "Claude", { label: "订阅" }, 71),
        quota("codex", "ChatGPT", { accountId: "never-rendered-id", status: "stale", readAt: "2026-12-06T04:30:00Z" }, 13),
        quota("codex", "ChatGPT", { label: "异地账号", from: "另一台电脑" }, 95),
        quota("another-codex", "ChatGPT", { label: "同名独立渠道" }, 56),
        quota("relay", "Relay", { kind: "plan", label: "套餐" }, 28),
        wallet("relay", "Key …1000", "¥9.10"),
        wallet("relay", "Key …1000", "¥3.40"),
        { provider: "codex", name: "ChatGPT", kind: "subscription", status: "unavailable", label: "暂停账号", reason: "disabled" },
        { provider: "codex", name: "ChatGPT", kind: "subscription", status: "unavailable", reason: "not_read" },
      ],
    },
    search: { ok: true, items: [wallet("relay", "搜索 Key", "$2.00")] },
  });

  assert.equal(coverage.textContent, "6 / 6 个渠道有读数");
  const [plans, wallets] = entriesByClass(panel, "quota-panel");
  const planGroups = entriesByClass(plans, "balance-provider-group");
  assert.equal(planGroups.length, 5);
  assert.deepEqual(entriesByClass(planGroups[0], "balance-provider").map((node) => node.textContent), ["ChatGPT"]);
  assert.deepEqual(entriesByClass(planGroups[0], "balance-account").map((node) => node.textContent), ["工作", "账号 2"]);
  assert.match(planGroups[0].textContent, /工作 5 小时 42%.*账号 2 上次读数.*5 小时 13%/);
  assert.match(planGroups[1].textContent, /Claude 订阅/);
  assert.match(planGroups[2].textContent, /异地账号 · 另一台电脑/);
  assert.match(planGroups[3].textContent, /同名独立渠道/);
  assert.match(planGroups[4].textContent, /Relay 套餐/);
  assert.doesNotMatch(panel.textContent, /never-rendered-id/);

  const [modelWallet, searchWallet] = entriesByClass(wallets, "balance-provider-group");
  assert.deepEqual(entriesByClass(modelWallet, "balance-provider").map((node) => node.textContent), ["Relay"]);
  assert.deepEqual(entriesByClass(modelWallet, "balance-account").map((node) => node.textContent), ["Key …1000 · 1", "Key …1000 · 2"]);
  assert.deepEqual(entriesByClass(modelWallet, "quota-amount").map((node) => node.textContent), ["¥9.10", "¥3.40"]);
  assert.match(searchWallet.textContent, /Relay 搜索 Key · 搜索渠道 \$2\.00/);

  const unavailable = panel.children[1];
  assert.equal(unavailable.className, "balance-unavailable");
  assert.deepEqual(entriesByClass(unavailable, "balance-provider").map((node) => node.textContent), ["ChatGPT"]);
  assert.deepEqual(entriesByClass(unavailable, "balance-account").map((node) => node.textContent), ["暂停账号", "账号 2"]);
  assert.match(unavailable.textContent, /暂停账号 此账号或 Key 已停用 账号 2 NovaDesk 尚无额度读数/);
});

test("mounts late search data without replacing the subscription grid, rows, or open details", () => {
  const snapshot = {
    ok: true, coverage: quotasAvailable, items: [
      { provider: "fixture", name: "Fixture", accountId: "subscription-a", kind: "subscription", status: "available", windows: [
        { kind: "meter", name: "5h", remainingPercent: 80 },
        { kind: "meter", name: "Credits", remainingPercent: 75, aside: true },
      ] },
    ],
  };
  const args = { snapshot, lang: "zh" };
  const { panel, coverage } = paint({ ...args, search: { loading: true } });
  const grid = panel.firstChild;
  const plans = grid.firstChild;
  const [row] = entriesByClass(plans, "quota-row");
  const [details] = entriesByClass(row, "balance-more");

  assert.equal(grid.className, "balance-grid reserve-key-column");
  assert.equal(grid.childElementCount, 1);
  assert.equal(coverage.textContent, "已列出 · 1 / 1 个渠道有读数");
  assert.match(panel.textContent, /正在读取搜索渠道余额/);
  details.open = true;

  renderer.UsagePlusBalances.paint({ panel, coverage, ...args, search: {
    ok: true, items: [{ provider: "tavily", name: "Tavily", kind: "key", status: "available", windows: [
      { kind: "meter", name: "plan_credits", remainingPercent: 67, amount: 330, limit: 1000, unit: "credits" },
    ] }],
  } });

  assert.equal(panel.firstChild, grid);
  assert.equal(grid.firstChild, plans);
  assert.equal(plans.parentNode, grid);
  assert.equal(entriesByClass(plans, "quota-row")[0], row);
  assert.equal(entriesByClass(row, "balance-more")[0], details);
  assert.equal(details.open, true);
  assert.equal(grid.className, "balance-grid");
  assert.equal(grid.childElementCount, 2);
  assert.match(grid.children[1].textContent, /Tavily.*670\s+\/ 1,000 积分/);
  assert.doesNotMatch(panel.textContent, /正在读取搜索渠道余额/);
  assert.equal(coverage.textContent, "2 / 2 个渠道有读数");
});

test("an empty optional reading preserves initial column width without adding a placeholder panel", () => {
  const item = { provider: "fixture", name: "Fixture", kind: "subscription", status: "available", balance: "$25.00" };
  const snapshot = { ok: true, coverage: quotasAvailable, items: [item] };
  const args = { snapshot, lang: "en" };
  const { panel, coverage } = paint({ ...args, search: { loading: true } });
  const grid = panel.firstChild;
  const plans = grid.firstChild;
  const search = { ok: true, items: [{ provider: "brave", name: "Brave", kind: "key", status: "unavailable", reason: "search_quota_unavailable" }] };

  renderer.UsagePlusBalances.paint({ panel, coverage, ...args, search });
  assert.equal(panel.firstChild, grid);
  assert.equal(grid.firstChild, plans);
  assert.equal(grid.className, "balance-grid reserve-key-column");
  assert.deepEqual(grid.children, [plans]);
  assert.match(panel.children[1].textContent, /Brave.*Balance lookup is not integrated/);

  const refresh = { ...snapshot, items: [{ ...item, balance: "$20.00", on: false }] };
  renderer.UsagePlusBalances.paint({ panel, coverage, ...args, snapshot: refresh, search });
  assert.equal(panel.firstChild, grid);
  assert.notEqual(grid.firstChild, plans);
  assert.equal(grid.className, "balance-grid");
  assert.match(grid.textContent, /This account or key is disabled.*\$20\.00/);
});
