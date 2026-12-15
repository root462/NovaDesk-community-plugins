# Design

## Context

见 proposal.md。当前 `writableVolume` 在非 Windows 一律返回 false，ACL 仅使用 PowerShell，reveal 仅接受 Explorer，CLI 默认仅搜索 Windows 安装。编辑器已经支持 metaKey，因此需验证 Cmd+S 而非重写快捷键。主规格为空，原始开发变更仍有一项未完成，本变更独立跟踪。

## Goals / Non-Goals

**Goals:** 以平台分支扩展现有模块，无新增依赖；复用真实文件、API、浏览器测试。

**Non-Goals:** 不迁移 NovaDesk 配置、不发布、不对用户项目做测试写入、不扩展 Linux 或网络存储，不把浏览器回归视为原生 WebView 验收。

## Decisions

- CLI 发现保留显式选项优先，macOS 搜索 `/Applications/NovaDesk.app/Contents/MacOS/novadesk` 与 `~/Applications/NovaDesk.app/Contents/MacOS/novadesk`，然后回退 `novadesk`。测试注入平台、环境及存在检查，避免依赖机器安装。
- macOS 使用原生文件系统类型检查 APFS/HFS+，查询失败保守只读，不缓存 macOS 卷结果。Windows 的 CIM/NTFS 分支保持原样。
- macOS 使用固定 `/bin/cp -p` 将源文件内容及元数据复制到排他创建的同目录临时文件；用数值 uid/gid/mode 和系统 ACL 输出校验，并在替换前复核源元数据。随后截断临时内容再写入新字节、fsync、关闭、执行现有内容版本复核和 rename。单纯 chmod 无法保留扩展 ACL，因此不采用。macOS 临时文件初始权限为 0600；不保留任意扩展元数据的完整语义，但 cp 默认复制扩展属性，另加原生测试。
- Finder 使用 `/usr/bin/open` 的固定 `-R` 和绝对路径参数，继承所有现有安全校验、超时及 spawn 确认语义。Windows Explorer 参数编码不变。界面使用平台中立的文件夹文案。
- CI 使用 Windows/macOS 矩阵，包内容检查改为跨平台 Node；定位测试注入当前支持平台的启动器，不打开桌面窗口。

## Risks / Trade-offs

- [macOS 权限工具或文件系统不可用] → 有限超时、失败拒绝替换；原文件不先清空。
- [复制原内容后新内容更短] → 写入前 truncate，回归验证无尾部残留。
- [同用户文件系统竞态] → 保留现有边界、版本、身份及替换前校验；不承诺消除全部同用户并发竞态。
- [本机不能执行 Windows 原生 ACL] → 保留 Windows 专属测试并纳入双平台 CI，不宣称远程 CI 已运行。

## Migration Plan

代码更新无需数据迁移，插件仍可从仓库根目录加载。执行本机完整回归、协议验证、Bun 安装烟测及严格 OpenSpec 校验。回滚代码即可恢复旧行为；真实宿主与可见 Finder 验收单独记录。
