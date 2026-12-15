// 轮询编排：按节奏拉四类接口，汇总快照；失败保留旧数据并标记 stale，网关离线时降频。

import { fetchTrace, fetchUsage, fetchRequests, fetchConcurrency } from './gateway.mjs';
import { createTraceState, mergeTrace } from './trace.mjs';
import {
  createRateTracker,
  addSample,
  recordCompletion,
  addRequestRows,
  pruneCompletions,
} from './rates.mjs';
import { buildSnapshot } from './metrics.mjs';
import { DEFAULT_RATE_VIEW } from './settings.mjs';

export const BASE_INTERVALS = {
  trace: 500,
  concurrency: 1000,
  usage: 15000,
  requests: 10000,
};
export const OFFLINE_INTERVAL_MS = 5000;
export const OFFLINE_AFTER_MS = 10000;

export class Collector {
  /**
   * @param {object} options
   * @param {string} options.base 网关地址
   * @param {string|null} [options.key] 鉴权 key
   * @param {() => number} [options.now] 时间源（测试注入）
   */
  constructor({ base, key = null, now = Date.now }) {
    this.base = base;
    this.key = key;
    this.now = now;
    this.traceState = createTraceState();
    this.tracker = createRateTracker();
    this.usageToday = null;
    this.usage7d = null;
    this.concurrency = null;
    this.online = true;
    this.lastSuccessAt = now();
    this.errors = new Map();
    this.snapshot = null;
    this.running = false;
    this.timer = null;
    this.nextAt = { trace: 0, concurrency: 0, usage: 0, requests: 0 };
    this.rateView = DEFAULT_RATE_VIEW;
  }

  /** 速率口径由设置决定：外部改 settings.json 后调用本方法刷新。 */
  setRateView(value) {
    this.rateView = value;
    if (this.snapshot) this.rebuildSnapshot(this.now());
  }

  intervalFor(name) {
    return this.online ? BASE_INTERVALS[name] : OFFLINE_INTERVAL_MS;
  }

  markOk(name, now) {
    this.errors.delete(name);
    this.lastSuccessAt = now;
  }

  markFail(name, err, now) {
    this.errors.set(name, { message: err?.message ?? String(err), at: now });
  }

  /** 本轮任一接口失败即 stale；错误信息取最近一条。 */
  get stale() {
    return this.errors.size > 0;
  }

  get lastError() {
    let latest = null;
    for (const info of this.errors.values()) {
      if (!latest || info.at >= latest.at) latest = info;
    }
    return latest;
  }

  async pollTrace(now) {
    try {
      const res = await fetchTrace(this.base, this.key, this.traceState.seq);
      this.traceState = mergeTrace(this.traceState, res);
      for (const route of this.traceState.routes.values()) {
        if (route.done === true) recordCompletion(this.tracker, route, now);
        else addSample(this.tracker, route, now);
      }
      // 采样表与路由表同步：已不在路由表中的 routeId 采样残留要清掉。
      // 条件是「不在 routes 里」——done:true 的路由在上面的循环里已被
      // recordCompletion 读过并清掉采样，不受影响。
      for (const routeId of [...this.tracker.samples.keys()]) {
        if (!this.traceState.routes.has(routeId)) this.tracker.samples.delete(routeId);
      }
      // 丢弃窗口外的完成条目，保证长期运行内存不涨。
      pruneCompletions(this.tracker, now);
      this.markOk('trace', now);
    } catch (err) {
      this.markFail('trace', err, now);
    }
  }

  async pollConcurrency(now) {
    try {
      this.concurrency = await fetchConcurrency(this.base, this.key);
      this.markOk('concurrency', now);
    } catch (err) {
      this.markFail('concurrency', err, now);
    }
  }

  async pollUsage(now) {
    const [today, week] = await Promise.allSettled([
      fetchUsage(this.base, this.key, 'today'),
      fetchUsage(this.base, this.key, '7d'),
    ]);
    let failed = false;
    if (today.status === 'fulfilled') this.usageToday = today.value;
    else {
      failed = true;
      this.markFail('usage:today', today.reason, now);
    }
    if (week.status === 'fulfilled') this.usage7d = week.value;
    else {
      failed = true;
      this.markFail('usage:7d', week.reason, now);
    }
    if (!failed) {
      this.markOk('usage:today', now);
      this.markOk('usage:7d', now);
    }
  }

  async pollRequests(now) {
    try {
      // limit 提到 500：10 分钟窗口与近 10 轮都要靠这一批行，200 会截断。
      const res = await fetchRequests(this.base, this.key, 'today', 500, 0);
      addRequestRows(this.tracker, res?.rows ?? [], now);
      pruneCompletions(this.tracker, now);
      this.markOk('requests', now);
    } catch (err) {
      this.markFail('requests', err, now);
    }
  }

  refreshOnline(now) {
    this.online = now - this.lastSuccessAt <= OFFLINE_AFTER_MS;
  }

  rebuildSnapshot(now) {
    this.snapshot = buildSnapshot({
      traceState: this.traceState,
      tracker: this.tracker,
      usageToday: this.usageToday,
      usage7d: this.usage7d,
      concurrency: this.concurrency,
      online: this.online,
      stale: this.stale,
      lastError: this.lastError,
      now,
      rateView: this.rateView,
    });
    return this.snapshot;
  }

  /**
   * 执行一轮按节奏到期的轮询并生成快照。
   * @param {number} [now]
   * @returns {Promise<object>} 快照
   */
  async tick(now = this.now()) {
    if (this.running) return this.snapshot ?? this.rebuildSnapshot(now);
    this.running = true;
    try {
      const jobs = [];
      if (now >= this.nextAt.trace) {
        this.nextAt.trace = now + this.intervalFor('trace');
        jobs.push(this.pollTrace(now));
      }
      if (now >= this.nextAt.concurrency) {
        this.nextAt.concurrency = now + this.intervalFor('concurrency');
        jobs.push(this.pollConcurrency(now));
      }
      if (now >= this.nextAt.usage) {
        this.nextAt.usage = now + this.intervalFor('usage');
        jobs.push(this.pollUsage(now));
      }
      if (now >= this.nextAt.requests) {
        this.nextAt.requests = now + this.intervalFor('requests');
        jobs.push(this.pollRequests(now));
      }
      await Promise.all(jobs);
      this.refreshOnline(now);
      return this.rebuildSnapshot(now);
    } finally {
      this.running = false;
    }
  }

  /** 启动定时轮询（每 250ms 检查一次到期接口）。 */
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 250);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
