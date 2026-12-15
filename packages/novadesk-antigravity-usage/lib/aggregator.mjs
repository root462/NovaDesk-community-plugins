// Ported from cassianpan/antigravity-usage-monitor UsageAggregator.swift
// Aggregates today / 5h / week / month / all-time usage, per-model breakdown,
// 14-day daily trend, and MAD-filtered output speed estimation.

import {
  computeCacheSavingsUSD,
  computeCostUSD,
  formatModelDisplayName,
  getModelPrice,
  isGeminiQuotaFamily,
  normalizePricingKey,
} from "./pricing.mjs";

function startOfLocalDay(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

function localDayKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function median(sorted) {
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) * 0.5;
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function resolveBillingMonthBounds(nowMs, billingDay, clockRefMs) {
  const rawDay = Number(billingDay);
  if (!Number.isInteger(rawDay) || rawDay < 1 || rawDay > 31) return null;

  const now = new Date(nowMs);
  const year = now.getFullYear();
  const month = now.getMonth();

  const ref = clockRefMs ? new Date(clockRefMs) : null;
  const hour = ref ? ref.getHours() : 0;
  const minute = ref ? ref.getMinutes() : 0;
  const second = ref ? ref.getSeconds() : 0;

  function clampedAnchor(y, m, d) {
    const maxDay = daysInMonth(y, m);
    return new Date(y, m, Math.min(d, maxDay), hour, minute, second, 0).getTime();
  }

  const thisMonthAnchor = clampedAnchor(year, month, rawDay);
  if (nowMs >= thisMonthAnchor) {
    const nextDate = new Date(year, month + 1, 1);
    const nextAnchor = clampedAnchor(nextDate.getFullYear(), nextDate.getMonth(), rawDay);
    return { startMs: thisMonthAnchor, endMs: nextAnchor - 1000 };
  }
  const prevDate = new Date(year, month - 1, 1);
  const prevAnchor = clampedAnchor(prevDate.getFullYear(), prevDate.getMonth(), rawDay);
  return { startMs: prevAnchor, endMs: thisMonthAnchor - 1000 };
}

function makePeriodInfo(startMs, endMs, nowMs, fallbackTotalDays) {
  const totalSecs = Math.max(86400, (endMs - startMs) / 1000 + 1);
  const totalDays = Math.max(1, Math.round(totalSecs / 86400));
  const elapsedSecs = Math.max(0, (nowMs - startMs) / 1000);
  const currentDay = Math.min(totalDays, Math.max(1, Math.floor(elapsedSecs / 86400) + 1));
  const remainingSecs = Math.max(0, (endMs - nowMs) / 1000);
  const remainingDays = Math.max(0, Math.ceil(remainingSecs / 86400));
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    currentDay,
    totalDays: totalDays > 0 ? totalDays : fallbackTotalDays,
    remainingDays,
  };
}

function summarize(records) {
  let uncachedInputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let estimatedCostUSD = 0;
  let cacheSavingsUSD = 0;
  const unpriced = new Set();

  for (const r of records) {
    uncachedInputTokens += r.inputTokens;
    cacheReadTokens += r.cacheReadTokens;
    outputTokens += r.outputTokens;
    const price = getModelPrice(r.model, r.timestampMs);
    if (price) {
      estimatedCostUSD += computeCostUSD(price, r.inputTokens, r.cacheReadTokens, r.outputTokens);
      cacheSavingsUSD += computeCacheSavingsUSD(price, r.cacheReadTokens, r.inputTokens);
    } else {
      unpriced.add(r.model);
    }
  }

  const totalInputTokens = uncachedInputTokens + cacheReadTokens;
  const totalTokens = totalInputTokens + outputTokens;
  const cacheHitRate = totalInputTokens > 0 ? cacheReadTokens / totalInputTokens : 0;

  return {
    uncachedInputTokens,
    cacheReadTokens,
    outputTokens,
    totalInputTokens,
    totalTokens,
    requestCount: records.length,
    estimatedCostUSD,
    cacheSavingsUSD,
    cacheHitRate,
    unpricedModels: Array.from(unpriced).sort(),
  };
}

function summarizeByModel(records) {
  const grouped = new Map();
  for (const r of records) {
    let acc = grouped.get(r.model);
    if (!acc) {
      acc = {
        model: r.model,
        uncached: 0,
        cacheRead: 0,
        output: 0,
        count: 0,
        costUSD: 0,
        savingsUSD: 0,
        anyPriced: false,
      };
      grouped.set(r.model, acc);
    }
    acc.uncached += r.inputTokens;
    acc.cacheRead += r.cacheReadTokens;
    acc.output += r.outputTokens;
    acc.count += 1;
    const price = getModelPrice(r.model, r.timestampMs);
    if (price) {
      acc.anyPriced = true;
      acc.costUSD += computeCostUSD(price, r.inputTokens, r.cacheReadTokens, r.outputTokens);
      acc.savingsUSD += computeCacheSavingsUSD(price, r.cacheReadTokens, r.inputTokens);
    }
  }

  return Array.from(grouped.values())
    .map((acc) => {
      const totalInputTokens = acc.uncached + acc.cacheRead;
      const totalTokens = totalInputTokens + acc.output;
      return {
        model: acc.model,
        displayName: formatModelDisplayName(acc.model),
        family: isGeminiQuotaFamily(acc.model) ? "gemini" : "3p",
        uncachedInputTokens: acc.uncached,
        cacheReadTokens: acc.cacheRead,
        outputTokens: acc.output,
        totalInputTokens,
        totalTokens,
        requestCount: acc.count,
        cacheHitRate: totalInputTokens > 0 ? acc.cacheRead / totalInputTokens : 0,
        estimatedCostUSD: acc.anyPriced ? acc.costUSD : null,
        cacheSavingsUSD: acc.anyPriced ? acc.savingsUSD : null,
      };
    })
    .sort((a, b) => {
      const lc = a.estimatedCostUSD ?? -1;
      const rc = b.estimatedCostUSD ?? -1;
      if (Math.abs(lc - rc) > 1e-9) return rc - lc;
      if (a.totalTokens !== b.totalTokens) return b.totalTokens - a.totalTokens;
      return a.model.localeCompare(b.model);
    });
}

function buildDailyTrend(records, nowMs, days = 14) {
  const todayStart = startOfLocalDay(nowMs);
  const dayStarts = [];
  for (let offset = -(days - 1); offset <= 0; offset += 1) {
    const d = new Date(todayStart);
    d.setDate(d.getDate() + offset);
    dayStarts.push(d.getTime());
  }
  const earliestDayMs = dayStarts[0];

  const byKey = new Map();
  for (const r of records) {
    if (r.timestampMs < earliestDayMs || r.timestampMs > nowMs) continue;
    const key = localDayKey(r.timestampMs);
    let bucket = byKey.get(key);
    if (!bucket) {
      bucket = { uncached: 0, cacheRead: 0, output: 0, cost: 0, requests: 0 };
      byKey.set(key, bucket);
    }
    bucket.uncached += r.inputTokens;
    bucket.cacheRead += r.cacheReadTokens;
    bucket.output += r.outputTokens;
    bucket.requests += 1;
    const price = getModelPrice(r.model, r.timestampMs);
    if (price) {
      bucket.cost += computeCostUSD(price, r.inputTokens, r.cacheReadTokens, r.outputTokens);
    }
  }

  return dayStarts.map((dayMs) => {
    const key = localDayKey(dayMs);
    const b = byKey.get(key) ?? { uncached: 0, cacheRead: 0, output: 0, cost: 0, requests: 0 };
    const totalInputTokens = b.uncached + b.cacheRead;
    return {
      dayKey: key,
      date: new Date(dayMs).toISOString(),
      uncachedInputTokens: b.uncached,
      cacheReadTokens: b.cacheRead,
      outputTokens: b.output,
      totalTokens: totalInputTokens + b.output,
      cacheHitRate: totalInputTokens > 0 ? b.cacheRead / totalInputTokens : 0,
      requestCount: b.requests,
      estimatedCostUSD: b.cost,
    };
  });
}

function estimateOutputSpeed(records, nowMs) {
  const oneHourAgo = nowMs - 3600 * 1000;
  const fiveMinAgo = nowMs - 300 * 1000;

  const recent = records
    .filter((r) => r.timestampMs >= oneHourAgo && r.timestampMs <= nowMs && r.outputTokens > 0)
    .sort((a, b) => a.timestampMs - b.timestampMs);

  if (recent.length === 0) {
    return {
      recent5mTokPerSec: null,
      recent1hTokPerSec: null,
      displayTokPerSec: null,
      recent1hReplyCount: 0,
      latestModelName: null,
      sparkline: [],
      samples: [],
      isRecentlyActive: false,
      lastResponseAgeSeconds: null,
    };
  }

  const latest = recent[recent.length - 1];
  const lastAgeSec = Math.max(0, (nowMs - latest.timestampMs) / 1000);
  const isRecentlyActive = lastAgeSec <= 60;

  const byConv = new Map();
  for (const r of recent) {
    let arr = byConv.get(r.conversationId);
    if (!arr) {
      arr = [];
      byConv.set(r.conversationId, arr);
    }
    arr.push(r);
  }

  const rawSamples = [];
  for (const convRecords of byConv.values()) {
    convRecords.sort((a, b) => a.timestampMs - b.timestampMs);
    for (let i = 0; i < convRecords.length; i += 1) {
      const rec = convRecords[i];
      const dt =
        i > 0
          ? (rec.timestampMs - convRecords[i - 1].timestampMs) / 1000
          : Math.max(3, rec.outputTokens / 45);
      if (dt < 2 || dt > 90) continue;
      const rate = rec.outputTokens / dt;
      if (!Number.isFinite(rate) || rate < 1 || rate > 400) continue;
      rawSamples.push({
        timestampMs: rec.timestampMs,
        rate,
        outputTokens: rec.outputTokens,
        modelKey: normalizePricingKey(rec.model),
        modelDisplayName: formatModelDisplayName(rec.model),
      });
    }
  }

  // Per-model MAD outlier quarantine
  const byModel = new Map();
  for (const item of rawSamples) {
    let arr = byModel.get(item.modelKey);
    if (!arr) {
      arr = [];
      byModel.set(item.modelKey, arr);
    }
    arr.push(item.rate);
  }

  const upperBounds = new Map();
  for (const [modelKey, rates] of byModel.entries()) {
    if (rates.length < 5) continue;
    const sorted = [...rates].sort((a, b) => a - b);
    const med = median(sorted);
    const devs = sorted.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const mad = median(devs);
    upperBounds.set(modelKey, Math.max(8 * med, med + 12 * mad));
  }

  rawSamples.sort((a, b) => a.timestampMs - b.timestampMs);
  const samples = [];
  for (const item of rawSamples) {
    const bound = upperBounds.get(item.modelKey);
    if (bound != null && item.rate > bound) continue;
    samples.push({
      timestamp: new Date(item.timestampMs).toISOString(),
      timestampMs: item.timestampMs,
      tokensPerSec: Math.round(item.rate * 10) / 10,
      outputTokens: item.outputTokens,
      modelDisplayName: item.modelDisplayName,
    });
  }

  const samples5m = samples.filter((s) => s.timestampMs >= fiveMinAgo);
  const avg5m =
    samples5m.length > 0
      ? samples5m.reduce((sum, s) => sum + s.tokensPerSec, 0) / samples5m.length
      : null;
  const avg1h =
    samples.length > 0
      ? samples.reduce((sum, s) => sum + s.tokensPerSec, 0) / samples.length
      : null;

  return {
    recent5mTokPerSec: avg5m != null ? Math.round(avg5m * 10) / 10 : null,
    recent1hTokPerSec: avg1h != null ? Math.round(avg1h * 10) / 10 : null,
    displayTokPerSec:
      (avg5m ?? avg1h) != null ? Math.round((avg5m ?? avg1h) * 10) / 10 : null,
    recent1hReplyCount: samples.length,
    latestModelName: formatModelDisplayName(latest.model),
    sparkline: samples.slice(-18).map((s) => s.tokensPerSec),
    samples: samples.slice(-24),
    isRecentlyActive,
    lastResponseAgeSeconds: Math.round(lastAgeSec),
  };
}

export function aggregateUsage({
  records = [],
  conversationCount = 0,
  sourceCounts = { desktop: 0, cli: 0 },
  nowMs = Date.now(),
  officialFiveHourResetMs = null,
  officialWeeklyResetMs = null,
  billingDay = null,
} = {}) {
  const todayStart = startOfLocalDay(nowMs);
  const fiveHoursAgo =
    officialFiveHourResetMs && officialFiveHourResetMs > nowMs
      ? officialFiveHourResetMs - 5 * 3600 * 1000
      : nowMs - 5 * 3600 * 1000;

  let weekStartMs;
  let weekEndMs;
  if (officialWeeklyResetMs && officialWeeklyResetMs > nowMs) {
    weekStartMs = officialWeeklyResetMs - 7 * 24 * 3600 * 1000;
    weekEndMs = officialWeeklyResetMs - 1000;
  } else {
    weekStartMs = nowMs - 7 * 24 * 3600 * 1000;
    weekEndMs = nowMs;
  }
  const weekPeriod = makePeriodInfo(weekStartMs, weekEndMs, nowMs, 7);

  const monthBounds = resolveBillingMonthBounds(nowMs, billingDay, officialWeeklyResetMs);
  const monthPeriod = monthBounds
    ? makePeriodInfo(monthBounds.startMs, monthBounds.endMs, nowMs, 30)
    : null;
  const monthStartMs = monthBounds ? monthBounds.startMs : nowMs - 30 * 24 * 3600 * 1000;

  const todayRecords = [];
  const fiveHourRecords = [];
  const weekRecords = [];
  const weekGeminiRecords = [];
  const monthRecords = [];
  let earliestMs = null;

  for (const r of records) {
    if (earliestMs == null || r.timestampMs < earliestMs) earliestMs = r.timestampMs;
    if (r.timestampMs > nowMs) continue;
    if (r.timestampMs >= todayStart) todayRecords.push(r);
    if (r.timestampMs >= fiveHoursAgo) fiveHourRecords.push(r);
    if (r.timestampMs >= weekStartMs) {
      weekRecords.push(r);
      if (isGeminiQuotaFamily(r.model)) weekGeminiRecords.push(r);
    }
    if (r.timestampMs >= monthStartMs) monthRecords.push(r);
  }

  return {
    today: summarize(todayRecords),
    fiveHour: summarize(fiveHourRecords),
    week: summarize(weekRecords),
    weekGemini: summarize(weekGeminiRecords),
    month: summarize(monthRecords),
    allTime: summarize(records),
    earliestRecordDate: earliestMs != null ? new Date(earliestMs).toISOString() : null,
    weekPeriod,
    monthPeriod,
    outputSpeed: estimateOutputSpeed(records, nowMs),
    todayByModel: summarizeByModel(todayRecords),
    byModel: summarizeByModel(weekRecords),
    monthByModel: summarizeByModel(monthRecords),
    dailyTrend: buildDailyTrend(records, nowMs, 14),
    conversationCount,
    sourceCounts,
    updatedAt: new Date(nowMs).toISOString(),
  };
}
