(() => {
  if (/^\/_launcher\/[a-f0-9]{64}\//.test(location.pathname)) return;
  const notice = document.getElementById('boot-error');
  const deadline = Date.now() + 30_000;
  const connect = () => {
    const script = document.createElement('script');
    script.src = `connection.js?t=${Date.now()}`;
    script.onload = () => {
      script.remove();
      try {
        const target = new URL(window.novadeskLauncherConnection);
        if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !/^\/_launcher\/[a-f0-9]{64}\/$/.test(target.pathname)) throw new Error('本地启动器地址无效。');
        if (document.documentElement.dataset.launcherView === 'quick') target.pathname += 'quick.html';
        location.replace(target.href);
      } catch (error) { if (notice) { notice.hidden = false; notice.textContent = error.message; } }
    };
    script.onerror = () => {
      script.remove();
      if (Date.now() < deadline) setTimeout(connect, 500);
      else if (notice) { notice.hidden = false; notice.textContent = '本地启动器尚未连接。请重新加载插件后重试。'; }
    };
    document.head.append(script);
  };
  if (window.novadesk?.ready) window.novadesk.ready.then(connect).catch(error => { if (notice) { notice.hidden = false; notice.textContent = error.message; } });
  else connect();
})();
