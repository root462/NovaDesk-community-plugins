// A host entry and its service document may share one cold start across navigation.
(() => {
  const panel = document.querySelector('[data-plugin-startup]');
  const mark = panel.querySelector('.startup-mark');
  const status = panel.querySelector('[role="status"]');
  const retry = panel.querySelector('[data-startup-retry]');
  const url = new URL(location.href);
  const handoff = Number(url.searchParams.get('_startup'));
  const started = handoff > 0 && handoff <= Date.now() && window.parent !== window
    ? handoff : performance.timeOrigin;
  if (url.searchParams.has('_startup')) {
    url.searchParams.delete('_startup');
    try { history.replaceState(history.state, '', url); } catch { /* Opaque host frames may disallow history updates. */ }
  }
  let state = 'waiting';
  let deadline;
  const elapsed = Date.now() - started;
  const show = () => {
    mark.style.setProperty('--logo-delay', `${-Math.max(0, Date.now() - started - 200)}ms`);
    mark.hidden = false;
  };
  let reveal;
  if (elapsed >= 200) show();
  else reveal = setTimeout(show, 200 - elapsed);
  function clear() { clearTimeout(reveal); clearTimeout(deadline); }
  function fail(message) {
    if (state !== 'waiting') return;
    clear(); state = 'failed'; mark.hidden = true;
    status.textContent = message;
    retry.hidden = false;
  }
  deadline = setTimeout(() => fail('页面初始化超时，请重试。'), 12000);
  window.addEventListener('pagehide', () => {
    clear();
    if (state === 'waiting') state = 'left';
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && state === 'left') location.reload();
  });
  window.pluginStartup = {
    started, get waiting() { return state === 'waiting'; }, fail,
    ready() {
      if (state !== 'waiting') return false;
      clear(); state = 'ready'; panel.hidden = true;
      delete document.documentElement.dataset.starting;
      return true;
    },
  };
})();
