// 实时速率与近 5 分钟平均：采样窗口、真实 out 环形缓冲，全部纯函数。
//
// 口径说明（重要，勿误用）：
// - estTok 是网关给的【估算值】，其绝对值与真实 out 存在最大约 -62% 的偏差，
//   因此 estTok 不可直接当作「已输出 token 数」展示或累加。
// - 实时速率只能用【相邻采样的差分】计算：ΔestTok / ΔcontentAt。
//   差分会抵消掉那个常数级偏差，实测差分速率 28.9 tok/s 与真实 30.0 tok/s 接近。
// - 路由完成后的真实速率只能用 out / ((ms - ttft) / 1000)。

const SAMPLE_WINDOW_MS = 3000;
const MAX_SAMPLE_GAP_MS = 5000;
const AVG_WINDOW_MS = 300_000;
const LONG_WINDOW_MS = 600_000;
/** 完成条目保留 1 小时：10 分钟窗口与近 10 轮都从这里取数。 */
const COMPLETION_WINDOW_MS = 3_600_000;
const MAX_COMPLETIONS = 5000;
/** 可评分的生成窗口：200ms ≤ genMs < 3600s。 */
const MIN_GEN_MS = 200;
const MAX_GEN_MS = 3_600_000;
/** 允许的时钟超前容差：本机时钟慢于网关时，刚完成的行不至于被判为未来。 */
const FUTURE_TOLERANCE_MS = 5000;

/**
 * 解析请求行的时间戳为毫秒。
 * 支持 ISO 8601 字符串（含时区偏移）、数字毫秒、数字秒（按量级判定）。
 * 解析失败返回 null。
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseTimestamp(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // 量级判定：1e11 毫秒 ≈ 1973-03，1e11 秒 ≈ 公元 5138 年。
    // 因此小于 1e11 一律按秒解释（现代毫秒时间戳约 1.8e12）。
    return Math.abs(value) < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/** 创建速率追踪器。 */
export function createRateTracker() {
  return {
    samples: new Map(), // routeId -> [{ estTok, contentAt }]
    completions: [], // [{ routeId, out, at, genMs, rate }] 环形缓冲
    seenCompletionIds: new Set(), // 已并入完成缓冲的 route_id
  };
}

/**
 * 生成窗口（毫秒）：ms − 首个正数起点。
 * 起点取 ttft / firstReasoning / firstText 中最小的正数（requests 为 snake_case）。
 * 这样含思考段的请求从思考首 token 起算，且不会把网络与排队算进去。
 * 没有正数起点或 ms 非法时返回 null（该条 unrated）。
 * @param {object} row
 * @returns {number|null}
 */
export function genMsOf(row) {
  if (!row || typeof row.ms !== 'number' || !Number.isFinite(row.ms) || row.ms <= 0) return null;
  const starts = [
    row.ttft_ms,
    row.ttft,
    row.first_reasoning_ms,
    row.firstReasoning,
    row.first_text_ms,
    row.firstText,
  ].filter((value) => typeof value === 'number' && Number.isFinite(value) && value > 0);
  if (starts.length === 0) return null;
  return row.ms - Math.min(...starts);
}

/**
 * 是否可评分：200 ≤ genMs < 3600s 且 out > 0。
 * @param {number} out
 * @param {number|null} genMs
 */
export function isRated(out, genMs) {
  return typeof out === 'number' && out > 0 && genMs != null && genMs >= MIN_GEN_MS && genMs < MAX_GEN_MS;
}

/**
 * 记录一条进行中路由的采样（estTok + contentAt）。
 * 只保留最近 3 秒采样；与上一采样间隔 >5s 时丢弃历史重新采样。
 * @param {object} tracker
 * @param {object} route trace 中的单条路由
 * @param {number} [now] 当前时间（毫秒）
 */
export function addSample(tracker, route, now = Date.now()) {
  if (!route || route.id == null || route.done === true) return;
  if (typeof route.estTok !== 'number' || typeof route.contentAt !== 'number') return;
  const arr = tracker.samples.get(route.id) ?? [];
  const cutoff = now - SAMPLE_WINDOW_MS;
  while (arr.length && arr[0].contentAt < cutoff) arr.shift();
  const last = arr[arr.length - 1];
  // contentAt 未推进时不能新增采样，否则 dt=0 会让实时速率断流。
  // estTok 变了就替换上一条（同一时刻的更新值），没变就忽略这次。
  if (last && route.contentAt === last.contentAt) {
    if (route.estTok !== last.estTok) last.estTok = route.estTok;
    tracker.samples.set(route.id, arr);
    return;
  }
  if (last && route.contentAt - last.contentAt > MAX_SAMPLE_GAP_MS) {
    arr.length = 0; // 间隔异常大，旧采样无效
  }
  arr.push({ estTok: route.estTok, contentAt: route.contentAt });
  tracker.samples.set(route.id, arr);
}

/**
 * 单条路由实时速率（tok/s），采样不足或间隔无效时返回 null。
 * @param {object} tracker
 * @param {any} routeId
 * @param {number} [now]
 * @returns {number|null}
 */
export function routeRate(tracker, routeId, now = Date.now()) {
  const arr = tracker.samples.get(routeId);
  if (!arr || arr.length < 2) return null;
  const last = arr[arr.length - 1];
  if (now - last.contentAt > SAMPLE_WINDOW_MS) return null; // 采样已过期
  const prev = arr[arr.length - 2];
  const dt = last.contentAt - prev.contentAt;
  if (dt <= 0 || dt > MAX_SAMPLE_GAP_MS) return null;
  const delta = last.estTok - prev.estTok;
  if (delta <= 0) return 0; // 估算值回退时按 0 处理，绝不显示负数
  return delta / (dt / 1000);
}

/**
 * 全局实时速率 = 所有进行中路由速率之和。
 * @param {object} tracker
 * @param {object[]} routes 进行中路由列表
 * @param {number} [now]
 * @returns {{ total: number, sampled: number, byRoute: Record<string, number> }}
 */
export function realtimeRate(tracker, routes, now = Date.now()) {
  const byRoute = {};
  let total = 0;
  let sampled = 0;
  for (const route of routes) {
    const rate = routeRate(tracker, route.id, now);
    if (rate != null) {
      byRoute[String(route.id)] = rate;
      total += rate;
      sampled += 1;
    }
  }
  return { total, sampled, byRoute };
}

/**
 * 完成路由的真实速率：out / ((ms - ttft) / 1000)。
 * ms - ttft <= 0 时返回 null，不用 out/ms 替代。
 * @param {object} route
 * @returns {number|null}
 */
export function completionRate(route) {
  if (!route || typeof route.out !== 'number') return null;
  const genMs = genMsOf(route);
  if (genMs == null || genMs <= 0) return null;
  return route.out / (genMs / 1000);
}

/**
 * 记录一条完成路由：真实 out 与完成时刻压入环形缓冲，按 route_id 去重。
 * @param {object} tracker
 * @param {object} route
 * @param {number} [now]
 * @returns {number|null} 该条真实速率
 */
export function recordCompletion(tracker, route, now = Date.now()) {
  if (!route || route.id == null || route.done !== true) return null;
  tracker.samples.delete(route.id);
  if (tracker.seenCompletionIds.has(route.id)) return null;
  tracker.seenCompletionIds.add(route.id);
  const at = typeof route.contentAt === 'number' ? route.contentAt : now;
  const out = typeof route.out === 'number' ? route.out : 0;
  const genMs = genMsOf(route);
  const rate = completionRate(route);
  tracker.completions.push({ routeId: route.id, out, at, genMs, rate });
  if (tracker.completions.length > MAX_COMPLETIONS) tracker.completions.shift();
  return rate;
}

/**
 * 把 requests 接口回补的行按 route_id 去重并入完成缓冲。
 * 时间戳无法解析的行直接丢弃（不用 now 兜底，否则会全部算作「刚刚完成」，
 * 使平均速率虚高数倍）；落在 1 小时窗口外的行同样不进缓冲。
 * 同一 route_id 可能因重试出现多行（429 失败行 out=0 + 200 成功行 out>0），
 * 去重时取窗口内 out 最大的那条，既不重复计数也不丢成功输出。
 * @param {object} tracker
 * @param {object[]} rows
 * @param {number} [now]
 * @returns {object[]} 实际新增的条目
 */
export function addRequestRows(tracker, rows, now = Date.now()) {
  const cutoff = now - COMPLETION_WINDOW_MS;
  const best = new Map();
  for (const row of rows ?? []) {
    const id = row?.route_id;
    if (id == null || tracker.seenCompletionIds.has(id)) continue;
    const at = parseTimestamp(row?.t);
    if (at == null) continue; // 时间戳无法解析 → 丢弃
    if (at < cutoff || at > now + FUTURE_TOLERANCE_MS) continue; // 窗口外 → 跳过
    const out = typeof row.out === 'number' ? row.out : 0;
    const existing = best.get(id);
    // 同一 route_id 的重试行取 out 最大的那条，并保留它自己的生成窗口。
    if (!existing || out > existing.out) {
      best.set(id, { routeId: id, out, at, genMs: genMsOf(row) });
    }
  }
  const added = [];
  for (const entry of best.values()) {
    tracker.seenCompletionIds.add(entry.routeId);
    const record = { ...entry, rate: null };
    tracker.completions.push(record);
    added.push(record);
    if (tracker.completions.length > MAX_COMPLETIONS) tracker.completions.shift();
  }
  return added;
}

/**
 * 近 5 分钟生成速度 = Σrated_out ÷ Σrated_genMs × 1000（加权，不逐请求平均）。
 * 只统计可评分行：out > 0 且 200 ≤ genMs < 3600s；空闲与首字等待不进分母。
 * 无 rated 行返回 null（UI 显示「—」），不返回 0。
 * @param {object} tracker
 * @param {number} [now]
 * @returns {number|null}
 */
export function avg5m(tracker, now = Date.now()) {
  return windowRate(tracker, now, AVG_WINDOW_MS).value;
}

/**
 * 任意滑动窗口的生成速度 = Σrated_out ÷ Σrated_genMs × 1000（加权，不逐请求平均）。
 * 只统计可评分行：out > 0 且 200 ≤ genMs < 3600s；空闲与首字等待不进分母。
 * @param {object} tracker
 * @param {number} [now]
 * @param {number} [windowMs]
 * @returns {{ value: number|null, samples: number }}
 */
export function windowRate(tracker, now = Date.now(), windowMs = AVG_WINDOW_MS) {
  const cutoff = now - windowMs;
  let outSum = 0;
  let genSum = 0;
  let samples = 0;
  for (const entry of tracker.completions) {
    if (entry.at < cutoff || entry.at > now + FUTURE_TOLERANCE_MS) continue;
    if (!isRated(entry.out, entry.genMs)) continue;
    outSum += entry.out;
    genSum += entry.genMs;
    samples += 1;
  }
  if (genSum <= 0) return { value: null, samples };
  return { value: (outSum / genSum) * 1000, samples };
}

/**
 * 最近 N 轮完成请求的加权生成速度：Σout ÷ ΣgenMs × 1000。
 * 「最近」按请求完成时间 at 排序；不足 N 条时用现有条数，空集返回 null。
 * @param {object} tracker
 * @param {number} n
 * @param {number} [now]
 * @returns {{ value: number|null, samples: number }}
 */
export function lastN(tracker, n, now = Date.now()) {
  if (!Number.isInteger(n) || n <= 0) return { value: null, samples: 0 };
  const recent = tracker.completions
    .filter((entry) => entry.at <= now + FUTURE_TOLERANCE_MS && isRated(entry.out, entry.genMs))
    .sort((a, b) => b.at - a.at)
    .slice(0, n);
  if (recent.length === 0) return { value: null, samples: 0 };
  let outSum = 0;
  let genSum = 0;
  for (const entry of recent) {
    outSum += entry.out;
    genSum += entry.genMs;
  }
  if (genSum <= 0) return { value: null, samples: 0 };
  return { value: (outSum / genSum) * 1000, samples: recent.length };
}

/**
 * 今日平均生成速度 = decode_out ÷ decode_ms × 1000。
 * 网关字段缺失或 decode_ms <= 0 时返回 null，不用本地行兜底。
 * @param {object|null} usageToday
 * @returns {{ value: number|null, samples: number }}
 */
export function decodeRate(usageToday) {
  if (!usageToday || typeof usageToday !== 'object') return { value: null, samples: 0 };
  const out = Number(usageToday.decode_out);
  const ms = Number(usageToday.decode_ms);
  const samples = Number.isFinite(usageToday.decode_n) ? usageToday.decode_n : 0;
  if (!Number.isFinite(out) || !Number.isFinite(ms) || out <= 0 || ms <= 0) {
    return { value: null, samples };
  }
  return { value: (out / ms) * 1000, samples };
}

/** 丢弃窗口外的完成条目，并同步重建 seenCompletionIds，避免长期运行内存增长。 */
export function pruneCompletions(tracker, now = Date.now()) {
  const cutoff = now - COMPLETION_WINDOW_MS;
  tracker.completions = tracker.completions.filter((entry) => entry.at >= cutoff);
  tracker.seenCompletionIds = new Set(tracker.completions.map((entry) => entry.routeId));
}
