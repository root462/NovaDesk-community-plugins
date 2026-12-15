import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aggregateSearch,
  aggregateMcp,
  aggregateImages,
  mergeConfigured,
  configuredSearches,
  channelIdOf,
  channelNameOf,
  windowOf,
  mergeModels,
  searchSeries,
  tavilyKeys,
  buildAccounts,
} from "../lib/data.mjs";

// 跨 realm 与代理对象比较前先转成普通值
const plainArray = (x) => JSON.parse(JSON.stringify(x));

// 测试里的 key 一律是明显的假值，不用真 key。
const searchRow = (over = {}) => ({
  t: "2026-12-04T10:00:00+08:00",
  req: "Keenable (novadesk-websearch)",
  providerKeyId: "novadesk-websearch:keenable da4ccf9baf3a69a7",
  providerKeyName: "keen…0001",
  ms: 800,
  status: 200,
  ...over,
});

test("搜索按渠道 → key 聚合，失败与平均延迟分开算", () => {
  const rows = [
    searchRow(),
    searchRow({ ms: 1200 }),
    searchRow({ ms: 400, status: 500, err: "boom" }),
    searchRow({
      req: "Tavily",
      providerKeyId: "tavily 1cc795c00e97dd70",
      providerKeyName: "tvly…1111",
      ms: 3000,
    }),
  ];
  const { channels: out, native } = aggregateSearch(rows);
  assert.equal(native.total, 0);
  assert.equal(out.length, 2);
  const keenable = out.find((c) => c.id === "novadesk-websearch:keenable");
  assert.equal(keenable.calls, 3);
  assert.equal(keenable.failed, 1);
  assert.equal(keenable.name, "Keenable");
  const key = keenable.keys[0];
  assert.equal(key.key, "keen…0001");
  assert.equal(key.calls, 3);
  assert.equal(key.failed, 1);
  assert.equal(key.avgMs, 800); // (800+1200+400)/3
  assert.equal(out.find((c) => c.id === "tavily").keys[0].tail, "1111");
});

test("模型自带的搜索（没有 providerKeyId）单独归一组，不当成渠道", () => {
  const rows = [
    searchRow(),
    { t: "2026-12-04T15:15:05+08:00", provider: "codex", providerName: "ChatGPT", req: "gpt-6.2-astra", model: "gpt-6.2-astra", status: 200, ms: 0 },
    { t: "2026-12-04T15:16:05+08:00", provider: "codex", providerName: "ChatGPT", req: "gpt-6.2-astra", model: "gpt-6.2-astra", status: 200, ms: 0 },
  ];
  const { channels, native } = aggregateSearch(rows);
  assert.equal(channels.length, 1);
  assert.equal(native.total, 2);
  assert.equal(native.models.length, 1);
  assert.equal(native.models[0].name, "gpt-6.2-astra");
  assert.equal(native.models[0].providerName, "ChatGPT");
  assert.equal(native.models[0].calls, 2);
});

test("配置了但没用过的渠道与 key 也列出来，并标记 configured", () => {
  const used = aggregateSearch([searchRow()]).channels;
  const conf = configuredSearches({
    searches: [
      { vendor: "novadesk-websearch:keenable", key: "keen-demo-0001" },
      { vendor: "tavily", key: "tvly-demo-1111,tvly-demo-2222" },
      { vendor: "deepseek", key: "sk-demo-3333" },
    ],
  });
  const merged = mergeConfigured(used, conf);
  const keenable = merged.find((c) => c.id === "novadesk-websearch:keenable");
  assert.equal(keenable.keys.length, 1, "用过的 key 不该重复出现");
  assert.equal(keenable.keys[0].calls, 1);

  const tavily = merged.find((c) => c.id === "tavily");
  assert.equal(tavily.calls, 0);
  assert.deepEqual(
    tavily.keys.map((k) => [k.tail, k.configured]),
    [
      ["1111", true],
      ["2222", true],
    ],
  );

  const deepseek = merged.find((c) => c.id === "deepseek");
  assert.equal(deepseek.name, "DeepSeek");
  assert.equal(deepseek.keys[0].configured, true);
  assert.equal(deepseek.keys[0].key, "sk-d…3333");
});

test("渠道 id 与显示名", () => {
  assert.equal(channelIdOf(searchRow()), "novadesk-websearch:keenable");
  assert.equal(channelIdOf({ req: "Tavily" }), "Tavily");
  assert.equal(channelNameOf({ req: "Keenable (novadesk-websearch)" }, "x"), "Keenable");
  assert.equal(channelNameOf({}, "novadesk-websearch:anysearch"), "AnySearch");
  assert.equal(channelNameOf({}, "deepseek"), "DeepSeek");
});

test("MCP 按服务器 → 工具聚合，失败看 err（status 在 MCP 行上是 0）", () => {
  const rows = [
    { host: "novadesk-web-search", req: "web_search", ms: 1500, status: 0 },
    { host: "novadesk-web-search", req: "web_search", ms: 500, status: 0 },
    { host: "novadesk-image", req: "generate_image", ms: 9000, status: 0, err: "no image" },
  ];
  const out = aggregateMcp(rows);
  assert.equal(out.length, 2);
  const web = out.find((s) => s.host === "novadesk-web-search");
  assert.equal(web.calls, 2);
  assert.equal(web.failed, 0);
  assert.equal(web.avgMs, 1000);
  assert.equal(web.tools[0].name, "web_search");
  const image = out.find((s) => s.host === "novadesk-image");
  assert.equal(image.failed, 1);
});

test("生图按窗口过滤、按模型聚合", () => {
  const win = { from: Date.parse("2026-12-04T00:00:00+08:00"), to: Date.parse("2026-12-05T00:00:00+08:00") };
  const rows = [
    { t: "2026-12-04T10:00:00+08:00", model: "gpt-image-2.6", ms: 30000, status: 200 },
    { t: "2026-12-04T11:00:00+08:00", model: "gpt-image-2.6", ms: 40000, status: 500, err: "x" },
    { t: "2026-12-03T10:00:00+08:00", model: "gpt-image-2.6", ms: 30000, status: 200 }, // 窗口外
  ];
  const out = aggregateImages(rows, win);
  assert.equal(out.total, 2);
  assert.equal(out.failed, 1);
  assert.equal(out.models[0].model, "gpt-image-2.6");
  assert.equal(out.models[0].calls, 2);
  assert.equal(out.models[0].avgMs, 35000);
  assert.deepEqual(out.daily, [{ date: "2026-12-04", calls: 2 }]);
});

test("周期窗口：优先用网关给的 since", () => {
  const now = Date.parse("2026-12-04T15:00:00+08:00");
  const from = windowOf("7d", "2026-11-28T00:00:00+08:00", now);
  assert.equal(from.from, Date.parse("2026-11-28T00:00:00+08:00"));
  const today = windowOf("today", "", now);
  assert.equal(new Date(today.from).getHours(), 0);
  assert.equal(new Date(today.from).getMinutes(), 0);
});

test("同一模型的多个账号合并成一行（按模型 + 供应商）", () => {
  const rows = [
    { provider: "workbuddy-ai", model: "hy-image-3.5", calls: 112, cost: 0, input: 10, output: 20, errors: 0 },
    { provider: "workbuddy-ai", model: "hy-image-3.5", calls: 37, cost: 0, input: 1, output: 2, errors: 1 },
    { provider: "workbuddy", model: "hy-image-3.5", calls: 5, cost: 1.5, input: 0, output: 0, errors: 0 },
  ];
  const out = mergeModels(rows, new Map([["workbuddy-ai", "WorkBuddy AI"]]));
  assert.equal(out.length, 2);
  const ai = out.find((m) => m.provider === "workbuddy-ai");
  assert.equal(ai.calls, 149);
  assert.equal(ai.errors, 1);
  assert.equal(ai.input, 11);
  assert.equal(ai.providerName, "WorkBuddy AI");
  assert.equal(out.find((m) => m.provider === "workbuddy").cost, 1.5);
});

test("搜索时序补空桶：今天按小时、7 天按天", () => {
  // 用本地时间构造，别写死 +08:00 —— CI 跑在 UTC 上，写死偏移会让分桶对不上
  const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0).getTime();
  const win = { from: local(2026, 12, 4, 0), to: local(2026, 12, 4, 3) };
  const rows = [
    { t: new Date(local(2026, 12, 4, 0, 10)).toISOString() },
    { t: new Date(local(2026, 12, 4, 2, 30)).toISOString() },
    { t: new Date(local(2026, 12, 4, 2, 40)).toISOString() },
  ];
  const hourly = searchSeries(rows, win, "hour");
  assert.deepEqual(plainArray(hourly.map((p) => [p.label, p.calls])), [
    ["00", 1],
    ["01", 0],
    ["02", 2],
    ["03", 0],
  ]);

  const dayWin = { from: local(2026, 12, 2), to: local(2026, 12, 4) };
  const daily = searchSeries([{ t: new Date(local(2026, 12, 3, 10)).toISOString() }], dayWin, "day");
  assert.equal(daily.length, 3);
  assert.deepEqual(plainArray(daily.map((p) => p.calls)), [0, 1, 0]);
});

test("providers.json 里的 Tavily 原始 key（可能逗号分隔）", () => {
  const keys = tavilyKeys({ searches: [
    { vendor: "tavily", key: "tvly-a-1111, tvly-b-2222; tvly-a-1111" },
    { vendor: "tavily", key: "relay-fixture", url: "https://search.example.test" },
    { vendor: "tavily", key: "off-fixture", off: true },
    { vendor: "deepseek", key: "sk-x" },
  ] });
  assert.deepEqual(plainArray(keys), ["tvly-a-1111", "tvly-b-2222"]);
  assert.deepEqual(plainArray(tavilyKeys({})), []);
});

test("账号树：host 归账号、单账号供应商兜底、按量付费用 key", () => {
  const summary = {
    accounts: [
      { provider: "workbuddy-ai", account: "a@x.com", calls: 10, cost: 1 },
      { provider: "workbuddy-ai", account: "b@x.com", calls: 5, cost: 0.5 },
      { provider: "codex", account: "c@x.com", calls: 7, cost: 2 },
    ],
    providerKeys: [{ provider: "aj", providerKeyId: "56dc487458", calls: 3, cost: 0 }],
    models: [
      { provider: "workbuddy-ai", model: "hy-image-3.5", host: "a@x.com", calls: 10, cost: 1 },
      { provider: "workbuddy-ai", model: "hy-image-3.5", host: "b@x.com", calls: 5, cost: 0.5 },
      { provider: "codex", model: "gpt-x", host: null, calls: 7, cost: 2 },
      { provider: "aj", model: "gpt-image-2.6", host: null, calls: 3, cost: 0 },
    ],
  };
  const tree = buildAccounts(summary, new Map([["aj", "Aj 生图"]]));
  const wb = tree.find((p) => p.id === "workbuddy-ai");
  assert.equal(wb.nodes.length, 2);
  assert.deepEqual(plainArray(wb.nodes.map((n) => [n.label, n.calls])), [["a@x.com", 10], ["b@x.com", 5]]);
  const codex = tree.find((p) => p.id === "codex");
  assert.equal(codex.nodes[0].models[0].name, "gpt-x", "单账号供应商的无 host 模型归它");
  const aj = tree.find((p) => p.id === "aj");
  assert.equal(aj.name, "Aj 生图");
  assert.equal(aj.nodes[0].kind, "key");
  assert.equal(aj.nodes[0].models[0].name, "gpt-image-2.6");
});

test("生图按「渠道 + 模型」分开：同一个模型走两个渠道是两行", () => {
  const win = { from: Date.parse("2026-12-04T00:00:00+08:00"), to: Date.parse("2026-12-05T00:00:00+08:00") };
  const rows = [
    { t: "2026-12-04T10:00:00+08:00", model: "gpt-image-2.6", provider: "aj", ms: 30000, status: 200 },
    { t: "2026-12-04T11:00:00+08:00", model: "gpt-image-2.6", provider: "aj", ms: 20000, status: 500 },
    { t: "2026-12-04T12:00:00+08:00", model: "gpt-image-2.6", provider: "openai", ms: 10000, status: 200 },
  ];
  const out = aggregateImages(rows, win);
  assert.equal(out.models.length, 2);
  const aj = out.models.find((m) => m.provider === "aj");
  assert.equal(aj.calls, 2);
  assert.equal(aj.failed, 1);
  assert.equal(out.models.find((m) => m.provider === "openai").calls, 1);
});
