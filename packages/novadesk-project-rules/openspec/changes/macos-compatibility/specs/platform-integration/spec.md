# Spec Delta

## Purpose

定义项目规则工作台与本机操作系统之间的集成边界，让 Windows 与 macOS 用户能够使用各自的宿主安装、文件系统和桌面文件管理器，同时维持一致的项目边界、写入保护与错误语义。

## ADDED Requirements

### Requirement: 宿主程序发现

系统 SHALL 优先使用用户配置的 NovaDesk 路径，默认支持 Windows 标准安装及 macOS 系统级和用户级应用目录；未命中时回退 PATH，不通过 shell 拼接命令，不修改宿主授权。

#### Scenario: macOS 未配置命令行 PATH
- **WHEN** NovaDesk 安装在标准应用目录而 `novadesk` 不在 PATH
- **THEN** 系统使用应用包中的可执行程序读取已授权项目元数据

#### Scenario: 自定义安装
- **WHEN** 用户显式配置 NovaDesk 可执行文件路径
- **THEN** 系统使用该路径且保留包含空格的路径参数

### Requirement: 本地文件系统安全保存

系统 SHALL 支持 Windows 固定本地 NTFS 和 macOS 本地 APFS/HFS+ 的规则保存与排他创建。macOS 原子保存 SHALL 保留文件所有者、组、权限及 ACL；元数据无法复制或校验时拒绝替换。系统 SHALL 继续保护编码、链接、项目边界、内容版本和未知写入结果，不将网络或未验证文件系统自动开放写入。

#### Scenario: macOS 修改较短内容
- **WHEN** 用户在本地受支持文件系统保存一份带自定义权限的 UTF-8 文件，且新内容短于原内容
- **THEN** 文件准确保存新内容、保留 BOM 和权限、不残留旧内容或临时文件

#### Scenario: 外部变更或不受支持存储
- **WHEN** 文件已被外部修改，或文件系统资格检查失败
- **THEN** 系统拒绝覆盖并保留编辑内容，未验证存储明确只读

### Requirement: 本机文件定位

系统 SHALL 在重新校验现有普通文件及项目边界后，通过 Windows Explorer 或 macOS Finder 请求定位文件。定位 SHALL 使用固定系统程序、独立参数和禁用 shell；成功仅确认进程请求发出。系统 SHALL 保留未保存内容、防止并发点击，不自动重试失败或不确定的定位请求。

#### Scenario: Finder 定位特殊名称
- **WHEN** 用户定位包含空格、中文及 shell 特殊字符的项目内文件
- **THEN** Finder 请求将完整绝对路径作为单独参数，不执行路径中的字符

#### Scenario: 定位目标已消失或逃出项目
- **WHEN** 文件被删除或父目录被替换为项目外链接
- **THEN** 系统拒绝请求且不启动桌面程序

### Requirement: 平台兼容性证据

系统 SHALL 提供 Windows 和 macOS 自动化回归配置及准确使用说明；macOS 用户 SHALL 能用 Cmd+S 保存。文档 SHALL 区分本机自动化证据、Windows 专属检查和真实 NovaDesk/Finder 界面验收。

#### Scenario: macOS 验证
- **WHEN** 在 macOS 执行回归
- **THEN** 保存、创建、浏览器操作和安装检查执行，Windows ACL 专属测试可显式跳过且不得宣称已在本机验证
