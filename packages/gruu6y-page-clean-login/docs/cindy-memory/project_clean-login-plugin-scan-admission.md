---
title: 插件扫描的准入规则与故障隔离（issue #164）
description: >-
  novadesk 插件扫描改为正向准入（plugins.json 注册表 / plugins/package.json 直接依赖 /
  novadesk 清单字段 / opencode-|novadesk- 名称前缀），scoped 包不再无条件放行；子进程内有
  uncaught/unhandledRejection 兜底、工厂与导入限时、扫描死线、逐包渐进快照
type: project
updatedAt: '2026-12-12T02:00:00.000Z'
---
# clean-login 插件扫描的准入规则与故障隔离（issue #164）

## 事故根因（2026-12-12，用户本机）

用户安装 `pi-workbuddy-hub`（peerDeps 带入 `@earendil-works/pi-agent-core`）后所有供应商卡片消失。
`lib/novadesk-plugins.mjs` 子进程原过滤条件是一条 AND 链，**所有 scoped 包无条件通过**，
导致本机 `plugins/node_modules` 里 149 个包中 50 个被导入、46 个根本不是 novadesk 插件
（`@aws-sdk/*` ×20、`@smithy/*`、`@earendil-works/*`、`@anthropic-ai/sdk`、`@google/genai` 等）。
pi-agent-core 的 agentLoop 在未 await 的异步流程里抛异常，绕过 per-factory try/catch，
事件流吊住事件循环 → 子进程永远走不到 `process.exit(0)` → 父进程 30s SIGKILL →
`available:false, providers:[]` 全灭。且 error.message 是整段「Command failed: -e <子进程源码>」，无法诊断。

## 修复后的四条准入路径（正向测试，scoped 与 unscoped 同标准）

一个包被导入当且仅当满足其一：
1. **novadesk 安装注册表**：`<config>/plugins.json` 的 `plugins[].spec`（market-install.mjs 早已把它当权威注册表用）。
   spec 归一化：npm spec 取 `@version` 前的包名；非 npm spec（git/file）取 basename；包名与目录名都参与匹配（应对改名安装）。
2. **plugins/package.json 的 dependencies / optionalDependencies 直接依赖**（按 node_modules 相对路径匹配）。
3. 包清单带 **`novadesk` 字段**（`novadesk.page` 仍先排除）。
4. 包名、包名 basename 或目录名以 **`opencode-`/`novadesk-`** 开头（basename 规则覆盖 `@novadesk-community/opencode-*`、`@roadkid/opencode-loomy-auth`）。

**推论**：真实安装路径 `novadesk plugin add` 必写 plugins.json，所以该规则对真实用户无回归；
第三方插件自带的传递依赖永不被导入——"一个坏包最多损失它自己"的最强形式是根本不被加载。

## 子进程故障隔离

- `process.on("uncaughtException"/"unhandledRejection")` 兜底：**不记包名**——unawaited rejection
  在当前任意任务里浮现，记 `currentPackage` 会冤枉无辜插件（测试实测过这个误归因）。
- import 与 factory 调用都套 `withTimeout`（预算 = 扫描预算/3，封顶 8s）；永不必结的工厂到时放弃，只损失该包。
- 子进程自带死线 `CLEAN_LOGIN_SCAN_BUDGET_MS`（父进程 timeoutMs − 2s 注入）：到时 finalize 已收集结果并硬退，
  事件循环被第三方句柄吊住也不可能拖到父进程 SIGKILL。
- **逐包渐进快照**：每扫完一个准入包同步 `writeSync(1, …)` 一行完整快照，父进程从后往前取最后一行——
  即使子进程彻底卡死被 SIGKILL，已发现 provider 仍可从 stdout 救回。
- 扫描完成时 scan.error 携带隔离故障摘要（`包名 (阶段): 错误` 一行流，截断 1200 字符）；
  逃逸 rejection 需要扫描收尾后留 50ms 一个 macrotask 才能落进快照。

## 父进程诊断（childExitDiagnostic）

error 只保留：退出形状（`scan child killed by SIGKILL` / `exited with 1`）、stderr 末 3 行。
**绝不**回传 execFile 的 `Command failed: -e <整段子进程源码>`（`^command failed:` 首行被丢弃）。
被 SIGKILL 但 stdout 有可解析快照时：providers 救回 + error 仍标注 kill——不完整扫描不许装干净。

## 已知边界（有意接受）

- 单进程内隔离：一个包的死循环 import 会吃掉其 import 预算并阻塞后续包的扫描（虽有渐进快照保底）。
  彻底的每包一子进程架构留作未来演进。
- 扫描进行中浮现的逃逸异常无法归因到包；同步 import/工厂超时、rejection 归因是准的。
