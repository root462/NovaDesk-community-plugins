// A host upgrade can interrupt the document's scripts or stylesheets.
(() => {
  let assetFailed = false;
  window.addEventListener('error', event => {
    const target = event.target;
    if (target instanceof HTMLScriptElement || (target instanceof HTMLLinkElement && target.rel === 'stylesheet')) assetFailed = true;
  }, true);
  window.addEventListener('load', async () => {
    if (!assetFailed) return;
    const url = new URL(location.href);
    const attempts = Number(url.searchParams.get('_vane_retry')) || 0;
    const note = document.createElement('aside');
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重试';
    note.append(status, ' ', retry);
    if (document.documentElement.hasAttribute('data-starting')) {
      const startup = document.querySelector('[data-plugin-startup]');
      window.pluginStartup?.fail('Vane 页面资源加载失败。');
      startup.replaceChildren(note);
    } else document.body.prepend(note);
    status.textContent = '正在重新连接 Vane 服务…';
    retry.onclick = () => {
      url.searchParams.delete('_vane_retry');
      location.replace(url.href);
    };
    if (attempts < 4) {
      const deadline = Date.now() + 10000;
      do {
        await new Promise(resolve => setTimeout(resolve, Math.min(2400, 600 * 2 ** attempts)));
        const response = await fetch(new URL('ready', location.href), { cache: 'no-store', signal: AbortSignal.timeout(1000) }).catch(() => null);
        if (response?.ok) {
          url.searchParams.set('_vane_retry', attempts + 1);
          location.replace(url.href);
          return;
        }
      } while (Date.now() < deadline);
    }
    status.textContent = 'Vane 页面资源加载失败。';
  }, { once: true });
})();
