# NovaDesk 调试规范

本项目调试 NovaDesk 或 P21 插件时，优先使用本机 `novadesk` CLI，并在涉及
NovaDesk 配置时使用 `novadesk-setup` 技能。

## 命令入口

- 默认 CLI：`E:\novadesk-windows-amd64.exe`
- NovaDesk 官方中文文档：<https://usenovadesk.ai/docs/zh/start>。命令或配置含义不清时，
  先看一级导航，再按任务进入供应商、Agent、路由组、命令行、插件开发等对应子页；
  本地 `novadesk --help` 和实际状态优先。
- 开始前确认版本：`novadesk --version`
- 不确定参数时先查帮助：`novadesk <command> --help`
- 所有命令使用 PowerShell 7（`pwsh`）执行。

## 文档说明与更新路由

本文件只定义执行约束和文档路由，不重复产品、架构和状态细节。

### 主文档

- `README.md`：中文项目入口，保留定位、当前状态、快速开始、安装和文档入口。
- `docs/README.md`：文档索引，说明各文档职责和推荐阅读顺序。
- `docs/01-项目定位与范围.md`：产品目标、用户场景、当前范围、明确排除项和产品原则。
- `docs/02-架构与执行说明.md`：目录、启动链路、API、认证、数据权威、写入流程和验证顺序。
- `docs/03-状态与迭代计划.md`：当前状态、已验证内容、已知限制和经 Ivy 确认的迭代计划。
- `GLOSSARY.md`：统一领域术语；不要在其它文档另造同义概念。

### 专项与历史文档

- `docs/design-spec.md`：初始详细设计与历史边界，不作为当前状态的首选来源。
- `docs/experience-upgrade-plan.md`：体验升级的详细方案与实施证据。
- `docs/implementation.md`：实现决策和验证记录。
- `docs/discovery.md`：早期能力调查、限制和上游事实。
- `docs/adr/`：已接受的长期决策；历史理由不得直接改写，方向变化新增 ADR。
- `output/*.md`：专项调研和隔离实验报告，原始证据可放在同名子目录；
  它们不替代主文档状态，不代表方案已接受或已在真实页面验收。

### 更新路由

| 改动类型 | 必须更新或检查 |
| --- | --- |
| 产品定位、用户场景、范围或排除项变化 | 根 `README.md`、`docs/01-项目定位与范围.md`、`docs/03-状态与迭代计划.md` |
| 目录、启动、API、认证、数据模型或写入流程变化 | `docs/02-架构与执行说明.md`；已实现时同步 `docs/implementation.md` |
| 功能状态、验证结果、已知限制变化 | 根 `README.md` 状态表、`docs/03-状态与迭代计划.md` |
| 需要新增未来迭代计划 | 必须先由 Ivy 明确目标、优先级和验收标准；确认后才写入 `docs/03-状态与迭代计划.md`，禁止自动生成 |
| 形成长期产品或架构决策 | 新增 `docs/adr/` 记录，并更新 `docs/README.md` 索引 |
| 新增、改名、移动或废弃项目文档 | 更新 `docs/README.md` 和本文件的文档路由 |
| 完成功能、修复或发布真实页面验收 | 先以代码和测试为证据，再同步相关主文档；真实页面结论必须写明日期、环境和结果 |

### 口径规则

- “已实现”“隔离验证”“真实页面验证”“已规划”必须分别表述，不能互相替代。
- 根 `README.md` 和 `docs/03-状态与迭代计划.md` 不得把隔离验证写成真实 NovaDesk 页面验收。
- 迭代计划不根据代码状态、缺口或风险自动推断；只记录 Ivy 明确确认的内容。
- 文档冲突时，以当前代码、测试结果和已接受 ADR 为依据，只修正状态文档，不擅自改写历史决策。

## 调试流程

1. 先读真实状态，再决定是否修改。常用命令：

   ```powershell
   novadesk ls
   novadesk agents
   novadesk library
   novadesk plugin list
   novadesk healthcheck
   ```

   调试写入只能使用临时配置目录或测试替身，禁止对真实 `library.json`
   执行验证性写入。

2. 涉及模型、供应商、账号、路由组、网关、MCP、指令或技能配置时，使用
   `novadesk-setup` 技能将需求转换为 CLI 操作，不直接编辑 NovaDesk 的
   `providers.json`、`library.json` 等配置文件。
   唯一例外是 P21 插件的“加入项目”功能：只能通过 `lib/native-projects.mjs`
   的受控写入器修改原生项目的 `skills` 映射，并必须备份、原子写入、调用
   `novadesk library sync` 和复核；禁止其它直接编辑。

3. 每次修改后，用对应的读取命令复查实际结果；不要只凭命令无报错就认定完成。

4. 删除、替换、切换账号、导入登录态或其它不可逆操作，执行前必须向 Ivy 确认。

5. 涉及 P21 插件本身时，按两层验证：
   - 后端状态和 NovaDesk 数据：用 CLI 或本地 HTTP API 实测。
   - 页面布局、按钮、控制台、网络和权限：用 Codex 内置浏览器；需要真实登录态、
     Cookie、插件或已登录站点时使用 Tabbit。

6. CLI 只用于验证 NovaDesk 的真实状态和操作，不能替代 WebView 页面交互、DOM、
   控制台或插件页面权限测试；也不得以调试为由绕过 NovaDesk 的页面授权边界。

7. 不必要的 GUI 操作不要做。能用 CLI、HTTP API、测试脚本或只读文件检查完成
   的，不操作桌面窗口或浏览器界面。只有必须验证真实渲染、点击流程、控制台、
   登录态或用户可见结果时才使用 GUI；仅为了刷新页面或启动服务时，优先用
   CLI/API，或让 Ivy 手动刷新，不自动操作 GUI。

## Git 提交与推送

- 本项目默认分支为 `main`，远端为 `origin`。代码或文档修改完成并通过验证后，
  默认提交到 `main` 并推送到 `origin`；如果 Ivy 明确要求只提交、不推送，或
  暂缓提交，则遵从最新指令。
- 只暂存本次任务相关文件，不把工作区中原有的无关改动混入提交；需要保留的
  本地改动不擅自还原。
- 提交前至少执行 `git diff --check` 和与改动对应的测试；涉及打包时执行
  `npm pack --dry-run`，确认敏感或生成文件未进入包。
- 提交后执行 `git push origin main`。禁止 force push，禁止改写已经推送的历史，
  禁止使用破坏性命令清理工作区。
- 推送后必须核对本地 `git rev-parse HEAD` 与
  `git ls-remote origin refs/heads/main` 一致，并确认远端提交内容。直接推送失败时，
  保留本地提交，再使用已认证的 `gh` 或 GitHub API 重试，不得删除提交或强推。

## 本地改动与 GitHub 分发

- `origin/main` 是对外分发版本，当前工作区可能包含尚未提交或尚未决定公开的
  本地改动。未提交或未明确决定公开的改动，不自动视为 GitHub 版本。
- 推送前先查看 `git status --short`、`git diff --name-only` 和
  `git diff origin/main --`，逐项确认哪些改动属于 GitHub 版本。只暂存明确的
  文件，禁止用 `git add -A` 把本地专属改动一起带走。
- 本机配置、绝对路径、临时文件和生成文件不得进入 GitHub 提交，包括
  `page/.service-capability-*`、临时 `.tmp` 文件和测试产生的本机证据。
- 本地专属改动如果决定公开，先在干净克隆或隔离安装中验证，再同步 README、
  `docs/02-架构与执行说明.md` 和相关状态文档，最后再提交推送。
- GitHub 版本必须保持可通过 `github:owner/repo` 直接安装；不要依赖本机目录、
  本机 NovaDesk 配置或未提交的本地代码。
