(async()=>{
  await novadesk.ready;
  const status=document.getElementById('connection-status');
  const load=()=>new Promise(resolve=>{
    const script=document.createElement('script');
    script.src='launch.generated.js?t='+Date.now();
    script.onload=()=>{script.remove();resolve(true);};
    script.onerror=()=>{script.remove();resolve(false);};
    document.head.appendChild(script);
  });
  // The host normally has the service ready. Only back off during a cold start.
  for(let n=0;n<16;n++) {
    if(await load()) {
      const service=window.MODEL_PROMPT_SERVICE;
      if(service?.base&&service?.token){
        const base = novadesk.service ? new URL(novadesk.service, location.href) : new URL(service.base + '/');
        const editor = new URL('editor.html', base);
        editor.hash = encodeURIComponent(service.token);
        location.replace(editor.href);
        return;
      }
    }
    if(n<15) await new Promise(resolve=>setTimeout(resolve,Math.min(100 * 2 ** n, 1000)));
  }
  status.textContent='本机编辑服务未能启动。请在 NovaDesk 的已安装插件中停用后重新启用本插件。';
})().catch(()=>{document.getElementById('connection-status').textContent='无法连接 NovaDesk，请重新打开插件页面。';});
