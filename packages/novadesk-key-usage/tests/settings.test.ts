import { describe, expect, test } from "vitest";
import { resolveDisplay } from "../src/settings";
import { compact, fmtOf, money, parseAmount, pct } from "../src/shared/format";

describe("display follows NovaDesk's settings", () => {
  test("units follow chineseUnits, not the language", () => {
    expect(resolveDisplay({ lang: "zh", chineseUnits: false }, {}, "cli").chineseUnits).toBe(false);
    expect(resolveDisplay({ lang: "en", chineseUnits: true }, {}, "cli").chineseUnits).toBe(true);
  });

  test("the plugin's own option overrides", () => {
    const d = resolveDisplay({ chineseUnits: false }, { units: "zh" }, "cli");
    expect(d.chineseUnits).toBe(true);
    expect(d.from.units).toBe("plugin");
    expect(resolveDisplay({ chineseUnits: true }, { units: "en" }, "cli").chineseUnits).toBe(false);
  });

  test("time zone: plugin option, else NovaDesk's, else the computer's", () => {
    expect(resolveDisplay({ timeZone: "Asia/Tokyo" }, {}, "cli").timeZone).toBe("Asia/Tokyo");
    expect(resolveDisplay({ timeZone: "Asia/Tokyo" }, { timeZone: "UTC" }, "cli").timeZone).toBe("UTC");
    const sys = resolveDisplay({ timeZone: "" }, {}, "cli");
    expect(sys.from.timeZone).toBe("system");
    expect(resolveDisplay({ timeZone: "Not/AZone" }, {}, "cli").from.timeZone).toBe("system");
  });

  test("currency: cny needs a rate, else usd", () => {
    expect(resolveDisplay({ currency: "cny" }, { usdCny: 7.1 }, "cli")).toMatchObject({ currency: "cny", rate: 7.1 });
    expect(resolveDisplay({ currency: "usd" }, {}, "cli")).toMatchObject({ currency: "usd", rate: 1 });
    expect(resolveDisplay({ currency: "usd" }, { currency: "cny", usdCny: 7 }, "cli").currency).toBe("cny");
  });
});

describe("formatting", () => {
  const en = fmtOf({ chineseUnits: false, currency: "usd", rate: 1 });
  const zh = fmtOf({ chineseUnits: true, currency: "cny", rate: 7 });

  test("compact counts in K/M/B or 万/亿", () => {
    expect(compact(2_554_079, en)).toBe("2.55M");
    expect(compact(2_554_079, zh)).toBe("255万");
    expect(compact(331_238_355, en)).toBe("331M");
    expect(compact(331_238_355, zh)).toBe("3.31亿");
    expect(compact(66_621, en)).toBe("66.6K");
    expect(compact(999, en)).toBe("999");
  });

  test("money", () => {
    expect(money(0.4735, en)).toBe("$0.47");
    expect(money(1, zh)).toBe("¥7.00");
    expect(money(0.001, en)).toBe("<$0.01");
    expect(money(217, en)).toBe("$217.00");
  });

  test("amounts and percents", () => {
    expect(parseAmount("5000万")).toBe(5e7);
    expect(parseAmount("50M")).toBe(5e7);
    expect(parseAmount("1.5亿")).toBe(1.5e8);
    expect(parseAmount("$12.5")).toBe(12.5);
    expect(parseAmount("")).toBe(0);
    expect(parseAmount("abc")).toBeNaN();
    expect(pct(0.4961)).toBe("49.6%");
    expect(pct(0.5)).toBe("50%");
    expect(pct(null)).toBe("—");
  });
});
