# 验收记录

## 2026-12-13 跨设备模型调用

[两台 Tailscale 设备的图文、工具、协议和模型路由验证](docs/verification/2026-12-13-tailnet.md)。

## 2026-11-09 原生 NovaDesk 运行层 / beta 33

本轮直接运行固定 NovaDesk 宿主和六个完整插件包，原生授权库成为唯一凭据 owner，移除旧 Dart 供应方翻译和内部路由。实际迁移并重启恢复 13 个已保存账号；当前启用的九个账号 grant 均完成实际模型工具往返。正常 Claude Code、Harness headless 和 Harness 桌面标准模式完成真实终端工具闭环，WorkBuddy 官方客户端完成双号往返并分别核对官方 UI 复制的 UID。详情及各来源、平台、领取和切换覆盖边界见 [beta 33 验收](docs/verification/2026-11-09-native-runtime.md)。此段不将源码检查或构建等同于 Windows / Intel 真机通过。

## 2026-11-07 LobsterAI 下线

主线已移除 LobsterAI 的注册、协议实现和图标，导航、账号页及自动任务不再提供该渠道。官方账号受限提示明确限制第三方反向代理、插件转接及额度共享，重复异常可能永久停用。旧版安装包及下方发布记录保留其历史事实，本次源码移除不代表已发布新安装包。Loomy 继续沿用原有账号和任务契约。

本次 `python3 tool/check.py` 退出码 0：Dart 分析无问题，264 项 Flutter 测试、全部共享协议及 macOS 原生检查通过。新增升级回归在移除前捕获旧自动账号发出的请求，移除后确认恢复和调度均不发请求；旧顺序中的已移除 ID 被忽略，其余顺序保留。Loomy 的 6 组协议检查继续通过。全部使用合成账号和隔离存储，没有向真实 LobsterAI 账号发请求。

## 1.0.0 双平台正式发布（2026-11-07）

- 应用主线 `403b4d6a3b89cd69b2dceff9736caff8cea9e3e8` 的 [GitHub CI](https://github.com/SailingLoong/LoongPass/actions/runs/42345541993) 已通过 macOS 源码检查与 Windows x64 构建、共享 Dart 检查、原生私有存储和 CNG 授权协议检查、安装版及便携版打包。本地整合主线后 237 项 Flutter 测试通过。
- Windows 更新器从固定 WinSparkle 0.9.4 源码构建，最小扩展复用自动检查器的跳过版本规则，并保留上游下载、验签及安装。候选 [SDK 与应用 CI](https://github.com/SailingLoong/LoongPass/actions/runs/42344698792) 已通过。
- 正式标签 `v1.0.0` 指向 `c6eed9c565456d403ed5a051c7131d12ef2aae4c`。[标签 CI](https://github.com/SailingLoong/LoongPass/actions/runs/42346394632) 已通过两平台检查、打包和发布；[正式安装包](https://github.com/SailingLoong/LoongPass/releases/tag/v1.0.0) 与官网下载已核对源码、SHA-256、架构和更新签名。
- Apple Silicon 已通过 Sparkle 从 build 30 安装更新至 `1.0.0 (31)`，12 个账号及两个更新开关保留，WorkBuddy 官方完整额度查询成功。Windows x64 正式包已在真实设备安装，恢复 12 个已有账号，两个更新开关独立保存，原生 WinSparkle 手动检查返回当前为最新版本。Windows 全新授权、领取及更新安装的边界见[本次实机记录](docs/verification/2026-11-07-stable-1.0.0.md)。
- 本次 Windows 分发范围为 WorkBuddy、MiniMax、Qoder、TRAE 国内版与 ZCode 的账号和积分管理。该正式包中的 WorkBuddy 客户端切换、NovaDesk 模型服务、LobsterAI 与 Loomy 试验入口仅开放于 macOS；LobsterAI 后续已从主线移除。

## 新增 LobsterAI 与 Loomy 源码

新增两平台的登录、账号保存、每日奖励/赠送池、余额、领取意图与后台调度已实现，并通过本机分析、235 项 Flutter 测试、协议及原生检查；详见 [接入检查](docs/verification/2026-11-07-reward-channels.md)。代码已包含于 1.0.0 的 macOS 包；尚未用真实账号完成新增平台的授权、进程重启与到账。

## 2026-11-07 主线 NovaDesk 连接

Claude Code 已通过本机 NovaDesk 调用 LoongPass 生产源码中的本地服务与 MiniMax CN 适配器，完成精确文本、SSE 和 Bash 工具往返。全仓检查通过，包含 221 项 Flutter 测试、平台协议和原生检查。该轮使用已保存账号的只读测试存储，账号文件摘要核对一致；代码已包含于 1.0.0 的 macOS 包，本次未重复模型调用验收。单账号范围、持久化失败处理与官方积分核对边界见 [完整记录](docs/verification/2026-11-07-novadesk-connection.md)。

## beta 29 集成

本版的设备自动分配、紧凑工作区及应用更新检查记录见 [beta 29 验收](docs/verification/2026-11-07-beta29.md)。各平台此前的真实授权/领取证据保留如下，不能自动视为新包再次完整验收。

## beta 23 ZCode 候选

BigModel 已完成用户官方授权、真实身份显示、明文私有保存及重启恢复。自动活动流程产生了一条待确认领取记录，但官方余额未出现新权益；保留待确认并禁止重发，不能称为领取成功。Z.AI 尚未核实奖励，不开放入口。构建、协议差异、测试及尚未完成的真实验收见 [ZCODE-ACTIVITIES.md](ZCODE-ACTIVITIES.md)。此段不代表 beta 23 已公开发版。

后续 beta 24 候选使用另一真实账号取得 HTTP 400 / 业务码 3007，确认需要官方验证码。修正拒绝分类并接入手动验证窗口，186 项 Flutter 测试、完整平台/原生检查及 Universal 构建通过。用户点击验证后，LoongPass 取得成功响应；独立官方查询核对新权益实例和保存回执，确认发放 500,000,000 token 的 GLM-5.3-Flash 权益，北京时间 11 月 6 日 23:00 生效、11 月 9 日 09:00 到期。重启恢复账号、回执及自动开关。原未知领取记录保持不重发；待生效额度尚未显示为界面明细，生效后的余额和消耗未验证。详情见同一模块文档。

## beta 22 已发布版本验收

记录日期为 2026-11-06。构建使用 Flutter 3.47.1、Rust 1.95.0 和 Xcode 27.2。真实账号验证与合成检查分别记录；下表不将未完成的部分视为已支持。

| 范围 | 实现与已取得的证据 | 待验证部分 |
| --- | --- | --- |
| WorkBuddy | 两个真实账号已授权并保存，跨日辅助签到各核实到账 100 分，记录包含发送意图、官方回执和完整余额核对。beta 22 迁移后重启恢复，并显示余额及最近到期明细。官方客户端在两号间往返切换，具体身份核对方式见下文 | Intel 真机切换 |
| MiniMax CN / MiniMax | 两地区各一个真实账号已保存并在 beta 22 迁移及重启后恢复。均有领取 400 积分的官方回执；海外辅助领取在候选启动后观察到。可查询当前余额、最近到期时间及该批次剩余额度 | 国内本次领取前后的余额差额、真实令牌轮换、官方客户端切换 |
| Qoder CN / Qoder | 两地区各一个真实账号已保存，迁移及重启后恢复。CN 保留领取成功回执，官方再次核对显示已领取；海外官方显示已领取，本次没有新的领取请求。可查询套餐和附加积分 | CN 领取余额增量、海外新领取及到账、普通附加积分完整到期明细、官方客户端切换 |
| TRAE CN | 当前客户端授权已导入、保存，迁移及重启后恢复。领取记录包含发送前余额、官方回执及净增加 100 积分的核对结果；余额和最近到期批次可查询 | 独立官网授权的真实刷新、官方客户端切换 |
| macOS | CI Universal 包包含 arm64、x86_64，主程序与两个 Flutter framework 的架构、权限及深度签名均通过核验。Apple Silicon 已运行 CI beta 22 | Intel 设备运行、Developer ID 签名和公证 |

## 真实迁移、重启与 WorkBuddy 切换

实际使用源码 `e19fc372e2ba2f03ea3d84b9171e063f661a9954` 的 [CI 包](https://github.com/SailingLoong/LoongPass/actions/runs/42162055673)。下载后核对 `SOURCE_COMMIT`、SHA-256、架构及签名，获得用户对普通桌面访问范围和迁移切换的明确确认后启动。

- 旧沙箱账号目录整体移至 `~/Library/Application Support/LoongPass`。原目录及其 17 个文件的 inode、文件内容哈希一致，旧根目录不再存在，没有复制或合并两套库。
- WorkBuddy 两号、MiniMax 两地区各一号、Qoder 两地区各一号、TRAE CN 一号共 7 账号全部恢复。随后正常退出再启动，7 账号及辅助签到状态仍保留，没有要求重新登录。
- 切到 WorkBuddy 第二个账号后，官方 WorkBuddy 5.9.3 实际显示该账号；从官方 UI 复制的 UID 与所选账号一致，原生账号 UID 也一致。复制值只在空输入框核对，随后清空，没有发送消息或推理请求。
- 从第二号切回第一号，官方客户端正常退出后重开，界面恢复第一号昵称和对应余额，原生账号 UID 与所选账号一致。第一号没有取得同样的官方 UI 复制 UID 回执，证据为实际昵称、余额及原生 UID；不把两种验证方式混称为相同证明。
- 用户随后明确确认，两次官方界面显示的身份分别对应自己的两个账号。
- 没有点击官方客户端签到。签到奖励证据来自 LoongPass 的发送记录、官方回执及余额核对。

原始账号身份、文件摘要和测试记录只保存在本机私有验收材料中，不发布凭据或账号文件。Intel 运行结果不由 Universal 构建代替。

## 定位证据与修复

旧沙箱候选无法完成 WorkBuddy 写入者检查，系统记录明确为 `process-info-listpids` 拒绝；修正可执行文件路径与僵尸进程判定后仍被拒绝。因此采用普通桌面权限，集中管理标准应用数据根目录，并保留正常退出、官方签名核对、进程检查、官方目录锁、原子替换和中断恢复。没有删除退出检查来放行写入。迁移细节见 [DESKTOP-STORAGE.md](DESKTOP-STORAGE.md)。

`e65eeb0` 的成品检查还发现 Xcode 注入调试权限。`e19fc37` 关闭 Release 的基础权限注入，并逐一验证三个发布二进制的两种架构，确认无 `get-task-allow` 和 App Sandbox。

真实切换期间发现账号选择变化后，界面仍残留上一笔操作提示。修复在选择账号时一并清除界面操作提示，账号状态继续由账号模块负责。新增行为回归先复现失败，再验证修正，不引入新的切换状态副本。

## 积分与授权边界

积分页展示官方当前剩余额度、最近到期批次、该批次剩余额度及查询时间。发放额度、套餐续期时间和凭据有效期不替代积分到期时间。Qoder 专属积分包可能与套餐或附加额度重叠，分别展示；普通附加额度缺少到期明细时明确标记未知。

应用运行期间启动约 30 秒后检查，之后每 15 分钟检查。签到发送前持久化意图，未知结果通过只读查询核对，不盲目补发。账号列表选中仅改变 LoongPass 视图；WorkBuddy 的客户端切换需要点击独立切换按钮。其他平台没有完成客户端切换。

MiniMax、Qoder 和独立 TRAE 授权的刷新由对应账号模块串行执行，轮换凭据先原子保存，再核验身份；这些实现尚不代表真实轮换已验收。TRAE 客户端导入仅复用访问授权，原客户端继续拥有其刷新会话。

## 可复现检查与发布范围

`python3 tool/check.py` 执行静态分析、Flutter 测试、各平台账号合成检查、WorkBuddy 直接检查及 Swift 文件权限、唯一写入者、迁移、进程和切换事务检查。所有检查使用合成凭据和隔离目录。`e19fc37` CI 已通过完整检查（185 项 Flutter 测试）及 Universal 构建；本次界面回归在此基础上增加一项，最终源码由 tag CI 再执行全量检查。

原生事务检查覆盖运行中写入者、官方锁占用、符号链接、原有字段保留、中断恢复、空退出标记和锁替换。隔离子进程在意图落盘后被 SIGKILL，再检查遗留锁与日志恢复。迁移检查覆盖首次安装、重复启动、双根目录、已有写入者与不安全路径。

公开历史已移除生成的静态库与失效交接材料；Gitleaks 8.30.1 曾检查公开源码及历史通过，唯一例外为固定测试路径计算的合成账号哈希，配置精确匹配。仓库仅保留代码、必要配置、依赖锁、许可和文档，安装包由 CI 附件单独提供。

本 beta 的交付范围为上述已实现功能及明确列出的边界；NovaDesk 持续集成和其他平台客户端切换尚未交付，不因只读借用账号的推理测试通过而宣称已经接入。

最终标签 `v1.0.0-beta.22` 指向 `821e94beff211571746002787827e6a3a3dafe39`。[标签 CI](https://github.com/SailingLoong/LoongPass/actions/runs/42166247901) 已通过 186 项 Flutter 测试、全部平台与原生检查、Universal 构建并发布附件。下载文件已核对源码、SHA-256、双架构、权限和深度签名；其 SHA-256 为 `caf379a01f90adf21fad6951b1e70776ea1a9745045b1f1da85a11d6a61b17fc`，与发布附件一致。

已正常退出旧候选并启动最终发布包，实际界面恢复全部 7 个账号及辅助签到状态，无需重新授权。由发布包发起切换后，WorkBuddy 5.9.3 已重新打开，原生授权 UID 对应第二个账号，官方界面显示用户已确认的第二号身份；随后通过发布包切回第一号，官方界面恢复第一号身份，原生 UID 也一致。

最终包的界面回归确认：切换完成后出现操作提示，选中另一账号后旧提示消失。验收结束时，LoongPass 选中与 WorkBuddy 实际登录均回到第一号；没有重新授权、点击官方签到或发送推理请求。这段启动、恢复、往返切换与提示回归证据均来自 `821e94b` 发布包。旧候选已在确认退出、无打开文件且发布包正常运行后清理。

后续只读核对确认 Qoder 两地区客户端的会话文件使用官方加密存储，不能直接写入 LoongPass 明文 JSON。具体契约、证据范围和本版约束见 [QODER-DESKTOP.md](QODER-DESKTOP.md)。此核对没有改动真实账号或新增切换能力。

## 2026-11-12 upstream sync

See [fixed native sources, regressions and acceptance boundaries](docs/verification/2026-11-12-upstream-sync.md). Browser authorization and stored rewards remain separate from ZCode 3.18 system-encrypted desktop import; this release does not enable the dormant native switch.

## 2026-11-20 upstream sync

The [beta 55 verification record](docs/verification/2026-11-20-upstream-sync.md) covers activity receipts, native account and credit changes, and desktop dependency versions.
