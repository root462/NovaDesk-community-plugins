## Purpose

将已有项目中的受支持规则入口及其明确引用的 Markdown 组织为可导航的关联关系，使用户能够追踪规则的组成、定位缺失文档与循环引用，同时严格区分文件关联和 Agent 实际加载行为，避免自动读取项目外内容。

## ADDED Requirements

### Requirement: 发现三类规则入口

系统 SHALL 只直接检查项目根目录的 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md` 作为入口，不遍历无关目录。根入口全部不存在时 SHALL 结束扫描并返回完整空结果；存在时 SHALL 仅追踪其明确 Markdown 引用，保持各入口独立。未被引用的子目录入口、普通 Markdown 和其他工具格式不纳入规则导航。

#### Scenario: 同项目存在多个入口
- **WHEN** 项目同时存在三个根入口及 `src/AGENTS.md`
- **THEN** 规则导航显示三个根入口；只有 `src/AGENTS.md` 被入口引用链明确引用时才作为关联文档纳入，不合并内容、不自动同步

#### Scenario: 普通文档未被引用
- **WHEN** 项目存在未被受支持入口或其引用链引用的 `docs/notes.md` 和其他工具规则
- **THEN** 这些文件不因存在于项目中就进入规则导航，界面不提供手动关联它们的操作

### Requirement: 明确引用识别

系统 SHALL 识别正文中的 `@` 文件引用、Markdown 文件链接和反引号代码跨度中带目录信息的明确 Markdown 路径；递归对引用到的 Markdown 应用相同识别。反引号中的裸文件名（例如 brief.md、state.md）、代码围栏中的示例、无路径的自然语言、目录引用和非 Markdown 文件 SHALL 不成为可递归读取的文档边。不得按文件名全局屏蔽明确链接的模板或规范文档。

#### Scenario: 三种支持的写法
- **WHEN** 入口正文包含 `@docs/style.md`、`[测试规范](docs/testing.md)` 和“阅读 `docs/review.md`”
- **THEN** 系统分别建立指向三个 Markdown 的关联，并保留引用所在文件和位置以便定位

#### Scenario: 不推断自然语言或代码示例
- **WHEN** 文档仅写“遵循团队规范”，或只在代码围栏的示例中写出一个 Markdown 路径
- **THEN** 系统不根据这些内容自动建立引用关系

### Requirement: 可解释的路径解析

系统 SHALL 默认以引用所在文件的目录解析相对路径，将 Markdown 链接的标题锚点与文件路径分离，并按真实文件身份关联目标。无法明确解析的表达式 SHALL 显示不可解析状态，不猜测项目根、展开通配符或执行命令。

#### Scenario: 嵌套文档继续引用
- **WHEN** `docs/style.md` 引用 `checks/review.md`
- **THEN** 目标为 `docs/checks/review.md`，而不是项目根目录下的 `checks/review.md`

#### Scenario: 链接包含标题锚点
- **WHEN** 入口引用 `[测试](docs/testing.md#unit-tests)`
- **THEN** 系统关联 `docs/testing.md`，不把 `#unit-tests` 当成文件名的一部分

### Requirement: 项目内读取边界

系统 SHALL 在扫描、读取及预览前检查目标与真实项目根的路径分量关系，并检查实际链接目标。项目外路径、指向项目外的软链接或 junction，以及远程链接 SHALL 仅显示引用信息和未读取状态，不获取目标内容或递归其引用。

#### Scenario: 相似路径前缀不是项目内
- **WHEN** 项目根为 `C:/work/app`，引用目标为 `C:/work/application/secret.md`
- **THEN** 系统将目标标记为项目外未读取，不因字符串前缀相似而读取

#### Scenario: 目录链接指向项目外
- **WHEN** 字面位于项目内的引用经过软链接或 junction 指向项目外
- **THEN** 系统不读取目标，显示外部引用状态，也不通过扫描该链接发现外部入口

#### Scenario: 远程 Markdown 链接
- **WHEN** 文档包含指向远程 Markdown 的链接
- **THEN** 系统只呈现链接与未读取状态，不发起网络请求或在预览中自动加载远程资源

### Requirement: 引用状态与循环保护

系统 SHALL 区分可访问、缺失、外部未读取、不可解析、不可访问及循环引用。循环处 SHALL 停止递归；扫描或引用展开达到限制时 SHALL 在导航页脚显示按需展开的未完成状态和可用原因，不在文件列表中插入大段笼统警告，也不将其误报为缺失。不同引用关系指向同一目标时，目录导航 SHALL 只展示一个文档节点，不复制源文件或创建不同编辑副本。

#### Scenario: 缺失的项目内文档
- **WHEN** 一个可解析的项目内 Markdown 目标不存在
- **THEN** 系统显示引用来源、目标路径及缺失状态，允许转入受保护的创建流程

#### Scenario: 循环与共享引用
- **WHEN** A 引用 B、B 引用 A，且另一个入口也引用 B
- **THEN** 系统在回到 A 时标记循环并停止该分支，其他分支仍可导航到同一个 B 源文件

### Requirement: 不冒充 Agent 加载结果

系统 SHALL 将引用树描述为文件关联，不宣称被引用文档已由 Agent 加载，不以相对路径关联规则推断各工具实际导入、继承或生效顺序。

#### Scenario: 反引号路径被识别
- **WHEN** 规则正文中的反引号路径被纳入关联树
- **THEN** 界面显示其文档关联及访问状态，不显示“已加载”或“已生效”等未经验证的结论
