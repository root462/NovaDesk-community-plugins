// 插件页到本地服务唯一的通道是把 frame 导航过去：页面的 CSP 写死 connect-src 'none'
// （internal/gui/pluginpage.go 的 pagePolicy），fetch、WebSocket、iframe 全被拦，
// bridge 自己也是靠 postMessage 让父窗口代跑的。进来后自动跳到服务页，服务给的页面再 fetch。
// 服务地址：经 novadesk web 在浏览器里打开时 novadesk.service 是经 novadesk 代理的地址；
// App 窗口里是空串，回落到本地端口。
// 经典脚本（不是 module）：沙箱里 origin 是 null，module 会被 CORS 拒；顶层 await 也不能用。
// PORT 和 package.json 里 novadesk.page.service.port 一致：页面读不到 package.json，改端口时两处一起改。
const PORT = 3990

;(async () => {
  const ready = await novadesk.ready
  const opts = (await novadesk.options.get().catch(() => ({}))) ?? {}
  const service = novadesk.service || `http://127.0.0.1:${Number(opts.port) > 0 ? opts.port : PORT}`
  // 服务页拿不到 --novadesk-* 变量，主题靠 URL 参数传过去（resolved 里有 dark）；服务页自己还有系统偏好兜底。
  const go = () => {
    location.href = `${service}?theme=${ready?.dark ? "dark" : "light"}`
  }
  document.getElementById("open").onclick = go
  setTimeout(go, 300)
})()
