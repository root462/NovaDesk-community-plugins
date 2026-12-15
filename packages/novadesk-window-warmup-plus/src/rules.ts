// 纯规则：时间推算、窗口到期与任务校验。页面（web/app.ts）也直接打包本模块，
// 因此这里只许依赖 types，不能引入任何 node:* 或网关模块。
import type { ActivePeriod, QuotaWindow, TargetSlotSpec, Task, Trigger } from "./types";
import { expandTargetSlots, parseDays, parseHHMM, parseWindowHours } from "./target";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** 额度重置宽限：到期点取 resetsAt + 30s，确保 NovaDesk 侧已完成重置 */
export const RESET_GRACE_MS = 30_000;
/** 预热消息固定为 hi：探活用，不可配置（页面与校验都不再收自定义消息） */
export const WARMUP_MESSAGE = "hi";
/** 补发判断向前回看 48 小时：跨夏令时的日间隔最多 25 小时，足以覆盖最近一个应到点 */
const LAST_DUE_LOOKBACK_MS = 48 * HOUR_MS;
/** 名称的长度上限按 Unicode 码点计，页面校验共用同一个值 */
export const NAME_MAX = 40;

/** 订阅时长窗口名：与 accounts.ts 的 isTimeWindow 同源，供 daily/every 未填窗口名时自动选第一条 */
const TIME_WINDOW_PURE = /^(month|monthly|weekly|daily|hourly|cycle)$/i;
const TIME_WINDOW_WITH_N = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|小时|时|d|day|days|天|w|wk|week|weeks|周)(?=$|[\s·()（）,，/])/i;

export function isTimeWindowName(name: string): boolean {
  const s = name.trim();
  if (TIME_WINDOW_PURE.test(s)) return true;
  const m = TIME_WINDOW_WITH_N.exec(s);
  return !!m && Number.isFinite(Number(m[1])) && Number(m[1]) > 0;
}

/** 从额度卡窗口里挑一条用于顺延判定的窗口：优先精确名，其次包含匹配，留空时取第一条时长窗口 */
export function pickPostponeWindow(windows: QuotaWindow[], name: string): QuotaWindow | null {
  const wanted = name.trim();
  if (wanted) {
    return windows.find((w) => w.name === wanted)
      ?? windows.find((w) => w.name.toLowerCase().includes(wanted.toLowerCase()))
      ?? null;
  }
  return windows.find((w) => isTimeWindowName(w.name)) ?? null;
}

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // h23 避免 "24:xx" 式午夜；en-US 保证 formatToParts 字段稳定
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function wallOf(t: Date, timeZone: string): Wall {
  const p: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(t)) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
}

/** 时区偏移（毫秒，东正西负）。秒级截断，避免子秒噪声 */
export function offsetMs(t: Date, timeZone: string): number {
  const sec = Math.floor(t.getTime() / 1000) * 1000;
  const w = wallOf(new Date(sec), timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, sec / 1000 % 60) - sec;
}

function sameWall(w: Wall, y: number, mo: number, d: number, hh: number, mm: number): boolean {
  return w.year === y && w.month === mo && w.day === d && w.hour === hh && w.minute === mm;
}

/**
 * 把某日期的墙上时刻（y-mo-d hh:mm）换算为 UTC 瞬间：
 * - 正常：唯一实例（回拨日取较早一次）
 * - 春令时被跳过：返回偏移跳变后的第一个有效时刻
 */
function resolveWallTime(y: number, mo: number, d: number, hh: number, mm: number, timeZone: string): Date {
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  // 先按 guess 点的偏移猜 UTC，再用猜测点的偏移修正一次； 高偏移时区（如 UTC+13/14）会落到相邻日期，按日差平移
  let t = guess - offsetMs(new Date(guess), timeZone);
  t = guess - offsetMs(new Date(t), timeZone);
  for (let i = 0; i < 4; i++) {
    const w = wallOf(new Date(t), timeZone);
    if (sameWall(w, y, mo, d, hh, mm)) {
      return earliestInstanceOf(guess, t, y, mo, d, hh, mm, timeZone);
    }
    if (w.hour === hh && w.minute === mm) {
      t += Date.UTC(y, mo - 1, d) - Date.UTC(w.year, w.month - 1, w.day);
      continue;
    }
    // 墙上时刻不存在：在两个探测点之间二分找偏移跳变，跳变瞬间即跳变后第一个有效时刻
    const probe = guess - offsetMs(new Date(t), timeZone);
    let lo = Math.min(t, probe);
    const loOffset = offsetMs(new Date(lo), timeZone);
    let hi = Math.max(t, probe);
    if (offsetMs(new Date(hi), timeZone) === loOffset) return new Date(t);
    // 二分到 1ms：到期点必须精确落在跳变边界上，提前停会留下 ≤999ms 的漂移
    while (hi - lo > 1) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (offsetMs(new Date(mid), timeZone) === loOffset) lo = mid;
      else hi = mid;
    }
    return new Date(hi);
  }
  return new Date(t);
}

/** 命中的实例若紧跟在回拨之后，可能是较晚的重复实例：向前探测偏移下降，换回较早一次 */
function earliestInstanceOf(
  guess: number, t: number, y: number, mo: number, d: number,
  hh: number, mm: number, timeZone: string,
): Date {
  const at = new Date(t);
  const oAt = offsetMs(at, timeZone);
  const back = t - 3 * HOUR_MS - MINUTE_MS;
  if (offsetMs(new Date(back), timeZone) === oAt) return at;
  let lo = back;
  let hi = t;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (offsetMs(new Date(mid), timeZone) === oAt) hi = mid;
    else lo = mid;
  }
  const oBefore = offsetMs(new Date(lo), timeZone);
  if (oBefore <= oAt) return at;
  const earlier = guess - oBefore;
  return sameWall(wallOf(new Date(earlier), timeZone), y, mo, d, hh, mm) ? new Date(earlier) : at;
}

/**
 * 该日期内目标墙上时刻的全部出现（升序）：被跳过时是 [跳变后首个有效时刻]，
 * 回拨日落在重复区间时是 [较早实例, 较晚实例]。
 */
function occurrencesOnDay(
  y: number, mo: number, d: number, hh: number, mm: number, timeZone: string,
): Date[] {
  const first = resolveWallTime(y, mo, d, hh, mm, timeZone);
  const out = [first];
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  const oAt = offsetMs(first, timeZone);
  const probeEnd = first.getTime() + 3 * HOUR_MS + MINUTE_MS;
  if (offsetMs(new Date(probeEnd), timeZone) === oAt) return out;
  let lo = first.getTime();
  let hi = probeEnd;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (offsetMs(new Date(mid), timeZone) === oAt) lo = mid;
    else hi = mid;
  }
  const oAfter = offsetMs(new Date(hi), timeZone);
  if (oAfter >= oAt) return out;
  const second = guess - oAfter;
  if (second > first.getTime() && sameWall(wallOf(new Date(second), timeZone), y, mo, d, hh, mm)) {
    out.push(new Date(second));
  }
  return out;
}

function nextCalDay(y: number, mo: number, d: number): [number, number, number] {
  const t = new Date(Date.UTC(y, mo - 1, d + 1));
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
}

export function nextDaily(t: { time: string; timeZone: string }, after: Date): Date {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t.time);
  if (!m) throw new Error("时间需为 24 小时制的 HH:MM");
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const start = wallOf(after, t.timeZone);
  let y = start.year;
  let mo = start.month;
  let d = start.day;
  for (let i = 0; i < 400; i++) {
    for (const occ of occurrencesOnDay(y, mo, d, hh, mm, t.timeZone)) {
      if (occ.getTime() > after.getTime()) return occ;
    }
    [y, mo, d] = nextCalDay(y, mo, d);
  }
  throw new Error("无法计算下一次执行时间");
}

export function nextEvery(t: { hours: number; anchor: string }, after: Date): Date {
  const anchor = new Date(t.anchor).getTime();
  if (Number.isNaN(anchor)) throw new Error("起点时间无法识别");
  // step 要做除数：hours<=0 会算出 Infinity/NaN 点，未校验来源一律拒绝
  if (!Number.isFinite(t.hours) || t.hours <= 0) throw new Error("间隔小时数必须为正数");
  if (after.getTime() < anchor) return new Date(anchor);
  const step = t.hours * HOUR_MS;
  // 到期点为 anchor + k·step（k 从 0 起），取第一个严格晚于 after 的点
  const k = Math.floor((after.getTime() - anchor) / step) + 1;
  return new Date(anchor + k * step);
}

/** 到期点是否落在 activePeriod 内（按 IANA 时区换算成本地墙上时刻；start > end 表示跨零点） */
export function inActivePeriod(at: Date, ap: ActivePeriod): boolean {
  if (ap.days.length === 0) return false;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ap.timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? "";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  if (wd < 0 || !ap.days.includes(wd)) return false;
  const hh = get("hour") === "24" ? "00" : get("hour"); // 某些 locale 午夜给 24
  const minute = `${hh}:${get("minute")}`;
  const inNight = ap.end < ap.start; // 跨零点：如 22:00–06:00
  return inNight ? minute >= ap.start || minute < ap.end : minute >= ap.start && minute < ap.end;
}

/** 时段结束后仍允许唤醒的宽限：落在 end 之后不超过 2h 的周期点照常发送 */
export const ACTIVE_WAKE_TAIL_MS = 2 * HOUR_MS;

/**
 * 语义 B 的核心：每个时段区间从自己的起点重新按 step 连续推进，
 * 而不是全局 anchor 的几何点——否则时段过滤会把跨零点附近的点整段吃掉，
 * 出现 20:00 之后要等十几小时才发下一次的错觉。
 */

/** 某日历日的时段起止绝对毫秒；该日不在 days 内返回 null。end < start 视为跨零点（end 落在次日）。 */
function periodBoundsOn(ap: ActivePeriod, y: number, mo: number, d: number): { start: number; end: number } | null {
  const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  if (!ap.days.includes(wd)) return null;
  const startMin = parseHHMM(ap.start);
  const endMin = parseHHMM(ap.end);
  if (startMin === null || endMin === null) return null;
  const sh = Math.floor(startMin / 60), sm = startMin % 60;
  const eh = Math.floor(endMin / 60), em = endMin % 60;
  const start = resolveWallTime(y, mo, d, sh, sm, ap.timeZone).getTime();
  const cross = endMin < startMin;
  let end: number;
  if (cross) {
    const [ny, nm, nd] = nextCalDay(y, mo, d);
    end = resolveWallTime(ny, nm, nd, eh, em, ap.timeZone).getTime();
  } else {
    end = resolveWallTime(y, mo, d, eh, em, ap.timeZone).getTime();
  }
  return { start, end };
}

/** 枚举 around 附近 ±spanDays 天内所有生效时段的起止绝对毫秒（含跨零点到次日的部分） */
function periodBoundsNear(ap: ActivePeriod, around: Date, spanDays: number): { start: number; end: number }[] {
  const w = wallOf(around, ap.timeZone);
  const out: { start: number; end: number }[] = [];
  for (let delta = -spanDays; delta <= spanDays; delta++) {
    const day = new Date(Date.UTC(w.year, w.month - 1, w.day + delta));
    const b = periodBoundsOn(ap, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
    if (b) out.push(b);
  }
  return out;
}

/** 单个时段内可发送的时刻：从起点每 step 一个，直到 end + 2h（末尾那个即唤醒点） */
function duePointsIn(b: { start: number; end: number }, step: number): number[] {
  const out: number[] = [];
  const limit = b.end + ACTIVE_WAKE_TAIL_MS;
  for (let ms = b.start; ms < limit && out.length < 1000; ms += step) out.push(ms);
  return out;
}

/**
 * 该时刻是否为可发送时刻：落在时段内，或落在时段结束后 2h 的唤醒窗内。
 * 供顺延判定复用——唤醒点虽在时段外，仍是合法的发送落点。
 */
export function inActiveSendWindow(at: Date, ap: ActivePeriod): boolean {
  if (inActivePeriod(at, ap)) return true;
  const ms = at.getTime();
  for (const b of periodBoundsNear(ap, at, 1)) {
    if (ms >= b.end && ms - b.end <= ACTIVE_WAKE_TAIL_MS) return true;
  }
  return false;
}

/**
 * nextEvery 的时段版（语义 B）：从 after 起，取下一个落在某时段内、
 * 或落在时段结束后 2h 唤醒窗内的连续周期点。没有 activePeriod 时与 nextEvery 一致。
 */
export function nextActiveEvery(
  t: { hours: number; anchor: string; activePeriod?: ActivePeriod },
  after: Date,
): Date {
  const plain = (x: Date): Date => nextEvery({ hours: t.hours, anchor: t.anchor }, x);
  if (!t.activePeriod) return plain(after);
  if (!Number.isFinite(t.hours) || t.hours <= 0) return plain(after);
  const step = t.hours * HOUR_MS;
  const afterMs = after.getTime();
  let best: number | null = null;
  for (const b of periodBoundsNear(t.activePeriod, after, 10)) {
    for (const ms of duePointsIn(b, step)) {
      if (ms > afterMs && (best === null || ms < best)) best = ms;
    }
  }
  // 时段配置异常（如所有点都在极远处）时兜底，避免返回空
  return best === null ? plain(after) : new Date(best);
}

/** 该时刻是否落在任务 every 触发的可发送窗内（含时段外 2h 唤醒点）；没有 activePeriod 一律生效 */
export function everyActiveAt(task: Task, at: Date): boolean {
  if (task.trigger.kind !== "every") return true;
  const ap = task.trigger.activePeriod;
  return ap ? inActiveSendWindow(at, ap) : true;
}

export function lastDue(trigger: Trigger, before: Date): Date | null {
  if (trigger.kind === "window" || trigger.kind === "target") return null;
  if (trigger.kind === "every") {
    const anchor = new Date(trigger.anchor).getTime();
    if (Number.isNaN(anchor) || before.getTime() < anchor) return null;
    if (!Number.isFinite(trigger.hours) || trigger.hours <= 0) return null;
    const step = trigger.hours * HOUR_MS;
    const k = Math.floor((before.getTime() - anchor) / step);
    return new Date(anchor + k * step);
  }
  // daily：从 48 小时前起顺序推进，收集 (before-48h, before] 内最后一个应到点
  let best: Date | null = null;
  let cursor = nextDaily(trigger, new Date(before.getTime() - LAST_DUE_LOOKBACK_MS));
  for (let i = 0; i < 6 && cursor.getTime() <= before.getTime(); i++) {
    best = cursor;
    cursor = nextDaily(trigger, cursor);
  }
  return best;
}

/** lastDue 的时段版：往前找最近的发送点（含时段内连续点与结束后 2h 唤醒点） */
export function lastActiveDue(trigger: Trigger, before: Date): Date | null {
  if (trigger.kind !== "every" || !trigger.activePeriod) return lastDue(trigger, before);
  const step = trigger.hours * HOUR_MS;
  if (!Number.isFinite(step) || step <= 0) return null;
  const beforeMs = before.getTime();
  let best: number | null = null;
  for (const b of periodBoundsNear(trigger.activePeriod, before, 10)) {
    for (const ms of duePointsIn(b, step)) {
      if (ms <= beforeMs && (best === null || ms > best)) best = ms;
    }
  }
  return best === null ? null : new Date(best);
}

/** 快照时刻按小时取整的 ISO 形态：窗口 idle key 与调度器的 missing key 共用同一粒度 */
export function hourFloorISO(at: Date): string {
  return new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS).toISOString();
}

export function windowDue(
  win: QuotaWindow | undefined,
  snapshotAt: Date,
): { at: Date; resetKey: string } | { error: string } {
  if (!win) return { error: "账号的额度里没有这个窗口" };
  if (win.resetsAt) {
    const resetsAt = new Date(win.resetsAt);
    if (!Number.isNaN(resetsAt.getTime()) && resetsAt.getTime() > snapshotAt.getTime()) {
      return { at: new Date(resetsAt.getTime() + RESET_GRACE_MS), resetKey: win.resetsAt };
    }
  }
  // 空闲窗口立即到期；resetKey 按快照所在小时取整，保证同一小时内不会反复尝试
  return { at: new Date(snapshotAt.getTime()), resetKey: `idle:${hourFloorISO(snapshotAt)}` };
}

export function upcoming(trigger: Trigger, now: Date, n: number): Date[] {
  // 窗口触发依赖额度快照、target 触发按段展开，两者都不走几何推算
  if (trigger.kind === "window" || trigger.kind === "target") return [];
  const out: Date[] = [];
  let cursor = new Date(now.getTime());
  for (let i = 0; i < n; i++) {
    cursor = trigger.kind === "daily"
      ? nextDaily(trigger, cursor)
      : nextActiveEvery(trigger, cursor);
    out.push(cursor);
  }
  return out;
}

function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** 解析并校验 every 的生效时段；不合法返回 error，没提供返回 null（表示全天） */
function parseActivePeriod(raw: unknown): { ap: ActivePeriod | null; error?: string } {
  if (raw === undefined || raw === null) return { ap: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ap: null, error: "生效时段格式不对" };
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.days) || o.days.some((d) => typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 6)) {
    return { ap: null, error: "生效时段的星期需为 0–6 的整数" };
  }
  const hhmm = /^([01]\d|2[0-3]):([0-5]\d)$/;
  if (typeof o.start !== "string" || !hhmm.test(o.start)
      || typeof o.end !== "string" || !hhmm.test(o.end)) {
    return { ap: null, error: "生效时段的起止需为 24 小时制 HH:MM" };
  }
  const timeZone = typeof o.timeZone === "string" ? o.timeZone : "";
  if (!isValidTimeZone(timeZone)) return { ap: null, error: "生效时段的时区无法识别" };
  return {
    ap: { days: o.days as number[], start: o.start, end: o.end, timeZone },
  };
}

export function validateTask(
  input: unknown,
  now: Date,
): { task: Omit<Task, "id" | "createdAt" | "updatedAt"> } | { error: string; field: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { error: "请求体必须是 JSON 对象", field: "body" };
  }
  const raw = input as Record<string, unknown>;

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return { error: "给任务起个名字", field: "name" };
  if ([...name].length > NAME_MAX) return { error: `名称不能超过 ${NAME_MAX} 字`, field: "name" };

  const provider = typeof raw.provider === "string" ? raw.provider.trim() : "";
  if (!provider) return { error: "必须选择供应商", field: "provider" };

  // "" 表示自动选模型：每次发送前由调度器按 pickAutoModel 现算，这里只拦路由组
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  if (model.startsWith("group/")) return { error: "不支持路由组模型", field: "model" };

  // 招呼语可自定义；旧数据缺省 hi。留空视为 hi，不允许纯空白把上游请求打空
  const message = typeof raw.message === "string" && raw.message.trim()
    ? raw.message : WARMUP_MESSAGE;
  let maxTokens: number | undefined;
  if (raw.maxTokens !== undefined && raw.maxTokens !== null) {
    if (typeof raw.maxTokens !== "number" || !Number.isFinite(raw.maxTokens)
        || !Number.isInteger(raw.maxTokens) || raw.maxTokens < 1 || raw.maxTokens > 4096) {
      return { error: "max_tokens 需为 1–4096 的整数", field: "maxTokens" };
    }
    maxTokens = raw.maxTokens;
  }
  let reasoningEffort: string | undefined;
  if (raw.reasoningEffort !== undefined && raw.reasoningEffort !== null && raw.reasoningEffort !== "") {
    if (typeof raw.reasoningEffort !== "string") {
      return { error: "思考档位必须是文本", field: "reasoningEffort" };
    }
    reasoningEffort = raw.reasoningEffort.trim();
  }

  let enabled = true;
  if (raw.enabled !== undefined && raw.enabled !== null) {
    if (typeof raw.enabled !== "boolean") return { error: "启用状态必须是布尔值", field: "enabled" };
    enabled = raw.enabled;
  }
  let postponeIfOpen = false;
  if (raw.postponeIfOpen !== undefined && raw.postponeIfOpen !== null) {
    if (typeof raw.postponeIfOpen !== "boolean") {
      return { error: "发送前检测开关必须是布尔值", field: "postponeIfOpen" };
    }
    postponeIfOpen = raw.postponeIfOpen;
  }

  let account = "";
  if (raw.account !== undefined && raw.account !== null) {
    if (typeof raw.account !== "string") return { error: "账号标识必须是文本", field: "account" };
    account = raw.account.trim();
  }
  // 账号必选：预热是发给具体账号/key 的，交给网关自动选就没有稳定的去重与窗口归属
  if (!account) return { error: "必须选择账号", field: "account" };

  const trig = raw.trigger;
  if (typeof trig !== "object" || trig === null || Array.isArray(trig)) {
    return { error: "缺少触发方式", field: "trigger" };
  }
  const tv = trig as Record<string, unknown>;
  let trigger: Trigger;
  switch (tv.kind) {
    case "window": {
      const win = typeof tv.window === "string" ? tv.window.trim() : "";
      if (!win) return { error: "必须填写额度窗口名", field: "window" };
      trigger = { kind: "window", window: win };
      break;
    }
    case "daily": {
      const time = typeof tv.time === "string" ? tv.time : "";
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        return { error: "时间需为 24 小时制的 HH:MM", field: "time" };
      }
      const timeZone = typeof tv.timeZone === "string" ? tv.timeZone : "";
      if (!isValidTimeZone(timeZone)) return { error: "无法识别的时区", field: "timeZone" };
      const win = typeof tv.window === "string" ? tv.window.trim() : "";
      trigger = { kind: "daily", time, timeZone, ...(win ? { window: win } : {}) };
      break;
    }
    case "every": {
      const hours = tv.hours;
      if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 1 || hours > 168) {
        return { error: "间隔需为 1–168 小时", field: "hours" };
      }
      let anchor: string;
      if (tv.anchor === undefined || tv.anchor === null || tv.anchor === "") {
        anchor = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS).toISOString();
      } else {
        if (typeof tv.anchor !== "string") return { error: "起点时间无法识别", field: "anchor" };
        const a = new Date(tv.anchor);
        if (Number.isNaN(a.getTime())) return { error: "起点时间无法识别", field: "anchor" };
        anchor = a.toISOString();
      }
      const win = typeof tv.window === "string" ? tv.window.trim() : "";
      const parsedAp = parseActivePeriod(tv.activePeriod);
      if (parsedAp.error) return { error: parsedAp.error, field: "activePeriod" };
      trigger = {
        kind: "every", hours, anchor,
        ...(win ? { window: win } : {}),
        ...(parsedAp.ap ? { activePeriod: parsedAp.ap } : {}),
      };
      break;
    }
    case "target": {
      const win = typeof tv.window === "string" ? tv.window.trim() : "";
      if (!win) return { error: "必须填写额度窗口名", field: "window" };
      const timeZone = typeof tv.timeZone === "string" ? tv.timeZone : "";
      if (!isValidTimeZone(timeZone)) return { error: "无法识别的时区", field: "timeZone" };
      const D = tv.refreshAfterHours;
      if (typeof D !== "number" || !Number.isFinite(D) || D < 0) {
        return { error: "必须填写使用时刻后的刷新偏移（小时）", field: "refreshAfterHours" };
      }
      let L = tv.windowHours;
      if (L === undefined || L === null) L = parseWindowHours(win) ?? undefined;
      if (typeof L !== "number" || !Number.isFinite(L) || L <= 0) {
        return { error: "无法从窗口名推断长度，请填写 windowHours", field: "windowHours" };
      }
      if (!Array.isArray(tv.slots) || tv.slots.length === 0) {
        return { error: "至少需要一个使用时间段", field: "slots" };
      }
      const slots: TargetSlotSpec[] = [];
      for (let i = 0; i < tv.slots.length; i++) {
        const rawSlot = tv.slots[i];
        if (typeof rawSlot !== "object" || rawSlot === null || Array.isArray(rawSlot)) {
          return { error: "使用时间段格式不对", field: `slots[${i}]` };
        }
        const s = rawSlot as Record<string, unknown>;
        const days = typeof s.days === "string"
          ? parseDays(s.days)
          : Array.isArray(s.days) && s.days.every((d) => typeof d === "number" && d >= 0 && d <= 6)
            ? [...new Set(s.days as number[])].sort((a, b) => a - b)
            : null;
        if (!days) return { error: "星期表达式无法识别", field: `slots[${i}].days` };
        const useAt = typeof s.useAt === "string" ? s.useAt : "";
        if (parseHHMM(useAt) === null) {
          return { error: "使用时刻需为 24 小时制的 HH:MM", field: `slots[${i}].useAt` };
        }
        const slot: TargetSlotSpec = { days, useAt };
        if (s.windowHours !== undefined && s.windowHours !== null) {
          if (typeof s.windowHours !== "number" || !Number.isFinite(s.windowHours) || s.windowHours <= 0) {
            return { error: "窗口长度必须为正数", field: `slots[${i}].windowHours` };
          }
          slot.windowHours = s.windowHours;
        }
        if (s.refreshAfterHours !== undefined && s.refreshAfterHours !== null) {
          if (typeof s.refreshAfterHours !== "number" || !Number.isFinite(s.refreshAfterHours) || s.refreshAfterHours < 0) {
            return { error: "刷新偏移不能为负数", field: `slots[${i}].refreshAfterHours` };
          }
          slot.refreshAfterHours = s.refreshAfterHours;
        }
        slots.push(slot);
      }
      // 展开一次确保配置可计算；冲突由管理页提示，不在这里硬拒
      const expanded = expandTargetSlots(
        { timeZone, window: win, windowHours: L, refreshAfterHours: D, slots }, new Date(), 7,
      );
      if ("error" in expanded) return { error: expanded.error, field: expanded.field };
      trigger = { kind: "target", window: win, timeZone, windowHours: L, refreshAfterHours: D, slots };
      break;
    }
    default:
      return { error: "触发方式必须是 window、daily、every 或 target", field: "trigger" };
  }

  return { task: { name, enabled, provider, account, model, message, maxTokens, reasoningEffort, postponeIfOpen, trigger } };
}
