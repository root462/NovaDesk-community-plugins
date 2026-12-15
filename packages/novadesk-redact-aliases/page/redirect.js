// The trampoline: the plugin page is sandboxed with connect-src 'none',
// so it can fetch nothing — not even its own service. What it can do is
// navigate its own frame there (novadesk.service in novadesk web, the
// service's loopback port in the desktop window), where the service
// serves the editor itself under its own policy. If the service is not
// up yet, novadesk's proxy answers this frame with its retry page; in the
// desktop window a refused address leaves this document, and reopening
// the page retries.
//
// This rides an external file on purpose: the page's policy allows
// scripts only from its own folder (hashed in when novadesk inlines the
// page for a browser), so an inline script here would never run.
(function () {
  var msg = document.getElementById("msg")
  if (!window.novadesk || !window.novadesk.ready) {
    msg.textContent = "必须在 novadesk 窗口中打开这一页。"
    return
  }
  window.novadesk.ready.then(function () {
    return window.novadesk.options.get().catch(function () { return {} })
  }).then(function (opts) {
    var port = Number(opts && opts.port) > 0 ? Number(opts.port) : 3487
    location.replace(window.novadesk.service || "http://127.0.0.1:" + port + "/")
  }).catch(function (e) {
    msg.textContent = "初始化失败：" + (e && e.message ? e.message : e)
  })
})()
