// 页面唯一的联网动作：把自己导航到插件的本地服务。
// novadesk 页面不能 fetch、不能开子框架，但可以导航。
(() => {
  const said = document.getElementById("said");
  const say = (text) => {
    if (said) said.textContent = text;
  };

  const ready = (window.novadesk && window.novadesk.ready) || Promise.resolve(null);

  ready
    .then(async (theme) => {
      let port = 3478;
      try {
        const options = await window.novadesk.options.get();
        const n = Number(options && options.port);
        if (Number.isInteger(n) && n > 0 && n < 65536) port = n;
      } catch {
        // 没有选项就用默认端口
      }
      // novadesk web 时是经 novadesk 反代的地址；桌面窗口里是空串，直连 127.0.0.1。
      const base = window.novadesk.service || `http://127.0.0.1:${port}/`;
      say("正在打开管理界面…");
      // 主题只在 bridge 里有效，跳转后就丢了；把深浅先带过去，界面再自己
      // 跟窗口要 token 并继续接收切换。
      let target;
      try {
        target = new URL(base, location.href);
        if (theme && typeof theme.dark === "boolean") {
          const hash = new URLSearchParams();
          hash.set("t", theme.dark ? "dark" : "light");
          target.hash = hash.toString();
        }
      } catch {
        target = base;
      }
      location.replace(target.toString());
    })
    .catch((err) => {
      say(`连接失败：${(err && err.message) || err}`);
    });
})();
