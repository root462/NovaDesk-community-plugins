(async () => {
  const status = document.querySelector('#status');
  try {
    await novadesk.ready;
    const options = await novadesk.options.get();
    const port = Number.isInteger(options?.port) && options.port > 0 && options.port <= 65535 ?
      options.port : 17890;
    location.replace(novadesk.service || 'http://127.0.0.1:' + port + '/');
  } catch {
    status.textContent = '无法启动节点面板。请在 NovaDesk 中关闭再启用此插件。';
  }
})();
