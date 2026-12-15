(async () => {
  let port = 43827
  try {
    await Promise.race([window.novadesk.ready, new Promise(resolve => setTimeout(resolve, 2000))])
    const service = window.novadesk.service
    if (service && /^https?:\/\//.test(service)) return location.replace(service)
    port = Number((await window.novadesk.options.get()).port) || port
  } catch {}
  location.replace('http://127.0.0.1:' + port + '/')
})()
