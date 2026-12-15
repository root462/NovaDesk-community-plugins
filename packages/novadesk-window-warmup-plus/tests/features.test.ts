// 三个新功能的单测：every 生效时段、异常通知、settings/activePeriod 的状态校验。
import { describe, expect, test } from "bun:test";
import { inActivePeriod, inActiveSendWindow, lastActiveDue, nextActiveEvery, upcoming } from "../src/rules";
import { notificationText, sendNotification, shouldNotify, testNotificationText, sendTestNotification } from "../src/notify";
import { maskWebhookUrl } from "../src/server";
import { openStore } from "../src/store";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivePeriod, Run, Task } from "../src/types";

const SH = "Asia/Shanghai";
const hour = 3_600_000;
const u = (s: string) => new Date(s).getTime();

function period(over: Partial<ActivePeriod> = {}): ActivePeriod {
  return { days: [0, 1, 2, 3, 4, 5, 6], start: "08:00", end: "20:00", timeZone: SH, ...over };
}

describe("every 生效时段", () => {
  test("inActivePeriod：普通时段按含起不含止；上海时间", () => {
    expect(inActivePeriod(new Date("2026-12-10T00:00:00+08:00"), period())).toBe(false); // 08:00 前
    expect(inActivePeriod(new Date("2026-12-10T00:00:00Z"), period())).toBe(true); // 08:00 整 = UTC 00:00
    expect(inActivePeriod(new Date("2026-12-10T11:59:00Z"), period())).toBe(true); // 19:59
    expect(inActivePeriod(new Date("2026-12-10T12:00:00Z"), period())).toBe(false); // 20:00 不含
  });

  test("inActivePeriod：跨零点时段 22:00–06:00", () => {
    const ap = period({ start: "22:00", end: "06:00" });
    expect(inActivePeriod(new Date("2026-12-10T14:00:00Z"), ap)).toBe(true); // 22:00
    expect(inActivePeriod(new Date("2026-12-10T21:59:00Z"), ap)).toBe(true); // 05:59 次日
    expect(inActivePeriod(new Date("2026-12-10T06:00:00+08:00"), ap)).toBe(false); // 06:00
  });

  test("inActivePeriod：星期过滤", () => {
    // 2026-12-10 是周四（day 4）
    expect(inActivePeriod(new Date("2026-12-10T01:00:00Z"), period({ days: [4] }))).toBe(true);
    expect(inActivePeriod(new Date("2026-12-10T01:00:00Z"), period({ days: [0, 1] }))).toBe(false);
  });

  test("nextActiveEvery：语义B，时段内从起点连续 5h", () => {
    // 时段 08:00–20:00（上海），从起点 08:00(UTC00) 连续：08/13/18
    const t = { hours: 5, anchor: "2026-12-10T00:00:00.000Z", activePeriod: period() };
    const from = new Date("2026-12-09T20:00:00.000Z"); // 上海 12-10 04:00，时段前
    expect(u(nextActiveEvery(t, from).toISOString())).toBe(u("2026-12-10T00:00:00.000Z")); // 08:00
    expect(u(nextActiveEvery(t, new Date("2026-12-10T00:00:00.000Z")).toISOString())).toBe(u("2026-12-10T05:00:00.000Z")); // 13:00
    expect(u(nextActiveEvery(t, new Date("2026-12-10T05:00:00.000Z")).toISOString())).toBe(u("2026-12-10T10:00:00.000Z")); // 18:00
    // 18:00 之后下一个连续点是 23:00，超出 end(20:00)+2h=22:00，跳过 → 次日 08:00
    expect(u(nextActiveEvery(t, new Date("2026-12-10T10:00:00.000Z")).toISOString())).toBe(u("2026-12-11T00:00:00.000Z"));
  });

  test("nextActiveEvery：无 activePeriod 时与 nextEvery 一致", () => {
    const t = { hours: 5, anchor: "2026-12-10T00:00:00.000Z" };
    expect(u(nextActiveEvery(t, new Date("2026-12-10T00:01:00.000Z")).toISOString()))
      .toBe(u("2026-12-10T05:00:00.000Z"));
  });

  test("2h 唤醒：结束点后 1h 的点照发，超 2h 的点跳过", () => {
    // 时段 20:00–24:00（跨零点，上海），从 20:00 连续：20:00 内、01:00 窗外距 end 1h(≤2h 发)、06:00 距 6h(跳过)
    const ap = period({ start: "20:00", end: "00:00" });
    // 上海 20:00 = UTC12:00；01:00 = UTC17:00 次日
    const oneHourAfter = new Date("2026-12-11T17:00:00.000Z"); // 12-11 01:00 上海
    const sixHoursAfter = new Date("2026-12-11T22:00:00.000Z"); // 12-12 06:00 上海
    expect(inActiveSendWindow(oneHourAfter, ap)).toBe(true);
    expect(inActiveSendWindow(sixHoursAfter, ap)).toBe(false);
    const t = { kind: "every" as const, hours: 5, anchor: "2026-12-10T12:00:00.000Z", activePeriod: ap };
    const list = upcoming(t, new Date("2026-12-10T12:00:00.000Z"), 3);
    // 从 anchor(20:00) 严格之后：01:00(唤醒) → 次日 20:00(内) → 再次日 01:00(唤醒)
    expect(list.map((d) => u(d.toISOString()))).toEqual([
      u("2026-12-10T17:00:00.000Z"), // 12-11 01:00 上海，唤醒（距 end 1h）
      u("2026-12-11T12:00:00.000Z"), // 12-11 20:00 上海，时段内
      u("2026-12-11T17:00:00.000Z"), // 12-12 01:00 上海，唤醒
    ]);
  });

  test("lastActiveDue：带时段时往前找最近发送点（含唤醒点）", () => {
    const ap = period({ start: "08:00", end: "20:00" });
    const t = { kind: "every" as const, hours: 5, anchor: "2026-12-10T00:00:00.000Z", activePeriod: ap };
    // now=UTC 22:00（上海 12-11 06:00，时段外 distant），最近点是 18:00(UTC10) 之后的连续点
    // 18:00 之后 23:00 超唤醒窗跳过，最近发送点仍是 18:00(UTC10)
    expect(u(lastActiveDue(t, new Date("2026-12-10T14:00:00.000Z"))!.toISOString()))
      .toBe(u("2026-12-10T10:00:00.000Z"));
  });

  test("upcoming：带时段时产出的点都在发送窗内", () => {
    const t = { kind: "every" as const, hours: 5, anchor: "2026-12-10T00:00:00.000Z", activePeriod: period() };
    const list = upcoming(t, new Date("2026-12-10T00:00:00.000Z"), 6);
    for (const d of list) expect(inActiveSendWindow(d, t.activePeriod)).toBe(true);
  });

});

describe("异常结果 Webhook 通知", () => {
  const task: Task = {
    id: "t1", name: "早报", enabled: true, provider: "openai", account: "abc123def456",
    model: "m1", message: "hi",
    trigger: { kind: "every", hours: 5, anchor: "2026-12-10T00:00:00.000Z" },
    createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z",
  };
  const run = (over: Partial<Run>): Run => ({
    id: "r1", taskId: "t1", source: "schedule", due: null,
    startedAt: "2026-12-10T00:00:00.000Z", endedAt: "2026-12-10T00:00:05.000Z",
    outcome: "failed", reason: "网络错误", effort: null, model: null, ms: 5000, resetKey: null,
    ...over,
  });

  test("shouldNotify：仅 missed/no_effect/failed", () => {
    expect(shouldNotify(run({ outcome: "failed" }))).toBe(true);
    expect(shouldNotify(run({ outcome: "missed" }))).toBe(true);
    expect(shouldNotify(run({ outcome: "no_effect" }))).toBe(true);
    expect(shouldNotify(run({ outcome: "confirmed" }))).toBe(false);
    expect(shouldNotify(run({ outcome: "reset" }))).toBe(false);
    expect(shouldNotify(run({ outcome: "ok" }))).toBe(false);
    expect(shouldNotify(run({ outcome: "unknown" }))).toBe(false);
    expect(shouldNotify(run({ outcome: "running" }))).toBe(false);
  });

  test("notificationText：包含结果/账号/原因，长串令牌脱敏", () => {
    const text = notificationText(task, run({ outcome: "failed" }));
    expect(text).toContain("结果：failed");
    expect(text).toContain("账号：openai/abc123def456"); // 短账号名保留，便于识别
    expect(text).toContain("原因：网络错误");
    // 32 位以上的不透明串（如 JWT 段）会被抹掉
    const longTask = { ...task, name: "tok_abcdefghijklmnopqrstuvwxyz0123456789" };
    expect(notificationText(longTask, run({ outcome: "failed" }))).toContain("<token>");
  });

  test("sendNotification：异常才发；成功与空 URL 不发；失败吞掉不抛", async () => {
    let calls = 0;
    const orig = globalThis.fetch;
    // @ts-expect-error 测试替身
    globalThis.fetch = async () => { calls++; return new Response("", { status: 200 }); };
    try {
      await sendNotification("https://example.com/hook", task, run({ outcome: "failed" }));
      expect(calls).toBe(1);
      await sendNotification("https://example.com/hook", task, run({ outcome: "confirmed" }));
      expect(calls).toBe(1);
      await sendNotification("", task, run({ outcome: "failed" }));
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = orig;
    }
    // 非法 URL 不发也不抛
    await sendNotification("not-a-url", task, run({ outcome: "failed" }));
  });
});

describe("settings 与 activePeriod 的状态校验", () => {
  test("带 settings 与 activePeriod 的 state.json 能被打开", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ww-feat-"));
    try {
      const { writeFile } = await import("node:fs/promises");
      const state = {
        version: 1,
        tasks: [{
          id: "t1", name: "x", enabled: true, provider: "p", account: "", model: "", message: "hi",
          trigger: {
            kind: "every", hours: 5, anchor: "2026-12-10T00:00:00.000Z",
            activePeriod: { days: [1, 2], start: "08:00", end: "20:00", timeZone: SH },
          },
          createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
        }],
        runs: [], marks: {}, settings: { webhookUrl: "https://example.com/hook" },
      };
      await writeFile(join(dir, "state.json"), JSON.stringify(state));
      const s = await openStore(dir);
      expect(s.data.settings?.webhookUrl).toBe("https://example.com/hook");
      const trig = s.data.tasks[0].trigger;
      expect(trig.kind === "every" && trig.activePeriod?.start).toBe("08:00");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("通知测试发送与地址脱敏", () => {
  test("testNotificationText 说明是测试消息", () => {
    const text = testNotificationText();
    expect(text).toContain("测试");
    expect(text).toContain("Webhook");
  });

  test("sendTestNotification 返回成功与否；失败不抛", async () => {
    const orig = globalThis.fetch;
    let status = 200;
    // @ts-expect-error 测试替身
    globalThis.fetch = async () => new Response("", { status });
    try {
      expect(await sendTestNotification("https://example.com/hook")).toBe(true);
      status = 500;
      expect(await sendTestNotification("https://example.com/hook")).toBe(false);
    } finally {
      globalThis.fetch = orig;
    }
  });

  test("maskWebhookUrl 只留 scheme+host 与尾 4 位", () => {
    expect(maskWebhookUrl("")).toBe("");
    const m = maskWebhookUrl("https://hooks.example.com/abcdefghijklmnop/xyz1234");
    expect(m).toContain("https://hooks.example.com");
    expect(m).toContain("1234");
    expect(m).not.toContain("abcdefghijklmnop");
    expect(maskWebhookUrl("bad-url")).toBe("<无法解析的地址>");
  });
});
