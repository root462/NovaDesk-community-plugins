{
const { t } = globalThis.DucoroI18n;
(async () => {
  // Use the browser locale until the host supplies its own language.
  DucoroI18n.applyDocument(navigator.language);
  const retry = document.getElementById('launch-retry');
  let opening = false;
  const open = async () => {
    if (opening) return;
    opening = true;
    retry.disabled = true;
    try {
      DucoroI18n.setText(document.getElementById("launch-state"),t("正在连接 NovaDesk 页面接口…"));
      const theme = await Promise.race([novadesk.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error(t("连接超时"))),10000))])
      globalThis.DucoroI18n.applyDocument(theme?.lang ?? navigator.language)
      DucoroI18n.setText(document.getElementById("launch-state"),t("正在读取插件配置并打开控制台…"));
      const options = await novadesk.options.get() ?? {}
      const port = Number(options.servicePort) || 3487
      let target = `http://127.0.0.1:${port}/`;
      if (novadesk.service) {
        const resolved = new URL(novadesk.service, location.href);
        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
          throw Error('Invalid service URL protocol');
        }
        target = resolved.href;
      }
      location.replace(target);
    } catch {
      DucoroI18n.applyDocument(document.documentElement.lang)
      DucoroI18n.setText(document.getElementById('launch-state'), t('Ducoro 页面未就绪，请重新打开。'))
      retry.hidden = false
      retry.disabled = false
    } finally {
      opening = false;
    }
  }
  retry.addEventListener('click',open)
  await open()
})()

}
