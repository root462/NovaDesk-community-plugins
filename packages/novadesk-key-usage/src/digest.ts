// The daily digest: yesterday's usage in a few lines, posted once a day to
// a chat webhook (Feishu / Lark, Slack, WeCom, DingTalk, Discord, or any
// endpoint that takes JSON). Only on when the plugin's "digestWebhook"
// option is set; the webhook is never logged nor shown to the page.

import { totalTokens } from "./shared/metrics";
import { compact, fmtOf, money, pct } from "./shared/format";
import { daysLeft, SOON_DAYS } from "./shared/expiry";
import type { Display, Prefs, Row, Usage } from "./shared/types";

export type Platform = "feishu" | "slack" | "wecom" | "dingtalk" | "discord" | "generic";

export function platformOf(url: string): Platform {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return "generic";
  }
  if (/(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(host)) return "feishu";
  if (/(^|\.)slack\.com$/.test(host)) return "slack";
  if (host === "qyapi.weixin.qq.com") return "wecom";
  if (/(^|\.)dingtalk\.com$/.test(host)) return "dingtalk";
  if (/(^|\.)(discord\.com|discordapp\.com)$/.test(host)) return "discord";
  return "generic";
}

// https only (the webhook carries its own secret in the path), or plain
// http to this computer.
export function validWebhook(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname));
  } catch {
    return false;
  }
}

// "9:00", "09:00" → "09:00"; anything else → "09:00"
export function digestTime(raw: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || "").trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "09:00";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

const T = {
  en: {
    title: (day: string) => `Key usage · ${day}`,
    total: "Tokens",
    calls: "calls",
    cost: "cost",
    hit: "cache hit",
    vs: "vs the day before",
    newly: "new",
    keys: "Top keys",
    model: "Top model",
    errors: (n: number, rate: string) => `Errors: ${n} (${rate})`,
    worst: (name: string, rate: string) => `most from ${name} (${rate})`,
    budget: (name: string, p: string) => `${name} has used ${p} of its monthly budget`,
    expired: (name: string, day: string) => `${name} expired on ${day}`,
    expires: (name: string, day: string, n: number) => (n === 0 ? `${name} expires today (${day})` : `${name} expires in ${n} day${n === 1 ? "" : "s"} (${day})`),
    none: "No calls yesterday.",
    noKey: "No gateway key",
  },
  zh: {
    title: (day: string) => `Key 用量 · 昨日摘要（${day}）`,
    total: "总 Token",
    calls: "次调用",
    cost: "费用",
    hit: "缓存命中",
    vs: "较前一天",
    newly: "新增",
    keys: "用得最多的 Key",
    model: "最常用模型",
    errors: (n: number, rate: string) => `错误 ${n} 次（${rate}）`,
    worst: (name: string, rate: string) => `错误率最高的上游：${name}（${rate}）`,
    budget: (name: string, p: string) => `${name} 本月预算已用 ${p}`,
    expired: (name: string, day: string) => `${name} 已于 ${day} 过期`,
    expires: (name: string, day: string, n: number) => (n === 0 ? `${name} 今天到期（${day}）` : `${name} 还有 ${n} 天到期（${day}）`),
    none: "昨天没有调用。",
    noKey: "无网关 Key",
  },
};

const rangeTotal = (r: Row) => totalTokens(r.windows.range);

// Yesterday as a few lines of text. `u` is the "yesterday" range; `month`
// carries this month's per-key usage for the budget lines.
export function digestText(u: Usage, display: Display, prefs: Prefs = {}): { title: string; text: string } {
  const w = String(display.lang || "").toLowerCase().startsWith("zh") ? T.zh : T.en;
  const f = fmtOf(display);
  const t = u.totals.range;
  const p = u.prev.range;
  const title = w.title(u.range.fromDay);
  const name = (r: Row) => (r.kind === "none" ? w.noKey : r.label);
  // keys at or near their last day: said even on a day with no calls
  const ending: string[] = [];
  for (const [id, day] of Object.entries(prefs.keyExpiry ?? {})) {
    const n = daysLeft(day, u.startDays.today);
    if (n > SOON_DAYS) continue;
    const row = u.dimensions.key.find((r) => r.id === id);
    const who = row ? name(row) : id;
    ending.push(n < 0 ? w.expired(who, day) : w.expires(who, day, n));
  }
  if (!t.calls && !totalTokens(t)) return { title, text: [title, w.none, ...ending].join("\n") };
  const tok = totalTokens(t);
  const before = totalTokens(p);
  const change = before ? `${tok >= before ? "↑" : "↓"}${pct(Math.abs(tok - before) / before, 0)}` : w.newly;
  const lines = [
    `${w.total} ${compact(tok, f)}（${w.vs} ${change}）· ${t.calls.toLocaleString("en-US")} ${w.calls} · ${w.cost} ${money(t.cost, f)} · ${w.hit} ${pct(t.input + t.cacheRead + t.cacheWrite ? t.cacheRead / (t.input + t.cacheRead + t.cacheWrite) : null, 0)}`,
  ];
  const keys = u.dimensions.key.filter((r) => rangeTotal(r) > 0).slice(0, 3);
  if (keys.length) lines.push(`${w.keys}：${keys.map((r, i) => `${i + 1}. ${name(r)} ${compact(rangeTotal(r), f)}（${pct(rangeTotal(r) / tok, 0)}）`).join("  ")}`);
  const model = u.dimensions.model.find((r) => rangeTotal(r) > 0);
  if (model) lines.push(`${w.model}：${model.label}（${pct(rangeTotal(model) / tok, 0)}）`);
  if (t.errors) {
    const worst = u.dimensions.upstream
      .filter((r) => r.windows.range.calls >= 5)
      .map((r) => ({ r, rate: r.windows.range.errors / r.windows.range.calls }))
      .sort((a, b) => b.rate - a.rate)[0];
    lines.push([w.errors(t.errors, pct(t.errors / Math.max(1, t.calls), 1)), worst && worst.rate > 0 ? w.worst(worst.r.label, pct(worst.rate, 0)) : ""].filter(Boolean).join("；"));
  }
  for (const r of u.dimensions.key) {
    const b = prefs.keyBudgets?.[r.id];
    if (!b) continue;
    const used = Math.max(b.tokens ? totalTokens(r.windows.month) / b.tokens : 0, b.cost ? r.windows.month.cost / b.cost : 0);
    if (used >= 0.8) lines.push(w.budget(name(r), pct(used, 0)));
  }
  lines.push(...ending);
  if (w === T.en) for (let i = 0; i < lines.length; i += 1) lines[i] = lines[i].replace(/（/g, " (").replace(/）/g, ")").replace(/：/g, ": ").replace(/；/g, "; ");
  return { title, text: [title, ...lines].join("\n") };
}

export function payloadFor(platform: Platform, title: string, text: string): unknown {
  switch (platform) {
    case "feishu":
      return { msg_type: "text", content: { text } };
    case "slack":
      return { text };
    case "wecom":
    case "dingtalk":
      return { msgtype: "text", text: { content: text } };
    case "discord":
      return { content: text.slice(0, 1900) };
    default:
      return { title, text };
  }
}

// Post it; a chat that answers 200 with an error code (Feishu, WeCom,
// DingTalk) is a failure too.
export async function sendDigest(url: string, title: string, text: string): Promise<void> {
  const platform = platformOf(url);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payloadFor(platform, title, text)),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.text().catch(() => "");
  if (!res.ok) throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
  try {
    const j = JSON.parse(body) as { code?: number; errcode?: number; msg?: string; errmsg?: string };
    const code = j.code ?? j.errcode;
    if (code != null && code !== 0) throw new Error(`${platform} ${code}: ${j.msg ?? j.errmsg ?? ""}`.trim());
  } catch (e) {
    if (e instanceof SyntaxError) return; // not JSON: Slack answers "ok"
    throw e;
  }
}
