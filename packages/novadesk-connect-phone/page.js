(async () => {
  const message = document.querySelector('#message');
  const retry = document.querySelector('#retry');
  retry.addEventListener('click', () => location.reload());

  function showError() {
    message.textContent = '暂时无法打开连接手机。如果重试后仍无法打开，请在「插件」里停用再启用「连接手机」。';
    retry.hidden = false;
  }

  // WebKit can leave this document visible if navigation to the service fails.
  const timeout = setTimeout(showError, 10000);
  try {
    await novadesk.ready;
    let service = novadesk.service;
    if (!service && retry.hidden) {
      const options = await novadesk.options.get();
      service = `http://127.0.0.1:${Number(options?.port) || 18647}/`;
    }
    if (retry.hidden) location.replace(service);
  } catch {
    clearTimeout(timeout);
    showError();
  }
})();
