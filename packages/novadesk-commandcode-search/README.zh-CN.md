# CommandCode Search for NovaDesk

[English](README.md)

使用你的 CommandCode 套餐，通过 DeepSeek 为 NovaDesk 提供联网搜索。
插件接入 NovaDesk 原有的 `web_search`，返回回答正文和来源链接。
无需修改 NovaDesk 源码，也无需单独运行 HTTP 桥接服务。

这是独立社区项目，当前为 GitHub 发布候选版本；未经 CommandCode 官方或
novadesk-community 审核，尚未发布 npm 包。

## 环境要求

- Linux，已安装 `/usr/bin/bwrap`，并且系统允许 bubblewrap 用户命名空间。
- Node.js 22 或更新版本。
- 支持 Provider 插件选项及 `searches: true` 的 NovaDesk，实测版本为 0.1.1285。
- 单独通过 npm 安装的官方 `command-code@1.84.0`，暂不支持 pnpm 目录布局。
- 有权使用 DeepSeek 和 CLI 搜索服务的 CommandCode 套餐 API key。

插件不附带官方 CLI，也不提供服务额度。费用和使用限制按你的 CommandCode
账号执行；不承诺精确单次搜索费用。暂不支持 macOS 和 Windows。

## 安装

Debian / Ubuntu 可先安装 bubblewrap：

```sh
sudo apt-get install bubblewrap
```

在专用目录安装官方 CLI：

```sh
mkdir -p "$HOME/.local/share/commandcode-search-cli"
npm install --prefix "$HOME/.local/share/commandcode-search-cli" command-code@1.84.0
```

从 GitHub 安装插件，配置实际 Node 可执行文件和 CLI 入口：

```sh
novadesk plugin add github:wanglz111/novadesk-commandcode-search
novadesk plugin options github:wanglz111/novadesk-commandcode-search "{\"node\":\"$(node -p 'process.execPath')\",\"cli\":\"$HOME/.local/share/commandcode-search-cli/node_modules/command-code/dist/index.mjs\"}"
novadesk plugin login commandcode-search api
```

在 NovaDesk 提示中输入套餐 API key，不要把密钥写进命令、仓库或 issue。
随后在 **Settings → Web search** 中选择
**CommandCode DeepSeek Search / DeepSeek V4.1 Flash Search**。
对应完整搜索器 ID 为：

```text
commandcode-search/deepseek/deepseek-v4.1-flash
```

本地开发时可先克隆本仓库，在仓库目录中用 `"$PWD"` 替换上述两条命令里的
GitHub spec。NovaDesk 直接加载本地目录，请保留该目录。

## 配置和使用边界

| 选项 | 说明 |
| --- | --- |
| `node` | 必填，真实 Node 可执行文件的绝对路径，不要填写版本管理器 shim。 |
| `cli` | 必填，官方 `node_modules/command-code/dist/index.mjs` 的绝对路径。 |
| `stateDir` | 可选，搜索证据保存目录；默认不保留查询和答案。 |

插件通过 NovaDesk 管理独立的 `commandcode-search` 登录记录，不读取其他插件的
认证信息。可以使用同一账号的套餐 key；以后更换 key 时，请重新登录此 Provider。
现有 `commandcode-plan` 聊天模型不受影响。

搜索固定使用 DeepSeek V4.1 Flash，每次最多两次检索、十轮 CLI 对话，限时
105 秒。搜索答案依据结果摘要生成，不下载网页全文。SSE 在完整结果校验通过后
统一返回，不是逐 token 输出。搜索相关性和答案准确性仍取决于上游。

CLI 在隔离目录中运行，看不到用户 HOME 和项目；它仍可联网，并会获得本次调用
所需的账号密钥。该方案用于约束可信官方 CLI，不是恶意代码沙箱。选择 `stateDir`
后会保留查询、答案、来源摘要及用量记录，需要自行管理保留期限。

CLI 的内部接口和输出格式可能变化，请固定 1.84.0，升级前重新验证。
隔离环境无法启动时，请修复 bubblewrap 前提，不要绕过隔离运行。

## 测试与卸载

```sh
npm test
npm pack --dry-run
```

10 项离线测试在 Node 和 NovaDesk 使用的 Bun 下通过；测试不调用付费服务。
两轮独立 NovaDesk 联网测试也通过，最终一次返回 231 字符正文、2 条来源，耗时
11.448 秒，确认 DeepSeek 生成与真实搜索 HTTP 200。

卸载前先在设置中选择另一个可用搜索器，再执行：

```sh
novadesk plugin rm github:wanglz111/novadesk-commandcode-search
```

若以本地目录安装，使用对应目录路径。官方 CLI 专用目录及自行配置的证据目录
可在不再需要时另行删除。

详见[英文完整说明](README.md)、[审计与安全边界](docs/security.md)、
[社区收录与发布流程](docs/publishing.md)。本插件采用 MIT 许可证，官方 CLI
与远程服务保留各自的许可和条款。
