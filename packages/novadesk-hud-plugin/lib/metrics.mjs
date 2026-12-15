// 把 trace 缓存 + usage + concurrency 汇总成悬浮窗所需的一份快照。

import { activeRoutes } from './trace.mjs';
import { realtimeRate, avg5m, windowRate, lastN, decodeRate } from './rates.mjs';
import { DEFAULT_RATE_VIEW, RATE_VIEWS } from './settings.mjs';

const FIVE_MIN_MS = 300_000;
const TEN_MIN_MS = 600_000;

/**
 * 缓存命中率 = cache_read / (input + cache_read + cache_write - cache_unknown)。
 * 分母 <= 0 返回 null（UI 显示「—」），不返回 0。
 * @param {object|null} usage
 * @returns {number|null}
 */
export function cacheHitRate(usage) {
  if (!usage) return null;
  const denom =
    (usage.input ?? 0) +
    (usage.cache_read ?? 0) +
    (usage.cache_write ?? 0) -
    (usage.cache_unknown ?? 0);
  if (!(denom > 0)) return null;
  return (usage.cache_read ?? 0) / denom;
}

/**
 * 今日 Token = input + output + cache_read + cache_write。
 * @param {object|null} usage
 * @returns {number|null} usage 缺失时返回 null（不当作 0）
 */
export function todayTokens(usage) {
  if (!usage) return null;
  return (
    (usage.input ?? 0) +
    (usage.output ?? 0) +
    (usage.cache_read ?? 0) +
    (usage.cache_write ?? 0)
  );
}

/**
 * 构建快照。
 * @param {object} input
 * @param {{ pid: any, seq: number, routes: Map<any, object> }} input.traceState
 * @param {object} input.tracker 速率追踪器
 * @param {object|null} input.usageToday
 * @param {object|null} input.usage7d
 * @param {object|null} input.concurrency
 * @param {boolean} input.online
 * @param {boolean} input.stale
 * @param {{ message: string, at: number }|null} input.lastError
 * @param {number} input.now
 * @returns {object}
 */
export function buildSnapshot({
  traceState,
  tracker,
  usageToday,
  usage7d,
  concurrency,
  online,
  stale,
  lastError,
  now,
  rateView = DEFAULT_RATE_VIEW,
}) {
  const active = activeRoutes(traceState);
  const realtime = realtimeRate(tracker, active, now);
  const views = {
    '5m': windowRate(tracker, now, FIVE_MIN_MS),
    '10m': windowRate(tracker, now, TEN_MIN_MS),
    today: decodeRate(usageToday),
    '5req': lastN(tracker, 5, now),
    '10req': lastN(tracker, 10, now),
  };
  const selectedKey = RATE_VIEWS.includes(rateView) ? rateView : DEFAULT_RATE_VIEW;
  const selected = views[selectedKey];
  return {
    ts: now,
    online,
    stale,
    lastError,
    realtime: {
      total: realtime.total,
      sampled: realtime.sampled,
      byRoute: realtime.byRoute,
      estimated: true,
    },
    avg5m: avg5m(tracker, now),
    rates: {
      live: {
        total: realtime.total,
        sampled: realtime.sampled,
        byRoute: realtime.byRoute,
      },
      views,
      selected: {
        key: selectedKey,
        value: selected.value,
        samples: selected.samples,
      },
    },
    today: {
      tokens: todayTokens(usageToday),
      cost: typeof usageToday?.cost === 'number' ? usageToday.cost : null,
      unpriced: usageToday?.unpriced ?? 0,
      cacheHit: cacheHitRate(usageToday),
    },
    cache7d: cacheHitRate(usage7d),
    concurrency: {
      running: concurrency?.requests ?? 0,
      waiting: concurrency?.waiting ?? 0,
    },
    trace: {
      pid: traceState.pid,
      seq: traceState.seq,
      active: active.length,
      total: traceState.routes.size,
    },
  };
}
