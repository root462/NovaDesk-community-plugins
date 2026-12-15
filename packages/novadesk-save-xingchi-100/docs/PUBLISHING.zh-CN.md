# 发布与通用化边界

仓库：[Moonofweisheng/novadesk-save-xingchi-100](https://github.com/Moonofweisheng/novadesk-save-xingchi-100)。包名 `novadesk-save-xingchi-100`，当前版本 `0.1.0`，MIT 许可证。

## 通用化原则

- 核心代码不包含供应商名称、业务域名、账号、密钥或个人目录。
- 默认关闭，精确匹配完整模型 ID；同一模型名的其他来源不自动启用。
- 计数和客户端原生压缩兼容逻辑由插件处理；普通、压缩和故障转移模型继续由 NovaDesk 路由组管理。
- 第一版只声明 Codex Responses 支持。后续支持其他客户端应增加独立适配和实测记录。
- 星驰配置保存在 `examples/` 和文档中，其他使用者可以选择自己的模型与阈值。

## 从 GitHub 安装

不依赖 npm 发布，NovaDesk 可以直接安装 GitHub 仓库：

```sh
novadesk plugin add github:Moonofweisheng/novadesk-save-xingchi-100
```

在已安装插件的 Options 中配置模型和阈值。插件默认关闭；星驰示例只匹配 `group/xingchi-gpt`。

## 可选 npm 发布

当前没有发布 npm，也没有预留 npm 包名。发布前需确认账号、包名是否可用、版本与许可证，并重新执行：

```sh
npm run check
npm run pack:check
NOVADESK_VERIFY_BINARY=/absolute/path/to/novadesk \
NOVADESK_VERIFY_BUN=/absolute/path/to/bun \
npm run verify:novadesk
npm pack --ignore-scripts
```

核对包内文件白名单，排除状态、运行证据、测试 HOME、日志、凭据和个人路径。当前 `files` 只允许源码、双语 README、许可证、变更记录、示例、验证说明、发布说明及使用本地 fixture 的测试与验证脚本。

当前星驰 Codex Responses 配置已通过同一真实会话连续两次自动压缩，且两次压缩后的第一条及后续普通请求均直接恢复主模型；详见 [验证记录](VERIFICATION.md)。升级/回滚和其他环境仍需独立验收。以下命令会向 npm 公开发布，仅在维护者明确决定发布后执行：

```sh
npm publish --access public --tag next
```

npm 发布成功后，才可使用 `novadesk plugin add npm:novadesk-save-xingchi-100@0.1.0`。

## 在 NovaDesk 中被发现

NovaDesk 官方文档：[Publishing and listing](https://usenovadesk.ai/docs/plugins#publish)。可给 GitHub 仓库添加 `novadesk-plugin` topic；根目录的 `package.json` 和插件入口源码需要提交到默认分支。NovaDesk 的 GitHub 非官方发现列表可能需要等待索引，仓库存在和 topic 设置成功不等于已经观察到收录。

后续也可以向 [novadesk-community/plugins](https://github.com/novadesk-community/plugins) 提交收录申请。那是另一步社区审核；本仓库没有提交收录 PR，也不声明 `community: true`。

## 迁移现有配置

本仓库版本已在受测 macOS 环境替换旧定制插件，并完成两轮真实验收。其他使用者迁移时仍应先备份配置，关闭同一模型上的旧轮次保护插件，再启用新插件并配置 Options。不要让两套插件同时计数或改写同一个请求，也不要覆盖无关插件登记或全局压缩设置。可复制的安装、建组和 Options 步骤见 [README](../README.zh-CN.md#快速安装与配置)。

真实验收应覆盖：接近设定轮次时自动触发压缩、压缩请求进入压缩模型、压缩后第一条及后续普通请求返回主模型，并且其他来源完全不匹配。已观察结果和未完成范围见 [VERIFICATION.md](VERIFICATION.md)。
