(function () {
  function applyTheme() {
    var params = new URLSearchParams(location.hash.slice(1));
    var t = params.get('theme');
    var isDark = t === 'dark' || (t !== 'light' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    if (isDark) {
      root.setAttribute('data-ds-dark-theme', 'true');
      if (document.body) document.body.setAttribute('data-ds-dark-theme', 'true');
    } else {
      root.removeAttribute('data-ds-dark-theme');
      if (document.body) document.body.removeAttribute('data-ds-dark-theme');
    }
    return isDark;
  }
  window.__meleteApplyNovaDeskTheme = applyTheme;
  applyTheme();
  addEventListener('hashchange', applyTheme);
  if (typeof matchMedia === 'function') {
    var mq = matchMedia('(prefers-color-scheme: dark)');
    if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', applyTheme);
  }
})();
