(() => {
  const status = document.getElementById('status');
  const retry = document.getElementById('retry');
  const bridge = window.novadesk;
  const mark = document.getElementById('startupMark');
  let busy = false;
  let active = true;
  window.addEventListener('pagehide', () => { active = false; });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

  function bounded(promise, ms, message) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), ms);
    })]).finally(() => clearTimeout(timer));
  }
  function signal(port) {
    return new Promise(resolve => {
      const image = new Image();
      const timer = setTimeout(() => done(0), 700);
      function done(width) {
        clearTimeout(timer);
        image.onload = image.onerror = null;
        resolve(width);
      }
      image.onload = () => done(image.naturalHeight === 1 ? image.naturalWidth : 0);
      image.onerror = () => done(0);
      image.src = `.runtime/ready-${port}.gif?t=${Date.now()}`;
    });
  }
  async function open(restart) {
    if (busy) return;
    busy = retry.disabled = true;
    retry.hidden = true;
    mark.hidden = false;
    status.textContent = '正在连接 NovaDesk…';
    try {
      if (!bridge) throw Error('NovaDesk 页面桥接未加载。请重新打开插件页面。');
      await bounded(bridge.ready, 4000, 'NovaDesk 页面桥接未回应。');
      if (!active) return;
      status.textContent = '正在读取插件设置…';
      const options = await bounded(bridge.options.get(), 3500, '读取 Plugin Sync 端口设置超时。');
      if (!active) return;
      const port = options.controlPort ?? 43697;
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('插件选项 controlPort 无效。');
      if (restart) {
        // NovaDesk SetPageOptions -> SetOptions -> RestartFor for a hosted page.
        // Loading the entry then calls pageHost to warm the replacement host.
        await bounded(bridge.options.set(options), 5000, 'NovaDesk 尚未确认重新加载。');
        if (active) location.reload();
        return;
      }
      const desktop = location.origin === 'http://wails.localhost' ||
        (location.protocol === 'wails:' && location.hostname === 'localhost');
      if (!desktop && !bridge.service) throw Error('请从 NovaDesk 侧栏打开 Plugin Sync。');
      const target = new URL(bridge.service || `http://127.0.0.1:${port}/`, location.href);
      if (bridge.service && target.origin !== location.origin) throw Error('NovaDesk 返回的页面服务地址无效。');
      status.textContent = '正在等待 Plugin Sync 服务就绪…';
      const deadline = Date.now() + 6500;
      let first = 0;
      while (active && Date.now() < deadline) {
        const width = await signal(port);
        if (!active) return;
        if (width && first && width !== first) {
          location.replace(target.href);
          return;
        }
        if (width) first = width;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw Error(`Plugin Sync 未确认就绪（127.0.0.1:${port}）。请查看插件加载错误；如端口持续占用，可修改 controlPort。`);
    } catch (error) {
      if (!active) return;
      mark.hidden = true;
      retry.hidden = false;
      status.textContent = error.message;
    } finally {
      busy = retry.disabled = false;
    }
  }
  retry.addEventListener('click', () => open(true));
  open(false);
})();
