(() => {
  const url = new URL(location.href);
  const manual = new URL(url);
  manual.searchParams.delete('_vane_boot');
  window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('vane-retry').href = manual.href;
  }, { once: true });
  function failed(text) {
    window.pluginStartup?.fail(text);
    document.getElementById('status').textContent = text;
    document.getElementById('vane-retry').hidden = false;
  }
  window.addEventListener('error', event => {
    if (!(event.target instanceof HTMLScriptElement) || !/(?:\/boot|\/shared\/startup)\.js$/.test(event.target.src)) return;
    if (url.searchParams.has('_vane_boot')) {
      failed('Vane 启动脚本加载失败。');
      return;
    }
    url.searchParams.set('_vane_boot', '1');
    setTimeout(() => location.replace(url.href), 600);
  }, true);
  setTimeout(() => {
    if (!document.body.dataset.vaneBoot) failed('Vane 启动脚本未就绪，请重试。');
  }, 6000);
})();
