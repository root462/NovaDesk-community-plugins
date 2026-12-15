# Tasks

以下是待实施清单，本次规划不执行、不勾选。路径相对于项目根目录。所有新增行为遵循先失败测试、再最小实现、再回归；单项实现若超过约 50 行核心逻辑，应继续拆成小步，不将测试推迟到最后。每组完成本组测试和文档后再进入依赖它的阶段。

## 1. 接入门禁与接口契约

- [x] 1.1 建立 `package.json`、`index.mjs`、`page/index.html`、`page/boot.js`、`tests/fixtures/README.md` 的最小 ESM 包与临时目录测试约定；只建立清单和测试入口，不实现业务或网络接口。依赖：无；风险：低；验证：包入口可导入、测试命令能执行空夹具检查，未创建任何真实项目文件。
- [x] 1.2 在 `contracts/workspace.openapi.yaml` 定义并审核服务启动与鉴权、项目目录、文档图、版本读取、保存、创建、操作结果查询及错误契约；明确 body/响应上限、来源受限、冲突和结果未知状态。依赖：1.1；风险：高；验证：OpenAPI 校验通过，契约覆盖三份规格涉及的服务行为，审核记录写入 `docs/contracts.md`，审核前不得实现对应接口。
- [x] 1.3 在 `index.mjs`、`src/server/lifecycle.mjs` 实现符合清单的可配置 loopback 服务生命周期，不在入口自动查询项目、不终止共享宿主。依赖：1.2；风险：高；验证：`tests/server/lifecycle.test.mjs` 先失败再通过，覆盖重复初始化、端口占用及非页面 CLI 临时端口行为，不连接或终止未知服务。
- [x] 1.4 在 `page/boot.js`、`src/server/bootstrap.mjs`、`src/server/auth.mjs` 实现静态页到服务页的沙盒导航及会话鉴权。依赖：1.3；风险：高；验证：`tests/server/auth.test.mjs`、`tests/ui/boot.test.mjs` 覆盖无令牌拒绝、错误 Host/来源拒绝、合法 opaque-origin 请求、代理相对路径和远程无地址不回退 localhost。
- [x] 1.5 在 `docs/compatibility.md` 记录隔离 NovaDesk 配置下的真实 Windows 窗口验证及兼容基线。依赖：1.4；风险：高；验证：页面能打开服务、继承主题、关闭重开并明确呈现端口失败；只使用隔离配置和临时夹具，不修改用户现用插件或项目；失败则停止后续实施。

## 2. 路径边界与文件读取基础

- [x] 2.1 在 `src/files/path-policy.mjs` 实现项目根、路径分量和实际链接目标校验。依赖：1.5；风险：高；验证：`tests/files/path-policy.test.mjs` 覆盖相似前缀、`..`、绝对路径、大小写规则、软链接、junction 和外部目标，外部文件内容不进入返回值。
- [x] 2.2 在 `src/files/create-policy.mjs` 实现缺失路径现有祖先校验和逐级补目录策略，拒绝模糊盘符、设备路径、ADS、保留名及未经支持的文件系统写入。依赖：2.1；风险：高；验证：`tests/files/create-policy.test.mjs` 覆盖父目录链接变化、项目外目标和 Windows 特殊路径；此步不开放创建接口。
- [x] 2.3 在 `src/files/read-document.mjs` 实现受限读取、文件身份与内容摘要、UTF-8/BOM/换行记录及不支持编码的只读状态。依赖：2.1；风险：中；验证：`tests/files/read-document.test.mjs` 覆盖大小上限、同时间同长度不同内容、不可访问、链接文件及无效编码，无静默转码。
- [x] 2.4 在 `docs/file-safety.md` 记录可写环境、只读原因、路径竞态威胁模型和保存保证边界。依赖：2.2、2.3；风险：中；验证：文档与测试中的平台允许列表一致，不宣称操作系统沙盒、跨进程 CAS 或断电恢复。

## 3. 自动项目目录

- [x] 3.1 在 `src/projects/novadesk-cli.mjs`、`src/projects/sources.mjs` 实现固定参数的会话/Library 只读适配器。依赖：1.5；风险：中；验证：`tests/projects/sources.test.mjs` 使用脱敏 JSON 夹具覆盖字段白名单、超时、未授权、非法结构、截断和单来源失败，不调用授权修改命令、不保存原始会话输出。
- [x] 3.2 在 `src/projects/project-roots.mjs`、`src/projects/parent-scan.mjs` 实现已知根归并和选定父目录扫描。依赖：2.1、3.1；风险：高；验证：`tests/projects/project-roots.test.mjs` 覆盖会话子目录、显式子项目、嵌套仓库、submodule、worktree、`.git` 文件及非 Git 回退，不将磁盘或家目录猜成共同根。
- [x] 3.3 在 `src/projects/catalog.mjs`、`src/projects/store.mjs` 实现增量合并、四类扫描状态、稳定排序、搜索及持久忽略。依赖：3.2；风险：中；验证：`tests/projects/catalog.test.mjs`、`tests/projects/store.test.mjs` 覆盖暂无规则自动纳入、规则优先、时间缺失、失败不清空、刷新不复活忽略项目、损坏状态不被覆盖。
- [x] 3.4 在 `src/server/projects-api.mjs` 按已审核契约接入目录查询与刷新，并在 `docs/project-discovery.md` 说明来源、权限和覆盖限制。依赖：1.2、3.3；风险：中；验证：`tests/integration/project-catalog.test.mjs` 用三个模拟来源确认去重、受限状态和项目不被写入，接口返回与契约一致。

## 4. 规则入口与引用图

- [x] 4.1 在 `src/rules/entry-scan.mjs`、`src/rules/budgets.mjs` 实现三类入口扫描、独立子项目边界、目录排除和资源预算。依赖：2.1、3.2；风险：中；验证：`tests/rules/entry-scan.test.mjs` 覆盖根/子目录入口、普通 Markdown 不纳入、链接不越界、预算中断不误报为空。
- [x] 4.2 在 `src/rules/references.mjs`、`src/rules/resolve-reference.mjs` 实现正文 `@`、Markdown 链接、代码跨度路径识别和可解释解析。依赖：2.1；风险：中；验证：`tests/rules/references.test.mjs` 先覆盖围栏排除、标题锚点、含空格链接、嵌套相对路径、外部 URL、模糊表达式和不执行任何命令，再实现最小解析；依赖固定版本并可本地发布。
- [x] 4.3 在 `src/rules/graph.mjs` 实现唯一文档节点、位置化引用边、循环检测、共享引用、缺失和未读取状态。依赖：2.3、4.1、4.2；风险：中；验证：`tests/rules/graph.test.mjs` 覆盖 A/B 循环、共享文档、外部链接、拒绝访问和图预算，重复导航仍指向同一源文件。
- [x] 4.4 在 `src/server/documents-api.mjs` 接入受范围约束的图查询与文档读取，并在 `docs/references.md` 说明关联语义及非 Agent 加载结果。依赖：1.2、4.3；风险：高；验证：`tests/integration/document-graph.test.mjs` 拒绝任意路径读取，证明外部目标未被读取、来源位置可定位、旧代次结果不会替换新图。

## 5. 显式创建与受保护保存

- [x] 5.1 在 `src/files/create-document.mjs` 实现已识别缺失引用和三类入口的排他创建，禁止任意路径创建。依赖：2.2、4.4；风险：高；验证：`tests/files/create-document.test.mjs` 覆盖目标已存在、并发先创建、补建目录确认、父目录链接变化及外部拒绝，已有文件内容保持不变。
- [x] 5.2 在 `src/files/save-document.mjs` 实现内容版本复核、身份复核和每文档串行化；链接/不支持编码或文件系统保持只读。依赖：2.3、4.4；风险：高；验证：`tests/files/save-document.test.mjs` 先失败再通过，覆盖外部同大小同时间修改、删除/替换、重复保存、越界请求及不允许强制覆盖。
- [x] 5.3 在 `src/files/atomic-write.mjs` 实现目标平台验证过的临时文件写入、原子替换、回读和安全失败清理。依赖：5.2；风险：高；验证：`tests/files/atomic-write.test.mjs` 注入写入、替换及权限错误，验证不退化为截断原文件，保留 UTF-8 BOM/换行与必要权限；Windows 真实文件系统未通过则不开放保存。
- [x] 5.4 在 `src/server/operations.mjs`、`src/server/documents-api.mjs` 接入创建/保存及操作终态确认，更新 `docs/file-safety.md`。依赖：1.2、5.1、5.3；风险：高；验证：`tests/integration/document-writes.test.mjs` 覆盖请求中断后仍在执行、旧内容回读不能判失败、后端重启记录丢失、重复提交、冲突与写后不一致，不在原操作可能继续执行时重试，不伪报已保存。

## 6. 克制的三栏单文件界面

- [x] 6.1 在 `page/workspace.html`、`page/styles.css`、`page/projects.js`、`page/rules.js` 实现紧凑三栏、独立滚动、项目搜索/状态和引用树，低频配置进入菜单。依赖：3.4、4.4；风险：中；验证：`tests/ui/navigation.test.mjs` 覆盖有规则优先、暂无规则空态、缺失/外部状态、编辑期间刷新不重排，页面没有统计卡、多文件页签或完整项目树。
- [x] 6.2 在 `page/editor-state.js`、`page/editor.js` 实现单编辑会话与统一未保存保护。依赖：6.1；风险：高；验证：`tests/ui/editor-state.test.mjs` 覆盖保存/放弃/取消、保存及结果未知期间锁定输入、保存失败留在原文件、冲突保留内容、迟到响应丢弃、忽略当前项目保护及无隐藏多文件草稿。
- [x] 6.3 在 `page/preview.js`、`page/changes.js` 实现按需预览和磁盘差异，固定并本地发布解析/净化依赖。依赖：6.2；风险：高；验证：`tests/ui/preview.test.mjs`、`tests/ui/changes.test.mjs` 覆盖脚本、原始 HTML、事件属性、危险 URL、远程图片和外部磁盘变化，预览不发出网络/文件操作，差异不自动保存。
- [x] 6.4 在 `page/create.js`、`page/editor.js` 接入新建入口、按引用创建和保存结果确认，在 `README.md` 说明使用方式、权限、格式限制与强退不恢复草稿。依赖：5.4、6.3；风险：中；验证：`tests/ui/edit-flow.test.mjs` 覆盖三类新建入口、创建前路径/目录展示、已有文件打开、未知保存结果禁止盲重试，以及用户说明与实际按钮一致。

## 7. 集成验收与交付门禁

- [x] 7.1 在 `tests/e2e/workspace.test.mjs` 完成从模拟来源自动纳入项目、打开三类入口、沿引用编辑、新建缺失文档、冲突和取消导航的端到端流程。依赖：6.4；风险：高；验证：全部单元、接口和端到端测试通过；测试夹具外无项目文件改动，断言首版不出现重命名/移动/删除/同步入口。
- [ ] 7.2 更新 `docs/compatibility.md`、`docs/acceptance.md`，在隔离的真实 Windows NovaDesk 窗口验证缩放、主题、键盘操作、CSP/Console、关闭重开及安全写入，再执行包内容检查。依赖：7.1；风险：高；验证：记录实际宿主版本、通过的场景和未支持平台，发布包不含令牌、用户路径记录、会话数据、测试项目或调试日志；不将尚未验证的平台标为支持。

## 8. 已确认的目录导航优化（2026-11-27）

- [x] 8.1 更新并审核可选扫描原因契约，先测试再实现目录模型、默认入口选择与关联模型。
- [x] 8.2 实现实际目录树、自动打开入口、页脚扫描说明及按需关联导航，保持未保存与迟到响应保护。
- [x] 8.3 先测试再实现扫描原因与 Unity 生成目录排除，普通项目同名目录保留。
- [x] 8.4 完成新增及现有浏览器回归、全量覆盖率和契约/规格校验，更新说明及 0.1.2 安装目录；不将原生 Console 未验收标为通过。

## 9. 已确认的根入口收窄与资源管理器操作（2026-11-27）

- [x] 9.1 记录并审核资源管理器契约及根入口范围；先测试再忽略代码跨度中的裸文件名，保留明确引用。
- [x] 9.2 先建立性能基线与失败测试，再实现固定三入口检查和刷新内重复目录归根复用；更新旧的递归扫描测试。
- [x] 9.3 实现受鉴权、文档标识限定的 Explorer 调度与当前文件按钮，覆盖路径复验、失败、重复点击和未保存内容保护。
- [x] 9.4 完整回归、性能复测、契约和规格校验，更新用户说明及 0.1.3 安装目录；不把模拟进程或浏览器验证冒充原生窗口验收。

## 10. 共享宿主替换后的会话恢复修复（2026-11-27）

- [x] 10.1 复现旧令牌在 opaque iframe 中的 CORS 失败，先测试后修正来源校验、API CORS 与令牌校验顺序；非法来源和 bootstrap 保持不开放 CORS。
- [x] 10.2 分类连接/会话及正文读取错误，增加显式重新连接、未保存放弃确认和创建确认后的复验，保持写入待确认锁与不重试语义。
- [x] 10.3 完成重复切换及宿主替换、未保存/创建/未知写入回归、完整验证及独立审查，更新文档和 0.1.4 安装目录；不操作真实应用或冒充原生验收。

## Workflow follow-up

- 规格、设计和任务清单获用户审阅后，退出探索模式，从本清单进入实施；本轮不得以规划完成代替实现完成。
- 后续如需初始化 Git 或建立 worktree，先确认仓库状态并取得相应授权，不自行创建分支或提交。
- 实施和验收完成后再请求归档本变更；当前不归档、不勾选待实施任务。
