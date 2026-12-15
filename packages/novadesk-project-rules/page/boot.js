const status = document.getElementById('status');
const retry = document.getElementById('retry');
function readRuntime(port) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    globalThis.rulesRuntime = undefined;
    script.src = `runtime-${port}.js?check=${Date.now()}`;
    script.onload = () => { script.remove(); resolve(globalThis.rulesRuntime); };
    script.onerror = () => { script.remove(); reject(new Error('插件服务未就绪，请关闭插件后重新启用。')); };
    document.head.append(script);
  });
}
async function connect() {
  try {
    const theme = await window.novadesk.ready;
    const options = await window.novadesk.options.get();
    const port = options.servicePort ?? 3497;
    const runtime = await readRuntime(port);
    if (!runtime || !runtime.ready || runtime.port !== port) throw new Error('插件服务未启动，端口可能已被占用。请在插件选项中更换端口后重试。');
    const target = globalThis.rulesServiceTarget({ host: location.hostname, service: window.novadesk.service, port });
    if (!target.pathname.endsWith('/')) target.pathname += '/';
    target.searchParams.set('theme', theme.dark ? 'dark' : 'light');
    status.textContent = '正在打开项目规则…';
    retry.hidden = false;
    location.replace(target.href);
  } catch (error) { status.textContent = error.message; retry.hidden = false; }
}
retry.addEventListener('click', connect);
connect();
