// Calendar arithmetic in one IANA time zone, whatever the computer's own.
// A server's clock is often UTC while its reader is in Asia/Tokyo: "today"
// must start at the reader's midnight, as NovaDesk's own Usage page (its
// Settings › timeZone) counts it.

export interface Ymd {
  y: number;
  m: number; // 1–12
  d: number;
}

const parts = new Map<string, Intl.DateTimeFormat>();

function dtf(zone: string): Intl.DateTimeFormat {
  let f = parts.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    parts.set(zone, f);
  }
  return f;
}

export function validZone(zone: string | undefined | null): boolean {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// The wall clock in `zone` at instant `t`.
export function wall(t: Date | number, zone: string) {
  const out: Record<string, string> = {};
  for (const p of dtf(zone).formatToParts(typeof t === "number" ? t : t.getTime())) out[p.type] = p.value;
  return {
    y: Number(out.year),
    m: Number(out.month),
    d: Number(out.day),
    h: Number(out.hour),
    min: Number(out.minute),
    s: Number(out.second),
    wd: WD[out.weekday] ?? 0,
  };
}

// The instant the wall clock in `zone` reads y-m-d h:00 (days and months
// may overflow: day 0 is the last of the month before). Exact across DST:
// it corrects by the offset found at the guess, twice.
export function at(y: number, m: number, d: number, zone: string, h = 0): number {
  const want = Date.UTC(y, m - 1, d, h);
  let t = want;
  for (let i = 0; i < 3; i += 1) {
    const w = wall(t, zone);
    const got = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
    const diff = got - want;
    if (diff === 0) break;
    t -= diff;
  }
  return t;
}

export function ymdOf(t: Date | number, zone: string): Ymd {
  const w = wall(t, zone);
  return { y: w.y, m: w.m, d: w.d };
}

export function dayKey(t: Date | number, zone: string): string {
  const w = wall(t, zone);
  return `${w.y}-${String(w.m).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
}

// The calendar date `n` days after y-m-d.
export function addDays(a: Ymd, n: number): Ymd {
  const t = new Date(Date.UTC(a.y, a.m - 1, a.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function keyOfYmd(a: Ymd): string {
  return `${a.y}-${String(a.m).padStart(2, "0")}-${String(a.d).padStart(2, "0")}`;
}

export function startOf(a: Ymd, zone: string): number {
  return at(a.y, a.m, a.d, zone);
}

// "2026-12-04" → "12/4"
export function md(key: string): string {
  const [, m, d] = key.split("-");
  return `${Number(m)}/${Number(d)}`;
}
