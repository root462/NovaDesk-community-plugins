// 启动决策：把心跳文件与运行时事实折算成「拉起 / 不动」，保持纯函数可测。

/**
 * @typedef {{pid?: number, ts?: number, version?: string, quitByUser?: boolean}} Heartbeat
 * @typedef {{now: number, alive: boolean, loadedAt: number, staleSeconds?: number}} DecideInput
 */

export const DEFAULT_STALE_SECONDS = 90;

/**
 * 判断是否需要拉起 HUD。
 * 口径：
 * - 心跳新鲜且 pid 存活 → 正在运行，不动；
 * - quitByUser 且心跳时间晚于本次插件加载时刻 → 用户在托盘主动退出过，不拉起；
 * - 其余（心跳过期、pid 已死、心跳缺失或损坏）→ 拉起。
 * @param {Heartbeat | null | undefined} heartbeat
 * @param {DecideInput} input
 * @returns {'launch' | 'running' | 'quit-by-user'}
 */
export function shouldLaunch(heartbeat, { now, alive, loadedAt, staleSeconds = DEFAULT_STALE_SECONDS }) {
  if (!heartbeat || typeof heartbeat.ts !== 'number' || !Number.isFinite(heartbeat.ts)) {
    return 'launch';
  }
  const fresh = now - heartbeat.ts < staleSeconds * 1000;
  if (fresh && alive) return 'running';
  if (heartbeat.quitByUser === true && heartbeat.ts > loadedAt) return 'quit-by-user';
  return 'launch';
}
