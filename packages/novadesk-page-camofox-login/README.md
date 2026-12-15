# Camofox Login · NovaDesk 远端登录

非官方页面插件。把 HTTPS 门户或本地 HTTP 登录页交给远端 Camofox，授权结果由原登录程序处理。HTTPS 门户由浏览器直接访问。本地 HTTP 反代会转发表单、请求正文及渠道 Cookie，请只使用可信渠道和独占的浏览器实例。

## 使用

在 NovaDesk 所在机器执行 `novadesk plugin add novadesk-page-camofox-login`。本地安装包可尝试 `novadesk plugin add <tgz 的绝对路径>`（若客户端只支持目录，解压后选择 package 目录）。从侧栏进入「远端登录」。插件在 server 钩子启动回环服务，不启动浏览器进程。

### Windows 访问 Docker 中的 NovaDesk Web

1. 页面优先使用 NovaDesk 网页桥接提供的 `novadesk.service`。本机桌面模式才回退到回环服务。远程访问请使用提供该转发的 NovaDesk 版本，勿把 38476 直接暴露到公网。
2. 在插件选项中填写从 NovaDesk 容器可访问的 Camofox API 地址。可复用现有隧道或 HTTPS 服务，插件不会读取自动续期程序的配置。还需要让 Camofox 虚拟机的 `127.0.0.1:38476` 转发到 NovaDesk 容器的同一端口，供远端浏览器领取登录链接。两个方向需要分别可达。
3. 在 NovaDesk 原生渠道卡片点登录，保留原流程等待授权。需要远端浏览器时，复制完整链接到「远端登录」并点打开。Camofox 领取两分钟内有效的一次性票据后自动跳转。通过 VNC 核对渠道并手动登录，再回 NovaDesk 检查授权结果。留空只打开插件页面。远端浏览器可以看到登录内容并保留会话。插件不拦截原生浏览器，不操作 VNC，不接管自动续期。
4. 回到插件点「仅关闭标签页」可继续使用服务。「关闭并停服务」还会停止插件 HTTP 服务，需重新启用插件恢复。两者都保留外部隧道和 Camofox 进程。API 超时或未返回有效 tabId 时，请通过 VNC 检查并关闭残留标签。

如尚无转发，可从 NovaDesk 所在网络命名空间执行 `ssh -N -o ExitOnForwardFailure=yes -R 127.0.0.1:38476:127.0.0.1:38476 -L 127.0.0.1:9377:127.0.0.1:9377 user@host`。示例假设远端浏览器与 SSH 服务共享网络命名空间，API 监听 9377。若供应商使用本地 OAuth 回调，需另行转发回调端口。

## 本地登录页

从 0.1.6 起，粘贴 `http://127.0.0.1:51632/login?state=...` 或对应的 localhost 地址后，远端浏览器自动进入 `http://127.0.0.1:38476/p/51632/login?state=...`。插件在 NovaDesk 容器内访问 127.0.0.1:51632。现有 38476 隧道可复用，无需单独转发此登录页端口。路径、查询参数和片段保留。无需手动拼接反代地址。

反代只允许已领取票据的浏览器访问本次指定的端口，最长 15 分钟，调用关闭标签页接口、停服或宿主切换后失效。浏览器须允许 Cookie。支持 GET、HEAD、同源 POST、同端口重定向和 HTTPS 跳转。根路径表单和资源依赖同源 Referer。反代页面与插件共用浏览器来源，请勿在共享环境中使用。渠道设置的 Cookie 仅在插件内存中短暂保留，浏览器只收到反代会话标识。依赖 JavaScript 直接读取渠道 Cookie 的页面可能无法工作。

反代不改写第三方 HTTPS 门户的 redirect_uri，也不拦截浏览器直接访问其他端口的绝对链接。独立 OAuth 回调端口仍可能需要额外转发。需要手动粘贴授权码的渠道按原流程操作。

## 启停和端口冲突

日常登录结束请用 **仅关闭标签页**（`POST /close`），下次直接打开即可。`POST /stop` 会主动停服，此后需在 NovaDesk 中关闭再启用插件。停服不会触发自动重启。

从 0.1.5 起，`server()` 启动后台监听任务后立即返回。同一进程每个端口只有一个任务。遇到 `EADDRINUSE` 时，其他宿主持续退避重试，间隔从约 80 毫秒增加到约 1 秒。不会终止占用者或改用其他端口。原宿主被回收后，只要还有运行该版本的宿主存活，就会尝试接管。所有宿主都退出后需要重新启用插件。加载成功不代表端口已就绪，可用 `HEAD /health` 检查 204 和 `X-NovaDesk-Page-Service: novadesk-camofox-login/1:38476`（端口按配置调整）。

同一组宿主应使用相同配置、系统用户及可写的共享临时目录。`/stop` 会在该目录的 `novadesk-camofox-login-<用户标识>` 子目录中原子更新按端口区分的停服标记，使所有旧任务退出。标记只含随机值，不保存密钥、授权链接或浏览器数据。临时目录隔离时，停服信号无法跨宿主同步。升级前请先停止旧版服务。

切换宿主后，令牌、未领取的票据和标签页记录不会继承。请刷新页面并按需重新打开链接，已有标签页请通过 VNC 手动检查。插件不会在接管时自动新建标签页。

## 脚本调用

在 NovaDesk 所在的可信容器内运行以下 Node.js 示例。每次调用先获取当前令牌，无需手工复制，也不要写入日志。网页按钮会自动带上令牌。

```js
async function loginAction(action, link = '') {
  const origin = 'http://127.0.0.1:38476'
  if (!['open', 'close', 'stop'].includes(action)) throw Error('未知操作')
  const page = await fetch(origin + '/', {redirect: 'error'})
  const token = (await page.text()).match(/data-token="([^"]+)"/)?.[1]
  if (!page.ok || !token) throw Error('未获取到页面令牌，请检查插件是否启用')
  const response = await fetch(origin + '/' + action, {
    method: 'POST', redirect: 'error',
    headers: {Origin: origin, 'X-NovaDesk-Camofox-Token': token},
    body: link
  })
  const message = await response.text()
  if (!response.ok) throw Error(response.status + ' ' + message)
  return message
}

// 打开后用 VNC 登录。完成后单独调用 await loginAction('close')。
console.log(await loginAction('open', 'http://127.0.0.1:51632/login'))
```

## 接口

插件选项 port 默认 38476，api 默认 http://127.0.0.1:9377，可改 HTTPS 服务根地址，userId 默认 novadesk。可通过 NovaDesk 进程环境 NOVADESK_CAMOFOX_KEY 提供 Bearer 密钥。

- GET /mount 返回 url、port、open。外部脚本可读取 url 并自行 POST /tabs，此时由脚本负责删标签。
- POST /open 接收纯文本 HTTPS 链接、主机严格为 `127.0.0.1` 或 `localhost` 的 HTTP 链接，或空正文。链接不能带用户名或密码。POST /close 仅关闭标签页，POST /stop 关闭并停服。
- 插件管理接口的 POST 须携带 `X-NovaDesk-Camofox-Token`，值来自 GET / 返回的 HTML 中的 `data-token`，每次启动更新。HTML 不开放跨域读取。本地脚本还须发送严格匹配的 Origin，如 http://127.0.0.1:38476。NovaDesk 沙箱的字面量 `Origin: null` 仅在令牌正确时通过。反代表单另用 HttpOnly 会话 Cookie 和严格匹配的回环 Origin 校验，不向渠道传递插件令牌。
- 同机进程可以自行设置请求头，因此只在可信环境运行，勿向公网或共享主机暴露转发端口。

Node 20+ 运行 `npm test`。浏览器测试运行 `npm ci`、`npx playwright install chromium webkit`、`npm run test:browser`，使用模拟 API 和转发服务。
