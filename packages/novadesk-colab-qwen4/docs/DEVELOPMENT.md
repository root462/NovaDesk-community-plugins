# 开发者与交接文档 (`novadesk-colab-qwen4`)

[中文](DEVELOPMENT.md) | [English](DEVELOPMENT.en.md)

> [!WARNING]
> **半成品 / Work-In-Progress (WIP)**
>
> 本项目当前为**半成品（WIP）**：**仅实机验证了 Google OAuth PKCE 账号登录（以及 Colab CU 余额查询）**；其余所有功能（**Colab G4 实例分配、`boot_qwen4.py` CUDA 13.4 / Infernix 编译与推理、Google Drive 缓存、SSH `--proxy-mode` 隧道、流式感知空闲自动释放、多账号并发调度、SGLang 自动回退** 等）均**尚未经过实机运行测试**。本文档汇总了已核实的底层协议与交接清单，供后续继续开发与实机验收使用。

---

## 1. 仓库文件结构

| 文件 | 职责 |
| --- | --- |
| `package.json` | NovaDesk / OpenCode v1 插件清单（`main`、`exports["."]`、`exports["./server"]`、`novadesk.options`、`novadesk.maxConcurrency`、`novadesk.maxAccounts`），零外部 npm 依赖 |
| `index.ts` | 唯一默认导出 `export default { id: "colab-qwen4", server }`；实现 `config`、`auth.methods`、`auth.refresh`、`auth.loader`、`auth.usage`、单数 `auth.action`、`auth.options`、`auth.same`、请求体防冲突清洗与流式 `ReadableStream` 包装 |
| `types.ts` | NovaDesk `0.1.5910` OpenCode v1 Hook 类型定义、Colab API 端点常量、`HttpStatusError`、`SignInExpiredError` |
| `config.ts` | `resolveConfig()`（14+ 配置项、`~` 路径展开、`colab` 自动探测）、`AsyncSemaphore`、`proxyFetch()`、XSSI 前缀剥离、Shell 转义 |
| `accounts.ts` | 确定性 `xdgSlug` / `sessionName`（`qwen4-<hash8>`）、原子持久化 `ports.json`（`18081+`）、每账号隔离目录（`config/`、`data/`、`home/` 含 `.config/colab-cli` 软链、`0600` `adc.json`、`sessions.json`、`runtime-state.json`）、`buildColabEnv()` |
| `oauth.ts` | 动态 `resolveColabOAuthClient()`（零硬编码密钥）、RFC 7636 `S256` PKCE + `state` `createAuthorizeSession()`、`extractAuthCode()`、原生 `fetch` 换取/刷新 Token、原生 Colab REST `fetchCcuInfo()` 与 `fetchAssignments()` |
| `colab.ts` | 双信号量（`colabControlSemaphore(2)` 与 `colabBootExecSemaphore(2)`）、`colabNewG4`（不传 `--high-mem`）、`colabUploadBootScript`（含 SSH stdin 回退）、`colabDriveMount`（含 SSH `test -d /content/drive/MyDrive` 校验）、`colabSshExec` 与 `spawnLocalTunnel`（`ProxyCommand`、`ControlMaster=no`、不传 `--rm`、HTTP 429 `--force` 重试、本地会话存在性守卫）、`BOOT_EVENT:` 解析 |
| `runtime.ts` | `RuntimeManager`：单账号单例 `bootPromise`、`slotLock` 串行化 `reserveSlot()`（`maxActiveG4` + LRU `auto_evict_idle`）、`ensureReady` <-> `startWarmup` <-> `releaseAccount` 串行协调、`hasRemoteVm` 状态追踪、流式感知空闲定时器、30s Watchdog、Bun Host 回收恢复 |
| `boot_qwen4.py` | 远端 Colab G4 引导脚本（顶层仅用 Python 3.10+ 标准库）：硬件诊断、CUDA `>= 13.4` 安装与 `libcudart.so.13*` Drive 缓存、Infernix `main` 编译与 Issue #100 守卫、`infernix-serve --help` 参数校验、41.44 GiB HF/Drive 权重同步、后台分离启动与 `/health` 探测、SGLang 自动回退 |

---

## 2. 已核实的 NovaDesk `0.1.5910` 宿主机制

以下结论均已对照 `yetone/novadesk` (`main`) 源码与实机 Bun `1.4.5` 宿主核实：

1. **导出规则 (`host.js:servers`)**：仅导出 `export default { id, server }`，否则 `host.js` 会把所有导出的函数都当成插件工厂调用。
2. **卡片按钮 (`host.js:actionsOf`, `internal/provider/plugin_action.go`)**：
   - Hook 属性名是**单数 `auth.action`**（不是 `auth.actions`）；按钮列表在 `auth.usage(...).actions` 中返回（需先检查 `input.novadesk?.cardActions === true`）。
   - 限制：最多 4 个按钮，`id` 匹配 `/^[a-z0-9_-]{1,40}$/`，`label` <= 40 字符，`confirm` <= 300 字符，`message` <= 300 字符。
   - **2 分钟硬超时**：`RunPluginAction` 超过 2 分钟会强制超时并触发 `RefreshUsage`。因此 `init-drive-cache` 必须立即返回并在后台异步执行。
3. **配置分流 (`internal/cli/plugin_options_cli_test.go`, `host.js:optionsOf`)**：
   - `auth.options` 仅支持**布尔开关**，存放在 `settings.json` (`pluginOptions`)，通过 `input.novadesk?.option(provider, key)` 热读取。
   - 数值/字符串配置存放在 `plugins.json` (`options`)，由 `package.json -> novadesk.options` 提供模板，作为 `server(input, rawOptions)` 的第二个参数传入。
4. **Token 刷新与 401 处理 (`host.js:renewLocked`, `internal/provider/plugin_keepalive.go`)**：
   - 抛出带 `signIn: "expired"` 的错误（`SignInExpiredError`）会将账号标记为失效并停止重试。
   - 本地 Infernix 返回的非鉴权 401 必须附带响应头 `X-NovaDesk-Sign-In: kept`，防止 NovaDesk 误判 Google OAuth 过期。
5. **超时与进程树 (`internal/plugin/host.go`)**：
   - `plugin.Fetch` 对响应头与流式 chunk 间隔均允许 `bodyIdleWait = 30 分钟`，冷启 G4 不会触发 NovaDesk 内部超时。
   - `auth.usage` 超时为 **20 秒**（严禁在 `usage` 中启动 Python 子进程）。
   - `host.js` 运行在独立进程树（`output.StartTree`），内存超限时会被回收重启，所有子进程（SSH 隧道）会随之终止；`runtime-state.json` 用于新 Host 启动后恢复或清理孤儿会话。

---

## 3. 已核实的 `google-colab-cli` 细节

1. **动态 OAuth 客户端解析 (`oauth.ts:resolveColabOAuthClient`)**：
   - 优先级：(1) `oauthClientId`/`oauthClientSecret` 或环境变量 -> (2) `~/.colab-cli-oauth-config.json` -> (3) 已安装 `google-colab-cli` 包内的 `colab_cli/oauth_config.json`。
   - Google 对 `https://sdk.cloud.google.com/applicationdefaultauthcode.html` 强制要求 **RFC 7636 `S256` PKCE**，否则返回 `Error 400: redirect_uri_mismatch`。
2. **无头多账号隔离 (`--auth adc`)**：
   - 使用 `--auth adc` + `GOOGLE_APPLICATION_CREDENTIALS=<acct>/adc.json` + `HOME=<acct>/home`（软链 `.config/colab-cli`）+ `--config <acct>/sessions.json` + 显式 `-i <sshKeyPath>`。
3. **关键 CLI 注意事项**：
   - 分配 G4 时**严禁传 `--high-mem`**；SSH 隧道**严禁传 `--rm`**。
   - `colab ssh --proxy-mode -s <name>` 在会话不存在时会自动创建 CPU 实例，因此 `colab.ts` 在启动 SSH/隧道前必须检查 `hasLocalSessionEntry()`。
   - `colab drivemount` 存在 PR #343 退出码为 0 但挂载失败的 Bug，必须通过 SSH `test -d /content/drive/MyDrive` 二次校验。

---

## 4. 本地静态检查

```bash
python3 -B -m py_compile boot_qwen4.py
python3 boot_qwen4.py --help
bun -e "import p from './index.ts'; console.log('OK', p.id, typeof p.server)"
```

---

## 5. Step 5 实机 G4 验收与基准测试清单（待完成）

当接入具备有效 CU 余额且 `G4` 在 `eligibleGpus` 中的付费 Colab 账号后，按以下清单完成实机验收：

1. **冷启与热启验证**：触发 `init-drive-cache` 或首次对话请求，记录冷启耗时（CUDA 13.4 + Infernix 编译 + 41.44 GiB 下载 + Drive 同步）与热启耗时（Drive -> 本地 NVMe 恢复 + `/health` 200），确认 `nvidia-smi` 显存占用正常且无 CPU offload。
2. **推理质量与性能基准**（经由 `http://127.0.0.1:3425/v1/chat/completions`）：
   - 严格 JSON 输出、Python 编程与工具调用、中文高强度推理（`reasoning_effort: "high"`，记录 TTFT 与 `tok/s`）以及多模态 `image_url` 视觉理解。
3. **多账号隔离与并发**：登录 >= 2 个付费账号，验证 `ports.json` 端口隔离、`bootPromise` 去重与 `maxActiveG4` 驱逐逻辑。
4. **流式感知空闲释放与卡片按钮**：验证长流式输出与客户端中途断连后 `activeStreams` 归零、等待 `idleTimeoutSec` 自动释放、以及 `release-g4` 按钮即时释放。
