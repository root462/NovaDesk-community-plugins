import assert from "node:assert/strict";
import { test } from "node:test";
import "../ui/annual-scale.js";
import "../ui/annual-heatmap.js";

const { selectAnnualScale, tokenBandLabel } = globalThis.UsagePlusAnnualScale;
const readings = (...totals) => totals.map((input) => ({ input, output: 0 }));

test("年度热力图默认按输入输出计算，勾选后总计、活跃日和色阶计入缓存", () => {
  const days = [
    { date: "2024-01-01", input: 60_000, output: 20_000, cacheRead: 1_000 },
    { date: "2024-01-02", input: 0, output: 0, cacheRead: 2_000_000, cacheWrite: 300_000 },
    { date: "2024-01-03", input: 0, output: 0, cacheRead: 0 },
  ];
  const { buildAnnualCalendar } = globalThis.UsagePlusAnnualHeatmap;
  const payload = { year: 2024, today: "2024-01-04", days };
  const defaultView = buildAnnualCalendar(payload);
  assert.equal(selectAnnualScale(days).tier, "standard");
  assert.equal(defaultView.total, 80_000);
  assert.equal(defaultView.active, 1);
  assert.equal(defaultView.days[1].cacheWrite, 300_000);
  assert.deepEqual(defaultView.days.slice(0, 5).map(({ kind }) => kind), ["level-1", "zero", "zero", "missing", "future"]);

  const withCache = buildAnnualCalendar(payload, undefined, true);
  assert.equal(selectAnnualScale(days, "auto", true).tier, "high");
  assert.equal(withCache.total, 2_381_000);
  assert.equal(withCache.active, 2);
  assert.equal(withCache.recorded, 3);
  assert.deepEqual(withCache.days.slice(0, 5).map(({ kind }) => kind), ["level-1", "level-4", "zero", "missing", "future"]);
});

test("常规年度及偶发大峰值保持常规色阶，达到最高色的活跃日占四分之一时改用高用量", () => {
  const standard = { tier: "standard", thresholds: [100_000, 500_000, 1_000_000] };
  assert.deepEqual(selectAnnualScale([]), standard);
  assert.deepEqual(selectAnnualScale(readings(50_000, 60_000, 70_000, 90_000, 2_000_000_000)), standard);
  assert.equal(selectAnnualScale(readings(50_000, 60_000, 70_000, 2_000_000_000)).tier, "high");
});

test("自动高用量按有效日 Token 量映射到多个颜色，图例跟随 K、M、B 边界", () => {
  const days = [
    ...readings(10_000_000, 65_000_000, 120_000_000, 400_000_000, 1_800_000_000, 7_000_000_000),
    ...readings(0, 0, 0, 0, 0, 0),
    { input: 0, output: null, cacheRead: 2_000_000_000 },
  ];
  const scale = selectAnnualScale(days);
  assert.deepEqual(scale, { tier: "high", thresholds: [65_000_000, 400_000_000, 7_000_000_000] });
  assert.deepEqual(Array.from({ length: 4 }, (_, index) => tokenBandLabel(scale.thresholds, index, "zh-CN")),
    ["低于 65M", "65M–400M", "400M–7B", "7B 起"]);
  assert.deepEqual(selectAnnualScale(days, "standard").thresholds, [100_000, 500_000, 1_000_000]);
});

test("手动高用量可用于常规年份，相同用量和空年份始终有严格递增的分界", () => {
  assert.deepEqual(selectAnnualScale(readings(0, 20_000), "high"), { tier: "high", thresholds: [200_000, 1_000_000, 2_000_000] });
  assert.deepEqual(selectAnnualScale(readings(180_000_000, 180_000_000)).thresholds, [10_000_000, 50_000_000, 100_000_000]);
  assert.equal(tokenBandLabel(selectAnnualScale().thresholds, 0, "en"), "Under 100K");
});
