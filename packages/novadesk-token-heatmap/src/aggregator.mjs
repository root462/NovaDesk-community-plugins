import crypto from "node:crypto";

const DAY_MS = 86_400_000;
const RECENT_MODELS_DAYS = 7;
const TOP_MODELS_LIMIT = 3;

/**
 * Normalize raw model names for privacy and consistent cross-provider grouping:
 * - strips XML-illegal control characters
 * - strips trailing ` @ <account>` annotations if ever present
 * - strips leading `provider/` or `org/` path prefixes so upstream provider names never leak
 * - lowercases for deterministic merging (e.g. `GLM-5.3` + `z-ai/glm-5.3` -> `glm-5.3`)
 */
export function normalizeModelName(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/[\x00-\x1f\x7f]+/g, "").trim();
  if (!s) return "";
  const atIdx = s.indexOf(" @ ");
  if (atIdx > 0) {
    s = s.slice(0, atIdx).trim();
  }
  const slashIdx = s.lastIndexOf("/");
  if (slashIdx >= 0) {
    s = s.slice(slashIdx + 1).trim();
  }
  return s.toLowerCase();
}

export function makeDateFormatter(timezone = "local") {
  if (!timezone || timezone === "local") {
    return (date) => {
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, "0");
      const d = String(date.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    };
  }
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (date) => {
    const parts = dtf.formatToParts(date);
    let y = "0000";
    let m = "01";
    let d = "01";
    for (const p of parts) {
      if (p.type === "year") y = p.value;
      else if (p.type === "month") m = p.value;
      else if (p.type === "day") d = p.value;
    }
    return `${y}-${m}-${d}`;
  };
}

export function formatUtcOffsetLabel(date, timezone = "local") {
  try {
    const opts = {
      timeZoneName: "shortOffset",
      ...(timezone && timezone !== "local" ? { timeZone: timezone } : {}),
    };
    const parts = new Intl.DateTimeFormat("en-US", opts).formatToParts(date);
    const tzName = parts.find((p) => p.type === "timeZoneName")?.value;
    if (tzName) {
      return tzName.replace(/^GMT/, "UTC");
    }
  } catch {
    // fallback below
  }
  const offMin = -date.getTimezoneOffset();
  const sign = offMin >= 0 ? "+" : "-";
  const abs = Math.abs(offMin);
  const hh = Math.floor(abs / 60);
  const mm = abs % 60;
  return mm ? `UTC${sign}${hh}:${String(mm).padStart(2, "0")}` : `UTC${sign}${hh}`;
}

export function formatUpdatedTimestamp(date, timezone = "local") {
  const opts = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timezone && timezone !== "local" ? { timeZone: timezone } : {}),
  };
  const parts = new Intl.DateTimeFormat("en-CA", opts).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "00";
  const hr = get("hour") === "24" ? "00" : get("hour");
  const tz = formatUtcOffsetLabel(date, timezone);
  return `${get("year")}-${get("month")}-${get("day")} ${hr}:${get("minute")} ${tz}`;
}

/**
 * Parse YYYY-MM-DD into a UTC noon Date so arithmetic never trips over DST transitions.
 */
export function parseIsoDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

export function toIsoDateUtc(utcNoonDate) {
  const y = utcNoonDate.getUTCFullYear();
  const m = String(utcNoonDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utcNoonDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Matches yetone/novadesk internal/usage/heatmap.go heatmapSince():
 * Monday-first calendar, `(weeks - 1)` full weeks before this week's Monday through `todayIso`.
 */
export function computeHeatmapRange(todayIso, weeks = 53) {
  const today = parseIsoDate(todayIso);
  const weekdayMon0 = (today.getUTCDay() + 6) % 7; // Mon=0 ... Sun=6
  const offsetDays = weekdayMon0 + 7 * (Math.max(1, weeks) - 1);
  const start = new Date(today.getTime() - offsetDays * DAY_MS);
  return {
    from: toIsoDateUtc(start),
    to: todayIso,
    startDate: start,
    endDate: today,
  };
}

/**
 * Exact replica of yetone/novadesk internal/gui/assets/plugins/usage/page.js:5556 sessLevels():
 * - 0 non-zero days -> all 0
 * - < 8 non-zero days -> proportional ceil(4 * v / max - 1e-9) (issue #1921 fix)
 * - >= 8 non-zero days -> quartiles q(0.25), q(0.5), q(0.75) with top = nz[nz.length - 1]
 */
export function computeLevelClassifier(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return () => 0;
  if (nz.length < 8) {
    const most = nz[nz.length - 1];
    return (v) => (v <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((4 * v) / most - 1e-9))));
  }
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))];
  const a = q(0.25);
  const b = q(0.5);
  const c = q(0.75);
  const top = nz[nz.length - 1];
  return (v) => (v <= 0 ? 0 : v >= top ? 4 : v <= a ? 1 : v <= b ? 2 : v <= c ? 3 : 4);
}

/**
 * Stateful streaming accumulator to avoid retaining 50k+ raw rows in memory.
 */
export function createDayAccumulator(opts = {}) {
  const weeks = opts.weeks || 53;
  const includeCache = opts.includeCache !== false;
  const timezone = opts.timezone || "local";
  const now = opts.now instanceof Date ? opts.now : new Date();
  const fmtDate = makeDateFormatter(timezone);
  const todayIso = fmtDate(now);
  const range = computeHeatmapRange(todayIso, weeks);
  // Matches `novadesk usage --csv 7d`: 7 calendar days ending on todayIso (inclusive)
  const recent7From = toIsoDateUtc(
    new Date(range.endDate.getTime() - (RECENT_MODELS_DAYS - 1) * DAY_MS)
  );

  let map = new Map();
  let modelMap7d = new Map();
  let recent7TotalTokens = 0;

  const reset = () => {
    map = new Map();
    modelMap7d = new Map();
    recent7TotalTokens = 0;
  };

  const add = (rec) => {
    if (!rec || !rec.time) return;
    const parsed = new Date(rec.time);
    const ms = parsed.getTime();
    if (!Number.isFinite(ms)) return;
    const dayIso = fmtDate(parsed);
    const inHeatmap = dayIso >= range.from && dayIso <= range.to;
    const inRecent7 = dayIso >= recent7From && dayIso <= range.to;
    if (!inHeatmap && !inRecent7) return;

    const toks =
      (rec.input || 0) +
      (rec.output || 0) +
      (includeCache ? (rec.cacheRead || 0) + (rec.cacheWrite || 0) : 0);

    if (inHeatmap) {
      let entry = map.get(dayIso);
      if (!entry) {
        entry = { date: dayIso, calls: 0, tokens: 0, cost: 0 };
        map.set(dayIso, entry);
      }
      entry.calls += 1;
      entry.tokens += toks;
      entry.cost += rec.cost || 0;
    }

    if (inRecent7) {
      recent7TotalTokens += toks;
      const modelKey = normalizeModelName(rec.model);
      if (modelKey) {
        let mEntry = modelMap7d.get(modelKey);
        if (!mEntry) {
          mEntry = { model: modelKey, tokens: 0, calls: 0 };
          modelMap7d.set(modelKey, mEntry);
        }
        mEntry.tokens += toks;
        mEntry.calls += 1;
      }
    }
  };

  const finalize = () => {
    const days = [];
    for (let t = range.startDate.getTime(); t <= range.endDate.getTime(); t += DAY_MS) {
      const dt = new Date(t);
      const iso = toIsoDateUtc(dt);
      const found = map.get(iso);
      days.push({
        date: iso,
        year: dt.getUTCFullYear(),
        month: dt.getUTCMonth(), // 0..11
        dayOfMonth: dt.getUTCDate(),
        calls: found ? found.calls : 0,
        tokens: found ? found.tokens : 0,
        cost: found ? Math.round(found.cost * 1e6) / 1e6 : 0,
      });
    }

    const totalWeeks = Math.ceil(days.length / 7);

    const buildMetricStats = (metric) => {
      const vals = days.map((d) => d[metric]);
      const classify = computeLevelClassifier(vals);
      const levels = vals.map((v) => classify(v));
      let total = 0;
      let activeDays = 0;
      let peakValue = 0;
      let peakDate = null;
      let longestStreak = 0;
      let run = 0;
      for (const d of days) {
        const v = d[metric];
        total += v;
        if (v > 0) {
          activeDays++;
          run++;
          if (run > longestStreak) longestStreak = run;
          if (v > peakValue) {
            peakValue = v;
            peakDate = d.date;
          }
        } else {
          run = 0;
        }
      }
      // Current streak counts backward from today (or yesterday if today is still 0)
      let currentStreak = 0;
      let idx = days.length - 1;
      if (idx >= 0 && days[idx][metric] <= 0) idx--;
      while (idx >= 0 && days[idx][metric] > 0) {
        currentStreak++;
        idx--;
      }
      if (metric === "cost") {
        total = Math.round(total * 1e6) / 1e6;
        peakValue = Math.round(peakValue * 1e6) / 1e6;
      }
      return {
        metric,
        total,
        activeDays,
        peakValue,
        peakDate,
        currentStreak,
        longestStreak,
        levels,
      };
    };

    const statsByMetric = {
      tokens: buildMetricStats("tokens"),
      calls: buildMetricStats("calls"),
      cost: buildMetricStats("cost"),
    };

    const topModels = [...modelMap7d.values()]
      .filter((m) => m.tokens > 0)
      .sort(
        (a, b) =>
          b.tokens - a.tokens ||
          b.calls - a.calls ||
          (a.model < b.model ? -1 : a.model > b.model ? 1 : 0)
      )
      .slice(0, TOP_MODELS_LIMIT)
      .map((m) => ({ model: m.model, tokens: m.tokens }));

    return {
      from: range.from,
      to: range.to,
      weeks: totalWeeks,
      timezone,
      includeCache,
      generatedAt: now.toISOString(),
      updatedLabel: formatUpdatedTimestamp(now, timezone),
      days,
      statsByMetric,
      topModels7d: {
        from: recent7From,
        to: range.to,
        totalTokens: recent7TotalTokens,
        models: topModels,
      },
    };
  };

  return { add, reset, finalize, range };
}

/**
 * Stable SHA-256 hash over aggregated data + layout/style config,
 * intentionally excluding wall-clock `updatedAt` so idle periods never cause redundant pushes.
 */
export function computeDataHash(heatmap, cfg) {
  const compactDays = [];
  for (const d of heatmap.days) {
    if (d.calls > 0 || d.tokens > 0 || d.cost > 0) {
      compactDays.push([d.date, d.calls, d.tokens, d.cost]);
    }
  }
  const payload = {
    v: 1,
    from: heatmap.from,
    to: heatmap.to,
    days: compactDays,
    style: {
      preset: cfg.preset,
      lang: cfg.lang,
      title: cfg.title,
      subtitle: cfg.subtitle,
      metrics: [...cfg.metrics].sort(),
      includeCache: cfg.includeCache,
      showSummary: cfg.showSummary,
      showUpdated: cfg.showUpdated,
      showLegend: cfg.showLegend,
      showTopModels: Boolean(cfg.showTopModels),
      weeks: cfg.weeks,
      dir: cfg.dir,
      branch: cfg.branch,
      repo: cfg.repo,
      writeBranchReadme: cfg.writeBranchReadme,
    },
  };
  if (cfg.showTopModels) {
    const tm = heatmap.topModels7d;
    payload.topModels7d = tm
      ? {
          from: tm.from || "",
          to: tm.to || "",
          totalTokens: Number(tm.totalTokens) || 0,
          models: Array.isArray(tm.models) ? tm.models.map((m) => [m.model, m.tokens]) : [],
        }
      : null;
  }
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
