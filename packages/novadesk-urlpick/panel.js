// The panel's frame may not fetch anything (connect-src 'none'), so it is
// sent to the plugin's own local service, which serves the UI and its API
// from one address. The window's side of the panel's messages (the theme,
// and how tall the panel draws) comes along: the service is told where the
// bridge is and loads it beside ui.js. The plugin keeps no options in
// novadesk, so the port is the one the service listens on.
(() => {
  const note = document.getElementById("note")
  // this document's own bridge, which is loaded before this script: the
  // service is told where it is, so that the UI it serves can load it again
  // and go on talking to the window (theme, and the panel's height)
  const bridge = document.querySelector('script[src$="_novadesk/bridge.js"]')?.src || ""
  const go = async () => {
    try {
      await Promise.race([
        window.novadesk?.ready,
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ])
    } catch {
      // an older novadesk, or none
    }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) {
      note.textContent = "这个面板要在运行 novadesk 的这台电脑上打开：它要连本机的 URL 选路服务。"
      return
    }
    const port = 3461
    // a page served to a browser comes as one document, its scripts as
    // data: addresses: there is no bridge address to hand on then
    const ask = /^(?:https?|wails):/i.test(bridge) ? `?bridge=${encodeURIComponent(bridge)}` : ""
    note.textContent = "正在打开本地服务…"
    location.replace(`http://127.0.0.1:${port}/${ask}`)
  }

  void go()
})()
