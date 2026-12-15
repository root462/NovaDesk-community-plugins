# novadesk-vetta (Official)

Vetta 官方维护的 NovaDesk 插件，为 [Vetta Desktop](https://github.com/openvetta/open-vetta) 提供 NovaDesk Agent 集成，随 Vetta 版本同步更新。在 NovaDesk 的 Agents 页打开 Vetta，NovaDesk 的模型就会出现在 Vetta 里，关掉即移除；同时通过 Library 向 Vetta 分发全局指令、MCP 服务器和 Skills。

## 功能

- 使用 Vetta 官方图标，并内嵌在插件中；显示图标不依赖网络。
- 将 NovaDesk Library 的全局指令写入 Vetta 的 `AGENTS.md`。
- 将 MCP 服务器和 Skills 分发到 Vetta 的默认 Agent 目录。
- 在 Agents 页开关 Vetta 时，把 NovaDesk 的模型（含路由组）写进 Vetta 的模型配置，关掉即原样还原。
- 为 Vetta 注册专属识别标记，供 NovaDesk 区分来自 Vetta 的请求。
- 沿用 NovaDesk 的资源分配、冲突处理和撤回机制。

NovaDesk 是 Vetta 使用 NovaDesk 模型的唯一入口：Vetta 设置里的 NovaDesk 一行只展示是否已接入，不再提供开关。

## 安装

在 NovaDesk 的插件发现页搜索 **novadesk-vetta** 并安装，然后到 Agents 页打开 Vetta。源码本地安装可使用：

```sh
pnpm install --frozen-lockfile
pnpm build
novadesk plugin add .
```

## 配置

在 NovaDesk 的 Library 页面选择 Vetta 作为资源接收方：

| Library 资源 | Vetta 路径                 |
| ------------ | -------------------------- |
| 全局指令     | `~/.vetta/agent/AGENTS.md` |
| MCP 服务器   | `~/.vetta/agent/mcp.json`  |
| Skills       | `~/.vetta/agent/skills/`   |

MCP 使用 `mcpServers` 配置格式。资源由 NovaDesk Library 管理；通过 NovaDesk 撤回分配后，插件不再向 Vetta 提供对应资源。

### 模型接入

在 NovaDesk 的 Agents 页打开 Vetta 后，插件会在 `~/.vetta/agent/models.json` 中写入整条 `providers.novadesk`（标记为 `source: "novadesk"`），包含本机网关地址、Vetta 专属密钥和 NovaDesk 提供的全部模型；NovaDesk 的模型列表变化时会自动更新。关掉 Vetta 时，NovaDesk 把这一条还原成打开前的样子。

请求按 Vetta 专属密钥归到 Vetta 名下，并附带 `User-Agent: Vetta`。在 Vetta 的模型选择器里选择 NovaDesk 的模型即可使用，无需重启 Vetta。

## 兼容性

需要 Vetta 0.6.27 及以上版本。Vetta 从这个版本起认得 NovaDesk 写入的模型配置，并把 NovaDesk 作为唯一入口：之前在 Vetta 设置里启用的 NovaDesk 会在升级后首次启动时移除，并弹窗提示改在 NovaDesk 中接入。更早的 Vetta 会把这条配置里的密钥挪走，NovaDesk 会因此认为连接已被改动。

插件使用 Vetta 默认目录 `~/.vetta/agent`。旧目录和自定义目录需要由用户自行迁移或管理。NovaDesk 插件加载和 Vetta Library 资源分发已在 Windows 上验证，Agents 页开关与模型接入已在 macOS 上验证；Linux 和其他 Vetta 启动配置尚未验证。

## 发布

由 GitHub Actions 发布到 npm（`.github/workflows/publish.yml`），走 npm 的 trusted publishing，不存 token，并附带 provenance，可在 npm 页面核对包来自本仓库的哪次提交。

1. 改 `package.json` 的 `version`，运行 `pnpm build` 并把 `dist/` 一起提交（NovaDesk 从 GitHub 发现插件时读的是仓库里的 `dist/`）。
2. 打与版本号一致的 tag 并推送，例如 `git tag v0.2.1 && git push origin main v0.2.1`。

首次启用需要包的 npm 维护者执行一次：

```sh
npm trust github novadesk-vetta --file publish.yml --repo openvetta/novadesk-vetta --allow-publish
```

## 鸣谢

本插件基于 [wshiqyuan](https://github.com/wshiqyuan) 的 [novadesk-agent-vetta](https://github.com/wshiqyuan/novadesk-agent-vetta) 发展而来，并保留了其完整提交历史。Vetta 的 Agent 身份、Library 资源分发（全局指令、MCP、Skills）以及最初的 NovaDesk 接入都出自他的工作，感谢他为 Vetta 社区做的贡献。为了跟上 Vetta 的发版节奏，现由 Vetta 团队在这里维护，也欢迎他继续一起参与。

## 许可证

本项目采用 [MIT License](LICENSE)，版权归原作者 wshiqyuan 与 openvetta 共同所有。Vetta 图标取自 Vetta Desktop 仓库的 `apps/desktop/src/renderer/public/icon.png`，来源代码版本为 [`9c67e2e`](https://github.com/openvetta/open-vetta/tree/9c67e2e130c263135058415063c04584f71941fd)，遵循其 MIT 许可证。
