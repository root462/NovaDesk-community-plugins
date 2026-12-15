// 按页面所需组装用量：网关汇总、搜索 / MCP 明细、账本里的生图记录。
// 纯函数尽量导出，方便 test/ 里直接测。
import { gatewayBase, ledgerPath, novadeskConfigDir, providersPath } from "./config.mjs";
import { readBilling } from "./billing.mjs";
import { usageSummary, usageRows, usageCount } from "./gateway.mjs";
import { imageGenerations, requestTiming } from "./ledger.mjs";
import { maskKey, keyTail } from "./mask.mjs";
import { isOfficialTavilySearch, tavilyQuotas } from "./tavily.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const PERIOD_DAYS = { today: 1, "7d": 7, "30d": 30 };
export const PERIODS = Object.keys(PERIOD_DAYS);
export const USAGE_SECTIONS = ["overview", "counts", "search", "mcp", "image", "tavily", "timing", "comparison"];

// 渠道显示名：novadesk 在 req 里已经给了（"Keenable (novadesk-websearch)"），
// 没有时退回按 id 猜。
const CHANNEL_NAMES = {
  "novadesk-websearch:keenable": "Keenable",
  "novadesk-websearch:anysearch": "AnySearch",
  "novadesk-websearch:bocha": "Bocha",
  "novadesk-websearch:jina": "Jina",
  "novadesk-websearch:kagi": "Kagi",
  "novadesk-websearch:linkup": "Linkup",
  "novadesk-websearch:metaso": "Metaso",
  "novadesk-websearch:moonshot": "Moonshot",
  "novadesk-websearch:ollama": "Ollama",
  "novadesk-websearch:parallel": "Parallel",
  "novadesk-websearch:perplexity": "Perplexity",
  "novadesk-websearch:querit": "Querit",
  "novadesk-websearch:serpapi": "SerpApi",
  "novadesk-websearch:serper": "Serper",
  "novadesk-websearch:tinyfish": "TinyFish",
  "novadesk-websearch:zai": "Z.ai",
  "novadesk-websearch:zhipu": "Zhipu",
  tavily: "Tavily",
  brave: "Brave",
  exa: "Exa",
  firecrawl: "Firecrawl",
  you: "You.com",
  deepseek: "DeepSeek",
  volcengine: "Volcengine",
  wsa: "WSA",
  searxng: "SearXNG",
};

export function channelIdOf(row) {
  const id = String(row?.providerKeyId || "").trim();
  if (id) return id.split(/\s+/)[0];
  return String(row?.req || "?").replace(/\s*\(.*\)\s*$/, "") || "?";
}

export function channelNameOf(row, id) {
  const req = String(row?.req || "").replace(/\s*\(.*\)\s*$/, "").trim();
  if (req) return req;
  if (CHANNEL_NAMES[id]) return CHANNEL_NAMES[id];
  const bare = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
  return bare ? bare[0].toUpperCase() + bare.slice(1) : id;
}

export function failedRow(row) {
  if (row?.err) return true;
  const status = Number(row?.status);
  return Number.isFinite(status) && status >= 400;
}

// 搜索：分两类。
//   ① 走渠道的（有 providerKeyId）：按渠道 → key 聚合，这才是有 key 的那部分；
//   ② 模型自带的搜索（provider 自己的 web search，没有 key）：按模型聚合，
//      单独列一组，免得被当成「渠道」。
export function aggregateSearch(rows) {
  const channels = new Map();
  const native = new Map();
  let nativeTotal = 0;
  for (const r of rows) {
    const id = String(r.providerKeyId || "").trim();
    const ms = Number(r.ms) || 0;
    const failed = failedRow(r);
    const t = String(r.t || "");

    if (!id) {
      nativeTotal += 1;
      const name = String(r.model || r.req || "(未知模型)");
      const providerName = String(r.providerName || r.provider || "");
      const k = `${providerName}|${name}`;
      let n = native.get(k);
      if (!n) {
        n = { name, providerName, calls: 0, failed: 0, msSum: 0, msN: 0, last: "" };
        native.set(k, n);
      }
      n.calls += 1;
      if (failed) n.failed += 1;
      if (ms > 0) {
        n.msSum += ms;
        n.msN += 1;
      }
      if (t && (!n.last || t > n.last)) n.last = t;
      continue;
    }

    // 渠道 id 是 providerKeyId 去掉尾巴上的 key 指纹
    const cid = channelIdOf(r);
    let ch = channels.get(cid);
    if (!ch) {
      ch = { id: cid, name: channelNameOf(r, cid), calls: 0, failed: 0, keys: new Map() };
      channels.set(cid, ch);
    }
    const keyName = String(r.providerKeyName || "").trim() || "(未记录 key)";
    let k = ch.keys.get(keyName);
    if (!k) {
      k = { key: keyName, tail: keyTail(keyName), calls: 0, failed: 0, msSum: 0, msN: 0, last: "", first: "" };
      ch.keys.set(keyName, k);
    }
    k.calls += 1;
    ch.calls += 1;
    if (failed) {
      k.failed += 1;
      ch.failed += 1;
    }
    if (ms > 0) {
      k.msSum += ms;
      k.msN += 1;
    }
    if (t && (!k.last || t > k.last)) k.last = t;
    if (t && (!k.first || t < k.first)) k.first = t;
  }

  return {
    channels: [...channels.values()].map((ch) => ({
      ...ch,
      keys: [...ch.keys.values()].map((k) => ({
        key: k.key,
        tail: k.tail,
        calls: k.calls,
        failed: k.failed,
        avgMs: k.msN ? Math.round(k.msSum / k.msN) : 0,
        last: k.last,
        configured: false,
      })),
    })),
    native: {
      total: nativeTotal,
      models: [...native.values()]
        .map((n) => ({
          name: n.name,
          providerName: n.providerName,
          calls: n.calls,
          failed: n.failed,
          avgMs: n.msN ? Math.round(n.msSum / n.msN) : 0,
          last: n.last,
        }))
        .sort((a, b) => b.calls - a.calls),
    },
  };
}

// 配置里写了但一次没用过的渠道与 key，也列出来（置灰），
// 这样「哪把 key 在干活」一眼可见。
export function mergeConfigured(channels, configured) {
  const byId = new Map(channels.map((c) => [c.id, c]));
  for (const conf of configured) {
    let ch = byId.get(conf.id);
    if (!ch) {
      ch = { id: conf.id, name: conf.name, calls: 0, failed: 0, keys: [] };
      byId.set(conf.id, ch);
    }
    const usedTails = new Set(ch.keys.map((k) => String(k.tail).toLowerCase()));
    for (const key of conf.keys) {
      const tail = keyTail(key);
      if (usedTails.has(tail.toLowerCase())) continue;
      ch.keys.push({ key, tail, calls: 0, failed: 0, avgMs: 0, last: "", configured: true });
    }
  }
  return [...byId.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
}

// providers.json 的 searches[]：{ vendor, key }，key 可能是逗号分隔的多把。
export function configuredSearches(json) {
  const list = Array.isArray(json?.searches) ? json.searches : [];
  return list.map((s) => {
    const id = String(s?.vendor || "").trim();
    const keys = String(s?.key || "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean)
      .map(maskKey);
    return { id, name: CHANNEL_NAMES[id] || (id.includes(":") ? id.slice(id.indexOf(":") + 1) : id), keys };
  });
}

// providers.json 里 Tavily 的原始 key：只用来问额度，不下发页面。
export function tavilyKeys(json) {
  const list = Array.isArray(json?.searches) ? json.searches : [];
  const out = new Set();
  for (const s of list) {
    if (s?.off === true || !isOfficialTavilySearch(s)) continue;
    for (const key of String(s?.key || "").split(/[,;\s]+/)) {
      if (key) out.add(key);
    }
  }
  return [...out];
}

// 搜索的按天（今天按小时）分布：空桶也补 0，迷你柱才不会骗人。
export function searchSeries(rows, win, bucket) {
  const two = (n) => String(n).padStart(2, "0");
  const keyOf = (ts, b) => {
    const d = new Date(ts);
    return b === "hour"
      ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}`
      : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  };
  const counts = new Map();
  for (const r of rows) {
    const t = Date.parse(r.t || "");
    if (!Number.isFinite(t) || t < win.from || t > win.to) continue;
    const k = keyOf(t, bucket);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const points = [];
  const start = new Date(win.from);
  if (bucket === "hour") {
    start.setMinutes(0, 0, 0);
    for (let t = start.getTime(); t <= win.to; t += 3600_000) {
      const d = new Date(t);
      points.push({ label: two(d.getHours()), calls: counts.get(keyOf(t, "hour")) || 0 });
    }
  } else {
    start.setHours(0, 0, 0, 0);
    for (let t = start.getTime(); t <= win.to; t += 86_400_000) {
      const d = new Date(t);
      points.push({ label: `${two(d.getMonth() + 1)}-${two(d.getDate())}`, calls: counts.get(keyOf(t, "day")) || 0 });
    }
  }
  return points;
}

// 账号层：供应商 → 账号（订阅账号）或 key（按量付费）→ 模型。
// 网关的 models 条目在 id 里带账号（"hy-image-3.5 @ jackyli992turbo@gmail.com"）
// 或把 host 写成账号名；没有 host 的条目属于该供应商唯一的那个账号/key。
export function buildAccounts(summary, providerNames = new Map()) {
  const accts = Array.isArray(summary?.accounts) ? summary.accounts : [];
  const keyRows = Array.isArray(summary?.providerKeys) ? summary.providerKeys : [];
  const models = Array.isArray(summary?.models) ? summary.models : [];

  const byProvider = new Map();
  const nodeOf = (provider, id) => (byProvider.get(provider) || []).find((n) => n.id === id);
  const add = (n) => {
    if (!byProvider.has(n.provider)) byProvider.set(n.provider, []);
    byProvider.get(n.provider).push(n);
    return n;
  };
  const totals = (o) => ({
    calls: Number(o?.calls) || 0,
    errors: Number(o?.errors) || 0,
    canceled: Number(o?.canceled) || 0,
    input: Number(o?.input) || 0,
    output: Number(o?.output) || 0,
    cost: Number(o?.cost) || 0,
  });

  for (const a of accts) {
    add({
      provider: a.provider,
      id: `acct:${a.account}`,
      kind: "account",
      label: String(a.account || "(未记账号)"),
      ...totals(a),
      models: [],
    });
  }
  // 有订阅账号的供应商不再列 key；只有按量付费 key 的供应商，用 key 当第二层
  const withAccounts = new Set(accts.map((a) => a.provider));
  for (const k of keyRows) {
    if (withAccounts.has(k.provider)) continue;
    add({
      provider: k.provider,
      id: `key:${k.providerKeyId}`,
      kind: "key",
      label: `#${String(k.providerKeyId || "").slice(0, 8)}`,
      ...totals(k),
      models: [],
    });
  }

  for (const m of models) {
    const provider = String(m?.provider || "");
    const list = byProvider.get(provider) || [];
    let node = null;
    if (m?.host) node = list.find((n) => n.label === String(m.host)) || null;
    if (!node && list.length === 1) node = list[0];
    if (!node) {
      node = nodeOf(provider, "unknown");
      if (!node) {
        node = add({ provider, id: "unknown", kind: "unknown", label: "(账号未标注)", ...totals(), models: [] });
      }
    }
    node.models.push({
      name: String(m?.model || m?.id || "?"),
      ...totals(m),
    });
  }

  return [...byProvider.entries()]
    .map(([provider, nodes]) => {
      const list = nodes.map((n) => ({
        ...n,
        models: n.models.sort((a, b) => b.cost - a.cost || b.calls - a.calls),
      }));
      return {
        id: provider,
        name: providerNames.get(provider) || provider,
        calls: list.reduce((n, x) => n + x.calls, 0),
        cost: list.reduce((n, x) => n + x.cost, 0),
        nodes: list.sort((a, b) => b.calls - a.calls),
      };
    })
    .sort((a, b) => b.calls - a.calls);
}

// MCP：按服务器（host）→ 工具（req）聚合。status 在 MCP 行上是 0，失败看 err。
export function aggregateMcp(rows) {
  const servers = new Map();
  for (const r of rows) {
    const host = String(r.host || "(未知服务器)");
    let s = servers.get(host);
    if (!s) {
      s = { host, calls: 0, failed: 0, msSum: 0, msN: 0, tools: new Map() };
      servers.set(host, s);
    }
    const tool = String(r.req || "(未知工具)");
    let t = s.tools.get(tool);
    if (!t) {
      t = { name: tool, calls: 0, failed: 0, msSum: 0, msN: 0 };
      s.tools.set(tool, t);
    }
    const failed = failedRow(r);
    const ms = Number(r.ms) || 0;
    s.calls += 1;
    t.calls += 1;
    if (failed) {
      s.failed += 1;
      t.failed += 1;
    }
    if (ms > 0) {
      s.msSum += ms;
      s.msN += 1;
      t.msSum += ms;
      t.msN += 1;
    }
  }
  return [...servers.values()]
    .map((s) => ({
      host: s.host,
      calls: s.calls,
      failed: s.failed,
      avgMs: s.msN ? Math.round(s.msSum / s.msN) : 0,
      tools: [...s.tools.values()]
        .map((t) => ({ name: t.name, calls: t.calls, failed: t.failed, avgMs: t.msN ? Math.round(t.msSum / t.msN) : 0 }))
        .sort((a, b) => b.calls - a.calls),
    }))
    .sort((a, b) => b.calls - a.calls);
}

// 生图：账本里 operation=generate_content 的行，按模型与日期聚合。
export function aggregateImages(rows, win) {
  const models = new Map();
  const daily = new Map();
  let total = 0;
  let failed = 0;
  let msSum = 0;
  let msN = 0;
  for (const r of rows) {
    const at = Date.parse(r.t || "");
    if (!Number.isFinite(at) || at < win.from || at > win.to) continue;
    total += 1;
    const bad = Boolean(r.err) || (Number(r.status) >= 400 && Number(r.status) !== 0);
    if (bad) failed += 1;
    const ms = Number(r.ms) || 0;
    if (ms > 0) {
      msSum += ms;
      msN += 1;
    }
    // 同一个模型可能从不同渠道出图，所以按「渠道 + 模型」分开算
    const model = r.model || "(未知模型)";
    const provider = r.provider || "";
    const key = `${provider}|${model}`;
    const m = models.get(key) || { model, provider, calls: 0, failed: 0, msSum: 0, msN: 0 };
    m.calls += 1;
    if (bad) m.failed += 1;
    if (ms > 0) {
      m.msSum += ms;
      m.msN += 1;
    }
    models.set(key, m);
    const day = String(r.t).slice(0, 10);
    daily.set(day, (daily.get(day) || 0) + 1);
  }
  return {
    total,
    failed,
    avgMs: msN ? Math.round(msSum / msN) : 0,
    models: [...models.values()]
      .map((m) => ({
        model: m.model,
        provider: m.provider,
        calls: m.calls,
        failed: m.failed,
        avgMs: m.msN ? Math.round(m.msSum / m.msN) : 0,
      }))
      .sort((a, b) => b.calls - a.calls),
    daily: [...daily.entries()].map(([date, calls]) => ({ date, calls })).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

// 周期窗口：优先用网关给的 since（novadesk 自己怎么算 7 天 / 30 天），
// 拿不到时按本地时间推。
export function windowOf(period, since, now = Date.now()) {
  const t = since ? Date.parse(since) : NaN;
  if (Number.isFinite(t)) return { from: t, to: now };
  if (period === "today") {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return { from: d.getTime(), to: now };
  }
  const days = period === "7d" ? 7 : 30;
  return { from: now - days * 86400_000, to: now };
}

// 同一模型走同一供应商的多个账号时，网关给的是多行（id 带 @ 账号）。
// 页面按「模型 + 供应商」合并，账号/供应商的拆分明细在供应商页。
export function mergeModels(list, providerNames = new Map()) {
  const by = new Map();
  for (const m of Array.isArray(list) ? list : []) {
    const provider = String(m?.provider || "");
    const name = String(m?.model || m?.id || "?");
    const key = `${provider}|${name}`;
    const one = by.get(key) || {
      name,
      provider,
      providerName: providerNames.get(provider) || provider || "",
      calls: 0,
      errors: 0,
      canceled: 0,
      input: 0,
      output: 0,
      cost: 0,
    };
    one.calls += Number(m?.calls) || 0;
    one.errors += Number(m?.errors) || 0;
    one.canceled += Number(m?.canceled) || 0;
    one.input += Number(m?.input) || 0;
    one.output += Number(m?.output) || 0;
    one.cost += Number(m?.cost) || 0;
    by.set(key, one);
  }
  return [...by.values()].sort((a, b) => b.cost - a.cost || b.calls - a.calls || a.name.localeCompare(b.name));
}

function normalizePeriod(period) {
  return PERIODS.includes(period) ? period : "today";
}

async function searchConfig(dir) {
  try {
    return JSON.parse(await readFile(providersPath(dir), "utf8"));
  } catch {
    return null;
  }
}

async function readSource(task, label, warnings, fallback) {
  try {
    return await task;
  } catch (err) {
    warnings.push(`${label}：${err?.message || err}`);
    return fallback;
  }
}

async function buildOverview(gateway, period, now, dir, billingCacheDir) {
  const numberOrNull = (value) => Number.isFinite(value) ? value : null;
  const warnings = [];
  const [summary, billing] = await Promise.all([
    readSource(usageSummary(gateway, period), "用量汇总读不到", warnings, null),
    readBilling(dir, billingCacheDir),
  ]);
  const providers = Array.isArray(summary?.providers) ? summary.providers : [];
  if (billing.currency === "provider") {
    const used = new Set([
      ...providers.map((provider) => provider.id),
      ...[summary?.models, summary?.accounts, summary?.providerKeys]
        .flatMap((rows) => Array.isArray(rows) ? rows.map((row) => row.provider) : []),
    ]);
    billing.yuanProviders = billing.yuanProviders.filter((id) => used.has(id));
  }
  const providerNames = new Map(providers.map((x) => [x.id, x.name || x.id]));
  const keyCounts = new Map();
  for (const k of Array.isArray(summary?.providerKeys) ? summary.providerKeys : []) {
    keyCounts.set(k.provider, (keyCounts.get(k.provider) || 0) + 1);
  }

  return {
    ok: warnings.length === 0,
    generatedAt: new Date(now).toISOString(),
    period,
    since: summary?.since || "",
    bucket: summary?.bucket || "",
    gateway,
    billing,
    totals: {
      calls: Number(summary?.calls) || 0,
      errors: Number(summary?.errors) || 0,
      canceled: Number(summary?.canceled) || 0,
      input: Number(summary?.input) || 0,
      output: Number(summary?.output) || 0,
      cacheRead: Number(summary?.cache_read) || 0,
      cacheWrite: Number(summary?.cache_write) || 0,
      reasoning: Number(summary?.reasoning) || 0,
      cost: Number(summary?.cost) || 0,
      unpriced: Number(summary?.unpriced) || 0,
    },
    series: (Array.isArray(summary?.series) ? summary.series : []).map((s) => ({
      label: String(s.label ?? ""),
      time: typeof s.time === "string" ? s.time : "",
      calls: Number(s.calls) || 0,
      cost: Number(s.cost) || 0,
      errors: Number(s.errors) || 0,
      input: numberOrNull(s.input),
      output: numberOrNull(s.output),
      cacheRead: numberOrNull(s.cache_read),
      cacheUnknownCalls: numberOrNull(s.cache_unknown_calls),
    })),
    // 网关的 models 是按「模型 + 账号」拆开的（id 里带 @ 账号），
    // 同一模型会因此出现好几行。这里按「模型 + 供应商」合并，账号维度留在供应商页。
    models: mergeModels(summary?.models, providerNames),
    providers: providers
      .map((x) => ({
        id: x.id,
        name: x.name || x.id,
        calls: Number(x.calls) || 0,
        errors: Number(x.errors) || 0,
        canceled: Number(x.canceled) || 0,
        input: Number(x.input) || 0,
        output: Number(x.output) || 0,
        cost: Number(x.cost) || 0,
        keys: keyCounts.get(x.id) || 0,
      }))
      .sort((a, b) => b.calls - a.calls),
    accounts: buildAccounts(summary, providerNames),
    // 谁在花钱：网关按 agent 汇总好了
    agents: (Array.isArray(summary?.agents) ? summary.agents : [])
      .map((a) => ({
        id: a.id || "",
        name: a.name || a.id || "?",
        calls: Number(a.calls) || 0,
        errors: Number(a.errors) || 0,
        canceled: Number(a.canceled) || 0,
        input: Number(a.input) || 0,
        output: Number(a.output) || 0,
        cost: Number(a.cost) || 0,
      }))
      .sort((a, b) => b.cost - a.cost || b.calls - a.calls),
    warnings,
  };
}

async function buildCounts(gateway, period) {
  const warnings = [];
  const [search, mcp] = await Promise.all([
    readSource(usageCount(gateway, period, "kind:web_search"), "搜索次数读不到", warnings, null),
    readSource(usageCount(gateway, period, "kind:mcp"), "MCP 次数读不到", warnings, null),
  ]);
  return { counts: { search, mcp }, warnings };
}

async function buildComparison(gateway, period, overview) {
  const current = await overview;
  const since = current?.since;
  const day = typeof since === "string" ? /^(\d{4}-\d\d-\d\d)T/.exec(since)?.[1] : null;
  if (!current?.ok || !day || !Number.isFinite(Date.parse(since))) return { comparison: null };

  // 取网关的日历日期做整天移位，不用浏览器的时区或当日偏移推算前一日。
  const start = Date.parse(day + "T00:00:00Z");
  const dateBefore = (days) => new Date(start - days * 86_400_000).toISOString().slice(0, 10);
  const from = dateBefore(PERIOD_DAYS[period]);
  const to = dateBefore(1);
  const range = `${from}..${to}`;
  try {
    const previous = await usageSummary(gateway, range);
    // 旧网关可能对不认识的区间返回默认周期。
    if (previous?.period !== range || previous.since?.slice(0, 10) !== from) return { comparison: null };
    const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const input = count(previous.input);
    const output = count(previous.output);
    return { comparison: { since, from, to, calls: count(previous.calls), tokens: input === null || output === null ? null : input + output } };
  } catch {
    return { comparison: null };
  }
}

async function buildSearch(gateway, period, now, config, overview) {
  const warnings = [];
  const [details, conf, summary] = await Promise.all([
    readSource(usageRows(gateway, period, "kind:web_search"), "搜索明细读不到", warnings, null),
    config,
    overview,
  ]);
  if (details?.complete === false) warnings.push("搜索明细太多，只统计了前 12000 条");
  const rows = details?.rows || [];
  const { channels, native } = aggregateSearch(rows);
  const win = windowOf(period, summary.since, now);
  return {
    counts: { search: details?.total ?? null },
    search: {
      total: details?.total ?? 0,
      channels: mergeConfigured(channels, configuredSearches(conf)),
      native,
      series: searchSeries(rows, win, period === "today" ? "hour" : "day"),
    },
    warnings,
  };
}

async function buildMcp(gateway, period) {
  const warnings = [];
  const details = await readSource(usageRows(gateway, period, "kind:mcp"), "MCP 明细读不到", warnings, null);
  if (details?.complete === false) warnings.push("MCP 明细太多，只统计了前 12000 条");
  return {
    counts: { mcp: details?.total ?? null },
    mcp: { total: details?.total ?? 0, servers: aggregateMcp(details?.rows || []) },
    warnings,
  };
}

async function buildImage(dir, period, now, overview) {
  const warnings = [];
  const [images, summary] = await Promise.all([
    readSource(imageGenerations(ledgerPath(dir)), "账本读不到", warnings, { rows: [] }),
    overview,
  ]);
  if (images.error) warnings.push(images.error);
  const win = windowOf(period, summary.since, now);
  const providerNames = new Map(summary.providers.map(({ id, name }) => [id, name]));
  const image = aggregateImages(images.rows, win);
  image.models = image.models.map((m) => ({
    ...m,
    providerName: providerNames.get(m.provider) || m.provider || "",
  }));
  image.series = searchSeries(images.rows, win, period === "today" ? "hour" : "day");
  return { counts: { image: warnings.length ? null : image.total }, image, warnings };
}

async function buildTiming(dir = novadeskConfigDir(), period, now, gateway, overview) {
  const summary = await overview;
  const host = new URL(gateway).hostname;
  if (!summary.ok || !["127.0.0.1", "localhost", "[::1]"].includes(host)) return { timing: null };
  let cleared = [];
  try {
    const settings = JSON.parse(await readFile(join(dir, "settings.json"), "utf8"));
    if (Array.isArray(settings?.usageCleared)) cleared = settings.usageCleared.filter((mark) => Number.isFinite(mark?.at));
  } catch (error) {
    if (error.code !== "ENOENT") return { timing: null };
  }
  return { timing: await requestTiming(ledgerPath(dir), windowOf(period, summary.since, now), cleared) };
}

async function buildTavily(config) {
  const warnings = [];
  const quotas = await readSource(tavilyQuotas(tavilyKeys(await config)), "Tavily 额度读不到", warnings, []);
  const tavily = quotas.map((q) => ({
    key: maskKey(q.key),
    known: Boolean(q.known),
    used: q.known ? q.used : 0,
    limit: q.known ? q.limit : 0,
    unlimited: Boolean(q.unlimited),
    of: q.of || "",
    plan: q.plan || "",
    paygoLeft: q.paygoLeft || 0,
    usedUp: Boolean(q.usedUp),
    stale: Boolean(q.stale),
    err: q.err || "",
  }));
  return { tavily, warnings };
}

// 无 section 的旧接口仍返回完整快照。新页面单独请求首屏与按需明细。
export async function buildUsage({ period = "today", section, dir, base, now = Date.now(), getOverview, billingCacheDir } = {}) {
  const p = normalizePeriod(period);
  if (section === "tavily") return buildTavily(searchConfig(dir));
  const gateway = base || (await gatewayBase(dir));
  const overview = () => getOverview ? getOverview() : buildOverview(gateway, p, now, dir, billingCacheDir);
  switch (section) {
    case "overview": return buildOverview(gateway, p, now, dir, billingCacheDir);
    case "counts": return buildCounts(gateway, p);
    case "comparison": return buildComparison(gateway, p, overview());
    case "search": return buildSearch(gateway, p, now, searchConfig(dir), overview());
    case "mcp": return buildMcp(gateway, p);
    case "image": return buildImage(dir, p, now, overview());
    case "timing": return buildTiming(dir, p, now, gateway, overview());
  }

  const summary = overview();
  const config = searchConfig(dir);
  const [main, search, mcp, image, tavily, { timing }] = await Promise.all([
    summary,
    buildSearch(gateway, p, now, config, summary),
    buildMcp(gateway, p),
    buildImage(dir, p, now, summary),
    buildTavily(config),
    buildTiming(dir, p, now, gateway, summary),
  ]);
  const warnings = [main, search, mcp, image, tavily].flatMap((part) => part.warnings);
  return {
    ...main,
    ok: warnings.length === 0,
    counts: { search: search.search.total, mcp: mcp.mcp.total, image: image.image.total },
    search: { ...search.search, tavily: tavily.tavily },
    mcp: mcp.mcp,
    image: image.image,
    timing,
    warnings,
  };
}
