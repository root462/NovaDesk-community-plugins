// 渲染进程：无 Node 权限，只通过 preload 暴露的白名单与主进程通信。

import {
  formatTokens,
  formatUsd,
  formatPercent,
  formatRate,
  formatRate1,
  formatUnpriced,
} from '../format.mjs';

const byId = (id) => document.getElementById(id);

const dot = byId('status-dot');
const statusText = byId('status-text');
const realtimeEl = byId('realtime');
const avg5mEl = byId('avg5m');
const rateLabelEl = byId('rate-label');
const tokensEl = byId('tokens');
const costEl = byId('cost');
const unpricedEl = byId('unpriced');
const cacheHitEl = byId('cache-hit');

const RATE_LABELS = {
  '5m': '近 5 分钟',
  '10m': '近 10 分钟',
  today: '今日平均',
  '5req': '近 5 轮',
  '10req': '近 10 轮',
};

/** 按快照更新 DOM。 */
export function renderSnapshot(snapshot) {
  if (!snapshot) return;

  dot.classList.remove('green', 'yellow', 'red');
  if (snapshot.online === false) {
    dot.classList.add('red');
    statusText.textContent = `离线 · 运行中 ${snapshot.running ?? 0} · 等待 ${snapshot.waiting ?? 0}`;
  } else if (snapshot.stale) {
    dot.classList.add('yellow');
    statusText.textContent = `数据延迟 · 运行中 ${snapshot.running ?? 0} · 等待 ${snapshot.waiting ?? 0}`;
  } else {
    dot.classList.add('green');
    statusText.textContent = `运行中 ${snapshot.running ?? 0} · 等待 ${snapshot.waiting ?? 0}`;
  }

  realtimeEl.textContent = formatRate(snapshot.realtime);
  // 有进行中路由但没有一条算出速率时，显示「—」而不是 0，避免被误读成真的停转。
  if (snapshot.running > 0 && snapshot.realtimeSampled === 0) {
    realtimeEl.textContent = '—';
  }
  const selected = snapshot.rates?.selected;
  const rateValue = selected?.value ?? snapshot.avg5m;
  avg5mEl.textContent = formatRate1(rateValue);
  if (rateLabelEl) rateLabelEl.textContent = RATE_LABELS[selected?.key] ?? '近 5 轮';
  tokensEl.textContent = formatTokens(snapshot.tokensToday);
  costEl.textContent = formatUsd(snapshot.costToday);
  unpricedEl.textContent = formatUnpriced(snapshot.unpriced);

  if (snapshot.cacheHitToday == null) {
    cacheHitEl.textContent = '—';
    cacheHitEl.removeAttribute('title');
  } else {
    cacheHitEl.textContent = formatPercent(snapshot.cacheHitToday);
    const week = snapshot.cacheHit7d == null ? '—' : formatPercent(snapshot.cacheHit7d);
    cacheHitEl.title = `7 日命中率 ${week}`;
  }
}

function applyOpacity(value) {
  if (!Number.isFinite(value)) return;
  document.documentElement.style.setProperty('--panel-alpha', String(value));
}

window.novadeskHud?.onSnapshot(renderSnapshot);
window.novadeskHud?.onOpacity(applyOpacity);

window.addEventListener(
  'wheel',
  (event) => {
    // 向上滚增亮，向下滚变暗，5% 步进由主进程执行。
    window.novadeskHud?.adjustOpacity(event.deltaY > 0 ? -5 : 5);
  },
  { passive: true },
);

byId('menu-button')?.addEventListener('click', () => {
  window.novadeskHud?.openTrayMenu();
});

// UI 自检：主进程注入固定快照，渲染完成后回传 DOM 文本供断言。
window.novadeskHud?.onSelftestSnapshot((snapshot) => {
  renderSnapshot(snapshot);
  setTimeout(() => {
    window.novadeskHud?.reportSelftestDom(document.body.innerText);
  }, 80);
});
