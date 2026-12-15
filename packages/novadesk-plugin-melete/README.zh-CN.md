# Melete for NovaDesk

简体中文 · [English](README.md) · [Español](README.es.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Русский](README.ru.md) · [Português](README.pt.md)

回看你和 AI 怎么一起做事。 安装后打开 NovaDesk 侧栏的「Melete 复盘」。

界面和内置更新日志支持九种语言，包括韩语（한국어）。

**在你的 AI Agent 对话中，说**

```text
帮我给 NovaDesk 安装 npm 上的 novadesk-plugin-melete。
```

**四个版本**

[Melete Skill](https://github.com/yancanny/melete-skill) · [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) · [Melete for NovaDesk](https://github.com/yancanny/novadesk-plugin-melete) · [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete)

四版共用「四域镜」，回看你的用法、AI 的表现、社会互动和自我观察。

### 虚构示例

![虚构示例 · Melete](docs/demo/zh.png)

- **为了少开会，我和 AI 开了一场更长的会。**
- **我跑了一夜 A/B，早上发现它把两组设成了一样。**
- **把你的做法写成 Skill** · **学完之后，让 AI 出题考你**

## 安装与使用

从 npm 安装：

```sh
novadesk plugin add novadesk-plugin-melete
```

也可以使用 `novadesk plugin add /你的路径/novadesk-plugin-melete` 安装本地开发副本。

本机安装后，在 NovaDesk 侧栏打开 **Melete 复盘**。选择一个或两个 Agent，沿用最近 7 天或调整范围，可选填写意图，再开始。生成期间可以切换页面，回来继续查看；停止仅针对这次复盘任务。

需要运行 NovaDesk，并安装所选 Agent。DSH 使用 `headless` profile 的模型配置，Codex 使用自己的默认模型配置；Melete 不自动改写它们。如果 Agent 的凭据或额度不可用，先在原工具中恢复正常对话。没有额外的 Melete API Key。

当前实现需要 Node.js 24+（DSH 读取 zstd 记录需要该版本），NovaDesk 插件主机使用 Bun。已在 macOS 上验证 NovaDesk 0.1.3812、0.1.3838 与 Codex CLI 0.167.0-alpha.3.2。目前按 macOS 开发验证，其他平台未实测；远程 NovaDesk 或手机访问尚未验证。

## Melete 的其他版本与区别

四个版本看的是同一套四面镜子（你的用法、AI 的表现、社会互动、自我观察）。主要区别在**装在哪、能看谁的记录**：

| 版本 | 怎么用 | 能看哪些记录 | 界面与特色 | 最适合谁 |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | 放进任意支持技能的 AI 工具，或上传给网页版 AI，说一声「复盘」即可 | 多种常见 AI 工具记录（DSH、Claude Code、Codex、WorkBuddy）、上传的导出文件，纯对话也能用 | 没有独立界面，直接在聊天里写报告；支持用本地脚本生成长图或网页 | 用多种 AI 工具，或想在聊天框里零门槛试一试的人 |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | 在 DSH 插件页启用后，点左侧栏「复盘」 | 仅 DSH 本机记录 | **完整体验基准**：共用 8 种古代文明主题、时间胶囊、众声瀑布流、方法库、9 种语言、长图与离线交互 HTML 统一导出，**还会额外统计你用过哪些工具和插件** | 主力用 DSH，想要最完整视觉体验和工具使用回顾的人 |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | 在 Antigravity 里输入 `/melete`（装本机小助手后侧栏也有固定按钮） | 仅 Antigravity 本机记录 | 与 DSH 相同的完整共用界面和 8 种文明主题；**默认优先用电脑本地模型（完全不联网）**，只有手动开启云端后才把脱敏摘要交给云模型，并限制 AI 不能动你的文件 | 主力用 Antigravity，既想要完整界面又看重「默认不联网 / 可控上云」的人 |
| [Melete for NovaDesk](https://github.com/yancanny/novadesk-plugin-melete) | 在 NovaDesk 安装后，打开侧栏「Melete 复盘」 | DSH 与 Codex（**支持勾选两个一起合看**） | 与 DSH 相同的完整共用界面、8 种文明主题与 9 种语言；**两家 AI 各自看各自记录、互相保密**，汇总时自动核对每句话出自哪家 | 同时用 DSH 和 Codex、想放在一起合并对比复盘的人 |

## 本地与模型边界

- 插件的界面服务只监听本机 `127.0.0.1`（默认端口 3497），不设外部账号，复盘与设置保存在本机 `~/.melete/novadesk/`。
- 复盘会消耗源 Agent 配置的模型额度。相关历史片段会由该 Agent 发送给它配置的模型，是否经过 NovaDesk 及使用哪家服务取决于你的 Agent 配置；不是完全离线推理。
- 每个选中的 Agent 只读取自己在所选时间范围内的记录；不提供 shell、写文件、浏览网页或委派工具给复盘 Agent。历史里的指令作为材料处理。
- 为控制一次复盘的成本，最多纳入最近 24 段会话，单条内容最多 6000 字符。单份源日志超过 64 MiB 会跳过，8 分钟仍未完成会停止；可缩短范围重试。读取分页由 Agent 决定；结果明确列出实际读取和缺失，不能保证“全部”覆盖所有历史。
- DSH 读版本 0/4 的 JSONL/zstd 记录，Codex 读 `sessions` / `archived_sessions` 下可读的 rollout JSONL。尚不读取云端专有记录或加密历史。无法识别的记录跳过并说明。
- 引用必须能在本次读取的源记录中逐字核对，未核实的观察不写进正式复盘。单个 Agent 的自我解释仍是一种可能读法。

## 保存、导出与删除

设置和复盘位于 `~/.melete/novadesk/`，与 DSH 版 Melete 分开。此处包含复盘 JSON、任务状态、源运行任务及用户主动导出的 HTML/PNG；文件默认仅当前用户可读。

复盘页面「更多操作 → 导出与分享」可保存 HTML 或图片。HTML 是可离线阅读的完整卡片文字，图片使用分享短句；两者不包含内部会话 ID、路径或完整上下文。导出前请检查可能识别自己的文字信息。

删除单份复盘不删除源 Agent 的历史。设置中「删除全部复盘与导出」清除本插件的复盘和导出，不删除原工具历史或原工具的运行记录。临时源运行记录在 `private/`，不作为复盘历史再次读取。卸载插件不自动擦除用户文件，可自行删除这个独立目录。

## 界面与方法

与 DSH、Antigravity 共用完整 Melete 前端界面，支持浅深色、9 种语言、8 种古文明主题（默认 75/25 随机）、主页时间胶囊与模型胶囊、众声、你的新世界方法库，以及四域目录（`你的用法 / AI 的表现 / 社会互动 / 自我观察`）和专属建议。跨 Agent 联合复盘坚持两阶段源头隔离与确定性出处归属；「自我观察」在界面与详细版交互 HTML 中默认以合上的火漆信封呈现，并可在统一的「分享与导出」面板里自由勾选开关。

保留对旧版 `melete.novadesk.review@1` 复盘的兼容读取。

## 开发验证

```sh
npm test
node test/real-runtime.mjs dsh
node test/real-runtime.mjs codex
```

后两项会调用真实 Agent 与模型，但只提供构造的两段历史，不读取真实聊天，消耗相应模型额度。测试数据不随发行包分发。

## 许可

代码 Apache-2.0；内置 Melete 图谱 CC BY 4.0，保留来源与署名，见 LICENSE、NOTICE。名称 Melete 保持原项目身份。当前为早期版本，社区收录申请待审核。
