// Keep the documented NovaDesk page handshake alive after navigation to the local service.
(() => {
  if (parent === window || !/^\/_launcher\/[a-f0-9]{64}\//.test(location.pathname) || window.launcherHostConnected) return;
  window.launcherHostConnected = true;
  let answered = false;
  const hello = () => parent.postMessage({ novadesk: 1, id: 1, method: 'hello' }, '*');
  const resize = () => parent.postMessage({ novadesk: 1, method: 'size', params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) } }, '*');
  const timer = setInterval(() => { if (!answered) hello(); }, 1000);
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.novadesk !== 1) return;
    const message = event.data;
    if (message.id === 1 && message.result) { answered = true; clearInterval(timer); paint(message.result); }
    if (message.event === 'theme') paint(message.data);
  });
  function paint(theme) {
    document.documentElement.dataset.theme = theme.dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = theme.dark ? 'dark' : 'light';
    for (const [key, value] of Object.entries(theme.tokens || {})) document.documentElement.style.setProperty(`--novadesk-${key}`, value);
  }
  hello();
  const watch = () => { new ResizeObserver(resize).observe(document.documentElement); resize(); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', watch, { once: true }); else watch();
  addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
