// 悬浮窗展示格式化：纯函数，便于 node:test 单测。

/** Token 用 K/M/B 缩写，保留 1 位小数；null/非法值显示「—」。 */
export function formatTokens(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return String(Math.round(value));
}

/** USD 保留 2 位小数。 */
export function formatUsd(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  return `$${value.toFixed(2)}`;
}

/** 比率转 1 位小数百分比。 */
export function formatPercent(ratio) {
  if (ratio == null || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(1)}%`;
}

/** 速率取整。 */
export function formatRate(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  return String(Math.round(value));
}

/** 次级速率保留 1 位小数（近 5 分钟平均）。 */
export function formatRate1(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(1);
}

/** unpriced > 0 时的提示文本。 */
export function formatUnpriced(count) {
  if (!Number.isFinite(count) || count <= 0) return '';
  return `${count} 次未定价`;
}
