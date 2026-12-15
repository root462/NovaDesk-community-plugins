# Proposal

## Why

插件现有写入、权限保留与文件定位明确限定 Windows，macOS 图形应用环境也未必具有 `novadesk` 命令的 PATH。需要让本机 macOS 安装能够发现项目、编辑规则并在 Finder 中定位文件。

## What Changes

- 增加 macOS NovaDesk 应用包的 CLI 发现，保留自定义路径和 Windows 安装路径。
- 允许本地 APFS/HFS+ 上安全创建与原子保存，保留权限与现有冲突、链接、未知结果保护。
- 增加 Finder 定位，继续使用固定系统程序及参数数组；支持 Cmd+S 的现有行为并更新使用说明。
- 增加 macOS 回归与 CI，区分自动化验证和真实宿主验收。

## Capabilities

### New Capabilities

- `platform-integration`: 操作系统集成，包括宿主程序发现、文件系统写入资格、权限保留与桌面文件定位。

### Modified Capabilities

无。主规格尚未建立；现有 `project-rules-workspace` 仍在进行，本变更补充其平台集成行为，不更改其任务状态。

## Impact

涉及 `src/projects/novadesk-cli.mjs`、文件写入与定位模块、前端操作文案、协议说明、测试和 GitHub Actions。无新增运行时依赖，不修改真实项目文件或 NovaDesk 配置，不扩展 Linux/远程写入支持。
