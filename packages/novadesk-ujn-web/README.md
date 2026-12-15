# <img src="docs/logo.svg" width="28" height="28" align="top" alt="" /> novadesk-ujn-web

[English](README.en.md)

![NovaDesk Plugin](https://img.shields.io/badge/NovaDesk-Plugin-1E5AA8)
![Node](https://img.shields.io/badge/node-%3E%3D22-0C7A43)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![License](https://img.shields.io/badge/license-MIT-blue)

## 这是什么

把济南大学的校园模型（ChatUJN：DeepSeek / GLM / Qwen）经学校 WebVPN 接入 [NovaDesk](https://github.com/yetone/novadesk) 的提供方插件。

- **非官方**：与济南大学、NovaDesk 官方均无关联。
- **仅文本**：校园模型只支持文本输入，不支持图片。
- **手动登录**：插件打开校园门户应用列表，你在自己的 Chrome 里照常完成统一身份认证并点开 ChatUJN，再把一条请求的 URL、`Cookie` 请求头与令牌填进三个输入框。插件不做浏览器自动化、不保存校园密码、不启动任何本地服务。
- **默认中文**：登录指引、报错与账号卡片默认显示中文；NovaDesk 的语言设置为英文时显示英文。

## 安装

```bash
# 开发期：从 GitHub 仓库安装
novadesk plugin add github:userzbb/novadesk-ujn-web

# npm 发布后
novadesk plugin add novadesk-ujn-web

# 从本地目录安装（仓库根 = 插件根）
novadesk plugin add ./
```

## 登录（三个输入框，各粘一样）

在 NovaDesk 的 **Providers → UJN Web** 里选「用 Chrome 登录校园账号」，插件会打开校园门户的应用列表页。登录后**从一条发往 `…/api/…` 的请求**里取三样——它的 **Request URL**、**Cookie:** 冒号后面的整段值、以及（如果有）**Authorization: Bearer** 后面的那串。

1. 插件刚打开的页面是校园门户的应用列表（`http://one.ujn.edu.cn/up/view?m=up#act=up/appstore/applist`，经 WebVPN 的固定地址）。在那里照常完成统一身份认证（含验证码 / 二次验证），然后在列表里**点 ChatUJN（校园对话应用）**打开它，停在它的聊天页面。
2. 在这个页面按 **F12**（macOS 按 **⌥⌘I**）→ **Network（网络）** → 筛选 **Fetch/XHR** → **刷新页面**（列表里没有 `/api/` 请求时，先在页面里发一条消息再刷新）。
3. 点一条 URL 以 `https://webvpn.ujn.edu.cn/https/…/api/` 开头的请求（例如 `…/api/models`、`…/api/chat/completions`）→ **Headers（标头）** → **Request Headers（请求标头）**。
4. 三个输入框各粘一样，**顺序随意**：

| 输入框 | 粘什么 |
|---|---|
| ① Request URL | 这条请求的 URL（Headers 最上方的 **Request URL**，或右键该请求 → Copy → Copy URL）。同一账号重新登录时可留空：地址对所有人固定，插件沿用本机记住的那份 |
| ② Cookie | `Cookie:` 这一行**冒号后面的整段值**（一整行 `name=value; name=value; …`）。不是其中某一个 Cookie，不是 Application › Cookies 面板里的单条值，也不是响应头里的 `Set-Cookie` |
| ③ 令牌 | `Authorization: Bearer` 后面的那串（以 `eyJ` 开头）；Cookie 里已有 `token=` 时留空。同一账号重新登录时也可留空：令牌对每个账号固定不变，插件会沿用本机保存的那份，只更新 Cookie |

每个框的说明里写了同样的内容；填错时框会当场提示（例如 URL 不是校园 WebVPN 的、路径里没有 `/api/`、或少了查询标记）。Cookie 与令牌是密码框，宿主不会把它们写进账号信息。

URL 必须是校园 WebVPN 地址（`https://webvpn.ujn.edu.cn` 开头）、路径里含 `/api/`、并且带一个查询标记（形如 `?vpn-…`）。插件只接受这样的 URL，换别的地址会被拒绝，校园会话不会被发到别处。插件里只内置了固定的门户应用列表入口（`entryURL`）；ChatUJN 的上游（base URL 与查询标记）来自你粘贴的这条 URL。

URL 里没有令牌——它只在下面两处之一。复制的内容必须包含**校园接入会话**，并且**登录令牌**在这两处之一（两处都没有会被拒绝，插件会告诉你）：

| 名称 | 作用 | 样子 |
|---|---|---|
| `wengine_vpn_ticketwebvpn_ujn_edu_cn` | WebVPN 接入会话（在 Cookie 里）；缺了会被跳回登录页 | 一串随机字符 |
| `token` | ChatUJN 登录令牌；缺了会 403 `Not authenticated`。在 **Cookie** 里是 `token=…`，也可能是请求头 **`Authorization: Bearer …`** | 以 `eyJ` 开头的长串 |

令牌不在 Cookie 里时（不少 `/api/` 请求就是这样）：把 `Bearer` 后面那串粘进第 ③ 个框；实在找不到那一行，就在 DevTools → **Application › Cookies** 里找 `token`，把它的值粘进第 ③ 个框。

注意：

- 只复制**校园页面**的请求，不要复制其他网站的 Cookie。
- 复制完**不要在浏览器里退出校园账号**：退出会让这份登录立刻失效。
- 整次登录限时 **10 分钟**；超时或取消后不会留下半成品账号，可以重新发起。

登录成功后会话会用一次真实请求（读取校园模型列表）验证；数据不完整、已失效或无法连接时，插件会说明缺哪一部分、如何重新获取，并且不创建账号。

## 模型

- 模型列表**实时取自校园侧**（`GET /api/models`），不写死在插件里；校园侧上下线或改名后刷新即可看到，无需更新插件。
- 上下文长度来自校园侧返回的 `max_model_len`；校园侧未给出时用插件选项 `contextLimit` 兜底。
- **不支持图片输入**：带图片的请求会被明确拒绝（「该模型不支持图片输入」）。
- 模型 id 原样透传校园侧的值（可能含 `/`，如 `/models/Qwen3.8-Flash-Next`）。**不要给模型 id 加 `[1M]` 之类的后缀**，校园侧会返回 400。

## 插件选项

高级选项写在 NovaDesk 的插件配置里：

```bash
novadesk plugin options novadesk-ujn-web '{"requestTimeoutMs":570000}'
```

| 键 | 类型 | 默认值 | 说明 |
|----|------|--------|------|
| `webvpnOrigin` | string | `https://webvpn.ujn.edu.cn` | 允许粘贴的请求 URL 所属的 WebVPN 源（学校换网关地址时覆盖） |
| `entryURL` | string | `http://one.ujn.edu.cn/up/view?m=up#act=up/appstore/applist` | 登录时自动打开的校园门户应用列表页 |
| `requestTimeoutMs` | number | `570000` | 单次上游请求超时 |
| `contextLimit` | number | `262144` | 上游未给 `max_model_len` 时的上下文长度 |
| `outputLimit` | number | `8192` | 输出上限 |
| `modelCacheMs` | number | `600000` | 模型列表缓存时长 |

未知键会在启动时直接报错。

此外，NovaDesk 的 UJN Web 供应商页面里还有一个布尔开关 `allow-tools`（默认开启，显示在模型列表下方的「插件选项」里）；关闭后，带工具的请求会被插件直接拒绝。命令行：`novadesk plugin options novadesk-ujn-web '{"allow-tools": true}'`。

## 账号卡片

卡片只显示**身份标识**与**状态**：

- 正常
- 需要重新登录
- 限流（校园侧 429）
- 无法连接（校园网络或 WebVPN 不可达）

校园侧不提供配额或用量数据，所以卡片上**没有任何额度或用量数字**。会话是否有效以实际请求结果为准，不靠本地计时推断。

## 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 登录后立刻失效 | 复制的是未登录窗口的请求头 | 重新登录后复制；确认请求来自 `.../api/...` |
| 一直 403 `Not authenticated` | 令牌缺失/被拒 | 确认粘贴内容含 `token=`；必要时用 `{"cookie":…,"token":…}` 显式提供 |
| 302 跳登录 | WebVPN 会话 Cookie 缺失/过期 | 重新登录校园页面后复制 |
| 500 + 登录页 HTML | 应用层会话死 | 同上，重新登录 |
| 400 `Model not found` | 模型已下线/改名 | 刷新模型列表 |
| 400 `System message must be at the beginning.` | Qwen 系模型 + 非首位 system 消息 | 换 deepseek/GLM 模型，或调整客户端 |
| 无法连接 / 500 | 系统代理拦截 `.ujn.edu.cn` | 把 `.ujn.edu.cn` 加入 `NO_PROXY` |

## 安全说明

<details>
<summary>会话数据保存在哪里、插件做什么与不做什么</summary>

- 校园会话（WebVPN Cookie 串 + ChatUJN 登录令牌）**只保存在本机**：`<novadesk 配置目录>/ujn-web/sessions/`（目录 `0700`、文件 `0600`，写入为临时文件 + rename）。
- NovaDesk 账号里**只存一个不透明的本机 id**，它不能用于在校园侧认证；会话凭据不离开本机、不上传任何第三方，除校园 origin 外不向任何主机发请求。
- 不做浏览器自动化、不读取本地浏览器数据或浏览器配置、不要求也不保存校园密码。
- 不启动任何本地服务、不监听任何端口、不派生进程。
- 不调用校园侧登出接口，不修改、轮换或独占会话——**不会使你浏览器里的校园会话失效**。
- 会话内容不写日志、不进错误文案、不经 `console.*` 输出。
- 从 NovaDesk 移除插件后，下次加载时会删除全部会话文件；登出账号后，会话文件不再被使用，并在 30 天内（30 天未使用）被自动清理。

</details>

## 开发

零 npm 依赖，运行时只使用 `node:*` 内置模块，Node ≥ 22。

```bash
npm test            # node --test test/*.test.mjs
npm run check       # node scripts/check-guardrails.mjs
npm pack --dry-run  # 确认 files 白名单闭合
```

仓库不变量与「子系统 → 验证方式」映射见 [AGENTS.md](AGENTS.md)。

## 许可证

[MIT](LICENSE)
