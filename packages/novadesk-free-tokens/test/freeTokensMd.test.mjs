import { test } from "bun:test";
import assert from "node:assert/strict";
import { parseFreeTokensMarkdown } from "../src/freeTokensMd.js";

// 取自 2026-12-02 的 https://aihot.news/free-tokens.md 的真实字段形态（截取各小节代表项）
const MD = `# 大模型免费额度与免费 API：Token 羊毛
- 更新：2026-12-02 09:14（北京时间）
- 折价：赠金和代金券按面值计算（1 美元约合 6.66 元）。赠送 Token 按模型榜官方价（一般用量，缓存命中 : 输入 : 输出 = 7 : 2 : 1）折算。

## 每天都能领（2 个）

### 每日羊毛 A

- 提供方：DeepSeek
- 能领多少：≈¥0.5（每天 · 100 积分，按官方单独充值 10 元买 2000 积分）
- 怎么领：网页签到。
- 门槛：限产品内使用、需手动签到
- 核实：2026-11-28 22:04（北京时间）；官方页面
- 去领：https://example.com/a

### 每日羊毛 B

- 提供方：Zed
- 能领多少：¥16（每天 · 面值）
- 核实：2026-11-29 22:00（北京时间）
- 去领：https://example.com/b

## 每周都能领（1 个）

### 每周羊毛

- 提供方：云知声
- 能领多少：2500 积分（每周 · 暂无适用的积分单独售价，暂不折价）
- 去领：https://example.com/w

## 其他福利（4 个）

### 某厂商新用户注册送额度

- 提供方：Cloudflare
- 能领多少：免费（新人专享）
- 截止：2026-12-05 23:59（北京时间）
- 去领：https://example.com/once

### 某厂商限时免费调用

- 提供方：MiniMax
- 能领多少：免费（限时）
- 截止：2026-12-31 23:59（北京时间）
- 去领：https://example.com/limited

### 某厂商长期免费接口

- 提供方：SoMark
- 能领多少：免费（长期）
- 去领：https://example.com/free

### 阿里云在读学生领 300 元抵扣金

- 提供方：阿里云百炼
- 能领多少：¥300（面值）
- 门槛：仅限学生
- 去领：https://example.com/student

## 回答提示

- 额度、门槛和截止时间以活动页为准；回答时写明核实日期。
`;

test("parses header basis and serverNow", () => {
  const d = parseFreeTokensMarkdown(MD);
  assert.deepEqual(d.basis, { mix: "一般用量", ratio: "7 : 2 : 1", usdCny: 6.66 });
  assert.equal(d.serverNow, "2026-12-02T01:14:00.000Z");
  assert.deepEqual(d.ended, []);
});
test("maps sections to daily/weekly/monthly and splits other", () => {
  const k = Object.fromEntries(parseFreeTokensMarkdown(MD).deals.map((d) => [d.title, d.kind]));
  assert.equal(k["每日羊毛 A"], "daily");
  assert.equal(k["每周羊毛"], "weekly");
  assert.equal(k["某厂商新用户注册送额度"], "once");
  assert.equal(k["某厂商限时免费调用"], "limited");
  assert.equal(k["某厂商长期免费接口"], "free");
});
test("parses yuan / label / counted", () => {
  const ds = parseFreeTokensMarkdown(MD).deals;
  const a = ds.find((d) => d.title === "每日羊毛 A");
  assert.equal(a.yuan, 0.5);
  assert.equal(a.label, "");
  assert.equal(a.counted, true);
  assert.equal(ds.find((d) => d.title === "每日羊毛 B").yuan, 16);
  const w = ds.find((d) => d.title === "每周羊毛");
  assert.equal(w.yuan, null);
  assert.equal(w.label, "2500 积分");
  const s = ds.find((d) => d.title === "阿里云在读学生领 300 元抵扣金");
  assert.equal(s.yuan, 300);
  assert.equal(s.counted, false);
});
test("converts Beijing time, splits tags, tolerates missing fields", () => {
  const ds = parseFreeTokensMarkdown(MD).deals;
  const a = ds.find((d) => d.title === "每日羊毛 A");
  assert.equal(a.endsAt, null);
  assert.equal(a.validity, "");
  assert.equal(a.verifiedAt, "2026-11-28T14:04:00.000Z");
  assert.deepEqual(a.tags, ["限产品内使用", "需手动签到"]);
  assert.equal(ds.find((d) => d.title === "某厂商新用户注册送额度").endsAt, "2026-12-05T15:59:00.000Z");
  assert.equal(ds.find((d) => d.title === "某厂商长期免费接口").verifiedAt, null);
});
test("ids are stable and unique", () => {
  const a = parseFreeTokensMarkdown(MD).deals.map((d) => d.id);
  const b = parseFreeTokensMarkdown(MD).deals.map((d) => d.id);
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, a.length);
  assert.ok(a.every((x) => x.startsWith("md-")));
});
test("throws instead of returning an empty dataset", () => {
  assert.throws(() => parseFreeTokensMarkdown("# 空页面\n\n## 回答提示\n- 无\n"), /未解析到任何羊毛条目/);
});