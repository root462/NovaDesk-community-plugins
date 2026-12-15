# novadesk-pollination 项目规范

版本：0.2.0
日期：2026-12-08

## 语言与表达

- 用户用中文交流。
- 表达要写完整的主谓宾，不用比喻，不缩写词汇。错误配置就写"错误配置"，不写"错配"。

## 文件与目录

- 临时脚本、中间产物、一次性日志放在 `.tmp-run/<会话id>/`，不要放在项目根目录。
- 源代码、测试、文档放在项目根目录与 `docs/`（仓库已重组为根目录布局，不再有 `packages/` 子目录）。
- 所有文档在开头写版本号和日期，修改时递增版本号。

## 包管理器

- 项目依赖管理使用 pnpm，不使用 npm install。
- npm 注册表的账户操作（`npm publish`、`npm trust`、`npm whoami`、`npm login`）必须用 npm CLI 执行，pnpm 没有 `trust` 子命令；`pnpm trust` 会被转发到操作系统的 p11-kit trust 证书工具，报 `p11-kit: ... is not a valid command`。
- 测试用 `bun test`。

## 开发流程

1. 先读 `docs/003-architecture.md` 了解接口契约，不要自行修改其他模块的导出签名。
2. 网络资料优先用网络搜索和官方文档；查不到就写"未确认"，不要猜测。
3. 实现逻辑要能通过测试验证，不要用手写结果代替代码。
4. 每个模块写完立即补测试，用 `bun test` 跑通。
5. 新功能加入后要跑一遍全量测试。

## 编码约定

- 运行时代码用 `.mjs`，ESM 语法。
- 只用 `node:` 内置模块和全局 `fetch`，不引入第三方运行时依赖。
- 密钥只能放在 `Authorization` 请求头里，不能拼进 URL 查询参数，不能写进日志或错误消息。
- 所有对外部 URL 的请求都要校验目标主机，只允许 `gen.pollinations.ai` 与 `enter.pollinations.ai`。
- 错误处理要区分"凭据过期需要重新登录"（`signIn:"expired"`）和"临时故障保留凭据"（`signIn:"kept"`）。

## 子智能体协作

- 每个子智能体只写自己负责的文件，不修改别人的文件。
- 发现接口契约有问题时，先报告给集成者，由集成者统一修改 `docs/003-architecture.md`。
- 写完立即运行自己模块的测试，把结果写进交付消息。

## 发布

- npm 包名：`@sterra-mind/novadesk-pollinations`，GitHub 仓库：`sterraMind/novadesk-pollinations`。
- GitHub 推送使用 SSH 别名 `github.com-sterra`（普通 github.com 被本机代理劫持连不上），`git remote` 已配置好。
- npm 发布通过 GitHub Actions 工作流 `.github/workflows/publish.yml`，用可信发布（OIDC）或 `NPM_TOKEN` secret。
- 注册可信发布（在用户本机执行，需要以 sterra-mind 身份登录 npm 并完成一次 2FA）：

  ```
  npm trust github @sterra-mind/novadesk-pollinations --file publish.yml --repository sterraMind/novadesk-pollinations --allow-publish
  ```

- `npm trust github` 的参数含义：`--file` 填仓库 `.github` 文件夹里的工作流文件名（必须以 `.yml` 或 `.yaml` 结尾）；`--repository` 填 `所有者/仓库名`；`--allow-publish` 允许该工作流直接发布（不勾选时新配置默认只允许 `npm stage publish`）。
- 不要在命令前面重复写 `npm trust`：`npm trust npm trust github ...` 会让 npm 把 `npm` 当成子命令，报 `Unknown subcommand: npm`。
