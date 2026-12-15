(async () => {
  const link = document.getElementById('manual');
  const show = (message) => {
    document.getElementById('result').textContent = message;
    if (link) link.hidden = false;
  };
  const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
  let port = 3483;
  let service = '';
  const bridge = typeof novadesk === 'undefined' ? null : novadesk;
  try {
    const ready = await Promise.race([bridge?.ready, timeout(1500)]);
    service = bridge?.service || ready?.service || '';
    try {
      const options = await Promise.race([bridge?.options?.get?.() ?? timeout(1000), timeout(1000)]);
      port = Number(options?.port) || port;
    } catch { /* first run or a slow host */ }
  } catch { /* the bridge is not there; the default port still works */ }
  const base = service || `http://127.0.0.1:${port}/`;
  // The host warms the service beside the page; give the port a moment to
  // listen before the frame moves there.
  await new Promise(resolve => setTimeout(resolve, 250));
  try {
    location.replace(new URL('settings', base).href);
  } catch {
    show('设置页地址无法打开，请检查插件服务是否在运行。');
    return;
  }
  setTimeout(() => show('如果设置页没有自动出现，请点下面的链接。'), 2500);
})();
