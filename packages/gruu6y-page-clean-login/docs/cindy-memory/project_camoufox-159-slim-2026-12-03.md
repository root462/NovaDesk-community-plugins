# Camoufox 159.0-beta.43 五平台 slim 升级（2026-12-03）

## 发布与 pin

- 上游：`daijro/camoufox` `v159.0-beta.43`，commit `f24d59ce091bb6a8abdb69a9a1943cba501020e9`。
- 自建 release：`Gruu6y/clean-login-browser` 的 `browser-v159.0-beta.43-slim.1`（prerelease）。
- clean-login pin 位于 `lib/browser-environment.mjs`；五平台 zip、`.sha256`、逐平台 `inventory-*.json` 与 `build-report-159.md` 均在上述 release。
- 构建仍用 `scripts/build-slim-artifact.mjs`；`--keep` 必须传字体叶名 `TwemojiMozilla.ttf`，传完整相对路径会错误删光字体。

## 验证

- 五包均通过 `unzip -t`，只保留一个 Twemoji 字体；精确字节数与 sha256 以 release 的 build report 和 inventory 为准。
- Windows x64：通过 clean-login browser launcher 真实 headless 打开 `https://example.com`。
- Linux x64：WSL Ubuntu 内用原生 Linux Node + Playwright 真实 headless 打开同一页面。
- macOS arm64 / x86_64：Devin macOS 26.6.2 上严格 codesign 校验、lipo 架构校验及 headless 页面截图均通过；x86_64 在 Rosetta 2 下运行。未使用 `--skip-codesign`。
- Linux arm64：本轮只做包体、条目、字体和 checksum 验证，无原生 arm64 启动测试；文档明确保留这个边界。
- 159 起 `humanize` 已移除；继续传只会产生 `Skipping humanize: removed in 159.0-beta.35` 警告，因此 launcher 不再传该选项。

## 代理下 WebRTC

- 上游 PR #997 已把 WebRTC 代理行为修进 159：HTTP 代理或无 UDP relay 的 SOCKS5 会丢弃不能代理的 UDP，不绕代理；可用 SOCKS5 UDP relay 才允许走代理；forced proxy 的 bypass 页面也不能自行打洞。
- clean-login 旧 launcher 在有代理时额外传 `block_webrtc: true`，导致上游修复被“全禁用 WebRTC”掩盖。现在 launcher 先用 `<executable> --version` 确认实际二进制为 159.0-beta.43+，确认后才省略这个开关；旧版或无法识别版本继续禁用 WebRTC，安全降级。这也覆盖手动 executable override，不依赖 install.json 的版本声明。
- 插件现有认证兼容层会把所有 SOCKS5 出口桥接成 Firefox 看到的本地 HTTP CONNECT 代理，因此上游“SOCKS5 UDP relay 走代理”的分支在本插件不会启用；不能代理的 UDP 被丢弃是预期的 fail-safe，不代表支持 SOCKS5 UDP 媒体转发。
- 真实 Windows 159 验证：经本地 HTTP CONNECT 代理打开页面，`RTCPeerConnection` 类型为 function，STUN 收集完成、候选地址数组为空，页面建立代理隧道；即 API 可用且没有 host/srflx 候选泄漏。
- `camoufox.cfg` 已 pin `media.peerconnection.ice.proxy_only_if_behind_proxy` 等 WebRTC prefs，但没有 pin `network.proxy.failover_direct`；launcher 因此在 `firefox_user_prefs` 中显式置 false，避免代理故障时 Firefox 静默直连。版本解析接受三段补丁形态如 `159.0.1-beta.44`；无 `-beta.N` 的 stock Firefox 输出不匹配并安全禁用。

## 老安装升级门槛

- `findExecutable()` 的浅层优先扫描会先碰到保留下来的 158；不能直接把它当成当前 159 复用，否则状态页一直显示 ready，升级永远不会发生。
- 当前 pin 有可比对 sha256 时，只复用 `version.json` 记录同一 digest 的可执行文件；记录不同 digest 的旧版本在 `status()` 中视为未安装，`prepare()` 会安装159。匹配安装与显式 URL override 的原有语义不变。
- 回归测试覆盖 stale 158→159、status+prepare、匹配安装复用和 override；不要为了省事退回单纯的 first-hit 扫描。

## 可复用环境通路

- Devin CLI 默认云机是 Linux；需要 macOS 时在交互 REPL 用 `/platform` 选择。Git Bash 会改写 `/platform`，print 模式又不能选择；本机可用 Python `pywinpty` ConPTY 驱动 Windows `devin.exe`，方向键后再单独发回车。
- 本次会话可通过 `devin --cloud -r devin-f5f6382c8bec4f7ab2b724b8f8c4dfcf --permission-mode dangerous -p ...` 续用；会话内产物目录 `/Users/devin/camoufox-159-build`。
- Devin SSH/forward 当时都在 `ssh.devin.ai` 握手阶段断开，不能依赖它取回大文件。本次通过 temp.sh 上传公开构建产物；下载页需要先 POST 同一个 URL 才返回文件，直接 GET 得到的是 HTML。
