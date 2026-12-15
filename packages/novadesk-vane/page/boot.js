(async () => {
  const retry = document.querySelector('#vane-retry');
  const status = document.querySelector('#status');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const startup = window.pluginStartup;
  const readyImage = document.body.dataset.vaneSignal;
  const loopback = 'http://127.0.0.1:43691/';
  document.body.dataset.vaneBoot = 'started';

  function sample() {
    return new Promise(resolve => {
      const image = new Image();
      const timer = setTimeout(() => finish(0), 500);
      function finish(width) {
        clearTimeout(timer);
        image.onload = image.onerror = null;
        resolve(width);
      }
      image.onload = () => finish(image.naturalHeight === 1 ? image.naturalWidth : 0);
      image.onerror = () => finish(0);
      image.src = `${readyImage}?t=${Date.now()}`;
    });
  }
  try {
    const bridge = window.novadesk;
    if (!bridge) throw Error('未连接到 NovaDesk。');
    await Promise.race([bridge.ready, delay(3500).then(() => { throw Error('等待 NovaDesk 超时。'); })]);
    if (!startup.waiting) return;
    const onHost = location.protocol === 'wails:' || location.origin === 'http://wails.localhost' ||
      ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
    if (!bridge.service && !onHost) {
      startup.fail('在侧栏打开「Vane概览」，点击右上角的设置。');
      retry.hidden = true;
      return;
    }
    const service = new URL(bridge.service || loopback, location.href);
    if (bridge.service && service.origin !== location.origin) throw Error('NovaDesk 返回的页面服务地址无效。');
    status.textContent = '正在等待 Vane 服务就绪…';
    const deadline = Date.now() + 8000;
    let previous = 0, state = 0, lastPulse = 0;
    const port = new URL(loopback).port;
    // The service keeps negotiating port ownership after the initial UI timeout.
    // Keep exactly one sampler alive until this document leaves or hands off.
    let left = false, delayed = false, wake;
    window.addEventListener('pagehide', () => { left = true; wake?.(); }, { once: true });
    window.addEventListener('pageshow', event => { if (left && delayed && event.persisted) location.reload(); });
    retry.addEventListener('click', event => {
      if (!delayed) return;
      event.preventDefault();
      wake?.();
    });
    while (!left && (startup.waiting || delayed)) {
      const width = await sample();
      if (left || (!startup.waiting && !delayed)) return;
      if (width > 0 && width <= 128 && previous && width !== previous && (width - 1 >> 5) === (previous - 1 >> 5)) {
        lastPulse = Date.now();
        state = (width - 1 >> 5) + 1;
        if (state === 1) {
          startup.ready();
          service.searchParams.set('presentation', 'embedded');
          service.searchParams.set('_startup', String(startup.started));
          if (document.body.hasAttribute('data-settings-panel')) service.searchParams.set('settings', '1');
          location.replace(service.href);
          return;
        }
        if (!delayed && state === 2) status.textContent = '正在等待旧版 Vane 服务退出…';
        else if (!delayed) status.textContent = '正在等待 Vane 服务就绪…';
      } else if (!width || Date.now() - lastPulse > 2000) {
        state = 0;
      }
      previous = width;
      if (Date.now() >= deadline) {
        const message = state === 2 ? `旧版 Vane 仍在使用端口 ${port}，退出后将自动连接。`
          : state === 3 ? `Vane 服务端口 ${port} 仍被占用，释放后将自动连接。`
          : state === 4 ? 'Vane 服务初始化失败，请检查插件加载状态。恢复后将自动连接。'
          : 'Vane 服务未就绪，正在自动重试。请在插件列表查看加载状态。';
        if (!delayed) startup.fail(message);
        delayed = true;
        if (status.textContent !== message) status.textContent = message;
      }
      await new Promise(resolve => {
        const timer = setTimeout(resolve, delayed ? 950 : 200);
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = null;
    }
  } catch (error) {
    startup.fail(error.message);
  }
})();
