(async () => {
  await window.novadesk?.ready;
  const options = await window.novadesk?.options?.get?.() || {};
  const port = Number(options.port || 3494);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('后台端口无效');
  const service = window.novadesk?.service || `http://127.0.0.1:${port}/`;
  const url = new URL(service, location.href);
  url.searchParams.set('uiOrigin', url.origin);
  location.replace(url.href);
})().catch(e => { document.getElementById('status').textContent = `连接失败：${e.message}`; });
