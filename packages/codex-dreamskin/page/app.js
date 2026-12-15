(async () => {
  const status = document.getElementById('status');
  try {
    await novadesk.ready;
    const deadline = Date.now() + 30_000;
    function connect() {
      const script = document.createElement('script');
      script.src = `connection.js?t=${Date.now()}`;
      script.onload = () => {
        try {
          const target = new URL(window.dreamSkinConnection);
          if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !/^\/_dreamskin\/[a-f0-9]{64}\/$/.test(target.pathname)) throw new Error('编辑器地址无效。');
          location.replace(target.href);
        } catch (error) { status.textContent = error.message; }
      };
      script.onerror = () => {
        script.remove();
        if (Date.now() < deadline) setTimeout(connect, 500);
        else status.textContent = '编辑器服务未启动。请在 NovaDesk 插件设置中重新加载 Codex DreamSkin，并查看插件错误。';
      };
      document.head.append(script);
    }
    connect();
  } catch (error) { status.textContent = `无法连接 NovaDesk。${error.message}`; }
})();
